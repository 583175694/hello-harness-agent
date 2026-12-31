import { HistoryRetrieval } from '../projects/history-retrieval';
import { ProjectsRepository } from '../projects/projects.repository';
import {
  BadGatewayException,
  ConflictException,
  Inject,
  Injectable,
  Optional,
  ServiceUnavailableException,
} from '@nestjs/common';
import { createHash } from 'node:crypto';
import { SpanStatusCode, type Span } from '@opentelemetry/api';
import { Logger } from 'nestjs-pino';
import { TracingService } from '../tracing/tracing.service';
import { flattenOpenInferenceMessages } from '../tracing/tracing.sanitize';

import {
  AGENT_ERROR_CODES,
  AGENT_TOOL_NAMES,
  bashInputSchema,
  hashBashApprovalBase,
  pptExportInputSummarySchema,
  renderBashBackgroundResult,
  renderBashResult,
  toBashInputSummary,
  toBashTerminalCommandInput,
  toPptExportInputSummary,
  type BashInput,
  type BashRunResult,
  type BashTerminalCommandInput,
} from '@harness/agent-protocol';
import { BashCommandPolicyService } from '../sandbox/bash-command-policy.service';
import { sandboxLimits } from '../sandbox/sandbox-config';
import { ModelAdapter } from '../model/model-adapter';
import {
  ModelProviderResponseError,
  type ModelFinishReason,
  type ModelMessage,
  type ModelToolCall,
} from '../model/model-adapter';
import type { ToolExecutionContext, ToolExecutionResult } from '../tools/agent-tool.types';
import { ToolInputValidationError, ToolRegistryService } from '../tools/tool-registry.service';
import type { ToolRegistryContext } from '../tools/tool-registry.types';
import {
  describeLogError,
  formatLogDuration,
  formatLogShare,
  shortLogId,
} from '../shared/logging.utils';
import { LatencyTrace } from '../shared/timing';
import type { AgentRuntimeEvent, AgentRuntimeInput } from './agent-runtime.types';
import { DEFAULT_RUNTIME_POLICY } from './runtime-policy';
import {
  isParallelSafeTool,
  isRunDedupEligibleTool,
  runWithConcurrencyLimit,
  TOOL_BATCH_MAX_CONCURRENCY,
} from './tool-batch-scheduler';
import {
  applyToolBatchTurnCount,
  evaluateToolDispatchBudget,
  filterToolDefinitionsForPhase,
  INVESTIGATION_DELIVERY_SYSTEM_NOTICE,
  type ToolPhase,
} from './tool-turn-budget';
import { recoverTruncatedModelRound } from './output-limit-recovery';
import { ContextEngineeringService } from '../context-engineering/context-engineering.service';
import { getConfiguredModel } from '../model/model-catalog';
import { CANVAS_AGENT_INSTRUCTIONS } from '../canvas/canvas-tools.service';
import type {
  CompactionState,
  MemoryContextInput,
} from '../context-engineering/context-engineering.types';
import { type MessageWidget, type PlanSnapshot } from '@harness/agent-protocol';
import type {
  ExtensionRegistry,
  ExtensionRun,
  ExtensionToolBatchItem,
  ToolResultProjection,
} from '@harness/agent-extension';
import { AGENT_EXTENSION_REGISTRY } from '../extensions/extensions.module';
import { PlanHandler } from './plan.handler';
import { builtinToolDefinitions } from '../tools/builtin-tool-definitions';
import { SkillRegistryService } from '../skills/skill-registry.service';
import { MemoryRetrieverService } from '../memory/memory.retriever.service';
import { MemoryConfigService } from '../memory/memory.config';
import { composeMemoryRetrievalQuery, toContextMemorySourceRefs } from '../memory/memory.utils';
import type { MemoryInjectionTrace } from '../memory/memory.types';
import { ToolExposureService } from '../tools/tool-exposure/tool-exposure.service';
import {
  DEFERRED_TOOL_SEARCH_SYSTEM_HINT,
  MCP_ACTIVATED_CAP,
} from '../tools/tool-exposure/tool-exposure.constants';
import { ActivatedToolPool } from '../tools/tool-exposure/activated-tool-pool';
import { ToolExposureAudit } from '../tools/tool-exposure/tool-exposure-audit';
import type { ToolSearchOutput } from '../tools/tool-exposure/tool-search.tool';
import { orderToolCallsForBatch } from './tool-batch-order';
import {
  type PendingToolResult,
  sortPendingToolResultsByCallOrder,
  yieldPendingToolEvents,
} from './pending-tool-result';
import {
  type PreparedToolDispatch,
  isReadyDispatch,
  readyDispatchInput,
} from './tool-dispatch-plan.types';
import { isMcpPublicToolName } from '../mcp/mcp.types';
import type {
  RuntimeLifecycleBoundary,
  RuntimeLifecycleContextMap,
  RuntimeLifecycleToolCall,
  RuntimeToolDispatchItem,
} from './runtime-lifecycle';

/** 单轮记忆检索超过该阈值时输出告警，避免每轮刷屏。 */
const MEMORY_INJECTION_SLOW_LOG_THRESHOLD_MS = 500;

class ToolExecutionTimeoutError extends Error {
  constructor() {
    super('Tool execution timed out');
    this.name = 'ToolExecutionTimeoutError';
  }
}

function abortRunError(): Error {
  const error = new Error('Tool execution cancelled');
  error.name = 'AbortError';
  return error;
}

// 超时后给工具一个很短的收尾窗口，避免“调用方已返回、底层任务仍无限运行”。
// 这个窗口不是新的业务超时；到期后 Runtime 仍会收敛当前 Tool Result。
const TOOL_CANCELLATION_GRACE_MS = 5_000;

export type EvidenceScope =
  'empty' | 'snippets_only' | 'unavailable' | 'partial_excerpts' | 'matched_passages';

function isPlainRecord(value: unknown): value is Record<string, unknown> {
  return typeof value === 'object' && value !== null && !Array.isArray(value);
}

function applyToolProjections(
  ordered: PendingToolResult[],
  projections: ReadonlyArray<ToolResultProjection>,
): void {
  if (!projections.length) return;
  const byCallId = new Map(projections.map((p) => [p.toolCallId, p]));
  for (const item of ordered) {
    if (item.event?.type !== 'tool.completed') continue;
    const projection = byCallId.get(item.event.toolCallId);
    if (!projection) continue;
    if (projection.model) {
      item.candidate.content = projection.model.content;
      if (projection.model.smallerViews) {
        item.candidate.smallerViews = projection.model.smallerViews;
      }
    }
    if (projection.preview) {
      item.event.output = projection.preview.content;
    }
    if (projection.widgets?.length) {
      item.event.widgets = projection.widgets as MessageWidget[];
    }
  }
}

// 为搜索与网页抓取工具派生纯客观的证据完整度枚举，不混入自然语言指令。
export function deriveEvidenceScope(
  resolvedToolName: string,
  output: unknown,
): EvidenceScope | undefined {
  if (resolvedToolName === AGENT_TOOL_NAMES.webSearch) {
    const results = isPlainRecord(output) && Array.isArray(output.results) ? output.results : [];
    return results.length > 0 ? 'snippets_only' : 'empty';
  }
  if (resolvedToolName === AGENT_TOOL_NAMES.webFetch) {
    const results = isPlainRecord(output) && Array.isArray(output.results) ? output.results : [];
    const succeeded = results.filter((item) => isPlainRecord(item) && item.status === 'succeeded');
    if (succeeded.length === 0) return 'unavailable';
    const hasFailed = results.some((item) => isPlainRecord(item) && item.status === 'failed');
    const hasPartialSucceeded = succeeded.some(
      (item) => item.truncated === true || item.passageSelection === 'fallback_excerpt',
    );
    return hasFailed || hasPartialSucceeded ? 'partial_excerpts' : 'matched_passages';
  }
  return undefined;
}

const externalSearchTools = new Set<string>([
  AGENT_TOOL_NAMES.webSearch,
  AGENT_TOOL_NAMES.webFetch,
  AGENT_TOOL_NAMES.imageSearch,
]);

@Injectable()
export class AgentRuntimeService {
  constructor(
    @Inject(ModelAdapter) private readonly model: ModelAdapter,
    @Inject(ToolRegistryService) private readonly tools: ToolRegistryService,
    @Inject(BashCommandPolicyService) private readonly bashPolicy: BashCommandPolicyService,
    @Inject(Logger) private readonly logger: Logger,
    @Inject(ToolExposureService) private readonly toolExposure: ToolExposureService,
    @Optional()
    @Inject(ContextEngineeringService)
    private readonly context?: ContextEngineeringService,
    @Optional() @Inject(SkillRegistryService) private readonly skills?: SkillRegistryService,
    @Optional()
    @Inject(MemoryRetrieverService)
    private readonly memoryRetriever?: MemoryRetrieverService,
    @Optional() @Inject(MemoryConfigService) private readonly memoryConfig?: MemoryConfigService,
    @Optional() @Inject(TracingService) private readonly tracing?: TracingService,
    @Optional()
    @Inject(AGENT_EXTENSION_REGISTRY)
    private readonly extensions?: ExtensionRegistry,
    @Optional() @Inject(ProjectsRepository) private readonly projects?: ProjectsRepository,
    @Optional() @Inject(HistoryRetrieval) private readonly retrieval?: HistoryRetrieval,
  ) {}

  private readonly planHandler = new PlanHandler();

  // 执行受通用调用上限约束的模型-工具循环，并输出供应商无关的 Runtime 事件。
  async *run(input: AgentRuntimeInput): AsyncGenerator<AgentRuntimeEvent> {
    const project = await this.projects?.snapshot(input.userId, input.sessionId, input.runId);
    const history = input.runId
      ? await this.retrieval?.begin(input.userId, input.sessionId, input.runId)
      : undefined;
    if (history && history.policy.projectId !== (project?.projectId ?? null))
      throw new Error('项目已变化，请重新提问。');
    input = { ...input, project, history };
    const configuredModel = getConfiguredModel(input.model);
    const omitActivatedFromDefinitions = Boolean(
      configuredModel?.api === 'responses' && configuredModel.supportsNativeToolSearch,
    );
    const activatedToolPool = new ActivatedToolPool(
      omitActivatedFromDefinitions ? Number.MAX_SAFE_INTEGER : MCP_ACTIVATED_CAP,
    );
    if (omitActivatedFromDefinitions) {
      activatedToolPool.activate(this.extractHistoricalToolSearchLoadedNames(input.messages), 0);
    }
    const deferredSearchIndex = this.toolExposure.createIndex(input.mcpSnapshot);
    const deferredCount = this.toolExposure.deferredCount(input.mcpSnapshot);
    // 观测直通名额利用率与 tool_search 命中率，不改路由。
    const exposureAudit = new ToolExposureAudit(input.mcpSnapshot?.entries ?? []);
    let deferredHintAdded = false;
    let toolRegistryContext: ToolRegistryContext = {
      userId: input.userId,
      mcpSnapshot: input.mcpSnapshot,
      canvasContext: input.canvasContext,
      toolPhase: 'investigation',
      activatedTools: activatedToolPool.asSet(),
      omitActivatedFromDefinitions,
      deferredSearchIndex,
    };
    // Run 级耗时归因：模型/工具/记忆三段相加即为主干，剩余时间属于编译、落库等其它工作。
    const runTrace = new LatencyTrace();
    const runDeadlineSignal = AbortSignal.timeout(DEFAULT_RUNTIME_POLICY.runTimeoutMs);
    const runSignal = input.signal
      ? AbortSignal.any([input.signal, runDeadlineSignal])
      : runDeadlineSignal;
    // System Prompt 与历史消息共同组成第一轮模型上下文，后续轮次只在该数组末尾追加。
    const explicitNames = this.extractSkillNames(input.messages);
    const effectiveSystemPrompt = input.canvasContext
      ? `${input.systemPrompt}\n\n${CANVAS_AGENT_INSTRUCTIONS}`
      : input.systemPrompt;
    const messages: ModelMessage[] = [
      { role: 'system', content: effectiveSystemPrompt },
      ...this.stripSkillCommand(input.messages, explicitNames.length > 0),
    ];
    const registry = this.skills ?? new SkillRegistryService();
    const selectedSkills = explicitNames.length
      ? explicitNames.map((name) => {
          const skill = registry.read(name);
          return { skillId: skill.name, version: skill.version, content: registry.render(skill) };
        })
      : input.skills?.length
        ? input.skills
        : registry.list().map((entry) => ({
            skillId: `catalog:${entry.name}`,
            version: entry.version,
            content: `<skill name="${entry.name}" version="${entry.version}" source="${entry.source}"><description>${entry.description.slice(0, 500)}</description></skill>`,
          }));
    // 分别记录 Tool Turn 分池、工具调用次数（观测）、交付模式、最终正文和已向客户端展示的文本。
    let toolPhase: ToolPhase = 'investigation';
    let investigationToolTurns = 0;
    let deliveryToolTurns = 0;
    let toolCallCount = 0;
    let finalResponseOnly = false;
    let deliveryPhaseNoticeAdded = false;
    let finalInstructionAdded = false;
    let finalContent = '';
    let visibleContent = '';
    let modelRounds = 0;
    // 以 Run 初始输入为基线；用户后续 intervention 会更新最新 user 文本，供工具读取。
    let initialUserTurnMessage = this.extractRecentUserTexts(messages).last;
    const extensionRun = this.extensions?.createRun({
      tools: input.mcpSnapshot?.entries ?? [],
      initialUserMessage: initialUserTurnMessage ?? '',
      ...(input.historicalWidgets?.length ? { historicalWidgets: input.historicalWidgets } : {}),
    });
    const emittedWidgetIds = new Set<string>();
    for (const hint of extensionRun?.getInitialHints?.() ?? []) {
      messages.push({ role: 'system', content: hint });
    }
    let compactionState: CompactionState | undefined;
    // reasoning-only 只允许单向切换一次到无工具、无思考的最终回答恢复阶段。
    let finalizationRecoveryAttempted = false;
    let outputLimitRecoveryCount = 0;
    let deliveryNudgeAdded = false;
    let toolFailureCount = 0;
    let promptTokensTotal = 0;
    let cachedTokensTotal = 0;
    let compactionCount = 0;
    let lastMemoryTrace: MemoryInjectionTrace | undefined;
    let frozenMemoryQuery: string | undefined;
    let frozenMemories: MemoryContextInput[] | undefined;
    const memoryQueryEmbedCache = history?.queryEmbedCache ?? new Map<string, Promise<number[]>>();
    let userMemoryEnabled =
      // Ordinary chats check the personal switch here. Service read and write flags are independent.
      (history && history.policy.mode !== 'ordinary' && !history.policy.allowUserMemory) ||
      (project && !project.useUserMemory)
        ? false
        : this.memoryRetriever?.isUserMemoryEnabled
          ? await this.memoryRetriever.isUserMemoryEnabled(input.userId)
          : true;
    // 同 Run 只读工具幂等去重缓存（含同批 in-flight 复用；仅保留成功结果）。
    const runReadOnlyDedupCache = new Map<string, Promise<ToolExecutionResult<unknown>>>();
    // Runtime 仅保留最新计划，用于事件发布和下一轮只读上下文。
    let currentPlan: PlanSnapshot | undefined;
    // 将运行从可调用工具的调查阶段单向切换到无工具的最终回答阶段。
    const enterFinalAnswer = () => {
      // 同一批 Tool Call 必须先补齐全部 Tool Message，最终回答指令在批次结束后追加。
      if (finalResponseOnly) return;
      finalResponseOnly = true;
      toolPhase = 'final_only';
    };

    const enterDeliveryPhase = () => {
      if (deliveryPhaseNoticeAdded) return;
      deliveryPhaseNoticeAdded = true;
      messages.push({
        role: 'system',
        content: INVESTIGATION_DELIVERY_SYSTEM_NOTICE,
      });
    };

    // 每次外层循环对应一次独立模型请求，也就是一个稳定的 Model Round。
    // 每一轮要么得到最终文本，要么执行工具并把结果追加到下一轮上下文。
    try {
      runtimeLoop: while (modelRounds < DEFAULT_RUNTIME_POLICY.maxModelRounds) {
      this.assertRunActive(input.signal, runDeadlineSignal);
      modelRounds += 1;
      // 安全上限的最后一轮强制收尾：撤掉工具，只允许输出最终回答。
      if (
        !finalResponseOnly &&
        modelRounds === DEFAULT_RUNTIME_POLICY.maxModelRounds &&
        toolCallCount > 0
      ) {
        enterFinalAnswer();
        messages.push({
          role: 'system',
          content:
            '本次任务已接近执行上限。请立即停止调查，仅依据已有材料输出完整最终回答，不得调用工具。',
        });
      }
      await history?.check();
      const beforeModelWait = this.reachLifecycle(input, 'before_model_request', {
        roundSequence: modelRounds,
        finalResponseOnly,
      });
      if (beforeModelWait) await beforeModelWait;
      if (input.onBeforeModelRequest) {
        const result = await input.onBeforeModelRequest(modelRounds, finalResponseOnly);
        if (result.messages.length) messages.push(...result.messages);
        initialUserTurnMessage = this.extractRecentUserTexts(messages).last;
        for (const intervention of result.interventions ?? []) {
          yield {
            type: 'user.intervention',
            ...intervention,
            roundId: crypto.randomUUID(),
            roundSequence: modelRounds,
            blockSequence: 0,
          };
        }
      }
      this.assertRunActive(input.signal, runDeadlineSignal);
      if (
        !finalResponseOnly &&
        !deliveryNudgeAdded &&
        modelRounds === DEFAULT_RUNTIME_POLICY.deliveryNudgeAfterRounds
      ) {
        deliveryNudgeAdded = true;
        messages.push({
          role: 'system',
          content:
            '已进行多轮调查。请停止重复搜索，基于已有材料用精炼 create_report 或较短最终回答完成交付；不要在思考中复述全部原始数据。',
        });
      }
      await history?.search(initialUserTurnMessage ?? '', memoryQueryEmbedCache);
      toolRegistryContext = {
        userId: input.userId,
        mcpSnapshot: input.mcpSnapshot,
        canvasContext: input.canvasContext,
        toolPhase,
        activatedTools: activatedToolPool.asSet(),
        omitActivatedFromDefinitions,
        deferredSearchIndex,
      };
      if (!deferredHintAdded && deferredCount > 0 && toolPhase === 'investigation') {
        deferredHintAdded = true;
        const manifest =
          this.toolExposure.formatCapabilityManifest?.(input.mcpSnapshot) ||
          DEFERRED_TOOL_SEARCH_SYSTEM_HINT;
        messages.push({ role: 'system', content: manifest });
      }
      this.logger.log(
        `模型 Loop 即将开始 | 会话=${shortLogId(input.sessionId)} | Run=${shortLogId(input.runId ?? 'unknown')} | 轮次=${modelRounds} | toolPhase=${toolPhase} | 调查Turn=${investigationToolTurns} | 交付Turn=${deliveryToolTurns} | 阶段=${finalResponseOnly ? 'final_answer' : 'tool_loop'} | 暂停状态=${input.lifecycle?.snapshot().state ?? 'none'}`,
        AgentRuntimeService.name,
      );
      // 最终回答阶段从请求参数层面移除工具，不能只依赖 Prompt 约束模型。
      // 最终回答阶段主动撤掉所有工具，防止模型在收尾时再次发起调用。
      let definitions = finalResponseOnly
        ? undefined
        : filterToolDefinitionsForPhase(
            [
              ...(this.tools.definitions(toolRegistryContext) ?? []),
              ...builtinToolDefinitions(),
              ...(this.toolExposure.shouldInjectToolSearch({ deferredCount, toolPhase })
                ? [this.toolExposure.toolSearchDefinition()]
                : []),
            ].filter(
              (tool) =>
                ((tool.name !== AGENT_TOOL_NAMES.listProjectFiles && tool.name !== AGENT_TOOL_NAMES.stageProjectFiles) || !!project) &&
                (!history?.localLookup || !externalSearchTools.has(tool.name)) &&
                (tool.name !== 'read_retrieved_file' || history?.hasFiles) &&
                ((!project && userMemoryEnabled && !history?.used) || tool.name !== AGENT_TOOL_NAMES.memoryWrite),
            ),
            toolPhase,
          );
      // 每次模型尝试都重新收集文本、工具调用和结束原因，污染重试不得混入上一轮内容。
      let compiled;
      let roundMemories: MemoryContextInput[] | undefined;
      try {
        lastMemoryTrace = undefined;
        roundMemories = undefined;
        if (
          project &&
          userMemoryEnabled &&
          (!(await this.projects?.memoryAllowed(input.userId, project.projectId)) ||
            !(await this.memoryRetriever?.isUserMemoryEnabled(input.userId)))
        ) {
          userMemoryEnabled = false;
          frozenMemoryQuery = undefined;
          frozenMemories = undefined;
        }
        if (
          userMemoryEnabled &&
          this.memoryRetriever &&
          this.memoryConfig?.readEnabled &&
          input.runId
        ) {
          const retriever = this.memoryRetriever;
          const { last, prev } = this.extractRecentUserTexts(messages);
          const query = composeMemoryRetrievalQuery(last, prev);
          // 同一 Run 内用户输入未变化（非 steer 介入）时冻结首轮记忆快照，防止 messages[1] 前缀漂移与重复检索。
          if (frozenMemoryQuery !== undefined && query === frozenMemoryQuery) {
            roundMemories = frozenMemories;
          } else {
            const memoryStartedAt = runTrace.elapsedMs();
            const retrieved = await runTrace.measure('记忆检索', () =>
              retriever.retrieve({
                userId: input.userId,
                sessionId: input.sessionId,
                runId: input.runId ?? '',
                query,
                queryEmbedCache: memoryQueryEmbedCache,
              }),
            );
            frozenMemoryQuery = query;
            if (retrieved) {
              lastMemoryTrace = retrieved.trace;
              const cards = history ? await history.filterMemories(retrieved.cards) : retrieved.cards;
              roundMemories = cards.map((card) => {
                const sourceRefs = toContextMemorySourceRefs(card.sourceRefs);
                return {
                  memoryId: card.memoryId,
                  content: `${card.title}\n${card.summary}`,
                  sourceRefs: sourceRefs.length
                    ? sourceRefs
                    : [{ type: 'session' as const, id: input.sessionId }],
                  priorityHint: Math.round(card.similarity * 100),
                };
              });
              frozenMemories = roundMemories;
            } else {
              frozenMemories = undefined;
            }
            // 记忆检索可能包含一次远程 embedding 调用，属首字前同步阻塞；只对单轮超阈值告警。
            const memoryMs = runTrace.elapsedMs() - memoryStartedAt;
            if (memoryMs >= MEMORY_INJECTION_SLOW_LOG_THRESHOLD_MS) {
              this.logger.warn(
                `记忆检索偏慢 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 耗时=${formatLogDuration(memoryMs)} | 召回=${retrieved?.cards.length ?? 0} 张 | embedding失败=${retrieved?.trace.queryEmbedFailed ? '是' : '否'}`,
                AgentRuntimeService.name,
              );
            }
          }
        }
        // 将文件预算超限转换为前端可识别的稳定错误码。
        await history?.check();
        compiled = this.context
          ? await this.context.compileRound({
              userId: input.userId,
              sessionId: input.sessionId,
              runId: input.runId,
              model: input.model,
              messages,
              tools: definitions,
              signal: runSignal,
              ...(compactionState ? { compactionState } : {}),
              ...(input.mcpSnapshot?.serverInstructions.length || input.canvasContext
                ? {
                    mcpInstructions: [
                      ...(input.mcpSnapshot?.serverInstructions ?? []),
                      ...(input.canvasContext
                        ? [
                            {
                              serverName: 'infinite-canvas',
                              text: CANVAS_AGENT_INSTRUCTIONS,
                              maxInstructionBytes: 16_384,
                            },
                          ]
                        : []),
                    ],
                  }
                : {}),
              skills: selectedSkills,
              project,
              ...(roundMemories?.length ? { memories: roundMemories } : {}),
            })
          : { messages, estimatedInputTokens: 0, promptBudget: null, compactionTriggered: false };
      } catch (error) {
        if (
          error instanceof Error &&
          (error.name === 'ModelTranscriptIntegrityError' ||
            error.message === 'MODEL_TRANSCRIPT_INTEGRITY_ERROR')
        ) {
          this.logger.warn(
            `上下文工具链不完整 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 上游=${describeLogError(error)}`,
            AgentRuntimeService.name,
          );
          throw new ServiceUnavailableException(
            {
              code: AGENT_ERROR_CODES.modelTranscriptIntegrityError,
              detail:
                '对话过长后工具调用记录不完整，无法继续请求模型。请新建会话后重试，或缩短单次任务的调查范围。',
            },
            { cause: error },
          );
        }
        if (
          error instanceof Error &&
          (error.message === 'PROJECT_BUDGET_EXCEEDED' ||
            error.message === 'CONTEXT_BUDGET_EXCEEDED' ||
            error.message === 'FILE_CONTEXT_TOO_LARGE')
        ) {
          const code =
            error.message === 'FILE_CONTEXT_TOO_LARGE'
              ? 'FILE_CONTEXT_TOO_LARGE'
              : AGENT_ERROR_CODES.contextBudgetExceeded;
          this.logger.warn(
            `上下文编译失败 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 错误码=${code}`,
            AgentRuntimeService.name,
          );
          throw new ServiceUnavailableException(
            {
              code,
              detail:
                error.message === 'PROJECT_BUDGET_EXCEEDED'
                  ? '项目指令超出预算，请缩短指令或切换模型。'
                  : error.message === 'FILE_CONTEXT_TOO_LARGE'
                  ? '文件内容与当前历史合计超过模型上下文预算。单个文件过大时请压缩或拆分后重试；若是历史累积导致，请新建会话继续。'
                  : '当前上下文超过模型预算，无法在保留必要内容后继续执行。',
            },
            { cause: error },
          );
        }
        this.logger.warn(
          `上下文编译异常 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 上游=${describeLogError(error)}`,
          AgentRuntimeService.name,
        );
        throw error;
      }
      if (compiled.compactionState) compactionState = compiled.compactionState;
      if (typeof this.context?.applyCollapsedToolPointers === 'function') {
        this.context.applyCollapsedToolPointers(messages, compiled.messages);
      }
      const roundMessages = compiled.messages;
      // References are request-local. Never append them to the transcript or the compaction input.
      const remaining = compiled.promptBudget == null
        ? 1500
        : compiled.promptBudget - compiled.estimatedInputTokens - 64;
      const reference = await history?.block(remaining);
      // block() commits references only after the actual prompt budget is known.
      if (history?.used) {
        definitions = definitions?.filter((tool) => tool.name !== AGENT_TOOL_NAMES.memoryWrite);
      }
      const modelInput = reference
        ? [...roundMessages, { role: 'system' as const, content: reference }]
        : roundMessages;
      // 项目指令及资料正文不复制到每轮调试快照或追踪系统。
      const debugMessages = project
        ? roundMessages.map((m) => {
            if (
              m.role === 'system' &&
              typeof m.content === 'string' &&
              m.content.startsWith('<project_context>')
            ) {
              return { ...m, content: `[project_context v${project.contextVersion}]` };
            }
            return m.role === 'tool' ? { ...m, content: '[项目工具结果已省略]' } : m;
          })
        : roundMessages;
      let textDeltas: string[] = [];
      let reasoningDeltas: string[] = [];
      let calls: ModelToolCall[] = [];
      let clarification: import('@harness/agent-protocol').ClarificationRequest | undefined;
      let finishReason: ModelFinishReason | null = null;
      let incompleteReason: string | undefined;
      // roundId 是稳定关联标识，roundSequence 才承担跨 Round 的排序职责。
      let roundId = crypto.randomUUID();
      let textBlockSequence = 0;
      let textPhase: 'pending' | 'commentary' | 'final_answer' | null | undefined;
      // 普通调查轮只调用一次；最终回答在输出预算截断时允许有限重试。
      const maxAttempts = finalResponseOnly
        ? DEFAULT_RUNTIME_POLICY.outputLimitRecoveryAttempts + 1
        : 1;
      // 内层循环只负责一次模型轮次及输出预算恢复，不执行任何工具。
      for (let attempt = 1; attempt <= maxAttempts; attempt += 1) {
        roundId = crypto.randomUUID();
        const roundTrace = new LatencyTrace();
        // 普通轮和最终回答使用不同超时，但都必须响应用户取消信号。
        const roundSignal = this.roundSignal(
          runSignal,
          finalResponseOnly
            ? DEFAULT_RUNTIME_POLICY.finalAnswerTimeoutMs
            : DEFAULT_RUNTIME_POLICY.modelRoundTimeoutMs,
        );
        textDeltas = [];
        reasoningDeltas = [];
        calls = [];
        textPhase = undefined;
        finishReason = null;
        incompleteReason = undefined;
        let usage = {
          promptTokens: null as number | null,
          completionTokens: null as number | null,
          cachedTokens: null as number | null,
          estimatedPromptTokens: 0,
        };
        this.logger.log(
          `模型轮次开始 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 尝试=${attempt}/${maxAttempts} | 可用工具=${definitions?.length ?? 0} 个 | 仅最终回答=${finalResponseOnly ? '是' : '否'}`,
          AgentRuntimeService.name,
        );
        const attemptVisibleStart = visibleContent.length;
        // 首字时延（TTFT）与首 token 类型决定用户等待感知：先出正文远比先出推理体感更快。
        const firstToken = { kind: 'none' as 'none' | 'reasoning' | 'text' | 'tool_call', atMs: 0 };
        const markFirstToken = (kind: 'reasoning' | 'text' | 'tool_call') => {
          if (firstToken.kind !== 'none') return;
          firstToken.kind = kind;
          firstToken.atMs = roundTrace.elapsedMs();
          runTrace.mark(`首${kind}`, Date.now());
        };
        const llmSpan = this.tracing?.startSpan('llm.round', {
          'openinference.span.kind': 'LLM',
          'session.id': input.sessionId,
          'harness.run_id': input.runId,
          'llm.model_name': input.model,
          'harness.round': modelRounds,
          'harness.attempt': attempt,
          'harness.reasoning_effort': finalResponseOnly ? 'off' : (input.reasoningEffort ?? 'off'),
          'harness.final_response_only': finalResponseOnly,
          'harness.tool_count': definitions?.length ?? 0,
          'harness.exposed_tool_names': definitions?.map((d) => d.name).join(',') || undefined,
          ...(!input.project && !input.history?.used && this.tracing.shouldCaptureContent()
            ? {
                ...flattenOpenInferenceMessages(
                  'llm.input_messages',
                  roundMessages,
                  this.tracing.maxAttrChars(),
                ),
                'input.value': this.tracing.sanitize(roundMessages.at(-1)?.content ?? ''),
              }
            : {}),
        });

        try {
          try {
            // Adapter 持续产出文本和聚合后的工具调用，Runtime 不依赖供应商 chunk 结构。
          await history?.check();
          let lastHistoryCheck = Date.now();
          for await (const event of this.model.streamRound({
            model: input.model,
            messages: modelInput,
            tools: definitions,
            // 最终答案不需要新的思维链：保留输出
            // 为用户可见内容预留预算。历史工具调用推理在协议需要时仍由模型适配器回放。
            reasoningEffort: finalResponseOnly ? 'off' : (input.reasoningEffort ?? 'off'),
            maxOutputTokens: finalResponseOnly
              ? DEFAULT_RUNTIME_POLICY.finalAnswerMaxOutputTokens
              : DEFAULT_RUNTIME_POLICY.toolRoundMaxOutputTokens,
            signal: roundSignal,
            allowClarification: !finalResponseOnly,
          })) {
            if (history?.used && Date.now() - lastHistoryCheck > 1000) {
              await history.check();
              lastHistoryCheck = Date.now();
            }
            // 普通 Tool Round 的 Content 首字立即交付，不为排序牺牲首字速度；
            // Round 完成且存在 Tool Call 时，它自然被解释为工具前言而非最终正文。
            if (event.type === 'reasoning.delta') {
              markFirstToken('reasoning');
              reasoningDeltas.push(event.delta);
              yield {
                type: 'reasoning.delta',
                delta: event.delta,
                roundId,
                roundSequence: modelRounds,
                blockSequence: event.blockSequence,
              };
            } else if (event.type === 'text.delta') {
              markFirstToken('text');
              textDeltas.push(event.delta);
              textBlockSequence = event.blockSequence;
              // A tools-enabled round may still turn out to be a preamble, including
              // providers that stream no phase at all. Only commit once it is known.
              const phase =
                extensionRun?.deferUnphasedTextDuringToolRounds && event.phase !== 'commentary'
                  ? finalResponseOnly
                    ? 'final_answer'
                    : 'pending'
                  : event.phase;
              if (phase !== undefined) textPhase = phase;
              visibleContent += event.delta;
              yield {
                type: 'text.delta',
                delta: event.delta,
                roundId,
                roundSequence: modelRounds,
                blockSequence: event.blockSequence,
                ...(phase !== undefined ? { phase } : {}),
              };
            } else if (event.type === 'text.phase.completed') {
              textBlockSequence = event.blockSequence;
              textPhase = event.phase;
              yield {
                type: 'text.phase.completed',
                roundId,
                roundSequence: modelRounds,
                blockSequence: event.blockSequence,
                phase: event.phase,
              };
            } else if (event.type === 'tool_calls.completed') {
              // Adapter 已聚合供应商的分片参数，Runtime 只消费完整 Tool Call。
              markFirstToken('tool_call');
              calls = event.calls;
            } else if (event.type === 'clarification.completed') {
              clarification = event.request;
            } else {
              // 结束原因用于区分正常完成、长度截断和其他供应商终态。
              finishReason = event.finishReason;
              incompleteReason = event.incompleteReason;
              usage = event.usage ?? usage;
            }
          }
        } catch (error) {
          if (textDeltas.length) {
            visibleContent = visibleContent.slice(0, attemptVisibleStart);
            yield {
              type: 'text.discarded',
              roundId,
              roundSequence: modelRounds,
              blockSequence: textBlockSequence,
            };
          }
          // 用户主动取消必须原样向上传播，不能包装成供应商故障。
          if (input.signal?.aborted) {
            this.logger.warn(
              `模型轮次已取消 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds}`,
              AgentRuntimeService.name,
            );
            throw error;
          }
          if (runDeadlineSignal.aborted)
            throw new ServiceUnavailableException({
              code: AGENT_ERROR_CODES.runDeadlineExceeded,
              detail: '本次任务已达到总执行时间上限。',
            });
          if (roundSignal.aborted)
            throw new ServiceUnavailableException({
              code: AGENT_ERROR_CODES.modelRoundTimeout,
              detail: '模型本轮响应超时，本次回答未完成。',
            });
          if (error instanceof ConflictException) throw error;
          if (error instanceof ModelProviderResponseError) {
            this.logger.warn(
              `模型供应商失败 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 原因=${describeLogError(error)} | 耗时=${formatLogDuration(roundTrace.elapsedMs())}`,
              AgentRuntimeService.name,
            );
            throw new BadGatewayException(
              {
                code: AGENT_ERROR_CODES.modelRequestFailed,
                detail: '模型供应商返回失败，本次回答未完成。',
              },
              { cause: error },
            );
          }
          // 已排除取消和确定性超时后，其余流异常按不可恢复的传输中断处理。
          this.logger.warn(
            `模型请求失败 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 原因=${describeLogError(error)} | 耗时=${formatLogDuration(roundTrace.elapsedMs())}`,
            AgentRuntimeService.name,
          );
          throw new BadGatewayException(
            {
              code: AGENT_ERROR_CODES.modelStreamInterrupted,
              detail: '模型响应流意外中断，本次回答未完成。',
            },
            { cause: error },
          );
        }

        const roundContent = textDeltas.join('');
        if (roundContent && textPhase === 'pending') {
          textPhase = calls.length ? 'commentary' : 'final_answer';
          yield {
            type: 'text.phase.completed',
            roundId,
            roundSequence: modelRounds,
            blockSequence: textBlockSequence,
            phase: textPhase,
          };
        }
        const roundDurationMs = roundTrace.elapsedMs();
        const cacheHitPct =
          usage.promptTokens && usage.promptTokens > 0 && usage.cachedTokens !== null
            ? Math.round((usage.cachedTokens / usage.promptTokens) * 1000) / 10
            : undefined;
        const decodeMs =
          firstToken.kind !== 'none' ? Math.max(0, roundDurationMs - firstToken.atMs) : undefined;
        const tokensPerSec =
          decodeMs && decodeMs > 0 && usage.completionTokens && usage.completionTokens > 0
            ? Math.round((usage.completionTokens / (decodeMs / 1000)) * 10) / 10
            : undefined;
        const contextUtilizationPct =
          compiled.promptBudget !== null && compiled.promptBudget > 0
            ? Math.round((compiled.estimatedInputTokens / compiled.promptBudget) * 1000) / 10
            : undefined;
        const roundResponse: ModelMessage = {
          role: 'assistant',
          content: roundContent || null,
          ...(textPhase === 'commentary' || textPhase === 'final_answer'
            ? { phase: textPhase }
            : {}),
          ...(reasoningDeltas.length ? { reasoning: reasoningDeltas.join('') } : {}),
          ...(calls.length ? { toolCalls: structuredClone(calls) } : {}),
        };
        this.tracing?.setAttributes(llmSpan, {
          'harness.ttft_ms': firstToken.kind === 'none' ? undefined : firstToken.atMs,
          'harness.decode_ms': decodeMs,
          'harness.tokens_per_sec': tokensPerSec,
          'harness.first_token_kind': firstToken.kind,
          'harness.finish_reason': finishReason ?? undefined,
          'llm.token_count.prompt': usage.promptTokens ?? undefined,
          'llm.token_count.completion': usage.completionTokens ?? undefined,
          'llm.token_count.total':
            usage.promptTokens !== null && usage.completionTokens !== null
              ? usage.promptTokens + usage.completionTokens
              : undefined,
          'llm.token_count.prompt_details.cache_read': usage.cachedTokens ?? undefined,
          'harness.cache_hit_pct': cacheHitPct,
          'harness.estimated_input_tokens': compiled.estimatedInputTokens,
          'harness.prompt_budget': compiled.promptBudget ?? undefined,
          'harness.context_utilization_pct': contextUtilizationPct,
          'harness.compaction_triggered': compiled.compactionTriggered,
          'harness.reasoning_chars': reasoningDeltas.join('').length,
          'harness.tool_call_count': calls.length,
          ...(!input.project && !input.history?.used && this.tracing.shouldCaptureContent()
            ? {
                'output.value': this.tracing.sanitize(roundContent || roundResponse),
                ...flattenOpenInferenceMessages(
                  'llm.output_messages',
                  [roundResponse],
                  this.tracing.maxAttrChars(),
                ),
              }
            : {}),
        });
        yield {
          type: 'model.round.completed',
          observation: {
            roundSequence: modelRounds,
            attempt,
            ...usage,
            durationMs: roundDurationMs,
            ...(firstToken.kind !== 'none'
              ? { firstTokenAtMs: firstToken.atMs, firstTokenKind: firstToken.kind }
              : {}),
            finishReason,
            ...(incompleteReason ? { incompleteReason } : {}),
          },
          context: {
            version: 1,
            roundSequence: modelRounds,
            attempt,
            estimatedInputTokens: compiled.estimatedInputTokens,
            promptBudget: compiled.promptBudget,
            compactionTriggered: compiled.compactionTriggered,
            finalResponseOnly,
            messages: structuredClone(debugMessages),
            response: structuredClone(roundResponse),
            tools: structuredClone(definitions ?? []),
            ...(input.mcpSnapshot
              ? (() => {
                  const exposure = this.toolExposure.exposureMetrics({
                    snapshot: input.mcpSnapshot,
                    activatedTools: activatedToolPool.asSet(),
                    exposedDefinitions: definitions,
                  });
                  return {
                    mcp: {
                      catalogGeneration: input.mcpSnapshot.catalogGeneration,
                      toolCount: input.mcpSnapshot.entries.length,
                      latchedToolCount: exposure.latchedToolCount,
                      exposedToolCount: exposure.exposedToolCount,
                      deferredCount: exposure.deferredCount,
                      activatedCount: exposure.activatedCount,
                    },
                  };
                })()
              : {}),
            ...(lastMemoryTrace
              ? {
                  memoryInjection: {
                    includedMemoryIds: lastMemoryTrace.includedMemoryIds,
                    ...(lastMemoryTrace.includedSimilarities
                      ? { includedSimilarities: lastMemoryTrace.includedSimilarities }
                      : {}),
                    omitted: lastMemoryTrace.omitted,
                    tokenEstimate: lastMemoryTrace.tokenEstimate,
                    ...(lastMemoryTrace.queryEmbedFailed ? { queryEmbedFailed: true } : {}),
                  },
                }
              : {}),
          },
        };
        const blockOrder = [
          ...(textDeltas.length > 0 ? [`text:${textBlockSequence}`] : []),
          ...calls.map(
            (call, callIndex) =>
              `tool:${call.blockSequence ?? callIndex}:${shortLogId(call.id || `missing-${callIndex}`)}`,
          ),
        ].join(',');
        // 供应商未返回单段耗时时，用首 token 类型还原等待结构。
        const firstTokenLabel =
          firstToken.kind === 'none'
            ? 'unknown'
            : `${firstToken.kind}@${formatLogDuration(firstToken.atMs)}`;
        const cacheHitRate =
          usage.promptTokens && usage.cachedTokens !== null
            ? `${Math.round((usage.cachedTokens / usage.promptTokens) * 100)}%`
            : 'unknown';
        runTrace.add('模型', roundDurationMs);
        promptTokensTotal += usage.promptTokens ?? 0;
        cachedTokensTotal += usage.cachedTokens ?? 0;
        if (compiled.compactionTriggered) compactionCount += 1;
        this.logger.log(
          `模型轮次完成 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 尝试=${attempt}/${maxAttempts} | 原因=${finishReason ?? 'unknown'} | reasoning=${finalResponseOnly ? 'off' : (input.reasoningEffort ?? 'off')} | promptTokens=${usage.promptTokens ?? 'unknown'} | completionTokens=${usage.completionTokens ?? 'unknown'} | estimatedPromptTokens=${usage.estimatedPromptTokens} | cachedTokens=${usage.cachedTokens ?? 'unknown'} | 缓存命中=${cacheHitRate} | 首token=${firstTokenLabel} | 文本=${roundContent.length} 字 | reasoning文本=${reasoningDeltas.join('').length} 字 | 工具调用=${calls.length} 个 | Block顺序=${blockOrder || '空'} | 耗时=${formatLogDuration(roundDurationMs)}`,
          AgentRuntimeService.name,
        );

        const truncated =
          finishReason === 'max_output_tokens' || incompleteReason === 'max_output_tokens';
        if (incompleteReason && incompleteReason !== 'max_output_tokens') {
          throw new ServiceUnavailableException({
            code: AGENT_ERROR_CODES.modelStreamInterrupted,
            detail: '模型响应未完整结束，本次回答未完成。',
          });
        }
        if (truncated) {
          const recovery = recoverTruncatedModelRound({
            calls,
            hasText: Boolean(textDeltas.join('').trim()),
            finalResponseOnly,
          });
          if (recovery.kind === 'proceed') {
            calls = recovery.calls;
            this.logger.warn(
              `输出预算截断已恢复 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 修复参数=${recovery.anySalvaged ? '是' : '否'} | 工具调用=${calls.length} 个`,
              AgentRuntimeService.name,
            );
          } else if (
            outputLimitRecoveryCount < DEFAULT_RUNTIME_POLICY.outputLimitRecoveryAttempts
          ) {
            outputLimitRecoveryCount += 1;
            this.logger.warn(
              `输出预算截断，缩短后重试 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 阶段=${finalResponseOnly ? 'final_answer' : 'tool_loop'}`,
              AgentRuntimeService.name,
            );
            if (textDeltas.length) {
              visibleContent = visibleContent.slice(0, attemptVisibleStart);
              yield {
                type: 'text.discarded',
                roundId,
                roundSequence: modelRounds,
                blockSequence: textBlockSequence,
              };
            }
            messages.push({ role: 'system', content: recovery.hint });
            if (finalResponseOnly) continue;
            continue runtimeLoop;
          } else {
            if (finalResponseOnly && textDeltas.length) {
              visibleContent = visibleContent.slice(0, attemptVisibleStart);
              yield {
                type: 'text.discarded',
                roundId,
                roundSequence: modelRounds,
                blockSequence: textBlockSequence,
              };
            }
            throw new ServiceUnavailableException({
              code: AGENT_ERROR_CODES.modelOutputLimit,
              detail: '模型输出预算已耗尽，本次回答未保存。',
            });
          }
        }
        // 无文本、无 reasoning 且无工具调用表示供应商没有产生任何可消费结果。
        if (
          finalResponseOnly &&
          !roundContent.trim() &&
          calls.length === 0 &&
          !reasoningDeltas.length
        ) {
          throw new ServiceUnavailableException({
            code: AGENT_ERROR_CODES.modelEmptyResponse,
            detail: '模型没有返回可显示的文本，请稍后重试。',
          });
        }
        // 当前尝试已经成功完成，退出重试循环并进入本轮结果处理。
        break;
        } catch (spanError) {
          llmSpan?.recordException(
            spanError instanceof Error ? spanError : new Error(String(spanError)),
          );
          llmSpan?.setStatus({
            code: SpanStatusCode.ERROR,
            message: spanError instanceof Error ? spanError.message : String(spanError),
          });
          throw spanError;
        } finally {
          llmSpan?.end();
        }
      }

      // 某些兼容供应商可能缺失 Tool Call ID，为每个调用补齐稳定关联标识。
      const normalizedCalls: RuntimeLifecycleToolCall[] = calls.map((call, callIndex) => ({
        ...call,
        id: call.id || crypto.randomUUID(),
        blockSequence:
          call.blockSequence ??
          (textDeltas.length > 0 ? textBlockSequence + callIndex + 1 : callIndex),
        providerIndex: call.providerIndex ?? callIndex,
      }));
      const classifiedWait = this.reachLifecycle(input, 'model_round_classified', {
        roundId,
        roundSequence: modelRounds,
        finishReason,
        outcome: normalizedCalls.length ? 'tool_calls' : 'final_answer',
        toolCalls: normalizedCalls,
        ...(clarification ? { clarification } : {}),
      });
      if (classifiedWait) await classifiedWait;
      this.assertRunActive(input.signal, runDeadlineSignal);

      if (clarification) {
        if (normalizedCalls.length || finalResponseOnly)
          throw new ServiceUnavailableException({
            code: 'INVALID_CLARIFICATION',
            detail: '澄清请求不能与工具调用或最终回答混合。',
          });
        if (!input.lifecycle)
          throw new ServiceUnavailableException({
            code: 'HITL_RUNTIME_REQUIRED',
            detail: '澄清请求缺少 Runtime 控制器。',
          });
        const clarificationWait = input.lifecycle.createClarification({
          roundId,
          roundSequence: modelRounds,
          finishReason,
          outcome: 'final_answer',
          toolCalls: normalizedCalls,
          clarification,
        });
        const interruptId = input.lifecycle.interrupt()?.interruptId;
        if (!interruptId) throw new Error('CLARIFICATION_INTERRUPT_MISSING');
        messages.push({
          role: 'assistant',
          content: this.clarificationRequestContent(clarification),
        });
        yield {
          type: 'transcript.fact',
          fact: {
            kind: 'clarification_request',
            interruptId,
            roundId,
            roundSequence: modelRounds,
            request: clarification,
          },
        };
        yield {
          type: 'clarification.requested',
          request: clarification,
          roundId,
          roundSequence: modelRounds,
        };
        const result = await clarificationWait;
        if (result.kind !== 'clarification') throw new Error('INVALID_CLARIFICATION_RESPONSE');
        messages.push({ role: 'user', content: result.answer });
        yield {
          type: 'transcript.fact',
          fact: {
            kind: 'clarification_response',
            interruptId,
            roundId,
            roundSequence: modelRounds,
            answer: result.answer,
          },
        };
        continue;
      }

      // Round outcome 只在完整消费供应商流后确认：无 Tool Call 才是最终正文。
      // 没有工具调用表示模型已经产出最终文本；计划状态不参与此判断。
      if (!normalizedCalls.length) {
        const roundContent = textDeltas.join('');
        if (!roundContent.trim() && !finalResponseOnly && !finalizationRecoveryAttempted) {
          finalizationRecoveryAttempted = true;
          enterFinalAnswer();
          messages.push({
            role: 'system',
            content:
              '上一轮没有生成用户可见正文。请停止继续分析，仅依据已有材料直接输出完整最终答案，不得调用工具或输出控制标记。',
          });
          continue runtimeLoop;
        }
        if (!roundContent.trim() && reasoningDeltas.length) {
          throw new ServiceUnavailableException({
            code: AGENT_ERROR_CODES.modelReasoningOnly,
            detail: '模型完成了推理，但没有生成可显示的最终答案。',
          });
        }
        // 普通调查轮同样不能把纯空白结果当作成功交付。
        if (!roundContent.trim()) {
          throw new ServiceUnavailableException({
            code: AGENT_ERROR_CODES.modelEmptyResponse,
            detail: '模型没有返回可显示的文本，请稍后重试。',
          });
        }
        const finalAnswerWait = this.reachLifecycle(input, 'final_answer', {
          roundId,
          roundSequence: modelRounds,
          finishReason,
        });
        if (finalAnswerWait) await finalAnswerWait;
        finalContent = visibleContent;
        const finalMessage: ModelMessage = {
          role: 'assistant',
          content: roundContent,
          ...(textPhase === 'commentary' || textPhase === 'final_answer'
            ? { phase: textPhase }
            : {}),
          ...(reasoningDeltas.length ? { reasoning: reasoningDeltas.join('') } : {}),
        };
        messages.push(finalMessage);
        yield { type: 'transcript.item', message: finalMessage };
        break;
      }
      // 正常情况下最终回答阶段不会收到 Tool Call；该分支是最后一道防御性保护。
      if (finalResponseOnly) {
        throw new ServiceUnavailableException({
          code: AGENT_ERROR_CODES.toolCallLimitExceeded,
          detail: '工具调用已达到本轮上限，模型仍未生成最终回答。',
        });
      }

      // 先追加包含完整 Tool Calls 的 assistant message，后续必须为每个调用补齐 tool message。
      const assistantToolCallMessage: ModelMessage = {
        role: 'assistant',
        content: textDeltas.join('') || null,
        ...(textPhase === 'commentary' || textPhase === 'final_answer' ? { phase: textPhase } : {}),
        ...(reasoningDeltas.length ? { reasoning: reasoningDeltas.join('') } : {}),
        toolCalls: normalizedCalls,
      };
      messages.push(assistantToolCallMessage);
      yield { type: 'transcript.item', message: assistantToolCallMessage };

      // 同一 Round 可能包含多个 Tool Call。执行顺序可调整（如 tool_search 优先），
      // 但 tool message 与 SSE 均按模型声明顺序提交；批次结束后统一 CE 裁剪。
      const pendingToolResults: PendingToolResult[] = [];
      let dispatchPlan: PreparedToolDispatch[] = [];

      const orderedCalls = orderToolCallsForBatch(normalizedCalls);

      // Dispatch Plan 在任何工具开始前一次性完成，供生命周期策略安全审查。
      for (const call of orderedCalls) {
        toolRegistryContext = {
          userId: input.userId,
          mcpSnapshot: input.mcpSnapshot,
          canvasContext: input.canvasContext,
          toolPhase,
          activatedTools: activatedToolPool.asSet(),
          omitActivatedFromDefinitions,
          deferredSearchIndex,
        };
        const budgetDecision = evaluateToolDispatchBudget({
          toolName: call.name,
          phase: toolPhase,
          deliveryToolTurns,
          maxDeliveryToolTurns: DEFAULT_RUNTIME_POLICY.maxDeliveryToolTurns,
        });
        if (budgetDecision.action === 'reject') {
          dispatchPlan.push({
            status: 'rejected',
            call,
            error: {
              code: budgetDecision.code,
              detail: budgetDecision.detail,
              retryable: false,
            },
            enterFinalAnswer: budgetDecision.enterFinalAnswer,
          });
          this.logger.warn(
            `工具调用被 Tool Turn 策略拒绝 | 会话=${shortLogId(input.sessionId)} | toolPhase=${toolPhase} | 工具=${call.name} | 错误码=${budgetDecision.code}`,
            AgentRuntimeService.name,
          );
          continue;
        }
        if (
          call.name !== AGENT_TOOL_NAMES.updatePlan &&
          call.name !== AGENT_TOOL_NAMES.toolSearch
        ) {
          toolCallCount += 1;
        }

        let toolInput: unknown;
        try {
          // update_plan 使用独立 Handler；其他调用必须经过 Business Tool Schema。
          if (call.name === AGENT_TOOL_NAMES.updatePlan) {
            const result = this.planHandler.handle(call.arguments);
            if (!result.ok) throw new Error(result.code);
            this.logger.log(
              `计划校验成功 | 调用=${shortLogId(call.id)} | 步骤=${result.snapshot.plan.length}`,
              AgentRuntimeService.name,
            );
            toolInput = result.snapshot;
          } else if (call.name !== AGENT_TOOL_NAMES.toolSearch && isMcpPublicToolName(call.name)) {
            dispatchPlan.push({
              status: 'ready',
              call,
              enterFinalAnswer: false,
              mcpArgumentsPending: true,
            });
            continue;
          } else toolInput = this.tools.parseInput(call.name, call.arguments, toolRegistryContext);
        } catch (error) {
          const code = this.toolValidationCode(error);
          const detail =
            error instanceof ToolInputValidationError
              ? error.detail
              : '工具参数无法通过 Schema 校验。';
          dispatchPlan.push({
            status: 'rejected',
            call,
            error: {
              code,
              detail,
              retryable: code === AGENT_ERROR_CODES.mcpToolNotActivated,
            },
            enterFinalAnswer: false,
          });
          this.logger.warn(
            `工具参数无效 | 会话=${shortLogId(input.sessionId)} | 调用=${shortLogId(call.id)} | 工具=${call.name} | 错误码=${code} | 原因=${detail}`,
            AgentRuntimeService.name,
          );
          continue;
        }

        dispatchPlan.push({
          status: 'ready',
          call,
          input: toolInput,
          enterFinalAnswer: false,
        });
      }

      const dispatchReadyWait = this.reachLifecycle(input, 'tool_dispatch_ready', {
        roundId,
        roundSequence: modelRounds,
        dispatchPlan: dispatchPlan.map<RuntimeToolDispatchItem>((item) =>
          item.status === 'ready'
            ? {
                status: 'ready',
                call: item.call,
                input: readyDispatchInput(item) ?? { __pendingMcpParse: true },
              }
            : { status: 'rejected', call: item.call, error: item.error },
        ),
      });
      if (dispatchReadyWait) await dispatchReadyWait;
      this.assertRunActive(input.signal, runDeadlineSignal);

      const preExecutedToolSearchCallIds = new Set<string>();
      const emitPendingToolEventsInCallOrder = function* (
        items: PendingToolResult[],
      ): Generator<AgentRuntimeEvent, void, unknown> {
        const ordered = [...items];
        sortPendingToolResultsByCallOrder(ordered, normalizedCalls);
        if (extensionRun?.projectResults) {
          const batchItems: ExtensionToolBatchItem[] = ordered.flatMap((item) =>
            item.event?.type === 'tool.completed'
              ? [
                  {
                    toolCallId: item.event.toolCallId,
                    toolName: item.event.toolName,
                    input: item.event.input,
                    output: item.event.output,
                  },
                ]
              : [],
          );
          if (batchItems.length > 0) {
            const projections = extensionRun.projectResults(batchItems, {
              latestUserMessage: initialUserTurnMessage ?? '',
            });
            applyToolProjections(ordered, projections);
          }
        }
        for (const item of ordered) {
          if (item.event?.type === 'tool.completed' && item.event.widgets?.length) {
            for (const w of item.event.widgets) emittedWidgetIds.add(w.id);
          }
          yield* yieldPendingToolEvents(item);
        }
      };
      const runtimeContext = this.context;
      const flushToolEventsAndAbortIfCancelled = async function* (
        items: PendingToolResult[],
      ): AsyncGenerator<AgentRuntimeEvent, void, unknown> {
        if (!input.signal?.aborted) return;
        yield* emitPendingToolEventsInCallOrder(items);
        const completedItems = items.filter((item) => item.summary.status !== 'cancelled');
        if (completedItems.length > 0) {
          const completedCopy = [...completedItems];
          sortPendingToolResultsByCallOrder(completedCopy, normalizedCalls);
          const toolResultBudgetMessages =
            roundMessages === messages
              ? messages
              : [...roundMessages, structuredClone(assistantToolCallMessage)];
          let trimmedCompleted: Array<{ toolCallId: string; content: string }>;
          if (runtimeContext) {
            try {
              trimmedCompleted = await runtimeContext.trimToolResults(
                toolResultBudgetMessages,
                definitions,
                completedCopy.map(({ candidate }) => candidate),
                input.model,
                input.sessionId,
              );
            } catch {
              trimmedCompleted = completedCopy.map(({ candidate }) => candidate);
            }
          } else {
            trimmedCompleted = completedCopy.map(({ candidate }) => candidate);
          }
          for (const [index, trimmed] of trimmedCompleted.entries()) {
            const pending = completedCopy[index]!;
            yield {
              type: 'transcript.item',
              message: {
                role: 'tool',
                toolCallId: trimmed.toolCallId,
                content: trimmed.content,
                ...(pending.controlOutcome ? { controlOutcome: pending.controlOutcome } : {}),
              },
            };
          }
        }
        throw input.signal.reason ?? abortRunError();
      };
      const syncToolRegistryContext = () => {
        toolRegistryContext = {
          userId: input.userId,
          mcpSnapshot: input.mcpSnapshot,
          canvasContext: input.canvasContext,
          toolPhase,
          activatedTools: activatedToolPool.asSet(),
          omitActivatedFromDefinitions,
          deferredSearchIndex,
        };
      };
      let batchWallMs = 0;
      const toolSearchStartedAt = Date.now();
      for (const dispatch of dispatchPlan) {
        if (!isReadyDispatch(dispatch) || dispatch.call.name !== AGENT_TOOL_NAMES.toolSearch) {
          continue;
        }
        syncToolRegistryContext();
        const searchInput = readyDispatchInput(dispatch);
        if (searchInput === undefined) continue;
        const pending = await this.runReadyToolCall({
          input,
          call: dispatch.call,
          toolInput: searchInput,
          latestUserMessage: initialUserTurnMessage,
          roundId,
          modelRounds,
          runSignal,
          runDeadlineSignal,
          toolRegistryContext,
          enterFinalAnswer: dispatch.enterFinalAnswer,
          activatedToolPool,
          exposureAudit,
          runReadOnlyDedupCache,
      extensionRun,
        });
        pendingToolResults.push(pending);
        preExecutedToolSearchCallIds.add(dispatch.call.id);
        yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
      }
      if (preExecutedToolSearchCallIds.size > 0) {
        batchWallMs += Date.now() - toolSearchStartedAt;
      }
      syncToolRegistryContext();
      dispatchPlan = dispatchPlan.map((item) =>
        this.resolveDeferredMcpDispatch(item, toolRegistryContext),
      );

      const bashInstallApproval = new Set<string>();
      const approvalItems = dispatchPlan
        .filter(isReadyDispatch)
        .filter((item) => item.call.name !== AGENT_TOOL_NAMES.updatePlan)
        .flatMap((item) => {
          const toolInput = readyDispatchInput(item);
          if (toolInput === undefined) return [];
          const resolved = this.tools.resolveName(item.call.name);
          if (resolved === AGENT_TOOL_NAMES.bash) {
            const bashInput = toolInput as BashInput;
            const policyClass = this.bashPolicy.classify(bashInput);
            if (policyClass !== 'install') return [];
            bashInstallApproval.add(item.call.id);
            const base = hashBashApprovalBase(bashInput);
            return [
              {
                itemId: `${roundId}:${item.call.id}:${policyClass}`,
                toolCallId: item.call.id,
                toolName: item.call.name,
                input: toBashInputSummary(bashInput, policyClass),
                argumentsHash: createHash('sha256').update(`${base}:${policyClass}`).digest('hex'),
              },
            ];
          }
          if (this.approvalPolicy(item.call.name, toolRegistryContext) !== 'require_approval')
            return [];
          return [
            {
              itemId: `${roundId}:${item.call.id}`,
              toolCallId: item.call.id,
              toolName: item.call.name,
              input: toolInput,
              argumentsHash: this.hashCanonical(item.call.name, toolInput),
            },
          ];
        });
      let approvalDecisions = new Map<string, 'approve' | 'reject'>();
      if (approvalItems.length) {
        if (!input.lifecycle)
          throw new ServiceUnavailableException({
            code: 'HITL_RUNTIME_REQUIRED',
            detail: '工具审批缺少 Runtime 控制器。',
          });
        const approvalResult = await input.lifecycle.createToolApproval({
          roundId,
          roundSequence: modelRounds,
          items: approvalItems,
        });
        if (approvalResult.kind !== 'tool_approval')
          throw new Error('INVALID_TOOL_APPROVAL_RESPONSE');
        approvalDecisions = new Map(
          approvalResult.decisions.map((decision) => [decision.toolCallId, decision.decision]),
        );
      }

      const dispatchStartedAt = Date.now();
      let parallelDispatchedCount = 0;
      type ParallelWorkItem = {
        call: RuntimeLifecycleToolCall;
        toolInput: unknown;
        enterFinalAnswer: boolean;
      };
      let parallelBuffer: ParallelWorkItem[] = [];
      const flushParallelBuffer = async () => {
        if (!parallelBuffer.length) return;
        const chunk = parallelBuffer;
        parallelBuffer = [];
        syncToolRegistryContext();
        const snapshotContext = toolRegistryContext;
        if (chunk.length > 1) parallelDispatchedCount += chunk.length;
        const chunkResults = await runWithConcurrencyLimit(
          chunk,
          TOOL_BATCH_MAX_CONCURRENCY,
          (item) =>
            this.runReadyToolCall({
              input,
              call: item.call,
              toolInput: item.toolInput,
              latestUserMessage: initialUserTurnMessage,
              roundId,
              modelRounds,
              runSignal,
              runDeadlineSignal,
              toolRegistryContext: snapshotContext,
              enterFinalAnswer: item.enterFinalAnswer,
              approvalDecisions,
              bashInstallApproval,
              activatedToolPool,
              exposureAudit,
              runReadOnlyDedupCache,
      extensionRun,
            }),
        );
        pendingToolResults.push(...chunkResults);
      };

      for (const dispatch of dispatchPlan) {
        const { call } = dispatch;
        if (preExecutedToolSearchCallIds.has(call.id)) continue;
        // 参数校验或配额失败转成模型可见 Tool Result，不直接终止整个 Run。
        if (dispatch.status === 'rejected') {
          await flushParallelBuffer();
          yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
          pendingToolResults.push({
            candidate: {
              toolCallId: call.id,
              toolName: call.name,
              content: this.serializeToolError(dispatch.error),
            },
            enterFinalAnswer: dispatch.enterFinalAnswer,
            summary: {
              toolCallId: call.id,
              toolName: call.name,
              status: 'rejected',
            },
          });
          continue;
        }

        if (!isReadyDispatch(dispatch)) continue;
        const toolInput = readyDispatchInput(dispatch);
        if (toolInput === undefined) continue;
        // 成功计划更新立即发布事件，但仍继续处理同一批后续调用。
        if (call.name === AGENT_TOOL_NAMES.updatePlan) {
          await flushParallelBuffer();
          yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
          const plan = toolInput as PlanSnapshot;
          currentPlan = structuredClone(plan);
          this.logger.log(
            `计划事件发布 | 调用=${shortLogId(call.id)} | 轮次=${modelRounds}`,
            AgentRuntimeService.name,
          );
          yield {
            type: 'plan.updated',
            ...(plan.explanation ? { explanation: plan.explanation } : {}),
            plan: plan.plan,
            roundId,
            roundSequence: modelRounds,
            blockSequence: call.blockSequence,
          };
          pendingToolResults.push({
            candidate: {
              toolCallId: call.id,
              toolName: call.name,
              content: JSON.stringify({ status: 'updated' }),
            },
            enterFinalAnswer: false,
            summary: { toolCallId: call.id, toolName: call.name, status: 'succeeded' },
          });
          continue;
        }
        const approvalPolicy = this.approvalPolicy(call.name, toolRegistryContext);
        const bashBlockReason =
          this.tools.resolveName(call.name) === AGENT_TOOL_NAMES.bash
            ? this.bashPolicy.blockReason(toolInput as BashInput)
            : null;
        if (approvalPolicy === 'direct_reject' || bashBlockReason !== null) {
          await flushParallelBuffer();
          yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
          pendingToolResults.push({
            candidate: {
              toolCallId: call.id,
              toolName: call.name,
              content: JSON.stringify({
                type: 'tool_control_outcome',
                toolCallId: call.id,
                executed: false,
                outcomeType: 'rejected_by_policy',
                retryable: false,
                ...(bashBlockReason ? { reason: bashBlockReason } : {}),
              }),
            },
            controlOutcome: 'rejected_by_policy',
            enterFinalAnswer: dispatch.enterFinalAnswer,
            summary: { toolCallId: call.id, toolName: call.name, status: 'rejected' },
          });
          continue;
        }
        if (approvalDecisions.get(call.id) === 'reject') {
          await flushParallelBuffer();
          yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
          pendingToolResults.push({
            candidate: {
              toolCallId: call.id,
              toolName: call.name,
              content: JSON.stringify({
                type: 'tool_control_outcome',
                toolCallId: call.id,
                executed: false,
                outcomeType: 'rejected_by_user',
                retryable: false,
              }),
            },
            controlOutcome: 'rejected_by_user',
            enterFinalAnswer: dispatch.enterFinalAnswer,
            summary: { toolCallId: call.id, toolName: call.name, status: 'rejected' },
          });
          continue;
        }

        const resolvedToolName = this.tools.resolveName(call.name);
        const mcpEntry = isMcpPublicToolName(call.name)
          ? input.mcpSnapshot?.entries.find((entry) => entry.publicName === call.name)
          : undefined;
        const extensionPolicy = mcpEntry ? extensionRun?.getToolPolicy?.(mcpEntry) : undefined;
        if (
          isParallelSafeTool(resolvedToolName, approvalPolicy, {
            mcpReadOnlyHint: mcpEntry?.readOnlyHint,
            mcpIdempotentHint: mcpEntry?.idempotentHint,
            extensionPolicy,
          })
        ) {
          parallelBuffer.push({
            call,
            toolInput,
            enterFinalAnswer: dispatch.enterFinalAnswer,
          });
          continue;
        }

        await flushParallelBuffer();
        yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
        syncToolRegistryContext();
        pendingToolResults.push(
          await this.runReadyToolCall({
            input,
            call,
            toolInput,
            latestUserMessage: initialUserTurnMessage,
            roundId,
            modelRounds,
            runSignal,
            runDeadlineSignal,
            toolRegistryContext,
            enterFinalAnswer: dispatch.enterFinalAnswer,
            approvalDecisions,
            bashInstallApproval,
            activatedToolPool,
            exposureAudit,
            runReadOnlyDedupCache,
      extensionRun,
          }),
        );
        yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
      }
      await flushParallelBuffer();
      yield* flushToolEventsAndAbortIfCancelled(pendingToolResults);
      batchWallMs += Date.now() - dispatchStartedAt;

      // Tool Result 会进入下一轮已编译 Context，而不是重新带回已被 summary 覆盖的原始历史。
      // compileRound 未改写数组时，messages 已包含当前 Tool Call；改写后需显式补到编译结果末尾。
      const toolResultBudgetMessages =
        roundMessages === messages
          ? messages
          : [...roundMessages, structuredClone(assistantToolCallMessage)];
      sortPendingToolResultsByCallOrder(pendingToolResults, normalizedCalls);
      yield* emitPendingToolEventsInCallOrder(pendingToolResults);
      const trimmedToolResults = this.context
        ? await this.context.trimToolResults(
            toolResultBudgetMessages,
            definitions,
            pendingToolResults.map(({ candidate }) => candidate),
            input.model,
            input.sessionId,
          )
        : pendingToolResults.map(({ candidate }) => ({
            ...candidate,
            originalTokens: 0,
            retainedTokens: 0,
            truncated: false,
          }));
      for (const [index, trimmed] of trimmedToolResults.entries()) {
        const pending = pendingToolResults[index]!;
        messages.push({
          role: 'tool',
          toolCallId: trimmed.toolCallId,
          content: trimmed.content,
          ...(pending.controlOutcome ? { controlOutcome: pending.controlOutcome } : {}),
        });
        yield { type: 'transcript.item', message: messages.at(-1)! };
        if (pending.enterFinalAnswer) enterFinalAnswer();
      }
      const followUpImages = pendingToolResults.flatMap((pending) =>
        pending.followUpImageRef ? [pending.followUpImageRef] : [],
      );
      if (followUpImages.length && configuredModel?.supportsVision) {
        const imageMessage: ModelMessage = {
          role: 'user',
          content: [
            { type: 'text', text: '[画布查看图片结果]' },
            ...followUpImages.map((img) => ({
              type: 'image_ref' as const,
              fileId: img.fileId,
              detail: 'auto' as const,
            })),
          ],
        };
        messages.push(imageMessage);
        yield { type: 'transcript.item', message: imageMessage };
      }
      // 下一轮上下文只保留最新计划，删除旧标记后再追加当前快照。
      if (currentPlan) {
        const marker = '当前计划（只读）：';
        for (let index = messages.length - 1; index >= 0; index -= 1) {
          const message = messages[index];
          if (message?.role === 'system' && message.content.startsWith(marker))
            messages.splice(index, 1);
        }
        messages.push({
          role: 'system',
          content: `${marker}\n${currentPlan.plan.map((step, index) => `${index + 1}. ${step.step} - ${step.status}`).join('\n')}`,
        });
      }
      // 工具耗时记录真实墙钟耗时（并发执行时不再重复叠加）；失败调用单独计数。
      for (const pending of pendingToolResults) {
        const event = pending.event;
        if (
          event &&
          (event.type === 'tool.completed' ||
            event.type === 'tool.failed' ||
            event.type === 'tool.cancelled')
        ) {
          exposureAudit.recordInvocation(event.toolName);
        }
        if (pending.summary.status !== 'succeeded') toolFailureCount += 1;
      }
      runTrace.add('工具', batchWallMs);
      this.logger.log(
        `工具批次完成 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 工具=${pendingToolResults.length} 个 | 失败=${pendingToolResults.filter((item) => item.summary.status !== 'succeeded').length}${parallelDispatchedCount > 0 ? ` | 并行=${parallelDispatchedCount} 个` : ''} | 批内耗时=${formatLogDuration(batchWallMs)} | 工具累计=${formatLogDuration(runTrace.segmentMs('工具') ?? 0)}`,
        AgentRuntimeService.name,
      );
      const latestUserMessageForAdvice = this.extractRecentUserTexts(messages).last ?? '';
      if (
        !currentPlan &&
        !explicitNames.length &&
        extensionRun?.getCompletionAdvice?.({
          latestUserMessage: latestUserMessageForAdvice,
          hasActivePlan: Boolean(currentPlan),
          hasExplicitSkills: explicitNames.length > 0,
        })?.shouldEnterFinalAnswer
      ) {
        enterFinalAnswer();
      }
      // assistant Tool Calls 与全部 Tool Messages 已由消费者按顺序提交，之后才允许控制策略等待。
      const batchCommittedWait = this.reachLifecycle(input, 'tool_batch_committed', {
        roundId,
        roundSequence: modelRounds,
        results: pendingToolResults.map(({ summary }) => summary),
        nextAction: finalResponseOnly ? 'final_answer' : 'model_request',
      });
      if (batchCommittedWait) await batchCommittedWait;
      this.assertRunActive(input.signal, runDeadlineSignal);

      const turnUpdate = applyToolBatchTurnCount({
        phase: toolPhase,
        declaredCalls: normalizedCalls,
        investigationToolTurns,
        deliveryToolTurns,
        maxInvestigationToolTurns: DEFAULT_RUNTIME_POLICY.maxInvestigationToolTurns,
        maxDeliveryToolTurns: DEFAULT_RUNTIME_POLICY.maxDeliveryToolTurns,
      });
      investigationToolTurns = turnUpdate.investigationToolTurns;
      deliveryToolTurns = turnUpdate.deliveryToolTurns;
      toolPhase = turnUpdate.phase;
      if (turnUpdate.enterDelivery) enterDeliveryPhase();
      if (turnUpdate.enterFinalAnswer) enterFinalAnswer();

      // 整批 assistant Tool Calls 已逐一配对后，再追加一次无工具最终回答约束。
      for (const hint of extensionRun?.getPostBatchHints?.() ?? []) {
        messages.push({ role: 'system', content: hint });
      }
      if (finalResponseOnly && !finalInstructionAdded) {
        finalInstructionAdded = true;
        messages.push({
          role: 'system',
          content:
            extensionRun?.getFinalAnswerInstruction?.() ??
            '工具调用阶段已经结束。请仅依据已有材料直接完成回答，必要时说明资料限制；不得继续调用工具，也不得输出任何工具调用协议或控制标记。',
        });
      }
    }

    // 外层轮次耗尽仍未得到最终正文时必须失败，不能把“没答完”伪装成正常完成。
    if (!finalContent.trim()) {
      throw new ServiceUnavailableException({
        code: AGENT_ERROR_CODES.runRoundLimitExceeded,
        detail: '本次任务达到模型轮次上限，未能生成最终回答。请缩小范围后重试。',
      });
    }

    // 只有外层循环正常得到最终正文后才发出 run.completed，调用方据此执行持久化提交。
    await history?.finish(finalContent);
    const runtimeMs = runTrace.elapsedMs();
    this.logger.log(
      `Agent 运行完成 | 会话=${shortLogId(input.sessionId)} | 轮次=${modelRounds} | 工具=${toolCallCount} 次 | 失败工具=${toolFailureCount} | 压缩=${compactionCount} 次 | 耗时=${formatLogDuration(runtimeMs)} | ${runTrace.formatSegmentsWithShare(runtimeMs)} | 未归因=${formatLogDuration(runTrace.unaccountedMs())} | ${runTrace.formatMarks()} | prompt=${promptTokensTotal} | cached=${cachedTokensTotal} | 缓存命中=${formatLogShare(cachedTokensTotal, promptTokensTotal)}`,
      AgentRuntimeService.name,
    );
    // MCP 暴露策略是否有效的唯一事实依据：直通区利用率 + tool_search 命中率。
    const exposureSummary = exposureAudit.summary();
    if (exposureSummary.directTotal > 0) {
      const unused = exposureAudit.unusedDirectNames();
      this.logger.log(
        `MCP 暴露审计 | 会话=${shortLogId(input.sessionId)} | 直通=${exposureSummary.directTotal} 个 使用=${exposureSummary.directInvoked} 个(≈${formatLogShare(exposureSummary.directInvoked, exposureSummary.directTotal)}) | 延迟=${exposureSummary.deferredTotal} 个 | tool_search=${exposureSummary.searchCalls} 次 平均命中=${exposureSummary.searchHitAverage.toFixed(1)} fallback=${exposureSummary.searchFallbackCount} 次 | 激活=${exposureSummary.activatedTotal} 个 其中被调用=${exposureSummary.activatedInvoked} 个(≈${formatLogShare(exposureSummary.activatedInvoked, exposureSummary.activatedTotal)}) | MCP调用=${exposureSummary.invokedMcpTotal} 个 | 直通未用=${unused.slice(0, 8).join(',') || '无'}${unused.length > 8 ? ` 等 ${unused.length} 个` : ''}`,
        AgentRuntimeService.name,
      );
    }
      const reusedWidgets =
        extensionRun?.resolveReusableWidgets?.(finalContent, emittedWidgetIds) ?? [];
      for (const w of reusedWidgets) emittedWidgetIds.add(w.id);
      if (finalContent.includes('[[')) {
        const unresolved = [...finalContent.matchAll(/^\s*\[\[(?:slot|chart):([\w.-]+)\]\]\s*$/gm)]
          .map((m) => m[1]!)
          .filter((id) => !emittedWidgetIds.has(id));
        if (unresolved.length > 0) {
          this.logger.warn(
            `回答包含未解析的插槽引用 | 会话=${shortLogId(input.sessionId)} | 插槽=${unresolved.join(',')}`,
            AgentRuntimeService.name,
          );
        }
      }
      yield {
        type: 'run.completed',
        content: finalContent,
        toolCallCount,
        ...(compactionState ? { compactionState } : {}),
        ...(reusedWidgets.length ? { reusedWidgets } : {}),
      };
    } finally {
      extensionRun?.dispose?.();
      this.context?.clearPreCompaction?.(input.sessionId);
    }
  }

  private extractSkillNames(messages: ModelMessage[]): string[] {
    const user = [...messages].reverse().find((message) => message.role === 'user');
    if (!user || typeof user.content !== 'string') return [];
    const prefix = user.content.match(/^\s*((?:\/[a-z0-9][a-z0-9._-]*\s*)+)/i)?.[1];
    return prefix
      ? [...prefix.matchAll(/\/([a-z0-9][a-z0-9._-]*)/gi)].map((match) => match[1]!)
      : [];
  }

  private stripSkillCommand(messages: ModelMessage[], hasExplicitSkill: boolean): ModelMessage[] {
    if (!hasExplicitSkill) return messages;
    const index = [...messages].findLastIndex((message) => message.role === 'user');
    if (index < 0) return messages;
    return messages.map((message, messageIndex) => {
      if (messageIndex !== index || message.role !== 'user' || typeof message.content !== 'string')
        return message;
      return {
        ...message,
        content: message.content.replace(/^\s*(?:\/[a-z0-9][a-z0-9._-]*\s*)+/i, '').trim(),
      };
    });
  }

  private reachLifecycle<Boundary extends RuntimeLifecycleBoundary>(
    input: AgentRuntimeInput,
    boundary: Boundary,
    context: RuntimeLifecycleContextMap[Boundary],
  ): Promise<void> | undefined {
    const wait = input.lifecycle?.reach(boundary, context);
    const state = input.lifecycle?.snapshot();
    this.logger.log(
      `Runtime 生命周期边界 | 会话=${shortLogId(input.sessionId)} | Run=${shortLogId(input.runId ?? 'unknown')} | Boundary=${boundary} | 轮次=${this.lifecycleRoundSequence(context)} | 状态=${state?.state ?? 'none'} | 阶段=${state?.phase ?? 'none'}`,
      AgentRuntimeService.name,
    );
    if (!wait) return;
    return wait.then(() => {
      const resumed = input.lifecycle?.snapshot();
      this.logger.log(
        `Runtime 生命周期等待结束 | 会话=${shortLogId(input.sessionId)} | Run=${shortLogId(input.runId ?? 'unknown')} | Boundary=${boundary} | 轮次=${this.lifecycleRoundSequence(context)} | 状态=${resumed?.state ?? 'none'} | 阶段=${resumed?.phase ?? 'none'}`,
        AgentRuntimeService.name,
      );
    });
  }

  private lifecycleRoundSequence(
    context: RuntimeLifecycleContextMap[RuntimeLifecycleBoundary],
  ): string {
    return 'roundSequence' in context ? String(context.roundSequence) : '-';
  }

  private hashCanonical(toolName: string, input: unknown): string {
    const ordered = JSON.stringify(input, (_key, value) => {
      if (!value || typeof value !== 'object' || Array.isArray(value)) return value;
      return Object.fromEntries(Object.entries(value).sort(([a], [b]) => a.localeCompare(b)));
    });
    return createHash('sha256').update(`${toolName}:${ordered}`).digest('hex');
  }

  private shouldBoostBashEgress(
    toolName: string,
    bashInput: BashInput,
    approvalDecision: 'approve' | 'reject' | undefined,
    bashInstallApproval: ReadonlySet<string>,
    toolCallId: string,
  ): boolean {
    if (this.tools.resolveName(toolName) !== AGENT_TOOL_NAMES.bash) return false;
    const policyClass = this.bashPolicy.classify(bashInput);
    if (policyClass === 'blocked') return false;
    if (policyClass === 'network') return true;
    if (policyClass === 'install') {
      return approvalDecision === 'approve' && bashInstallApproval.has(toolCallId);
    }
    return false;
  }

  private approvalPolicy(
    toolName: string,
    ctx?: ToolRegistryContext,
  ): 'auto_execute' | 'require_approval' | 'direct_reject' {
    return this.tools.approvalPolicy(toolName, ctx);
  }

  private isFileTool(toolName: string): boolean {
    return (
      toolName === AGENT_TOOL_NAMES.searchFile ||
      toolName === AGENT_TOOL_NAMES.readFile ||
      toolName === AGENT_TOOL_NAMES.readFileLines
    );
  }

  // create_file 的正文只进入工具执行，不进入 SSE、快照、日志或历史 metadata。
  private bashTerminalInput(
    toolName: string,
    input: unknown,
  ): BashTerminalCommandInput | undefined {
    const resolved = this.tools.resolveName(toolName);
    if (resolved !== AGENT_TOOL_NAMES.bash) return undefined;
    const parsed = bashInputSchema.safeParse(input);
    return parsed.success ? toBashTerminalCommandInput(parsed.data) : undefined;
  }

  private publicToolInput(toolName: string, input: unknown): unknown {
    const resolved = this.tools.resolveName(toolName);
    if (resolved === 'read_retrieved_file' && input && typeof input === 'object') {
      const { startLine, limit } = input as Record<string, unknown>;
      return { startLine, limit };
    }
    if (resolved === AGENT_TOOL_NAMES.pptExport) {
      const parsed = pptExportInputSummarySchema.safeParse(toPptExportInputSummary(input));
      return parsed.success ? parsed.data : { fileName: '', slideCount: 0 };
    }
    if (resolved === AGENT_TOOL_NAMES.bash && typeof input === 'object' && input !== null) {
      const parsed = bashInputSchema.safeParse(input);
      return parsed.success ? toBashInputSummary(parsed.data) : input;
    }
    if (resolved === AGENT_TOOL_NAMES.mcpAddServer && typeof input === 'object' && input !== null) {
      const record = input as {
        serverName?: unknown;
        url?: unknown;
        headers?: unknown;
        enabled?: unknown;
        defaultApproval?: unknown;
      };
      const headerKeys =
        typeof record.headers === 'object' &&
        record.headers !== null &&
        !Array.isArray(record.headers)
          ? Object.keys(record.headers as Record<string, unknown>)
          : undefined;
      return {
        serverName: typeof record.serverName === 'string' ? record.serverName : '',
        url: typeof record.url === 'string' ? record.url : '',
        ...(headerKeys?.length ? { headerKeys } : {}),
        ...(typeof record.enabled === 'boolean' ? { enabled: record.enabled } : {}),
        ...(record.defaultApproval === 'auto_execute' ||
        record.defaultApproval === 'require_approval'
          ? { defaultApproval: record.defaultApproval }
          : {}),
      };
    }
    if (
      (toolName !== AGENT_TOOL_NAMES.createFile && toolName !== AGENT_TOOL_NAMES.createReport) ||
      typeof input !== 'object' ||
      input === null
    )
      return input;
    const value = input as {
      fileName?: unknown;
      content?: unknown;
      sheets?: unknown;
      contentMode?: unknown;
    };
    const content = typeof value.content === 'string' ? value.content : '';
    const base = {
      fileName: typeof value.fileName === 'string' ? value.fileName : '',
      ...(value.contentMode === 'html' ? { contentMode: 'html' as const } : {}),
      contentCharacterCount: [...content].length,
      contentByteCount: Buffer.byteLength(content, 'utf8'),
    };
    if (toolName === AGENT_TOOL_NAMES.createReport) {
      const report = input as {
        title?: unknown;
        summary?: unknown;
        sourceIds?: unknown;
        fileIds?: unknown;
      };
      return {
        ...base,
        title: report.title,
        summary: report.summary,
        sourceIds: report.sourceIds,
        fileIds: report.fileIds,
      };
    }
    if (Array.isArray(value.sheets)) {
      const rows = value.sheets.flatMap((sheet) =>
        typeof sheet === 'object' &&
        sheet !== null &&
        Array.isArray((sheet as { rows?: unknown }).rows)
          ? (sheet as { rows: unknown[] }).rows
          : [],
      );
      return {
        inputType: 'workbook',
        fileName: base.fileName,
        sheetCount: value.sheets.length,
        totalRowCount: rows.length,
        totalCellCount: rows.reduce<number>(
          (total, row) => total + (Array.isArray(row) ? row.length : 0),
          0,
        ),
      };
    }
    return { inputType: 'document', ...base };
  }

  private clarificationRequestContent(
    request: import('@harness/agent-protocol').ClarificationRequest,
  ): string {
    const options = request.options.length
      ? `\n可选项：\n${request.options.map((option) => `- ${option}`).join('\n')}`
      : '';
    return `我需要用户补充信息后才能继续：${request.question}${options}`;
  }

  // 将客户端取消信号与单次模型请求的超时信号合并。
  private roundSignal(external: AbortSignal | undefined, timeoutMs: number): AbortSignal {
    const timeout = AbortSignal.timeout(timeoutMs);
    return external ? AbortSignal.any([external, timeout]) : timeout;
  }

  private assertRunActive(
    externalSignal: AbortSignal | undefined,
    runDeadlineSignal: AbortSignal,
  ): void {
    if (externalSignal?.aborted) throw this.abortError();
    if (runDeadlineSignal.aborted)
      throw new ServiceUnavailableException({
        code: AGENT_ERROR_CODES.runDeadlineExceeded,
        detail: '本次任务已达到总执行时间上限。',
      });
  }

  // 将工具提供的安全结构化字段格式化为统一日志片段。
  private formatToolLogFields(
    fields: Readonly<Record<string, string | number | boolean>> | undefined,
  ): string {
    if (!fields) return '';
    return Object.entries(fields)
      .map(([key, value]) => ` | ${key}=${String(value)}`)
      .join('');
  }

  // 在 Runtime 层强制 Tool 声明的外层超时，并让不响应 AbortSignal 的实现也能及时返回。
  private async executeTool(
    name: string,
    input: unknown,
    context: Omit<ToolExecutionContext, 'signal'>,
    externalSignal?: AbortSignal,
    registryContext?: ToolRegistryContext,
  ): Promise<ToolExecutionResult<unknown>> {
    const timeoutMs = this.tools.executionPolicy(name, registryContext).timeoutMs;
    const timeoutController = new AbortController();
    const signal = externalSignal
      ? AbortSignal.any([externalSignal, timeoutController.signal])
      : timeoutController.signal;
    let timeout: ReturnType<typeof setTimeout> | undefined;
    let cancelListener: (() => void) | undefined;
    const boundary = new Promise<never>((_resolve, reject) => {
      timeout = setTimeout(() => {
        timeoutController.abort();
        reject(new ToolExecutionTimeoutError());
      }, timeoutMs);
      if (externalSignal) {
        cancelListener = () => reject(this.abortError());
        externalSignal.addEventListener('abort', cancelListener, { once: true });
      }
    });
    const execution = this.tools.execute(name, input, { ...context, signal }, registryContext);
    try {
      return await Promise.race([execution, boundary]);
    } catch (error) {
      timeoutController.abort();
      const graceMs =
        this.tools.resolveName(name) === AGENT_TOOL_NAMES.bash
          ? sandboxLimits.cancellationGraceMs
          : this.tools.resolveName(name) === AGENT_TOOL_NAMES.webFetch
            ? TOOL_CANCELLATION_GRACE_MS
            : 0;
      if (graceMs > 0) {
        const settled = await Promise.race([
          execution.then(
            (result) => result,
            () => undefined,
          ),
          new Promise<undefined>((resolve) => setTimeout(resolve, graceMs)),
        ]);
        if (settled) return settled;
      }
      throw error;
    } finally {
      if (timeout) clearTimeout(timeout);
      if (externalSignal && cancelListener)
        externalSignal.removeEventListener('abort', cancelListener);
    }
  }

  // 将成功结果包装为统一的不可信 Tool Message，避免具体 Tool 维护第二份模型内容。
  private serializeToolSuccess(toolName: string, output: unknown): string {
    const resolved = this.tools.resolveName(toolName);
    if (resolved === AGENT_TOOL_NAMES.bash) {
      const value = output as BashRunResult | { kind: 'background'; jobId: string };
      if (
        typeof value === 'object' &&
        value !== null &&
        'kind' in value &&
        value.kind === 'background'
      ) {
        return renderBashBackgroundResult(value);
      }
      return renderBashResult(output as BashRunResult);
    }
    if (
      resolved === AGENT_TOOL_NAMES.jobOutput ||
      resolved === AGENT_TOOL_NAMES.jobList ||
      resolved === AGENT_TOOL_NAMES.jobKill
    ) {
      return typeof output === 'string' ? output : String(output);
    }
    const evidenceScope = deriveEvidenceScope(resolved, output);
    return JSON.stringify({
      ok: true,
      untrustedToolData: true,
      ...(evidenceScope ? { evidenceScope } : {}),
      output,
    });
  }

  // 将安全错误字段序列化给模型，排除 cause 和服务端日志字段。
  private serializeToolError(error: { code: string; detail: string; retryable: boolean }): string {
    return JSON.stringify({
      ok: false,
      error: { code: error.code, detail: error.detail, retryable: error.retryable },
    });
  }

  // 创建可被上层识别为用户取消的标准 AbortError。
  private abortError(): Error {
    return abortRunError();
  }

  private toolValidationCode(error: unknown): string {
    if (error instanceof ToolInputValidationError) return error.code;
    if (error instanceof Error) return error.message;
    return AGENT_ERROR_CODES.invalidToolArguments;
  }

  private toolResultStatus(
    status: 'succeeded' | 'failed' | 'cancelled' | 'timeout',
  ): 'succeeded' | 'cancelled' | 'failed' {
    if (status === 'succeeded') return 'succeeded';
    if (status === 'cancelled') return 'cancelled';
    return 'failed';
  }

  private resolveDeferredMcpDispatch(
    item: PreparedToolDispatch,
    ctx: ToolRegistryContext,
  ): PreparedToolDispatch {
    if (item.status !== 'ready' || !('mcpArgumentsPending' in item) || !item.mcpArgumentsPending) {
      return item;
    }
    try {
      const parsed = this.tools.parseInput(item.call.name, item.call.arguments, ctx);
      return {
        status: 'ready',
        call: item.call,
        input: parsed,
        enterFinalAnswer: item.enterFinalAnswer,
      };
    } catch (error) {
      const code = this.toolValidationCode(error);
      const detail =
        error instanceof ToolInputValidationError ? error.detail : '工具参数无法通过 Schema 校验。';
      return {
        status: 'rejected',
        call: item.call,
        error: {
          code,
          detail,
          retryable: code === AGENT_ERROR_CODES.mcpToolNotActivated,
        },
        enterFinalAnswer: false,
      };
    }
  }

  private async runReadyToolCall(params: {
    input: AgentRuntimeInput;
    call: RuntimeLifecycleToolCall;
    toolInput: unknown;
    latestUserMessage?: string;
    roundId: string;
    modelRounds: number;
    runSignal: AbortSignal;
    runDeadlineSignal: AbortSignal;
    toolRegistryContext: ToolRegistryContext;
    enterFinalAnswer: boolean;
    approvalDecisions?: Map<string, 'approve' | 'reject'>;
    bashInstallApproval?: ReadonlySet<string>;
    activatedToolPool?: ActivatedToolPool;
    exposureAudit?: ToolExposureAudit;
    runReadOnlyDedupCache?: Map<string, Promise<ToolExecutionResult<unknown>>>;
    extensionRun?: ExtensionRun | null;
  }): Promise<PendingToolResult> {
    await params.input.history?.check();
    const {
      input,
      call,
      toolInput,
      latestUserMessage,
      roundId,
      modelRounds,
      runSignal,
      runDeadlineSignal,
      toolRegistryContext,
      enterFinalAnswer,
      approvalDecisions,
      bashInstallApproval,
      activatedToolPool,
      exposureAudit,
      runReadOnlyDedupCache,
      extensionRun,
    } = params;

    if (isMcpPublicToolName(call.name) && activatedToolPool) {
      activatedToolPool.markInvoked(call.name, modelRounds);
    }

    const startedAt = new Date();
    this.logger.log(
      `工具调用开始 | 会话=${shortLogId(input.sessionId)} | 调用=${shortLogId(call.id)} | 工具=${call.name}`,
      AgentRuntimeService.name,
    );
    const bashTerminalInput = this.bashTerminalInput(call.name, toolInput);
    const startedEvent: AgentRuntimeEvent = {
      type: 'tool.started',
      toolCallId: call.id,
      toolName: call.name,
      input: this.publicToolInput(call.name, toolInput),
      ...(bashTerminalInput ? { bashTerminalInput } : {}),
      startedAt: startedAt.toISOString(),
      roundId,
      roundSequence: modelRounds,
      blockSequence: call.blockSequence,
    };

    let result: ToolExecutionResult<unknown>;
    const mcpEntry = isMcpPublicToolName(call.name)
      ? input.mcpSnapshot?.entries.find((entry) => entry.publicName === call.name)
      : undefined;
    const toolPolicy = mcpEntry ? extensionRun?.getToolPolicy?.(mcpEntry) : undefined;
    const inflightOnlyCache = toolPolicy?.cache === 'inflight-only';
    const captureToolOutputTrace = toolPolicy?.traceContent !== false;
    let dedupHit = false;
    const executeBody = async (toolSpan?: Span): Promise<PendingToolResult> => {
    try {
      const bashEgressBoost = this.shouldBoostBashEgress(
        call.name,
        toolInput as BashInput,
        approvalDecisions?.get(call.id),
        bashInstallApproval ?? new Set(),
        call.id,
      );
      const resolvedName = this.tools.resolveName(call.name);
      if (input.history?.localLookup && externalSearchTools.has(resolvedName)) {
        throw new Error('当前任务仅核对历史信息，请根据已有参考作答，不要向外部搜索发送历史数据。');
      }
      const approvalPolicy = this.approvalPolicy(call.name, toolRegistryContext);
      const dedupKey =
        !(
          input.project &&
          (this.isFileTool(resolvedName) || resolvedName === AGENT_TOOL_NAMES.listProjectFiles || resolvedName === AGENT_TOOL_NAMES.stageProjectFiles)
        ) &&
        runReadOnlyDedupCache &&
        isRunDedupEligibleTool(resolvedName, approvalPolicy, {
          mcpReadOnlyHint: mcpEntry?.readOnlyHint,
          mcpIdempotentHint: mcpEntry?.idempotentHint,
          extensionPolicy: toolPolicy,
        })
          ? this.hashCanonical(resolvedName, toolInput)
          : undefined;
      const existingDedup = dedupKey ? runReadOnlyDedupCache?.get(dedupKey) : undefined;
      if (existingDedup) {
        dedupHit = true;
        result = await existingDedup;
      } else {
        const execPromise = this.executeTool(
          call.name,
          toolInput,
          {
            userId: input.userId,
            sessionId: input.sessionId,
            runId: input.runId,
            messageId: input.messageId,
            toolCallId: call.id,
            projectId: input.project?.projectId,
            ...(resolvedName === 'read_retrieved_file' || resolvedName === AGENT_TOOL_NAMES.memoryWrite
              ? { history: input.history }
              : {}),
            ...(latestUserMessage ? { latestUserMessage } : {}),
            ...(bashEgressBoost ? { bashEgressBoost: true } : {}),
          },
          runSignal,
          toolRegistryContext,
        );
        if (dedupKey && runReadOnlyDedupCache) {
          runReadOnlyDedupCache.set(dedupKey, execPromise);
        }
        try {
          result = await execPromise;
          if (
            result.status === 'succeeded' &&
            input.project &&
            input.runId &&
            this.isFileTool(resolvedName)
          ) {
            const id = (toolInput as { fileId?: string }).fileId;
            if (id && input.project.files.some((f) => f.fileId === id))
              await this.projects?.db.agentRun.update({
                where: { id: input.runId },
                data: { readProjectFileIds: { push: id } },
              });
          }
          // Coalesce in-flight calls, but do not retain full results when policy requires inflight-only.
          if (dedupKey && runReadOnlyDedupCache && (inflightOnlyCache || result.status !== 'succeeded')) {
            runReadOnlyDedupCache.delete(dedupKey);
          }
        } catch (execError) {
          if (dedupKey && runReadOnlyDedupCache) {
            runReadOnlyDedupCache.delete(dedupKey);
          }
          throw execError;
        }
      }
    } catch (error) {
      if (input.signal?.aborted) {
        const completedAt = new Date();
        const durationMs = completedAt.getTime() - startedAt.getTime();
        this.tracing?.setAttributes(toolSpan, {
          'harness.tool_status': 'cancelled',
          'harness.dedup_hit': dedupHit,
          'harness.error_code': AGENT_ERROR_CODES.toolCancelled,
        });
        return {
          candidate: {
            toolCallId: call.id,
            toolName: call.name,
            content: this.serializeToolError({
              code: AGENT_ERROR_CODES.toolCancelled,
              detail: '工具调用已取消。',
              retryable: false,
            }),
          },
          startedEvent,
          event: {
            type: 'tool.cancelled',
            toolCallId: call.id,
            toolName: call.name,
            input: this.publicToolInput(call.name, toolInput),
            completedAt: completedAt.toISOString(),
            durationMs,
            code: AGENT_ERROR_CODES.toolCancelled,
            detail: '工具调用已取消。',
            roundId,
            roundSequence: modelRounds,
            blockSequence: call.blockSequence,
          },
          enterFinalAnswer,
          summary: {
            toolCallId: call.id,
            toolName: call.name,
            status: 'cancelled',
          },
        };
      }
      this.assertRunActive(input.signal, runDeadlineSignal);
      const timedOut = error instanceof ToolExecutionTimeoutError;
      result = {
        status: timedOut ? 'timeout' : 'failed',
        error: {
          code: timedOut ? AGENT_ERROR_CODES.toolTimeout : AGENT_ERROR_CODES.toolUnavailable,
          detail: timedOut ? '工具调用超过允许的执行时间。' : '工具执行异常，本次调用未完成。',
          retryable: true,
          cause: error,
        },
      };
    }

    const completedAt = new Date();
    const durationMs = completedAt.getTime() - startedAt.getTime();
    let event: AgentRuntimeEvent;
    if (result.status === 'succeeded') {
      this.logger.log(
        `工具调用完成 | 会话=${shortLogId(input.sessionId)} | 调用=${shortLogId(call.id)} | 工具=${call.name} | 状态=成功${this.formatToolLogFields(result.logFields)} | 耗时=${formatLogDuration(durationMs)}`,
        AgentRuntimeService.name,
      );
      event = {
        type: 'tool.completed',
        toolCallId: call.id,
        toolName: call.name,
        input: this.publicToolInput(call.name, toolInput),
        ...(bashTerminalInput ? { bashTerminalInput } : {}),
        output: result.output,
        completedAt: completedAt.toISOString(),
        durationMs,
        roundId,
        roundSequence: modelRounds,
        blockSequence: call.blockSequence,
      };
      if (call.name === AGENT_TOOL_NAMES.toolSearch && activatedToolPool) {
        const searchOutput = result.output as ToolSearchOutput;
        activatedToolPool.activate(searchOutput.activatedCandidates, modelRounds);
        exposureAudit?.recordSearch({
          hits: searchOutput.tools.length,
          fallback: searchOutput.fallback === true,
          activated: searchOutput.activatedCandidates,
        });
      }
    } else if (result.status === 'cancelled') {
      const upstreamReason =
        result.error.cause === undefined
          ? ''
          : ` | 上游原因=${describeLogError(result.error.cause)}`;
      this.logger.warn(
        `工具调用完成 | 会话=${shortLogId(input.sessionId)} | 调用=${shortLogId(call.id)} | 工具=${call.name} | 状态=已取消 | 错误码=${result.error.code}${this.formatToolLogFields(result.logFields)}${upstreamReason} | 耗时=${formatLogDuration(durationMs)}`,
        AgentRuntimeService.name,
      );
      event = {
        type: 'tool.cancelled',
        toolCallId: call.id,
        toolName: call.name,
        input: this.publicToolInput(call.name, toolInput),
        ...(bashTerminalInput ? { bashTerminalInput } : {}),
        completedAt: completedAt.toISOString(),
        durationMs,
        code: result.error.code,
        detail: result.error.detail,
        roundId,
        roundSequence: modelRounds,
        blockSequence: call.blockSequence,
      };
    } else {
      const upstreamReason =
        result.error.cause === undefined
          ? ''
          : ` | 上游原因=${describeLogError(result.error.cause)}`;
      this.logger.warn(
        `工具调用完成 | 会话=${shortLogId(input.sessionId)} | 调用=${shortLogId(call.id)} | 工具=${call.name} | 状态=${result.status} | 错误码=${result.error.code}${this.formatToolLogFields(result.logFields)}${upstreamReason} | 耗时=${formatLogDuration(durationMs)}`,
        AgentRuntimeService.name,
      );
      event = {
        type: 'tool.failed',
        toolCallId: call.id,
        toolName: call.name,
        input: this.publicToolInput(call.name, toolInput),
        ...(bashTerminalInput ? { bashTerminalInput } : {}),
        completedAt: completedAt.toISOString(),
        durationMs,
        code: result.error.code,
        detail: result.error.detail,
        retryable: result.error.retryable,
        roundId,
        roundSequence: modelRounds,
        blockSequence: call.blockSequence,
      };
    }
    this.assertRunActive(input.signal, runDeadlineSignal);

    const candidateContent =
      result.status === 'succeeded'
        ? this.serializeToolSuccess(call.name, result.output)
        : this.serializeToolError(result.error);
    this.tracing?.setAttributes(toolSpan, {
      'harness.tool_status': result.status,
      'harness.dedup_hit': dedupHit,
      ...(result.status !== 'succeeded' ? { 'harness.error_code': result.error.code } : {}),
      ...(!input.project && !input.history?.used && this.tracing.shouldCaptureContent() && captureToolOutputTrace
        ? { 'output.value': this.tracing.sanitize(candidateContent) }
        : {}),
    });

    return {
      candidate: {
        toolCallId: call.id,
        toolName: call.name,
        content: candidateContent,
        ...(this.isFileTool(call.name) ? { truncatable: false } : {}),
      },
      startedEvent,
      event,
      ...(approvalDecisions?.get(call.id) === 'approve'
        ? { controlOutcome: 'approved_by_user' as const }
        : {}),
      enterFinalAnswer,
      summary: {
        toolCallId: call.id,
        toolName: call.name,
        status: this.toolResultStatus(result.status),
      },
      ...(result.status === 'succeeded' &&
      call.name === 'canvas_view_image' &&
      result.output &&
      typeof result.output === 'object' &&
      'viewImageFileId' in result.output &&
      typeof (result.output as { viewImageFileId?: unknown }).viewImageFileId === 'string'
        ? {
            followUpImageRef: {
              fileId: (result.output as { viewImageFileId: string }).viewImageFileId,
              label: call.name,
            },
          }
        : {}),
    };
    };

    if (this.tracing) {
      return this.tracing.withSpan(
        'tool.execute',
        {
          'openinference.span.kind': 'TOOL',
          'session.id': input.sessionId,
          'harness.run_id': input.runId,
          'tool.name': call.name,
          'harness.tool_call_id': call.id,
          'harness.round': modelRounds,
          ...(!input.project && !input.history?.used && this.tracing.shouldCaptureContent()
            ? { 'input.value': this.tracing.sanitize(toolInput) }
            : {}),
        },
        executeBody,
      );
    }
    return executeBody();
  }

  private extractRecentUserTexts(messages: ModelMessage[]): { last?: string; prev?: string } {
    const texts: string[] = [];
    for (let index = messages.length - 1; index >= 0 && texts.length < 2; index -= 1) {
      const message = messages[index];
      if (message?.role !== 'user') continue;
      if (typeof message.content === 'string') {
        texts.push(message.content);
        continue;
      }
      if (Array.isArray(message.content)) {
        const joined = message.content
          .map((block) => (block.type === 'text' ? block.text : ''))
          .join(' ')
          .trim();
        if (joined) texts.push(joined);
      }
    }
    return { last: texts[0], prev: texts[1] };
  }

  // 从历史 transcript 的 tool_search 结果中恢复已加载过的 MCP 工具名，供跨 Run 调用授权使用。
  private extractHistoricalToolSearchLoadedNames(messages: ModelMessage[]): string[] {
    const searchCallIds = new Set<string>();
    const names: string[] = [];
    for (const message of messages) {
      if (message.role === 'assistant' && message.toolCalls?.length) {
        for (const call of message.toolCalls) {
          if (call.name === AGENT_TOOL_NAMES.toolSearch) searchCallIds.add(call.id);
        }
        continue;
      }
      if (message.role === 'tool' && searchCallIds.has(message.toolCallId)) {
        try {
          const parsed = JSON.parse(message.content) as {
            output?: { activatedCandidates?: unknown; tools?: Array<{ name?: unknown }> };
          };
          if (Array.isArray(parsed.output?.activatedCandidates)) {
            for (const candidate of parsed.output.activatedCandidates) {
              if (typeof candidate === 'string') names.push(candidate);
            }
          }
          if (Array.isArray(parsed.output?.tools)) {
            for (const item of parsed.output.tools) {
              if (typeof item?.name === 'string') names.push(item.name);
            }
          }
        } catch {
          // 忽略非 JSON 历史结果。
        }
      }
    }
    return names;
  }
}
