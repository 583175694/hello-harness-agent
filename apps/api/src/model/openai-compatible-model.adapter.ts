import { Inject, Injectable, Optional } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { PinoLogger } from 'nestjs-pino';
import OpenAI from 'openai';
import type {
  ChatCompletionChunk,
  ChatCompletionMessageParam,
  ChatCompletionTool,
} from 'openai/resources/chat/completions';
import type { ResponseStreamEvent } from 'openai/resources/responses/responses';
import {
  AGENT_PROTOCOL_LIMITS,
  AGENT_TOOL_NAMES,
  type ReasoningCapability,
  type ReasoningEffort,
} from '@harness/agent-protocol';
import { getDeepSeekV3TokenEstimator, type DeepSeekMessage } from '@harness/deepseek-v3-tokenizer';

import { ENV_KEYS } from '../bootstrap/env.constants';
import { ModelAdapter } from './model-adapter';
import { getConfiguredModel, resolveUpstreamModelId } from './model-catalog';
import type {
  GenerateTextResult,
  ModelFinishReason,
  ModelMessage,
  ModelRoundEvent,
  ModelRoundInput,
  ModelTextPhase,
  ModelTextUsage,
  ModelToolCall,
  UserContentBlock,
} from './model-adapter';
import { ModelProviderResponseError } from './model-adapter';
import { clarificationRequestSchema } from '@harness/agent-protocol';
import { FilesService } from '../files/files.service';
import {
  assertChatCompletionToolChain,
  assertResponsesInputToolChain,
  ModelTranscriptIntegrityError,
  shouldReplayAssistantReasoning,
  summarizeResponsesInputForLog,
} from './model-transcript-integrity';

const CLARIFICATION_CONTROL_NAME = 'request_clarification';
// Provider wire names must avoid dots; Host names remain skills.list / skills.read.
function toProviderToolName(name: string): string {
  return name.replace(/\./g, '__');
}

function fromProviderToolName(name: string): string {
  return name === 'skills__list' ? 'skills.list' : name === 'skills__read' ? 'skills.read' : name;
}

// Responses API 的 tool_search_call.arguments 通常为 JSON 对象；统一转为字符串进入 ModelToolCall 管线。
function toolSearchCallArguments(isDone: boolean, raw: unknown, previous?: string): string {
  if (typeof raw === 'string') return raw || previous || '{}';
  if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
    const serialized = JSON.stringify(raw);
    if (isDone || serialized !== '{}') return serialized;
  }
  return previous || '{}';
}

function parseJsonObjectOrEmpty(text: string): Record<string, unknown> {
  try {
    const parsed: unknown = JSON.parse(text);
    if (parsed && typeof parsed === 'object' && !Array.isArray(parsed)) {
      return parsed as Record<string, unknown>;
    }
  } catch {
    // 忽略非 JSON 字符串，回退空对象以保证协议字段类型正确。
  }
  return {};
}

// 从 tool_search 工具执行结果 JSON 中提取带完整 Schema 的工具列表，构造 Responses API tool_search_output.tools。
function extractToolSearchOutputTools(content: string): Record<string, unknown>[] {
  try {
    const parsed: unknown = JSON.parse(content);
    if (!parsed || typeof parsed !== 'object') return [];
    const record = parsed as { ok?: unknown; output?: { tools?: unknown } };
    const tools = record.output?.tools;
    if (!Array.isArray(tools)) return [];
    return tools.flatMap((item) => {
      if (!item || typeof item !== 'object') return [];
      const tool = item as {
        name?: unknown;
        description?: unknown;
        parameters?: unknown;
      };
      if (
        typeof tool.name !== 'string' ||
        !tool.parameters ||
        typeof tool.parameters !== 'object'
      ) {
        return [];
      }
      return [
        {
          type: 'function',
          name: toProviderToolName(tool.name),
          description: typeof tool.description === 'string' ? tool.description : '',
          parameters: tool.parameters,
        },
      ];
    });
  } catch {
    return [];
  }
}
const CLARIFICATION_CONTROL_TOOL: ChatCompletionTool = {
  type: 'function',
  function: {
    name: CLARIFICATION_CONTROL_NAME,
    description: '仅当缺少必须由用户提供且无法安全推断的信息时，请求用户澄清。',
    parameters: {
      type: 'object',
      additionalProperties: false,
      properties: {
        question: { type: 'string' },
        options: { type: 'array', items: { type: 'string' } },
        allowFreeText: { type: 'boolean' },
      },
      required: ['question', 'allowFreeText'],
    },
  },
};

type DeepSeekDelta = { reasoning_content?: string };
type DeepSeekAssistantMessage = ChatCompletionMessageParam & { reasoning_content?: string };
type ProviderUsage = NonNullable<ChatCompletionChunk['usage']> & {
  prompt_cache_hit_tokens?: number;
  prompt_cache_miss_tokens?: number;
};

function deepSeekChatThinking(effort: ReasoningEffort): {
  thinking: { type: 'enabled' | 'disabled' };
  reasoning_effort?: Exclude<ReasoningEffort, 'off'>;
} {
  if (effort === 'off') return { thinking: { type: 'disabled' } };
  return { thinking: { type: 'enabled' }, reasoning_effort: effort };
}

function deepSeekResponseReasoning(effort: ReasoningEffort): {
  reasoning: { effort: 'none' | 'low' | 'high' | 'max' };
} {
  if (effort === 'off') return { reasoning: { effort: 'none' } };
  return { reasoning: { effort } };
}

function responsesFinishReason(
  eventType: string,
  incompleteReason: string | undefined,
): ModelFinishReason {
  if (eventType !== 'response.incomplete') return 'stop';
  if (incompleteReason === 'max_output_tokens') return 'max_output_tokens';
  return 'unknown';
}

function stringOrFallback(value: unknown, fallback: string): string;
function stringOrFallback(value: unknown, fallback: null): string | null;
function stringOrFallback(value: unknown, fallback: string | null): string | null {
  if (typeof value === 'string') return value;
  return fallback;
}

/** 用户消息里 file_ref 附带的读稿提示（与 read_file / search_file 工具文案一致）。 */
export function fileRefMetadataText(block: Extract<UserContentBlock, { type: 'file_ref' }>): string {
  const extras: string[] = [];
  if (block.lineCount !== undefined) extras.push(`lines=${block.lineCount}`);
  if (block.pageCount !== undefined) extras.push(`pages=${block.pageCount}`);
  const extraSuffix = extras.length > 0 ? `, ${extras.join(', ')}` : '';
  const lineCount = block.lineCount ?? 0;
  const sizeBytes = block.size ?? 0;
  const isLarge =
    lineCount > AGENT_PROTOCOL_LIMITS.fileReadLinesMax / 2 ||
    sizeBytes > AGENT_PROTOCOL_LIMITS.fileReadSmallMaxCodePoints * 4;
  const readPlaybook = isLarge
    ? ` Large attachment: read_file(scope=file) for outline, then read_file(scope=section) for each section (or scope=lines blocks covering lines 1..${lineCount || 'lineCount'} without gaps). Use search_file to locate terms, then read_file for full paragraphs. Do not treat a small lines window as reading the whole file.`
    : ' Use read_file(scope=file) for structure or full text; search_file to locate keywords.';
  return `[Attached file metadata: ${block.fileName}, fileId=${block.fileId}, mediaType=${block.mediaType}, size=${sizeBytes} bytes${extraSuffix}.${readPlaybook}]`;
}

function requestSignal(signal?: AbortSignal): { signal: AbortSignal } | undefined {
  if (!signal) return undefined;
  return { signal };
}

function streamingTextPhase(input: ModelRoundInput, statePhase: ModelTextPhase): ModelTextPhase {
  if (input.tools?.length || input.allowClarification) return 'pending';
  return statePhase ?? 'pending';
}

function functionCallArguments(
  completed: boolean,
  itemArguments: unknown,
  currentArguments: string | undefined,
): string {
  if (completed) return String(itemArguments ?? currentArguments ?? '');
  return currentArguments ?? String(itemArguments ?? '');
}

function normalizeFinishReason(reason: string | null | undefined): ModelFinishReason | null {
  if (!reason) return null;
  if (reason === 'stop') return 'stop';
  if (reason === 'tool_calls' || reason === 'function_call') return 'tool_calls';
  if (reason === 'length') return 'max_output_tokens';
  if (reason === 'content_filter') return 'content_filter';
  return 'unknown';
}

// 将供应商返回的 token 统计统一为运行时使用的字段，并保留未知值为空。
export function normalizeProviderUsage(usage: ProviderUsage): {
  promptTokens: number | null;
  completionTokens: number | null;
  cachedTokens: number | null;
} {
  return {
    promptTokens: usage.prompt_tokens ?? null,
    completionTokens: usage.completion_tokens ?? null,
    // DeepSeek 把缓存命中放在顶层；OpenAI-compatible Provider 也可能使用 details。
    cachedTokens:
      usage.prompt_cache_hit_tokens ?? usage.prompt_tokens_details?.cached_tokens ?? null,
  };
}

@Injectable()
export class OpenAICompatibleModelAdapter extends ModelAdapter {
  // 延迟初始化的供应商客户端。
  private client?: OpenAI;
  // 当前客户端对应的基础地址，用于切换模型供应商时重建客户端。
  private clientBaseUrl?: string;
  // 用于估算模型请求输入 token 的本地 tokenizer。
  private readonly tokenEstimator = getDeepSeekV3TokenEstimator();

  // 可选注入 FilesService，便于纯文本调用和不带附件的测试环境运行。
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Optional() @Inject(FilesService) private readonly files?: FilesService,
    @Optional() @Inject(PinoLogger) private readonly logger?: PinoLogger,
  ) {
    super();
  }

  // 返回模型目录中的能力声明，供 Run 和 Adapter 双重校验请求。
  profile(model: string): {
    provider: string;
    reasoningFormat?: string;
    reasoning: ReasoningCapability;
    supportsVision?: boolean;
  } {
    const configured = getConfiguredModel(model);
    if (!configured) throw new Error(`MODEL_UNSUPPORTED:${model}`);
    return {
      provider: configured.provider,
      ...(configured.reasoningFormat ? { reasoningFormat: configured.reasoningFormat } : {}),
      reasoning: configured.reasoning,
      supportsVision: configured.supportsVision,
    };
  }

  // 调用兼容 OpenAI 协议的流接口，并把供应商分片归一化为模型轮次事件。
  // 文本和工具调用分别维护稳定顺序，工具参数完整聚合后再交给 Runtime。
  async *streamRound(input: ModelRoundInput): AsyncIterable<ModelRoundEvent> {
    const profile = this.profile(input.model);
    const configured = getConfiguredModel(input.model);
    if (!profile.reasoning.levels.includes(input.reasoningEffort as never)) {
      throw new Error(`REASONING_EFFORT_UNSUPPORTED:${input.model}:${input.reasoningEffort}`);
    }
    if (configured?.api === 'responses') {
      yield* this.streamResponsesRound(input, configured);
      return;
    }
    if (!configured) throw new Error(`MODEL_UNSUPPORTED:${input.model}`);
    const tools = this.collectChatTools(input);
    const providerMessages = await this.toProviderMessages(input.messages, input.model, {
      replayReasoningWithTools: Boolean(tools?.length),
    });
    if (tools?.length) {
      try {
        assertChatCompletionToolChain(providerMessages);
      } catch (error) {
        if (error instanceof ModelTranscriptIntegrityError) {
          this.logger?.error(
            `Chat Completions 工具链校验失败 | ${error.message} | index=${error.detail?.messageIndex ?? 'unknown'} | callId=${error.detail?.callId ?? 'unknown'}`,
          );
          throw new ModelProviderResponseError(error.message);
        }
        throw error;
      }
    }
    const request: Record<string, unknown> = {
      model: resolveUpstreamModelId(configured),
      stream: true,
      stream_options: { include_usage: true },
      messages: providerMessages,
    };
    if (configured?.request.temperature !== undefined) {
      request.temperature = configured.request.temperature;
    }
    const maxTokens = input.maxOutputTokens ?? configured?.request.maxTokens;
    if (maxTokens) request.max_tokens = maxTokens;
    if (tools) request.tools = tools;
    if (profile.provider === 'deepseek') Object.assign(request, deepSeekChatThinking(input.reasoningEffort));
    const response = (await this.getClient(input.model).chat.completions.create(
      request as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
      requestSignal(input.signal),
    )) as Awaited<ReturnType<OpenAI['chat']['completions']['create']>> & AsyncIterable<unknown>;
    const pendingCalls = new Map<number, ModelToolCall>();
    let finishReason: ModelFinishReason | null = null;
    let nextBlockSequence = 0;
    let contentBlockSequence: number | undefined;
    let reasoningBlockSequence: number | undefined;
    let promptTokens: number | null = null;
    let completionTokens: number | null = null;
    let cachedTokens: number | null = null;

    // 一个工具调用的名称和 JSON 参数可能跨多个 chunk，必须按 index 分组累积。
    for await (const rawChunk of response) {
      const chunk = rawChunk as ChatCompletionChunk;
      // OpenAI-compatible Provider 通常在 choices 为空的最后一个 chunk 返回 Usage。
      if (chunk.usage) {
        ({ promptTokens, completionTokens, cachedTokens } = normalizeProviderUsage(
          chunk.usage as ProviderUsage,
        ));
      }
      const choice = chunk.choices[0];
      if (!choice) continue;
      finishReason = normalizeFinishReason(choice.finish_reason) ?? finishReason;
      const reasoning = (choice.delta as DeepSeekDelta).reasoning_content;
      if (reasoning) {
        reasoningBlockSequence ??= nextBlockSequence++;
        yield { type: 'reasoning.delta', delta: reasoning, blockSequence: reasoningBlockSequence };
      }
      if (choice.delta.content) {
        // 同一 Round 的连续 Content Delta 永远更新同一个稳定文本 Block。
        contentBlockSequence ??= nextBlockSequence++;
        yield {
          type: 'text.delta',
          delta: choice.delta.content,
          blockSequence: contentBlockSequence,
        };
      }
      for (const fragment of choice.delta.tool_calls ?? []) {
        // 第一次见到某个 Tool Call 时固定其业务位置，后续参数分片只原位聚合。
        const current = pendingCalls.get(fragment.index) ?? {
          id: '',
          name: '',
          arguments: '',
          blockSequence: nextBlockSequence++,
          providerIndex: fragment.index,
        };
        if (fragment.id) current.id = fragment.id;
        if (fragment.function?.name) current.name += fragment.function.name;
        if (fragment.function?.arguments) current.arguments += fragment.function.arguments;
        pendingCalls.set(fragment.index, current);
      }
    }

    const allCalls = [...pendingCalls.entries()]
      // 供应商可能交错返回多个工具调用，结束时恢复模型声明的原始顺序。
      .sort(([left], [right]) => left - right)
      .map(([, call]) => call);
    const clarificationCalls = allCalls.filter((call) => call.name === CLARIFICATION_CONTROL_NAME);
    const calls = allCalls
      .filter((call) => call.name !== CLARIFICATION_CONTROL_NAME)
      .map((call) => ({ ...call, name: fromProviderToolName(call.name) }));
    if (clarificationCalls.length > 1 || (clarificationCalls.length && calls.length))
      throw new Error('INVALID_CLARIFICATION_PROTOCOL');
    if (clarificationCalls[0])
      yield {
        type: 'clarification.completed',
        request: clarificationRequestSchema.parse(JSON.parse(clarificationCalls[0].arguments)),
      };
    if (calls.length) yield { type: 'tool_calls.completed', calls };
    yield {
      type: 'round.completed',
      finishReason,
      usage: {
        promptTokens,
        completionTokens,
        cachedTokens,
        // 供应商消息 framing 不公开；本字段只表示确定性的本地近似，不能代替 Usage。
        estimatedPromptTokens: await this.estimatePromptTokens(
          request.messages as ChatCompletionMessageParam[],
          request.tools as ChatCompletionTool[] | undefined,
        ),
      },
    };
  }

  // DeepSeek Responses API 与 Chat Completions 使用不同的输入 item 和 SSE 事件；
  // 这里将两者归一化为同一个 ModelRoundEvent，Runtime 无需感知供应商线协议。
  private async *streamResponsesRound(
    input: ModelRoundInput,
    configured: NonNullable<ReturnType<typeof getConfiguredModel>>,
  ): AsyncIterable<ModelRoundEvent> {
    const nativeToolSearch = Boolean(configured.supportsNativeToolSearch);
    const tools = this.collectResponseTools(input, { nativeToolSearch });
    const topLevelToolNames = new Set(
      (tools ?? [])
        .map((tool) => tool.name)
        .filter((name): name is string => typeof name === 'string'),
    );
    const responseInput = await this.toResponseInput(input.messages, input.model, {
      replayReasoningWithTools: Boolean(tools?.length),
      nativeToolSearch,
      topLevelToolNames,
    });
    if (tools?.length) {
      try {
        assertResponsesInputToolChain(responseInput);
      } catch (error) {
        if (error instanceof ModelTranscriptIntegrityError) {
          this.logger?.error(
            `Responses 工具链校验失败 | ${error.message} | itemIndex=${error.detail?.itemIndex ?? 'unknown'} | callId=${error.detail?.callId ?? 'unknown'} | input=${summarizeResponsesInputForLog(responseInput)}`,
          );
          throw new ModelProviderResponseError(error.message);
        }
        throw error;
      }
    }
    const request: Record<string, unknown> = {
      model: resolveUpstreamModelId(configured),
      input: responseInput,
      stream: true,
      max_output_tokens: input.maxOutputTokens ?? configured.request.maxTokens,
      // DeepSeek 的 Responses API 默认启用思考模式；off 必须显式映射为 none，
      // 省略 reasoning 字段会回退到供应商默认的 high。max 按官方原样传递。
      ...deepSeekResponseReasoning(input.reasoningEffort),
    };
    if (configured.request.temperature !== undefined) {
      request.temperature = configured.request.temperature;
    }
    if (tools) request.tools = tools;
    // DeepSeek ignores stream_options; the OpenAI SDK accepts the request shape at runtime.
    const stream = (await this.getClient(input.model).responses.create(
      request as never,
      requestSignal(input.signal),
    )) as unknown as AsyncIterable<ResponseStreamEvent>;
    const calls = new Map<number, ModelToolCall>();
    type MessageState = {
      outputIndex: number;
      phase: 'commentary' | 'final_answer' | null;
      emittedText: boolean;
    };
    const messageStates = new Map<string, MessageState>();
    let finishReason: ModelFinishReason | null = null;
    let incompleteReason: string | undefined;
    let promptTokens: number | null = null;
    let completionTokens: number | null = null;
    let cachedTokens: number | null = null;
    for await (const event of stream) {
      const value = event as unknown as Record<string, unknown>;
      if (configured.traceResponsesEvents) this.logResponseEvent(value);
      if (
        value.type === 'response.output_item.added' ||
        value.type === 'response.output_item.done'
      ) {
        const item = value.item as Record<string, unknown> | undefined;
        if (!item) continue;
        if (item.type === 'message') {
          const id = String(item.id ?? '');
          if (!id) continue;
          const state = messageStates.get(id) ?? {
            outputIndex: Number(value.output_index ?? 0),
            phase: null,
            emittedText: false,
          };
          // DeepSeek may advertise final_answer on `added` and correct it to
          // commentary on `done`; the latter is authoritative.
          if (value.type === 'response.output_item.done') {
            state.phase =
              item.phase === 'commentary' || item.phase === 'final_answer'
                ? item.phase
                : state.phase;
            if (
              state.emittedText &&
              (state.phase === 'commentary' || state.phase === 'final_answer')
            ) {
              yield {
                type: 'text.phase.completed',
                blockSequence: state.outputIndex,
                phase: state.phase,
              };
            }
          } else if (state.phase === null) {
            state.phase =
              item.phase === 'commentary' || item.phase === 'final_answer' ? item.phase : null;
          }
          messageStates.set(id, state);
        }
        if (item.type === 'function_call') {
          const index = Number(value.output_index ?? calls.size);
          const current = calls.get(index);
          calls.set(index, {
            id: String(item.call_id ?? item.id ?? current?.id ?? ''),
            name: fromProviderToolName(String(item.name ?? current?.name ?? '')),
            arguments: functionCallArguments(
              value.type === 'response.output_item.done',
              item.arguments,
              current?.arguments,
            ),
            blockSequence: index,
            providerIndex: index,
          });
        }
        if (item.type === 'tool_search_call') {
          const index = Number(value.output_index ?? calls.size);
          const current = calls.get(index);
          calls.set(index, {
            id: String(item.call_id ?? item.id ?? current?.id ?? ''),
            name: AGENT_TOOL_NAMES.toolSearch,
            arguments: toolSearchCallArguments(
              value.type === 'response.output_item.done',
              item.arguments,
              current?.arguments,
            ),
            blockSequence: index,
            providerIndex: index,
          });
        }
        continue;
      }
      if (
        value.type === 'response.reasoning_text.delta' ||
        value.type === 'response.reasoning_summary_text.delta'
      ) {
        if (typeof value.delta === 'string')
          yield {
            type: 'reasoning.delta',
            delta: value.delta,
            blockSequence: Number(value.output_index ?? 0),
          };
        continue;
      }
      if (value.type === 'response.output_text.delta') {
        const itemId = value.item_id ? String(value.item_id) : '';
        const delta = String(value.delta ?? '');
        if (!delta) continue;
        const state = messageStates.get(itemId) ?? {
          outputIndex: Number(value.output_index ?? 0),
          phase: null,
          emittedText: false,
        };
        state.emittedText = true;
        // DeepSeek's `added.phase` is provisional when tools are available: a
        // tool preamble is initially labelled final_answer and corrected on
        // output_item.done. Stream immediately in a neutral pending state.
        const phase = streamingTextPhase(input, state.phase);
        yield {
          type: 'text.delta',
          delta,
          blockSequence: state.outputIndex,
          phase,
        };
        messageStates.set(itemId, state);
        continue;
      }
      if (value.type === 'response.function_call_arguments.delta') {
        const index = Number(value.output_index ?? 0);
        const call = calls.get(index);
        if (call) call.arguments += String(value.delta ?? '');
        continue;
      }
      if (value.type === 'response.completed' || value.type === 'response.incomplete') {
        const response = value.response as Record<string, unknown> | undefined;
        if (value.type === 'response.incomplete') {
          const incompleteDetails = response?.incomplete_details as
            | Record<string, unknown>
            | undefined;
          incompleteReason = String(incompleteDetails?.reason ?? 'unknown');
        }
        finishReason = responsesFinishReason(value.type, incompleteReason);
        const usage = response?.usage as Record<string, unknown> | undefined;
        promptTokens = (usage?.input_tokens as number | undefined) ?? null;
        completionTokens = (usage?.output_tokens as number | undefined) ?? null;
        const inputDetails = usage?.input_tokens_details as Record<string, unknown> | undefined;
        cachedTokens = (inputDetails?.cached_tokens as number | undefined) ?? null;
      }
      if (value.type === 'response.failed') {
        const response = value.response as Record<string, unknown> | undefined;
        throw new ModelProviderResponseError(
          String((response?.error as { message?: string } | undefined)?.message ?? 'RESPONSES_API_FAILED'),
          { responseBody: response?.error ?? response },
        );
      }
    }
    const allCalls = [...calls.values()].filter((call) => call.id && call.name);
    const clarificationCalls = allCalls.filter((call) => call.name === CLARIFICATION_CONTROL_NAME);
    const businessCalls = allCalls.filter((call) => call.name !== CLARIFICATION_CONTROL_NAME);
    if (clarificationCalls.length > 1 || (clarificationCalls.length && businessCalls.length))
      throw new Error('INVALID_CLARIFICATION_PROTOCOL');
    if (clarificationCalls[0])
      yield {
        type: 'clarification.completed',
        request: clarificationRequestSchema.parse(JSON.parse(clarificationCalls[0].arguments)),
      };
    if (businessCalls.length) yield { type: 'tool_calls.completed', calls: businessCalls };
    yield {
      type: 'round.completed',
      finishReason,
      ...(incompleteReason ? { incompleteReason } : {}),
      usage: {
        promptTokens,
        completionTokens,
        cachedTokens,
        estimatedPromptTokens: await this.estimateResponsePromptTokens(responseInput),
      },
    };
  }

  // 执行一次非流式文本生成，供标题和摘要等轻量任务复用。
  async generateText(
    model: string,
    messages: ModelMessage[],
    signal?: AbortSignal,
  ): Promise<string> {
    const result = await this.generateTextWithUsage(model, messages, signal);
    return result.text;
  }

  // 执行一次非流式文本生成，并提取供应商返回的 token 用量。
  override async generateTextWithUsage(
    model: string,
    messages: ModelMessage[],
    signal?: AbortSignal,
  ): Promise<GenerateTextResult> {
    const configured = getConfiguredModel(model);
    const provider = configured?.provider ?? this.profile(model).provider;
    const emptyUsage: ModelTextUsage = {
      promptTokens: null,
      completionTokens: null,
      cachedTokens: null,
    };
    if (configured?.api === 'responses') {
      const request: Record<string, unknown> = {
        model: resolveUpstreamModelId(configured),
        input: await this.toResponseInput(messages, model),
        max_output_tokens: configured.request.maxTokens,
      };
      if (configured.request.temperature !== undefined) {
        request.temperature = configured.request.temperature;
      }
      if (configured.provider === 'deepseek') Object.assign(request, deepSeekResponseReasoning('off'));
      const response = await this.getClient(model).responses.create(
        request as never,
        requestSignal(signal),
      );
      const rawUsage = response.usage as
        | {
            input_tokens?: number;
            output_tokens?: number;
            input_tokens_details?: { cached_tokens?: number };
          }
        | undefined;
      return {
        text: response.output_text,
        provider,
        model,
        usage: rawUsage
          ? {
              promptTokens: rawUsage.input_tokens ?? null,
              completionTokens: rawUsage.output_tokens ?? null,
              cachedTokens: rawUsage.input_tokens_details?.cached_tokens ?? null,
            }
          : emptyUsage,
      };
    }
    const request: Record<string, unknown> = {
      model: configured ? resolveUpstreamModelId(configured) : model,
      messages: await this.toProviderMessages(messages, model),
    };
    if (configured?.request.temperature !== undefined) {
      request.temperature = configured.request.temperature;
    }
    if (configured?.request.maxTokens !== undefined) {
      request.max_tokens = configured.request.maxTokens;
    }
    if (configured?.provider === 'deepseek') Object.assign(request, deepSeekChatThinking('off'));
    const response = await this.getClient(model).chat.completions.create(
      request as unknown as Parameters<OpenAI['chat']['completions']['create']>[0],
      requestSignal(signal),
    );
    if (!('choices' in response)) {
      return { text: '', provider, model, usage: emptyUsage };
    }
    return {
      text: response.choices[0]?.message.content ?? '',
      provider,
      model,
      usage: response.usage ? normalizeProviderUsage(response.usage as ProviderUsage) : emptyUsage,
    };
  }

  private async toResponseInput(
    messages: ModelMessage[],
    model: string,
    options?: {
      replayReasoningWithTools?: boolean;
      nativeToolSearch?: boolean;
      topLevelToolNames?: ReadonlySet<string>;
    },
  ): Promise<Record<string, unknown>[]> {
    const replayReasoningWithTools = options?.replayReasoningWithTools ?? false;
    const nativeToolSearch = options?.nativeToolSearch ?? false;
    const toolSearchCallIds = new Set<string>();
    const loadedToolNames = new Set<string>(options?.topLevelToolNames ?? []);
    const items: Record<string, unknown>[] = [];
    for (const message of messages) {
      if (message.role === 'tool') {
        if (nativeToolSearch && toolSearchCallIds.has(message.toolCallId)) {
          // 跨轮及顶层 tools[] 去重，防止重复工具名触发上游 400 (tool names must be unique)。
          const uniqueTools = extractToolSearchOutputTools(message.content).filter((tool) => {
            const name = typeof tool.name === 'string' ? tool.name : '';
            if (!name || loadedToolNames.has(name)) return false;
            loadedToolNames.add(name);
            return true;
          });
          items.push({
            type: 'tool_search_output',
            call_id: message.toolCallId,
            status: 'completed',
            tools: uniqueTools,
          });
          continue;
        }
        items.push({
          type: 'function_call_output',
          call_id: message.toolCallId,
          output: message.content,
        });
        continue;
      }
      if (message.role === 'assistant') {
        if (shouldReplayAssistantReasoning(replayReasoningWithTools, message))
          items.push({
            type: 'reasoning',
            content: [{ type: 'reasoning_text', text: message.reasoning! }],
          });
        if (message.content || message.toolCalls?.length || message.reasoning) {
          const assistantMessage: Record<string, unknown> = {
            type: 'message',
            role: 'assistant',
            content: message.content ?? '',
          };
          if (message.phase) assistantMessage.phase = message.phase;
          items.push(assistantMessage);
        }
        for (const call of message.toolCalls ?? []) {
          if (nativeToolSearch && call.name === AGENT_TOOL_NAMES.toolSearch) {
            toolSearchCallIds.add(call.id);
            items.push({
              type: 'tool_search_call',
              call_id: call.id,
              execution: 'client',
              arguments: parseJsonObjectOrEmpty(call.arguments),
            });
            continue;
          }
          items.push({
            type: 'function_call',
            call_id: call.id,
            name: toProviderToolName(call.name),
            arguments: call.arguments,
          });
        }
        continue;
      }
      if (typeof message.content === 'string') {
        items.push({ type: 'message', role: message.role, content: message.content });
        continue;
      }
      if (
        message.content.some((block) => block.type === 'image_ref') &&
        !getConfiguredModel(model)?.supportsVision
      )
        throw new Error('MODEL_VISION_UNSUPPORTED');
      const content = await Promise.all(
        message.content.map(async (block): Promise<Record<string, unknown>> => {
          if (block.type === 'text') return { type: 'input_text', text: block.text };
          if (block.type === 'file_ref')
            return {
              type: 'input_text',
              text: fileRefMetadataText(block),
            };
          if (!this.files) throw new Error('FILE_STORAGE_UNAVAILABLE');
          return {
            type: 'input_image',
            image_url: await this.files.readUrlById(block.fileId),
            detail: block.detail ?? 'auto',
          };
        }),
      );
      items.push({ type: 'message', role: 'user', content });
    }
    return items;
  }

  private collectChatTools(input: ModelRoundInput): ChatCompletionTool[] | undefined {
    if (!input.tools && !input.allowClarification) return undefined;
    const tools = [...(this.toProviderTools(input.tools) ?? [])];
    if (input.allowClarification) tools.push(CLARIFICATION_CONTROL_TOOL);
    return tools;
  }

  private collectResponseTools(
    input: ModelRoundInput,
    options?: { nativeToolSearch?: boolean },
  ): Record<string, unknown>[] | undefined {
    if (!input.tools && !input.allowClarification) return undefined;
    const tools = [...(this.toResponseTools(input.tools, options) ?? [])];
    if (input.allowClarification) tools.push(this.toResponseClarificationTool());
    return tools;
  }

  private toResponseTools(
    tools: ModelRoundInput['tools'],
    options?: { nativeToolSearch?: boolean },
  ): Record<string, unknown>[] | undefined {
    const nativeToolSearch = options?.nativeToolSearch ?? false;
    return tools?.map((tool) => {
      if (nativeToolSearch && tool.name === AGENT_TOOL_NAMES.toolSearch) {
        return {
          type: 'tool_search',
          execution: 'client',
          description: tool.description,
          parameters: tool.parameters,
        };
      }
      return {
        type: 'function',
        name: toProviderToolName(tool.name),
        description: tool.description,
        parameters: tool.parameters,
      };
    });
  }

  private toResponseClarificationTool(): Record<string, unknown> {
    return {
      type: 'function',
      name: CLARIFICATION_CONTROL_NAME,
      description: '仅当缺少必须由用户提供且无法安全推断的信息时，请求用户澄清。',
      parameters: {
        type: 'object',
        additionalProperties: false,
        properties: {
          question: { type: 'string' },
          options: { type: 'array', items: { type: 'string' } },
          allowFreeText: { type: 'boolean' },
        },
        required: ['question', 'allowFreeText'],
      },
    };
  }

  private async estimateResponsePromptTokens(input: Record<string, unknown>[]): Promise<number> {
    return this.tokenEstimator.countText(JSON.stringify(input));
  }

  private logResponseEvent(event: Record<string, unknown>): void {
    const item = event.item as Record<string, unknown> | undefined;
    const fields = [
      `类型=${String(event.type ?? 'unknown')}`,
      event.output_index !== undefined ? `输出序号=${String(event.output_index)}` : '',
      item?.type ? `Item=${String(item.type)}` : '',
      item?.id ? `ItemId=${String(item.id)}` : '',
      item && 'phase' in item ? `Phase=${String(item.phase)}` : '',
      event.item_id ? `ItemId=${String(event.item_id)}` : '',
      event.delta !== undefined ? `Delta长度=${String(String(event.delta).length)}` : '',
      `字段=${Object.keys(event).sort().join(',')}`,
    ].filter(Boolean);
    this.logger?.debug(`DeepSeek Responses SSE | ${fields.join(' | ')}`);
  }

  // 将 canonical 消息转换为 OpenAI Chat Completions 消息。
  private async toProviderMessages(
    messages: ModelMessage[],
    model: string,
    options?: { replayReasoningWithTools?: boolean },
  ): Promise<ChatCompletionMessageParam[]> {
    const replayReasoningWithTools = options?.replayReasoningWithTools ?? false;
    // 并行解析消息中的图片引用，同时保持原消息顺序。
    return Promise.all(
      messages.map(async (message): Promise<ChatCompletionMessageParam> => {
        if (message.role === 'tool') {
          return { role: 'tool', content: message.content, tool_call_id: message.toolCallId };
        }
        if (message.role === 'assistant') {
          const assistant: DeepSeekAssistantMessage = {
            role: 'assistant',
            content: message.content ?? '',
            tool_calls: message.toolCalls?.map((call) => ({
              id: call.id,
              type: 'function' as const,
              function: { name: toProviderToolName(call.name), arguments: call.arguments },
            })),
          };
          if (shouldReplayAssistantReasoning(replayReasoningWithTools, message)) {
            assistant.reasoning_content = message.reasoning;
          }
          return assistant;
        }
        if (message.role === 'system') return { role: 'system', content: message.content };
        if (typeof message.content === 'string') return { role: 'user', content: message.content };
        if (
          message.content.some((block) => block.type === 'image_ref') &&
          !getConfiguredModel(model)?.supportsVision
        )
          throw new Error('MODEL_VISION_UNSUPPORTED');
        const content = await Promise.all(
          message.content.map(async (block) => {
            if (block.type === 'text') return { type: 'text' as const, text: block.text };
            // 文件引用只传递元数据；正文必须通过文件工具按需读取。
            if (block.type === 'file_ref')
              return {
                type: 'text' as const,
                text: fileRefMetadataText(block),
              };
            if (!this.files) throw new Error('FILE_STORAGE_UNAVAILABLE');
            const url = await this.files.readUrlById(block.fileId);
            return {
              type: 'image_url' as const,
              image_url: { url, detail: block.detail ?? 'auto' },
            };
          }),
        );
        return { role: 'user', content } as ChatCompletionMessageParam;
      }),
    );
  }

  // 将应用工具声明转换为 OpenAI Function Calling 声明。
  private toProviderTools(tools: ModelRoundInput['tools']): ChatCompletionTool[] | undefined {
    // 将内部工具声明转换为 OpenAI Function Calling 格式。
    return tools?.map((tool) => ({
      type: 'function',
      function: { name: toProviderToolName(tool.name), description: tool.description, parameters: tool.parameters },
    }));
  }

  private async estimatePromptTokens(
    messages: ChatCompletionMessageParam[],
    tools?: ChatCompletionTool[],
  ): Promise<number> {
    // 使用与 Context Engineering 一致的 tokenizer 估算供应商请求大小。
    const tokenizerMessages: DeepSeekMessage[] = messages.map((message) => {
      if (message.role === 'assistant') {
        return {
          role: 'assistant' as const,
          content: stringOrFallback(message.content, null),
          toolCalls: message.tool_calls
            ?.filter(
              (call): call is Extract<typeof call, { type: 'function' }> =>
                call.type === 'function',
            )
            .map((call) => ({
              id: call.id,
              name: fromProviderToolName(call.function.name),
              arguments: call.function.arguments,
              type: call.type,
            })),
        };
      }
      if (message.role === 'tool') {
        return {
          role: 'tool' as const,
          content: stringOrFallback(message.content, ''),
        };
      }
      if (message.role === 'developer') {
        return {
          role: 'system' as const,
          content: stringOrFallback(message.content, ''),
        };
      }
      return {
        role: message.role === 'function' ? ('tool' as const) : message.role,
        content: stringOrFallback(message.content, ''),
      } as DeepSeekMessage;
    });
    if (tools?.length) {
      tokenizerMessages.push({
        role: 'system',
        content: `<tool_definitions>${JSON.stringify(tools)}</tool_definitions>`,
      });
    }
    return this.tokenEstimator.countMessages(tokenizerMessages);
  }

  private resolveApiKey(provider: string | undefined): string {
    if (provider === 'bailian') {
      return (
        this.config.get<string>(ENV_KEYS.bailianApiKey) ??
        this.config.getOrThrow<string>(ENV_KEYS.openAiApiKey)
      );
    }
    return this.config.getOrThrow<string>(ENV_KEYS.openAiApiKey);
  }

  // 延迟创建客户端，保证未配置模型时 API 仍可启动并返回明确错误。
  private getClient(model?: string): OpenAI {
    // 按模型配置懒加载并复用 OpenAI-compatible 客户端。
    const configured = model ? getConfiguredModel(model) : undefined;
    const baseUrl = configured?.baseUrl ?? 'https://api.openai.com/v1';
    const apiKey = this.resolveApiKey(configured?.provider);
    if (!this.client || (this.clientBaseUrl && this.clientBaseUrl !== baseUrl)) {
      this.client = new OpenAI({
        apiKey,
        baseURL: baseUrl,
      });
      this.clientBaseUrl = baseUrl;
    }
    return this.client;
  }
}
