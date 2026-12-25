import { Inject, Injectable, ServiceUnavailableException } from '@nestjs/common';
import { ConfigService } from '@nestjs/config';
import { Logger } from 'nestjs-pino';

import { AGENT_ERROR_CODES, AGENT_TOOL_NAMES, mcpToolBusinessSummary } from '@harness/agent-protocol';
import {
  fileSearchInputSchema,
  fileReadInputSchema,
  fileReadResultSchema,
  fileReadLinesInputSchema,
  createFileInputSummarySchema,
  createFileResultSchema,
  createReportInputSummarySchema,
  createReportResultSchema,
  pptExportInputSummarySchema,
  pptExportResultSchema,
  executeCommandInputSummarySchema,
  executeCommandPublicResultSchema,
  bashBackgroundResultSchema,
  bashRunResultSchema,
  buildBashTerminalView,
  jobKillInputSchema,
  jobListInputSchema,
  jobOutputInputSchema,
  sandboxJobToolTextResultSchema,
  toExecuteCommandInputSummary,
  executeCommandInputSchema,
  formatMemoryWriteInputSummary,
  formatMemoryWriteResultSummary,
  memoryWriteInputSummarySchema,
  memoryWriteResultSchema,
  toolSearchInputSummarySchema,
  skillsListInputSummarySchema,
  skillsReadInputSummarySchema,
  mcpResourcesListInputSummarySchema,
  readMcpResourceInputSummarySchema,
  mcpAddServerInputSummarySchema,
  imageSearchInputSummarySchema,
  imageSearchToolResultSchema,
} from '@harness/agent-protocol';
import type {
  BuiltinToolPreviewResult,
  BashBackgroundResult,
  BashInputSummary,
  BashTerminalCommandInput,
  BashTerminalView,
  ExecuteCommandPublicResult,
} from '@harness/agent-protocol';
import type {
  ChatStreamEvent,
  ModelRoundObservation,
  ResearchSourceSnapshot,
  RunObservability,
  SearchToolResult,
  ImageSearchInputSummary,
  ImageSearchToolResult,
  FileSearchResult,
  FileReadLinesResult,
  FileReadResult,
  WebFetchInput,
  WebFetchResult,
  PlanSnapshot,
} from '@harness/agent-protocol';
import { ENV_KEYS } from '../bootstrap/env.constants';
import { AgentRuntimeService } from '../agent-runtime/agent-runtime.service';
import { ResearchProjectionCollector } from '../projection/research-projection.collector';
import { ConversationBlockCollector } from '../projection/conversation-block.collector';
import { formatLogDuration, shortLogId } from '../shared/logging.utils';
import { CHAT_SYSTEM_PROMPT } from './chat.constants';
import type { ModelMessage, UserContentBlock } from '../model/model-adapter';
import type { ReasoningEffort } from '@harness/agent-protocol';
import type { CompactionState } from '../context-engineering/context-engineering.types';
import type { RuntimeLifecycleController } from '../agent-runtime/runtime-lifecycle';

import { mcpIconSrcFromSnapshot } from '../mcp/mcp-icon-resolver';
import type { RunMcpSnapshot } from '../mcp/mcp.types';
import { externalSubKind, isExternalPresentation } from '../tools/tool-presentation';
import {
  externalToolInputSummary,
  externalToolOutputPreview,
  summarizeExternalToolInput,
} from '../tools/external-tool-display';

export type PreparedSessionStream = {
  userId: string;
  sessionId: string;
  runId?: string;
  mcpSnapshot?: RunMcpSnapshot;
  historicalWidgets?: import('@harness/agent-protocol').MessageWidget[];
  userMessageId: string;
  assistantMessageId: string;
  messages: ModelMessage[];
  model: string;
  reasoningEffort: ReasoningEffort;
  onTranscriptItem?: (message: ModelMessage) => void | Promise<void>;
  onTranscriptFact?: (
    fact: Extract<
      import('../agent-runtime/agent-runtime.types').AgentRuntimeEvent,
      { type: 'transcript.fact' }
    >['fact'],
  ) => void | Promise<void>;
  onCompactionState?: (state: CompactionState) => void;
};

export type ChatProjectionSnapshot = {
  model: string;
  blocks: import('@harness/agent-protocol').AssistantContentBlock[];
  toolCallCount: number;
  executions: import('@harness/agent-protocol').ToolExecutionSnapshot[];
  sources: ResearchSourceSnapshot[];
  observability: RunObservability;
  plan?: PlanSnapshot;
};

@Injectable()
export class ChatService {
  constructor(
    @Inject(ConfigService) private readonly config: ConfigService,
    @Inject(AgentRuntimeService) private readonly runtime: AgentRuntimeService,
    @Inject(Logger) private readonly logger: Logger,
  ) {}

  // 调用 Agent Runtime，并把每个语义事件同时映射为：
  // 1. 可持久化的完整 Projection；2. 携带稳定 Round/Block 位置的 Chat SSE。
  // RunExecutor 会在 Event 获得 seq 后，把这里生成的 Projection 更新到同一 Live Snapshot。
  async *streamPrepared(
    prepared: PreparedSessionStream,
    signal?: AbortSignal,
    options: {
      onProjection?: (snapshot: ChatProjectionSnapshot) => void | Promise<void>;
      onPendingPartialText?: (text: string) => void;
      lifecycle?: RuntimeLifecycleController;
      onBeforeModelRequest?: (
        roundSequence: number,
        finalResponseOnly: boolean,
      ) => Promise<{
        messages: ModelMessage[];
        interventions?: Array<{ inputId: string; content: string }>;
      }>;
    } = {},
  ): AsyncGenerator<ChatStreamEvent> {
    const model = prepared.model;
    const startedAt = Date.now();
    this.requireApiKey();
    this.logger.log(
      `开始生成回复 | Run=${shortLogId(prepared.runId ?? 'none')} | 会话=${shortLogId(prepared.sessionId)} | 模型=${model} | 上下文=${prepared.messages.length} 条`,
      ChatService.name,
    );
    const currentUserContent = [...prepared.messages]
      .reverse()
      .find((message) => message.role === 'user')?.content;
    const projection = new ResearchProjectionCollector(
      this.extractHttpUrls(this.userContentText(currentUserContent)),
    );
    const conversation = new ConversationBlockCollector(prepared.assistantMessageId);
    // 当前 assistant Run 的最新计划投影；每次 plan.updated 都整体替换。
    let plan: PlanSnapshot | undefined;
    let content = '';
    let pendingPartialText = '';
    let toolCallCount = 0;
    const modelRounds: ModelRoundObservation[] = [];
    let firstDeltaAt: number | undefined;
    let finalTranscriptMessage: Extract<ModelMessage, { role: 'assistant' }> | undefined;
    const notifyProjection = async (): Promise<void> => {
      // 每次用户可见变化都先生成不可共享引用的完整快照，避免后续 Collector 原位更新
      // 反向修改已经被 Checkpoint 捕获的旧版本。
      const snapshot = projection.snapshot();
      await options.onProjection?.({
        model,
        blocks: conversation.snapshot(),
        toolCallCount,
        executions: snapshot.executions,
        sources: snapshot.sources,
        observability: this.observability(modelRounds),
        ...(plan ? { plan: structuredClone(plan) } : {}),
      });
    };

    for await (const event of this.runtime.run({
      userId: prepared.userId,
      sessionId: prepared.sessionId,
      runId: prepared.runId,
      mcpSnapshot: prepared.mcpSnapshot,
      historicalWidgets: prepared.historicalWidgets,
      messageId: prepared.assistantMessageId,
      model,
      systemPrompt: CHAT_SYSTEM_PROMPT,
      messages: prepared.messages,
      reasoningEffort: prepared.reasoningEffort,
      signal,
      lifecycle: options.lifecycle,
      onBeforeModelRequest: options.onBeforeModelRequest,
    })) {
      if (event.type === 'model.round.completed') {
        conversation.completeReasoning(
          event.observation.roundSequence,
          event.observation.durationMs,
        );
        modelRounds.push(event.observation);
        await notifyProjection();
        yield event;
        continue;
      }
      if (event.type === 'transcript.item') {
        if (event.message.role === 'assistant') {
          pendingPartialText = '';
          options.onPendingPartialText?.('');
        }
        if (event.message.role === 'assistant' && !event.message.toolCalls?.length)
          finalTranscriptMessage = event.message;
        else await prepared.onTranscriptItem?.(event.message);
        continue;
      }
      if (event.type === 'transcript.fact') {
        await prepared.onTranscriptFact?.(event.fact);
        continue;
      }
      // 计划事件只更新结构化投影并转发 SSE，不生成普通对话文本。
      if (event.type === 'plan.updated') {
        plan = {
          ...(event.explanation ? { explanation: event.explanation } : {}),
          plan: event.plan,
        };
        await notifyProjection();
        yield {
          type: 'plan.updated',
          messageId: prepared.assistantMessageId,
          explanation: event.explanation,
          plan: event.plan,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
        } as ChatStreamEvent;
        continue;
      }
      if (event.type === 'text.delta') {
        // 只记录首个文本增量；逐片打印 SSE delta 会淹没真正有用的链路日志。
        if (firstDeltaAt === undefined) {
          firstDeltaAt = Date.now();
          this.logger.log(
            `模型开始响应 | Run=${shortLogId(prepared.runId ?? 'none')} | 会话=${shortLogId(prepared.sessionId)} | Round=${event.roundSequence} | Block=${event.blockSequence} | 首字耗时=${formatLogDuration(firstDeltaAt - startedAt)}`,
            ChatService.name,
          );
        }
        const blockId = conversation.appendText(event);
        pendingPartialText += event.delta;
        options.onPendingPartialText?.(pendingPartialText);
        await notifyProjection();
        yield {
          type: 'message.delta',
          messageId: prepared.assistantMessageId,
          blockId,
          delta: event.delta,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
          ...(event.phase !== undefined ? { phase: event.phase } : {}),
        };
        continue;
      }
      if (event.type === 'reasoning.delta') {
        const blockId = conversation.appendReasoning(event);
        await notifyProjection();
        yield {
          type: 'reasoning.delta',
          messageId: prepared.assistantMessageId,
          blockId,
          delta: event.delta,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
        };
        continue;
      }
      if (event.type === 'text.phase.completed' || event.type === 'text.discarded') {
        const blockId =
          event.type === 'text.phase.completed'
            ? conversation.completeTextPhase(event)
            : conversation.discardText(event);
        if (!blockId) continue;
        if (event.type === 'text.discarded') {
          pendingPartialText = '';
          options.onPendingPartialText?.('');
        }
        await notifyProjection();
        yield {
          type:
            event.type === 'text.phase.completed' ? 'message.phase.completed' : 'message.discarded',
          messageId: prepared.assistantMessageId,
          blockId,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
          ...(event.type === 'text.phase.completed' ? { phase: event.phase } : {}),
        } as ChatStreamEvent;
        continue;
      }
      if (event.type === 'user.intervention') {
        const block = conversation.appendUserIntervention(event);
        await notifyProjection();
        yield {
          type: 'user.intervention',
          messageId: prepared.assistantMessageId,
          blockId: block.id,
          inputId: event.inputId,
          content: event.content,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
        };
        continue;
      }
      if (event.type === 'tool.started') {
        const isWebSearch = event.toolName === AGENT_TOOL_NAMES.webSearch;
        const isImageSearch = event.toolName === AGENT_TOOL_NAMES.imageSearch;
        const isToolSearch = event.toolName === AGENT_TOOL_NAMES.toolSearch;
        const isExternalTool = isExternalPresentation(event.toolName);
        const isFetch = event.toolName === AGENT_TOOL_NAMES.webFetch;
        const isApprovalTest = event.toolName === AGENT_TOOL_NAMES.approvalTest;
        const isCurrentTime = event.toolName === AGENT_TOOL_NAMES.getCurrentTime;
        const isMemoryWrite = event.toolName === AGENT_TOOL_NAMES.memoryWrite;
        const isFileSearch = event.toolName === AGENT_TOOL_NAMES.searchFile;
        const isFileRead =
          event.toolName === AGENT_TOOL_NAMES.readFile ||
          event.toolName === AGENT_TOOL_NAMES.readFileLines;
        const isCreateFile = event.toolName === AGENT_TOOL_NAMES.createFile;
        const isCreateReport = event.toolName === AGENT_TOOL_NAMES.createReport;
        const isPptExport = event.toolName === AGENT_TOOL_NAMES.pptExport;
        const isSandboxCommand = this.isSandboxCommandTool(event.toolName);
        const isBash = event.toolName === AGENT_TOOL_NAMES.bash;
        const isSkillsList = event.toolName === AGENT_TOOL_NAMES.skillsList;
        const isSkillsRead = event.toolName === AGENT_TOOL_NAMES.skillsRead;
        const isListMcpResources = event.toolName === AGENT_TOOL_NAMES.listMcpResources;
        const isListMcpResourceTemplates =
          event.toolName === AGENT_TOOL_NAMES.listMcpResourceTemplates;
        const isReadMcpResource = event.toolName === AGENT_TOOL_NAMES.readMcpResource;
        const isMcpAddServer = event.toolName === AGENT_TOOL_NAMES.mcpAddServer;
        const fetchInput = isFetch ? this.asWebFetchInput(event.input) : undefined;
        const searchInput = isWebSearch ? this.asSearchInput(event.input) : undefined;
        const imageSearchInput = isImageSearch
          ? this.asImageSearchInput(event.input)
          : undefined;
        const toolSearchInput = isToolSearch
          ? toolSearchInputSummarySchema.safeParse(event.input)
          : undefined;
        let toolSummary = searchInput?.query ?? imageSearchInput?.query ?? '';
        if (fetchInput) {
          toolSummary = `读取 ${fetchInput.urls.length} 个网页`;
        } else if (isToolSearch) {
          toolSummary =
            toolSearchInput?.success && toolSearchInput.data.query.trim()
              ? toolSearchInput.data.query.trim()
              : '检索扩展工具';
        } else if (isApprovalTest) {
          toolSummary = String((event.input as { message?: unknown }).message ?? '');
        } else if (isCurrentTime) {
          toolSummary = '获取当前日期和时间';
        } else if (isMemoryWrite) {
          const parsed = memoryWriteInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success ? formatMemoryWriteInputSummary(parsed.data) : '写入记忆';
        } else if (isFileSearch) {
          const parsed = fileSearchInputSchema.safeParse(event.input);
          toolSummary = parsed.success ? `搜索文件 ${parsed.data.fileId}` : '搜索文件';
        } else if (isFileRead) {
          toolSummary = this.fileReadToolSummary(event.toolName, event.input);
        } else if (isCreateFile) {
          const parsed = createFileInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success ? `生成 ${parsed.data.fileName}` : '生成文件';
        } else if (isCreateReport) {
          const parsed = createReportInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success ? `生成报告：${parsed.data.title}` : '生成报告';
        } else if (isPptExport) {
          const parsed = pptExportInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success
            ? `生成 PPT：${parsed.data.title}（${parsed.data.slideCount} 页）`
            : '生成 PPT';
        } else if (isSandboxCommand) {
          const parsed = executeCommandInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success
            ? event.toolName === AGENT_TOOL_NAMES.bash
              ? parsed.data.description
              : parsed.data.command
            : '终端命令';
        } else if (event.toolName === AGENT_TOOL_NAMES.jobList) {
          toolSummary = '列出后台 job';
        } else if (event.toolName === AGENT_TOOL_NAMES.jobOutput) {
          const parsed = jobOutputInputSchema.safeParse(event.input);
          toolSummary = parsed.success ? `读取 job ${parsed.data.job_id}` : '读取 job 输出';
        } else if (event.toolName === AGENT_TOOL_NAMES.jobKill) {
          const parsed = jobKillInputSchema.safeParse(event.input);
          toolSummary = parsed.success ? `终止 job ${parsed.data.job_id}` : '终止后台 job';
        } else if (isSkillsList) {
          const parsed = skillsListInputSummarySchema.safeParse(event.input);
          toolSummary =
            parsed.success && parsed.data.query?.trim()
              ? `检索技能：${parsed.data.query.trim()}`
              : '列出可用技能';
        } else if (isSkillsRead) {
          const parsed = skillsReadInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success ? `读取技能：${parsed.data.name}` : '读取技能';
        } else if (isListMcpResources) {
          const parsed = mcpResourcesListInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success ? `列出 ${parsed.data.server} 资源` : '列出 MCP 资源';
        } else if (isListMcpResourceTemplates) {
          const parsed = mcpResourcesListInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success
            ? `列出 ${parsed.data.server} 资源模板`
            : '列出 MCP 资源模板';
        } else if (isReadMcpResource) {
          const parsed = readMcpResourceInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success
            ? `读取 ${parsed.data.server} 资源：${parsed.data.uri}`
            : '读取 MCP 资源';
        } else if (isMcpAddServer) {
          const parsed = mcpAddServerInputSummarySchema.safeParse(event.input);
          toolSummary = parsed.success
            ? `添加 MCP 服务：${parsed.data.serverName}`
            : '添加 MCP 服务';
        } else if (isExternalTool) {
          toolSummary = externalToolInputSummary(event.toolName, event.input);
        }
        const bashStartedInput = isBash
          ? executeCommandInputSummarySchema.safeParse(event.input)
          : undefined;
        const bashStartTerminalView = bashStartedInput?.success
          ? buildBashTerminalView(
              this.bashTerminalViewInput(
                bashStartedInput.data,
                event.type === 'tool.started' ? event.bashTerminalInput : undefined,
              ),
            )
          : undefined;
        const mcpIconSrc = mcpIconSrcFromSnapshot(event.toolName, prepared.mcpSnapshot);
        const block = conversation.startTool({
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          summary: toolSummary,
          startedAt: event.startedAt,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
          ...(mcpIconSrc ? { iconSrc: mcpIconSrc } : {}),
          ...(bashStartTerminalView
            ? {
                presentation: 'terminal' as const,
                description: bashStartTerminalView.description,
                terminalView: bashStartTerminalView,
              }
            : {}),
        });
        await notifyProjection();
        if (fetchInput) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.webFetch,
            title: block.title,
            input: fetchInput,
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isApprovalTest) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.approvalTest,
            title: block.title,
            input: event.input as { message: string },
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isToolSearch) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.toolSearch,
            title: block.title,
            input: toolSearchInput?.success ? toolSearchInput.data : { query: '' },
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isCurrentTime) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.getCurrentTime,
            title: block.title,
            input: {},
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isMemoryWrite) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.memoryWrite,
            title: block.title,
            input: memoryWriteInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isFileSearch) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.searchFile,
            title: block.title,
            input: fileSearchInputSchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isFileRead) {
          yield this.fileReadStartedEvent(prepared.assistantMessageId, block, event);
        } else if (isCreateFile) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.createFile,
            title: block.title,
            input: createFileInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isCreateReport) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.createReport,
            title: block.title,
            input: createReportInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isPptExport) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.pptExport,
            title: block.title,
            input: pptExportInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isBash) {
          const parsed = executeCommandInputSummarySchema.parse(event.input);
          const terminalInput = this.bashTerminalViewInput(
            parsed,
            event.type === 'tool.started' ? event.bashTerminalInput : undefined,
          );
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.bash,
            title: block.title,
            input: parsed,
            presentation: 'terminal' as const,
            description: terminalInput.description,
            terminalView: buildBashTerminalView(terminalInput),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isSandboxCommand) {
          const parsed = executeCommandInputSummarySchema.parse(event.input);
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.executeCommand,
            title: block.title,
            input: parsed,
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (event.toolName === AGENT_TOOL_NAMES.jobList) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.jobList,
            title: block.title,
            input: jobListInputSchema.parse(event.input),
            presentation: 'job' as const,
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (event.toolName === AGENT_TOOL_NAMES.jobOutput) {
          const parsed = jobOutputInputSchema.parse(event.input);
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.jobOutput,
            title: block.title,
            input: parsed,
            presentation: 'job' as const,
            jobId: parsed.job_id,
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (event.toolName === AGENT_TOOL_NAMES.jobKill) {
          const parsed = jobKillInputSchema.parse(event.input);
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.jobKill,
            title: block.title,
            input: parsed,
            presentation: 'job' as const,
            jobId: parsed.job_id,
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isSkillsList) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.skillsList,
            title: block.title,
            input: skillsListInputSummarySchema.parse(event.input ?? {}),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isSkillsRead) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.skillsRead,
            title: block.title,
            input: skillsReadInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isListMcpResources) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.listMcpResources,
            title: block.title,
            input: mcpResourcesListInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isListMcpResourceTemplates) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.listMcpResourceTemplates,
            title: block.title,
            input: mcpResourcesListInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isReadMcpResource) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.readMcpResource,
            title: block.title,
            input: readMcpResourceInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isMcpAddServer) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.mcpAddServer,
            title: block.title,
            input: mcpAddServerInputSummarySchema.parse(event.input),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isWebSearch) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.webSearch,
            title: block.title,
            input: searchInput ?? { query: '' },
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isImageSearch) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.imageSearch,
            title: block.title,
            input: imageSearchInput ?? { query: '' },
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isExternalTool) {
          yield {
            type: 'tool.started',
            messageId: prepared.assistantMessageId,
            blockId: block.id,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.externalTool,
            publicName: event.toolName,
            subKind: externalSubKind(event.toolName),
            title: block.title,
            input: summarizeExternalToolInput(event.input),
            ...(mcpIconSrc ? { iconSrc: mcpIconSrc } : {}),
            startedAt: event.startedAt,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        }
        continue;
      }
      if (event.type === 'tool.completed') {
        const isWebSearch = event.toolName === AGENT_TOOL_NAMES.webSearch;
        const isImageSearch = event.toolName === AGENT_TOOL_NAMES.imageSearch;
        const isToolSearch = event.toolName === AGENT_TOOL_NAMES.toolSearch;
        const isExternalTool = isExternalPresentation(event.toolName);
        const isFetch = event.toolName === AGENT_TOOL_NAMES.webFetch;
        const isApprovalTest = event.toolName === AGENT_TOOL_NAMES.approvalTest;
        const isCurrentTime = event.toolName === AGENT_TOOL_NAMES.getCurrentTime;
        const isMemoryWrite = event.toolName === AGENT_TOOL_NAMES.memoryWrite;
        const isFileSearch = event.toolName === AGENT_TOOL_NAMES.searchFile;
        const isCreateFile = event.toolName === AGENT_TOOL_NAMES.createFile;
        const isCreateReport = event.toolName === AGENT_TOOL_NAMES.createReport;
        const isPptExport = event.toolName === AGENT_TOOL_NAMES.pptExport;
        const isSandboxCommand = this.isSandboxCommandTool(event.toolName);
        const isJobTool = this.isSandboxJobTool(event.toolName);
        const isBash = event.toolName === AGENT_TOOL_NAMES.bash;
        const isExecuteCommand = event.toolName === AGENT_TOOL_NAMES.executeCommand;
        const isSkillsList = event.toolName === AGENT_TOOL_NAMES.skillsList;
        const isSkillsRead = event.toolName === AGENT_TOOL_NAMES.skillsRead;
        const isListMcpResources = event.toolName === AGENT_TOOL_NAMES.listMcpResources;
        const isListMcpResourceTemplates =
          event.toolName === AGENT_TOOL_NAMES.listMcpResourceTemplates;
        const isReadMcpResource = event.toolName === AGENT_TOOL_NAMES.readMcpResource;
        const isMcpAddServer = event.toolName === AGENT_TOOL_NAMES.mcpAddServer;
        const isBuiltinPreviewTool = this.isBuiltinPreviewTool(event.toolName);
        const builtinPreviewResult = isBuiltinPreviewTool
          ? this.toBuiltinPreviewResult(event.toolName, event.input, event.output)
          : undefined;
        const genericOutputPreview =
          !isExternalTool &&
          !isWebSearch &&
          !isImageSearch &&
          !isFetch &&
          !isBash &&
          !isExecuteCommand &&
          !isToolSearch &&
          !isBuiltinPreviewTool
            ? externalToolOutputPreview(event.output)
            : undefined;
        const memoryWriteResult = isMemoryWrite
          ? memoryWriteResultSchema.parse(event.output)
          : undefined;
        const fetchResult = isFetch ? (event.output as WebFetchResult) : undefined;
        const jobToolResult = isJobTool ? this.toSandboxJobToolTextResult(event.output) : undefined;
        const searchResult = isWebSearch ? this.asSearchToolResult(event.output) : undefined;
        const imageSearchResult = isImageSearch
          ? this.asImageSearchToolResult(event.output)
          : undefined;
        const toolSearchResult = isToolSearch
          ? this.asToolSearchResultSummary(event.input, event.output)
          : undefined;
        const fileSearchResult = isFileSearch ? (event.output as FileSearchResult) : undefined;
        const fileReadResult =
          event.toolName === AGENT_TOOL_NAMES.readFile
            ? fileReadResultSchema.parse(event.output)
            : undefined;
        const fileReadLinesResult =
          event.toolName === AGENT_TOOL_NAMES.readFileLines
            ? (event.output as FileReadLinesResult)
            : undefined;
        const createFileResult = isCreateFile
          ? createFileResultSchema.parse(event.output)
          : undefined;
        const createReportResult = isCreateReport
          ? createReportResultSchema.parse(event.output)
          : undefined;
        const pptExportResult = isPptExport ? pptExportResultSchema.parse(event.output) : undefined;
        const sandboxCommandCompletion = isSandboxCommand
          ? this.parseSandboxCommandCompletion(event.output)
          : undefined;
        const executeCommandResult =
          sandboxCommandCompletion?.kind === 'foreground'
            ? sandboxCommandCompletion.result
            : undefined;
        const bashBackgroundResult =
          sandboxCommandCompletion?.kind === 'background'
            ? sandboxCommandCompletion.result
            : undefined;
        const fetchInput = isFetch ? this.asWebFetchInput(event.input) : undefined;
        const searchInput = isWebSearch ? this.asSearchInput(event.input) : undefined;
        const imageSearchInput = isImageSearch
          ? this.asImageSearchInput(event.input)
          : undefined;
        const externalOutputPreview = isExternalTool
          ? externalToolOutputPreview(event.output)
          : undefined;
        if (fetchResult && fetchInput) {
          projection.recordFetchCompleted({
            toolCallId: event.toolCallId,
            toolInput: fetchInput,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fetchResult,
          });
        } else if (searchResult) {
          projection.recordSearchCompleted({
            toolCallId: event.toolCallId,
            query: searchInput?.query ?? '',
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: searchResult,
          });
        } else if (imageSearchResult) {
          projection.recordImageSearchCompleted({
            toolCallId: event.toolCallId,
            toolInput: imageSearchInput ?? { query: '' },
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: imageSearchResult,
          });
        } else if (isExternalTool && externalOutputPreview) {
          const inputRecord = summarizeExternalToolInput(event.input);
          projection.recordExternalCompleted({
            toolCallId: event.toolCallId,
            publicName: event.toolName,
            subKind: externalSubKind(event.toolName),
            toolInput: Object.keys(inputRecord).length ? inputRecord : undefined,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            outputPreview: externalOutputPreview.preview,
            outputCharCount: externalOutputPreview.charCount,
          });
        } else if (isApprovalTest) {
          projection.recordApprovalTestCompleted({
            toolCallId: event.toolCallId,
            toolInput: event.input as { message: string },
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
        } else if (isCurrentTime) {
          projection.recordCurrentTimeCompleted({
            toolCallId: event.toolCallId,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
        } else if (jobToolResult && isJobTool) {
          const preview = externalToolOutputPreview(jobToolResult.text);
          if (event.toolName === AGENT_TOOL_NAMES.jobOutput) {
            projection.recordJobToolCompleted({
              toolCallId: event.toolCallId,
              toolName: AGENT_TOOL_NAMES.jobOutput,
              toolInput: jobOutputInputSchema.parse(event.input),
              completedAt: event.completedAt,
              durationMs: event.durationMs,
              outputPreview: preview.preview,
              outputCharCount: preview.charCount,
            });
          } else if (event.toolName === AGENT_TOOL_NAMES.jobKill) {
            projection.recordJobToolCompleted({
              toolCallId: event.toolCallId,
              toolName: AGENT_TOOL_NAMES.jobKill,
              toolInput: jobKillInputSchema.parse(event.input),
              completedAt: event.completedAt,
              durationMs: event.durationMs,
              outputPreview: preview.preview,
              outputCharCount: preview.charCount,
            });
          } else {
            projection.recordJobToolCompleted({
              toolCallId: event.toolCallId,
              toolName: AGENT_TOOL_NAMES.jobList,
              toolInput: jobListInputSchema.parse(event.input ?? {}),
              completedAt: event.completedAt,
              durationMs: event.durationMs,
              outputPreview: preview.preview,
              outputCharCount: preview.charCount,
            });
          }
        } else if (builtinPreviewResult) {
          this.recordBuiltinPreviewProjection(
            projection,
            event.toolName,
            event.toolCallId,
            event.input,
            event.completedAt,
            event.durationMs,
            builtinPreviewResult,
          );
        } else if (toolSearchResult) {
          const parsedInput = toolSearchInputSummarySchema.safeParse(event.input);
          const labels = toolSearchResult.matchedTools.map((name) => {
            if (!name.startsWith('mcp__')) return name;
            const rest = name.slice('mcp__'.length);
            const sep = rest.indexOf('__');
            return sep > 0 ? `${rest.slice(0, sep)} · ${rest.slice(sep + 2)}` : name;
          });
          projection.recordToolSearchCompleted({
            toolCallId: event.toolCallId,
            toolInput: parsedInput.success ? parsedInput.data : { query: toolSearchResult.query },
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            matchedTools: toolSearchResult.matchedTools,
            outputPreview: labels.length
              ? `找到 ${labels.length} 个工具：${labels.join('、')}`
              : '未找到匹配工具',
          });
        } else if (memoryWriteResult) {
          projection.recordMemoryWriteCompleted({
            toolCallId: event.toolCallId,
            toolInput: memoryWriteInputSummarySchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: memoryWriteResult,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
        } else if (fileSearchResult) {
          projection.recordFileSearchCompleted({
            toolCallId: event.toolCallId,
            toolInput: fileSearchInputSchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fileSearchResult,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
        } else if (fileReadResult) {
          projection.recordFileReadCompleted({
            toolCallId: event.toolCallId,
            toolInput: fileReadInputSchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fileReadResult,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
        } else if (fileReadLinesResult) {
          projection.recordFileReadLinesCompleted({
            toolCallId: event.toolCallId,
            toolInput: fileReadLinesInputSchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fileReadLinesResult,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
        } else if (createFileResult) {
          projection.recordCreateFileCompleted({
            toolCallId: event.toolCallId,
            toolInput: createFileInputSummarySchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: createFileResult,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
          conversation.appendArtifact({
            artifact: createFileResult.artifact,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          });
        } else if (createReportResult) {
          projection.recordCreateReportCompleted({
            toolCallId: event.toolCallId,
            toolInput: createReportInputSummarySchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: createReportResult,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
          conversation.appendArtifact({
            artifact: createReportResult.artifact,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          });
        } else if (pptExportResult) {
          projection.recordPptExportCompleted({
            toolCallId: event.toolCallId,
            toolInput: pptExportInputSummarySchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: pptExportResult,
            ...(genericOutputPreview
              ? {
                  outputPreview: genericOutputPreview.preview,
                  outputCharCount: genericOutputPreview.charCount,
                }
              : {}),
          });
          conversation.appendArtifact({
            artifact: pptExportResult.artifact,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          });
          if (pptExportResult.preview) {
            conversation.appendArtifact({
              artifact: pptExportResult.preview.artifact,
              roundId: event.roundId,
              roundSequence: event.roundSequence,
              blockSequence: event.blockSequence,
            });
          }
        } else if (executeCommandResult || bashBackgroundResult) {
          const preview = isBash
            ? undefined
            : externalToolOutputPreview(executeCommandResult ?? bashBackgroundResult);
          projection.recordExecuteCommandCompleted({
            toolCallId: event.toolCallId,
            toolName: isBash ? AGENT_TOOL_NAMES.bash : AGENT_TOOL_NAMES.executeCommand,
            toolInput: executeCommandInputSummarySchema.parse(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: executeCommandResult,
            outputPreview: preview?.preview,
            outputCharCount: preview?.charCount,
          });
          if (executeCommandResult?.collection?.status === 'collected') {
            conversation.appendArtifact({
              artifact: executeCommandResult.collection.artifact,
              roundId: event.roundId,
              roundSequence: event.roundSequence,
              blockSequence: event.blockSequence,
            });
          }
        }
        const bashCompletedInput = isBash
          ? executeCommandInputSummarySchema.safeParse(event.input)
          : undefined;
        const bashTerminalView =
          bashCompletedInput?.success && (executeCommandResult || bashBackgroundResult)
            ? this.bashTerminalViewForCompletion(
                this.bashTerminalViewInput(
                  bashCompletedInput.data,
                  event.type === 'tool.completed' ? event.bashTerminalInput : undefined,
                ),
                event.output,
              )
            : undefined;
        const blockId = conversation.completeTool({
          ...(event.widgets?.length ? { widgets: event.widgets } : {}),
          toolCallId: event.toolCallId,
          completedAt: event.completedAt,
          durationMs: event.durationMs,
          summary: this.completedToolSummary({
            fetchResult,
            isApprovalTest,
            isCurrentTime,
            memoryWriteResult,
            fileSearchResult,
            fileReadResult,
            fileReadLinesResult,
            createFileResult,
            createReportResult,
            pptExportResult,
            executeCommandResult,
            bashBackgroundResult,
            jobToolResult,
            jobToolName: isJobTool ? event.toolName : undefined,
            searchResult,
            imageSearchResult,
            toolSearchResult,
            builtinPreviewResult,
            externalTool: isExternalTool
              ? { publicName: event.toolName, input: event.input }
              : undefined,
          }),
          ...(bashTerminalView
            ? {
                presentation: 'terminal' as const,
                description: bashTerminalView.description,
                exitCode: bashTerminalView.exitCode,
                exitSignal: bashTerminalView.exitSignal,
                terminalView: bashTerminalView,
              }
            : {}),
        });
        await notifyProjection();
        if (fetchResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.webFetch,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fetchResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (jobToolResult && event.toolName === AGENT_TOOL_NAMES.jobList) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.jobList,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: jobToolResult,
            presentation: 'job' as const,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (jobToolResult && event.toolName === AGENT_TOOL_NAMES.jobOutput) {
          const parsed = jobOutputInputSchema.safeParse(event.input);
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.jobOutput,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: jobToolResult,
            presentation: 'job' as const,
            ...(parsed.success ? { jobId: parsed.data.job_id } : {}),
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (jobToolResult && event.toolName === AGENT_TOOL_NAMES.jobKill) {
          const parsed = jobKillInputSchema.safeParse(event.input);
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.jobKill,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: jobToolResult,
            presentation: 'job' as const,
            ...(parsed.success ? { jobId: parsed.data.job_id } : {}),
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (searchResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.webSearch,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: searchResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (imageSearchResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.imageSearch,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: imageSearchResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isApprovalTest) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.approvalTest,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: event.output as { echoed: string },
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (toolSearchResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.toolSearch,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: toolSearchResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isCurrentTime) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.getCurrentTime,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: event.output as {
              iso: string;
              date: string;
              time: string;
              timezone: 'Asia/Shanghai';
            },
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (memoryWriteResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.memoryWrite,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: memoryWriteResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (fileSearchResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.searchFile,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fileSearchResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (fileReadResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.readFile,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fileReadResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (fileReadLinesResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.readFileLines,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: fileReadLinesResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (createFileResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.createFile,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: createFileResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (createReportResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.createReport,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: createReportResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (pptExportResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.pptExport,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: pptExportResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (bashBackgroundResult && isBash) {
          const parsedInput = executeCommandInputSummarySchema.parse(event.input);
          const terminalInput = this.bashTerminalViewInput(
            parsedInput,
            event.type === 'tool.completed' ? event.bashTerminalInput : undefined,
          );
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.bash,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: bashBackgroundResult,
            presentation: 'terminal' as const,
            description: terminalInput.description,
            jobId: bashBackgroundResult.jobId,
            terminalView: buildBashTerminalView(terminalInput, bashBackgroundResult),
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (bashBackgroundResult) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.executeCommand,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: bashBackgroundResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (executeCommandResult && isBash) {
          const parsedInput = executeCommandInputSummarySchema.parse(event.input);
          const terminalInput = this.bashTerminalViewInput(
            parsedInput,
            event.type === 'tool.completed' ? event.bashTerminalInput : undefined,
          );
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.bash,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: executeCommandResult,
            presentation: 'terminal' as const,
            description: terminalInput.description,
            exitCode: executeCommandResult.exitCode,
            exitSignal: executeCommandResult.signal,
            terminalView: this.bashTerminalViewForCompletion(terminalInput, event.output),
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (executeCommandResult && isExecuteCommand) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.executeCommand,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: executeCommandResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (builtinPreviewResult && isSkillsList) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.skillsList,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: builtinPreviewResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (builtinPreviewResult && isSkillsRead) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.skillsRead,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: builtinPreviewResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (builtinPreviewResult && isListMcpResources) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.listMcpResources,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: builtinPreviewResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (builtinPreviewResult && isListMcpResourceTemplates) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.listMcpResourceTemplates,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: builtinPreviewResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (builtinPreviewResult && isReadMcpResource) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.readMcpResource,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: builtinPreviewResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (builtinPreviewResult && isMcpAddServer) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.mcpAddServer,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: builtinPreviewResult,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        } else if (isExternalTool && externalOutputPreview) {
          yield {
            type: 'tool.completed',
            messageId: prepared.assistantMessageId,
            blockId,
            toolCallId: event.toolCallId,
            toolName: AGENT_TOOL_NAMES.externalTool,
            publicName: event.toolName,
            subKind: externalSubKind(event.toolName),
            input: summarizeExternalToolInput(event.input),
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            result: event.widgets?.length
              ? { ...externalOutputPreview, widgets: event.widgets }
              : externalOutputPreview,
            roundId: event.roundId,
            roundSequence: event.roundSequence,
            blockSequence: event.blockSequence,
          };
        }
        continue;
      }
      if (event.type === 'tool.failed') {
        const toolInput = this.asProjectionInput(event.toolName, event.input);
        if (toolInput)
          projection.recordFailed({
            toolCallId: event.toolCallId,
            ...toolInput,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            code: event.code,
            detail: event.detail,
            retryable: event.retryable,
          });
        else if (isExternalPresentation(event.toolName)) {
          const inputRecord = summarizeExternalToolInput(event.input);
          projection.recordExternalTerminal(
            {
              toolCallId: event.toolCallId,
              publicName: event.toolName,
              subKind: externalSubKind(event.toolName),
              toolInput: Object.keys(inputRecord).length ? inputRecord : undefined,
              completedAt: event.completedAt,
              durationMs: event.durationMs,
              code: event.code,
              detail: event.detail,
              retryable: event.retryable,
            },
            'failed',
          );
        }
        const blockId = conversation.failTool({
          toolCallId: event.toolCallId,
          completedAt: event.completedAt,
          durationMs: event.durationMs,
          detail: event.detail,
        });
        await notifyProjection();
        yield {
          type: 'tool.failed',
          messageId: prepared.assistantMessageId,
          blockId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          completedAt: event.completedAt,
          durationMs: event.durationMs,
          code: event.code,
          detail: event.detail,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
          retryable: event.retryable,
        };
        continue;
      }
      if (event.type === 'tool.cancelled') {
        const toolInput = this.asProjectionInput(event.toolName, event.input);
        if (toolInput)
          projection.recordCancelled({
            toolCallId: event.toolCallId,
            ...toolInput,
            completedAt: event.completedAt,
            durationMs: event.durationMs,
            code: event.code,
            detail: event.detail,
          });
        else if (isExternalPresentation(event.toolName)) {
          const inputRecord = summarizeExternalToolInput(event.input);
          projection.recordExternalTerminal(
            {
              toolCallId: event.toolCallId,
              publicName: event.toolName,
              subKind: externalSubKind(event.toolName),
              toolInput: Object.keys(inputRecord).length ? inputRecord : undefined,
              completedAt: event.completedAt,
              durationMs: event.durationMs,
              code: event.code,
              detail: event.detail,
            },
            'cancelled',
          );
        }
        const blockId = conversation.cancelTool({
          toolCallId: event.toolCallId,
          completedAt: event.completedAt,
          durationMs: event.durationMs,
          detail: event.detail,
        });
        await notifyProjection();
        yield {
          type: 'tool.cancelled',
          messageId: prepared.assistantMessageId,
          blockId,
          toolCallId: event.toolCallId,
          toolName: event.toolName,
          completedAt: event.completedAt,
          durationMs: event.durationMs,
          code: event.code,
          detail: event.detail,
          roundId: event.roundId,
          roundSequence: event.roundSequence,
          blockSequence: event.blockSequence,
        };
        continue;
      }
      if (event.type !== 'run.completed') continue;
      content = event.content;
      toolCallCount = event.toolCallCount;
      if (event.reusedWidgets?.length) {
        conversation.attachWidgets(event.reusedWidgets);
      }
      if (event.compactionState) prepared.onCompactionState?.(event.compactionState);
      await notifyProjection();
    }

    if (!content.trim())
      throw new ServiceUnavailableException({
        code: AGENT_ERROR_CODES.modelEmptyResponse,
        detail: '模型没有返回可显示的文本，请稍后重试。',
      });
    let snapshot = projection.snapshot();
    const linkedContent = this.ensureSourceLinks(content, snapshot.sources);
    let finalTranscriptSuffix = '';
    // 当前搜索协议要求结果至少带可访问链接；模型未主动输出时补充去重后的来源列表。
    if (linkedContent.length > content.length) {
      const delta = linkedContent.slice(content.length);
      finalTranscriptSuffix = delta;
      const finalText = [...conversation.snapshot()]
        .reverse()
        .find((block) => block.type === 'text');
      const linkedBlock = {
        delta,
        roundId: finalText?.roundId ?? crypto.randomUUID(),
        roundSequence: finalText?.roundSequence ?? 1,
        blockSequence: finalText?.blockSequence ?? 0,
      };
      const blockId = conversation.appendText(linkedBlock);
      await notifyProjection();
      yield {
        type: 'message.delta',
        messageId: prepared.assistantMessageId,
        blockId,
        delta,
        roundId: linkedBlock.roundId,
        roundSequence: linkedBlock.roundSequence,
        blockSequence: linkedBlock.blockSequence,
      };
      content = linkedContent;
    }
    projection.markUsed(content);
    snapshot = projection.snapshot();
    if (finalTranscriptMessage)
      await prepared.onTranscriptItem?.({
        ...finalTranscriptMessage,
        content: `${finalTranscriptMessage.content ?? ''}${finalTranscriptSuffix}`,
      });
    await notifyProjection();
    this.logger.log(
      `回复完成 | Run=${shortLogId(prepared.runId ?? 'none')} | 会话=${shortLogId(prepared.sessionId)} | 总耗时=${formatLogDuration(Date.now() - startedAt)} | 输出=${content.length} 字 | 工具=${toolCallCount} 次`,
      ChatService.name,
    );
    yield { type: 'message.completed', messageId: prepared.assistantMessageId, model };
  }

  // 读取模型密钥，缺失时返回可操作的配置错误。
  private requireApiKey(): string {
    const key = this.config.get<string>(ENV_KEYS.openAiApiKey);
    if (!key)
      throw new ServiceUnavailableException({
        code: AGENT_ERROR_CODES.modelNotConfigured,
        detail: `请在 .env 中配置 ${ENV_KEYS.openAiApiKey} 后再发送消息。`,
      });
    return key;
  }

  // 从当前用户消息中提取公开 HTTP/HTTPS URL，供来源投影派生 provenance。
  private extractHttpUrls(content: string): string[] {
    return [...content.matchAll(/https?:\/\/[^\s<>'"\])}]+/giu)].map((match) =>
      match[0].replace(/[.,;:!?，。；：！？]+$/gu, ''),
    );
  }

  private asToolSearchResultSummary(
    input: unknown,
    output: unknown,
  ): { query: string; matchedTools: string[]; activatedCount: number } {
    const parsedInput = toolSearchInputSummarySchema.safeParse(input);
    const query = parsedInput.success ? parsedInput.data.query : '';
    const record =
      typeof output === 'object' && output !== null ? (output as Record<string, unknown>) : {};
    const rawTools = Array.isArray(record.tools) ? record.tools : [];
    const matchedTools = rawTools
      .map((item) =>
        typeof item === 'object' && item !== null && 'name' in item && typeof item.name === 'string'
          ? item.name
          : null,
      )
      .filter((name): name is string => Boolean(name));
    const activatedCandidates = Array.isArray(record.activatedCandidates)
      ? record.activatedCandidates.filter((name): name is string => typeof name === 'string')
      : [];
    return {
      query,
      matchedTools,
      activatedCount: activatedCandidates.length,
    };
  }

  // 从 Runtime 未知输入中读取网页搜索参数。
  private asSearchToolResult(output: unknown): SearchToolResult | undefined {
    if (typeof output !== 'object' || output === null) return undefined;
    if (!('results' in output) || !Array.isArray((output as SearchToolResult).results))
      return undefined;
    return output as SearchToolResult;
  }

  private asSearchInput(input: unknown): { query: string } {
    if (
      typeof input === 'object' &&
      input !== null &&
      'query' in input &&
      typeof input.query === 'string'
    )
      return { query: input.query };
    return { query: '' };
  }

  private asImageSearchToolResult(output: unknown): ImageSearchToolResult | undefined {
    const parsed = imageSearchToolResultSchema.safeParse(output);
    return parsed.success ? parsed.data : undefined;
  }

  private asImageSearchInput(input: unknown): ImageSearchInputSummary {
    const parsed = imageSearchInputSummarySchema.safeParse(input);
    if (parsed.success) return parsed.data;
    return this.asSearchInput(input);
  }

  // 从 Runtime 未知输入中读取批量网页 Fetch 参数。
  private asWebFetchInput(input: unknown): WebFetchInput {
    if (
      typeof input === 'object' &&
      input !== null &&
      'urls' in input &&
      Array.isArray(input.urls) &&
      input.urls.every((url) => typeof url === 'string')
    ) {
      const query = 'query' in input && typeof input.query === 'string' ? input.query : undefined;
      return { urls: input.urls, ...(query ? { query } : {}) };
    }
    return { urls: [] };
  }

  // 将 Runtime 工具名和输入收敛为研究投影支持的判别联合。
  private asProjectionInput(toolName: string, input: unknown) {
    if (toolName === AGENT_TOOL_NAMES.webFetch) {
      return { toolName: AGENT_TOOL_NAMES.webFetch, input: this.asWebFetchInput(input) } as const;
    }
    if (toolName === AGENT_TOOL_NAMES.webSearch) {
      return { toolName: AGENT_TOOL_NAMES.webSearch, input: this.asSearchInput(input) } as const;
    }
    if (toolName === AGENT_TOOL_NAMES.imageSearch) {
      return {
        toolName: AGENT_TOOL_NAMES.imageSearch,
        input: this.asImageSearchInput(input),
      } as const;
    }
    if (toolName === AGENT_TOOL_NAMES.toolSearch) {
      const parsed = toolSearchInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.toolSearch, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.searchFile) {
      const parsed = fileSearchInputSchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.searchFile, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.readFile) {
      const parsed = fileReadInputSchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.readFile, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.readFileLines) {
      const parsed = fileReadLinesInputSchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.readFileLines, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.createFile) {
      const parsed = createFileInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.createFile, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.createReport) {
      const parsed = createReportInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.createReport, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.getCurrentTime) {
      return { toolName: AGENT_TOOL_NAMES.getCurrentTime, input: {} } as const;
    }
    if (toolName === AGENT_TOOL_NAMES.jobOutput) {
      const parsed = jobOutputInputSchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.jobOutput, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.jobList) {
      const parsed = jobListInputSchema.safeParse(input ?? {});
      return parsed.success ? { toolName: AGENT_TOOL_NAMES.jobList, input: parsed.data } : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.jobKill) {
      const parsed = jobKillInputSchema.safeParse(input);
      return parsed.success ? { toolName: AGENT_TOOL_NAMES.jobKill, input: parsed.data } : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.skillsList) {
      const parsed = skillsListInputSummarySchema.safeParse(input ?? {});
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.skillsList, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.skillsRead) {
      const parsed = skillsReadInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.skillsRead, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.listMcpResources) {
      const parsed = mcpResourcesListInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.listMcpResources, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.listMcpResourceTemplates) {
      const parsed = mcpResourcesListInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.listMcpResourceTemplates, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.readMcpResource) {
      const parsed = readMcpResourceInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.readMcpResource, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.mcpAddServer) {
      const parsed = mcpAddServerInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.mcpAddServer, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.pptExport) {
      const parsed = pptExportInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.pptExport, input: parsed.data }
        : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.bash) {
      const parsed = executeCommandInputSummarySchema.safeParse(input);
      return parsed.success ? { toolName: AGENT_TOOL_NAMES.bash, input: parsed.data } : undefined;
    }
    if (toolName === AGENT_TOOL_NAMES.executeCommand) {
      const parsed = executeCommandInputSummarySchema.safeParse(input);
      if (parsed.success) return { toolName: AGENT_TOOL_NAMES.executeCommand, input: parsed.data };
      const raw = executeCommandInputSchema.safeParse(input);
      return raw.success
        ? {
            toolName: AGENT_TOOL_NAMES.executeCommand,
            input: toExecuteCommandInputSummary(raw.data),
          }
        : undefined;
    }
    if (
      toolName === AGENT_TOOL_NAMES.approvalTest &&
      typeof input === 'object' &&
      input !== null &&
      'message' in input &&
      typeof input.message === 'string'
    )
      return {
        toolName: AGENT_TOOL_NAMES.approvalTest,
        input: { message: input.message },
      } as const;
    if (toolName === AGENT_TOOL_NAMES.memoryWrite) {
      const parsed = memoryWriteInputSummarySchema.safeParse(input);
      return parsed.success
        ? { toolName: AGENT_TOOL_NAMES.memoryWrite, input: parsed.data }
        : undefined;
    }
    return undefined;
  }

  // 搜索回答缺少真实链接时追加少量可验证来源。
  private ensureSourceLinks(content: string, sources: ResearchSourceSnapshot[]): string {
    const preferred = sources.some((source) => source.kind === 'fetched')
      ? sources.filter((source) => source.kind === 'fetched')
      : sources;
    const sourceUrl = (source: ResearchSourceSnapshot): string =>
      source.kind === 'fetched' ? source.finalUrl : source.url;
    if (!preferred.length || preferred.some((source) => content.includes(sourceUrl(source))))
      return content;
    const links = preferred
      .slice(0, 5)
      .map(
        (source) =>
          `- [${source.title.replaceAll('[', '\\[').replaceAll(']', '\\]')}](${sourceUrl(source)})`,
      );
    const heading = preferred.some((source) => source.kind === 'fetched')
      ? '### 搜索来源'
      : '### 搜索线索';
    return `${content.trimEnd()}\n\n${heading}\n\n${links.join('\n')}`;
  }

  private observability(modelRounds: ModelRoundObservation[]): RunObservability {
    const sumNullable = (
      field: 'promptTokens' | 'completionTokens' | 'cachedTokens',
    ): number | null => {
      const values = modelRounds.map((round) => round[field]);
      return values.some((value) => value === null)
        ? null
        : values.reduce<number>((total, value) => total + (value ?? 0), 0);
    };
    return {
      version: 1,
      modelRounds: [...modelRounds],
      totals: {
        promptTokens: sumNullable('promptTokens'),
        completionTokens: sumNullable('completionTokens'),
        cachedTokens: sumNullable('cachedTokens'),
        estimatedPromptTokens: modelRounds.reduce(
          (total, round) => total + round.estimatedPromptTokens,
          0,
        ),
        modelRoundDurationMs: modelRounds.reduce((total, round) => total + round.durationMs, 0),
      },
    };
  }

  private isBuiltinPreviewTool(toolName: string): boolean {
    return (
      toolName === AGENT_TOOL_NAMES.skillsList ||
      toolName === AGENT_TOOL_NAMES.skillsRead ||
      toolName === AGENT_TOOL_NAMES.listMcpResources ||
      toolName === AGENT_TOOL_NAMES.listMcpResourceTemplates ||
      toolName === AGENT_TOOL_NAMES.readMcpResource ||
      toolName === AGENT_TOOL_NAMES.mcpAddServer
    );
  }

  private toBuiltinPreviewResult(
    toolName: string,
    input: unknown,
    output: unknown,
  ): BuiltinToolPreviewResult {
    const preview = externalToolOutputPreview(output);
    const record =
      typeof output === 'object' && output !== null ? (output as Record<string, unknown>) : {};
    if (toolName === AGENT_TOOL_NAMES.skillsList) {
      const count = Array.isArray(record.skills) ? record.skills.length : 0;
      return { ...preview, count, summary: `列出 ${count} 个技能` };
    }
    if (toolName === AGENT_TOOL_NAMES.skillsRead) {
      const parsed = skillsReadInputSummarySchema.safeParse(input);
      const name = parsed.success ? parsed.data.name : '';
      return { ...preview, summary: name ? `已读取技能 ${name}` : '已读取技能' };
    }
    if (toolName === AGENT_TOOL_NAMES.listMcpResources) {
      const count = Array.isArray(record.resources) ? record.resources.length : undefined;
      return {
        ...preview,
        ...(count !== undefined ? { count } : {}),
        summary: count !== undefined ? `找到 ${count} 个资源` : '已列出 MCP 资源',
      };
    }
    if (toolName === AGENT_TOOL_NAMES.listMcpResourceTemplates) {
      const count = Array.isArray(record.resourceTemplates)
        ? record.resourceTemplates.length
        : undefined;
      return {
        ...preview,
        ...(count !== undefined ? { count } : {}),
        summary: count !== undefined ? `找到 ${count} 个资源模板` : '已列出 MCP 资源模板',
      };
    }
    if (toolName === AGENT_TOOL_NAMES.readMcpResource) {
      const parsed = readMcpResourceInputSummarySchema.safeParse(input);
      return {
        ...preview,
        summary: parsed.success ? `已读取 ${parsed.data.server} 资源` : '已读取 MCP 资源',
      };
    }
    const serverName =
      typeof record.serverName === 'string'
        ? record.serverName
        : (mcpAddServerInputSummarySchema.safeParse(input).data?.serverName ?? '');
    const status = typeof record.status === 'string' ? record.status : '';
    const statusText =
      status === 'already_exists'
        ? `MCP 服务已存在：${serverName}`
        : serverName
          ? `已配置 MCP 服务 ${serverName}`
          : '已配置 MCP 服务';
    return { ...preview, summary: statusText };
  }

  private recordBuiltinPreviewProjection(
    projection: ResearchProjectionCollector,
    toolName: string,
    toolCallId: string,
    input: unknown,
    completedAt: string,
    durationMs: number,
    result: BuiltinToolPreviewResult,
  ): void {
    const common = {
      toolCallId,
      completedAt,
      durationMs,
      outputPreview: result.preview,
      outputCharCount: result.charCount,
      ...(result.count !== undefined ? { resultCount: result.count } : {}),
    };
    if (toolName === AGENT_TOOL_NAMES.skillsList) {
      projection.recordBuiltinPreviewCompleted({
        ...common,
        toolName: AGENT_TOOL_NAMES.skillsList,
        toolInput: skillsListInputSummarySchema.parse(input ?? {}),
      });
    } else if (toolName === AGENT_TOOL_NAMES.skillsRead) {
      projection.recordBuiltinPreviewCompleted({
        ...common,
        toolName: AGENT_TOOL_NAMES.skillsRead,
        toolInput: skillsReadInputSummarySchema.parse(input),
      });
    } else if (toolName === AGENT_TOOL_NAMES.listMcpResources) {
      projection.recordBuiltinPreviewCompleted({
        ...common,
        toolName: AGENT_TOOL_NAMES.listMcpResources,
        toolInput: mcpResourcesListInputSummarySchema.parse(input),
      });
    } else if (toolName === AGENT_TOOL_NAMES.listMcpResourceTemplates) {
      projection.recordBuiltinPreviewCompleted({
        ...common,
        toolName: AGENT_TOOL_NAMES.listMcpResourceTemplates,
        toolInput: mcpResourcesListInputSummarySchema.parse(input),
      });
    } else if (toolName === AGENT_TOOL_NAMES.readMcpResource) {
      projection.recordBuiltinPreviewCompleted({
        ...common,
        toolName: AGENT_TOOL_NAMES.readMcpResource,
        toolInput: readMcpResourceInputSummarySchema.parse(input),
      });
    } else if (toolName === AGENT_TOOL_NAMES.mcpAddServer) {
      projection.recordBuiltinPreviewCompleted({
        ...common,
        toolName: AGENT_TOOL_NAMES.mcpAddServer,
        toolInput: mcpAddServerInputSummarySchema.parse(input),
      });
    }
  }

  private isSandboxCommandTool(toolName: string): boolean {
    return toolName === AGENT_TOOL_NAMES.bash || toolName === AGENT_TOOL_NAMES.executeCommand;
  }

  private isSandboxJobTool(toolName: string): boolean {
    return (
      toolName === AGENT_TOOL_NAMES.jobOutput ||
      toolName === AGENT_TOOL_NAMES.jobList ||
      toolName === AGENT_TOOL_NAMES.jobKill
    );
  }

  private toSandboxJobToolTextResult(output: unknown): { text: string } {
    if (typeof output === 'string') return { text: output };
    return sandboxJobToolTextResultSchema.parse(output);
  }

  private parseSandboxCommandCompletion(
    output: unknown,
  ):
    | { kind: 'foreground'; result: ExecuteCommandPublicResult }
    | { kind: 'background'; result: BashBackgroundResult } {
    const stripped = this.stripSandboxStreams(output);
    const background = bashBackgroundResultSchema.safeParse(stripped);
    if (background.success) {
      return { kind: 'background', result: background.data };
    }
    return {
      kind: 'foreground',
      result: executeCommandPublicResultSchema.parse(stripped),
    };
  }

  private stripSandboxStreams(output: unknown): unknown {
    if (typeof output !== 'object' || output === null) return output;
    const record = { ...(output as Record<string, unknown>) };
    delete record.stdout;
    delete record.stderr;
    return record;
  }

  private bashTerminalViewInput(
    summary: BashInputSummary,
    full?: BashTerminalCommandInput,
  ): BashInputSummary {
    if (!full) return summary;
    return {
      ...summary,
      command: full.command,
      description: full.description,
      ...(full.workdir !== undefined ? { workdir: full.workdir } : {}),
    };
  }

  private bashTerminalViewForCompletion(
    input: BashInputSummary,
    output: unknown,
  ): BashTerminalView {
    const background = bashBackgroundResultSchema.safeParse(output);
    if (background.success) {
      return buildBashTerminalView(input, background.data);
    }
    const run = bashRunResultSchema.safeParse(output);
    if (run.success) {
      return buildBashTerminalView(input, run.data);
    }
    return buildBashTerminalView(input);
  }

  private userContentText(content: string | UserContentBlock[] | undefined): string {
    if (typeof content === 'string') return content;
    return (
      content
        ?.filter((block) => block.type === 'text')
        .map((block) => block.text)
        .join(' ') ?? ''
    );
  }

  private fileReadToolSummary(toolName: string, input: unknown): string {
    if (toolName === AGENT_TOOL_NAMES.readFile) {
      const parsed = fileReadInputSchema.safeParse(input);
      if (!parsed.success) return '读取文件';
      if (parsed.data.scope === 'file') return `读取文件 outline · ${parsed.data.fileId}`;
      if (parsed.data.scope === 'section') return `读取章节 ${parsed.data.sectionId ?? ''}`.trim();
      return `读取文件 ${parsed.data.startLine}-${parsed.data.endLine} 行`;
    }
    const parsed = fileReadLinesInputSchema.safeParse(input);
    return parsed.success
      ? `读取文件 ${parsed.data.startLine}-${parsed.data.endLine} 行`
      : '读取文件行';
  }

  private fileReadStartedEvent(
    messageId: string,
    block: { id: string; title: string },
    event: {
      toolCallId: string;
      toolName: string;
      input: unknown;
      startedAt: string;
      roundId: string;
      roundSequence: number;
      blockSequence: number;
    },
  ): ChatStreamEvent {
    if (event.toolName === AGENT_TOOL_NAMES.readFileLines) {
      return {
        type: 'tool.started',
        messageId,
        blockId: block.id,
        toolCallId: event.toolCallId,
        toolName: AGENT_TOOL_NAMES.readFileLines,
        title: block.title,
        input: fileReadLinesInputSchema.parse(event.input),
        startedAt: event.startedAt,
        roundId: event.roundId,
        roundSequence: event.roundSequence,
        blockSequence: event.blockSequence,
      };
    }
    return {
      type: 'tool.started',
      messageId,
      blockId: block.id,
      toolCallId: event.toolCallId,
      toolName: AGENT_TOOL_NAMES.readFile,
      title: block.title,
      input: fileReadInputSchema.parse(event.input),
      startedAt: event.startedAt,
      roundId: event.roundId,
      roundSequence: event.roundSequence,
      blockSequence: event.blockSequence,
    };
  }

  private completedToolSummary(input: {
    fetchResult?: WebFetchResult;
    isApprovalTest: boolean;
    isCurrentTime: boolean;
    memoryWriteResult?: ReturnType<typeof memoryWriteResultSchema.parse>;
    fileSearchResult?: FileSearchResult;
    fileReadResult?: FileReadResult;
    fileReadLinesResult?: FileReadLinesResult;
    createFileResult?: { file: { fileName: string } };
    createReportResult?: { report: { title: string } };
    pptExportResult?: {
      status: 'ok' | 'degraded';
      file: { fileName: string };
    };
    executeCommandResult?: { exitCode: number | null; collection?: { status: string } };
    bashBackgroundResult?: BashBackgroundResult;
    jobToolResult?: { text: string };
    jobToolName?: string;
    searchResult?: SearchToolResult;
    imageSearchResult?: ImageSearchToolResult;
    toolSearchResult?: { query: string; matchedTools: string[]; activatedCount: number };
    builtinPreviewResult?: BuiltinToolPreviewResult;
    externalTool?: { publicName: string; input: unknown };
  }): string {
    if (input.fetchResult) {
      const { stats } = input.fetchResult;
      return `成功 ${stats.succeededCount} 个，失败 ${stats.failedCount} 个，跳过 ${stats.skippedCount} 个，网络请求 ${stats.networkAttemptCount} 次，提取 ${stats.passageCount} 段原文`;
    }
    if (input.isApprovalTest) return '审批测试已完成';
    if (input.isCurrentTime) return '当前时间已获取';
    if (input.memoryWriteResult) return formatMemoryWriteResultSummary(input.memoryWriteResult);
    if (input.fileSearchResult) return `找到 ${input.fileSearchResult.matches.length} 个文件命中`;
    if (input.fileReadResult) {
      if (input.fileReadResult.scope === 'file') {
        return input.fileReadResult.sizeTier === 'small'
          ? '已读取小文件全文'
          : `已读取文件 outline（${input.fileReadResult.sections?.length ?? 0} 个 section）`;
      }
      if (input.fileReadResult.scope === 'section') {
        return `读取章节 ${input.fileReadResult.lines.length} 行`;
      }
      return `读取 ${input.fileReadResult.lines.length} 行文件内容`;
    }
    if (input.fileReadLinesResult)
      return `读取 ${input.fileReadLinesResult.lines.length} 行文件内容`;
    if (input.createFileResult) return `已生成 ${input.createFileResult.file.fileName}`;
    if (input.createReportResult) return `生成报告：${input.createReportResult.report.title}`;
    if (input.pptExportResult) {
      if (input.pptExportResult.status === 'ok')
        return `已生成 ${input.pptExportResult.file.fileName}`;
      return `PPT 已降级为 HTML：${input.pptExportResult.file.fileName}`;
    }
    if (input.bashBackgroundResult) {
      return `后台 job 已启动，job id：${input.bashBackgroundResult.jobId}`;
    }
    if (input.jobToolResult) {
      if (input.jobToolName === AGENT_TOOL_NAMES.jobList) return '已列出后台 job';
      if (input.jobToolName === AGENT_TOOL_NAMES.jobKill) return '已终止后台 job';
      if (input.jobToolName === AGENT_TOOL_NAMES.jobOutput) return '已读取 job 输出';
      return 'Job 工具已完成';
    }
    if (input.executeCommandResult) {
      const collected =
        input.executeCommandResult.collection?.status === 'collected' ? '，已收集输出文件' : '';
      return `命令完成，退出码 ${input.executeCommandResult.exitCode ?? '无'}${collected}`;
    }
    if (input.searchResult) {
      return `找到 ${input.searchResult.results?.length ?? 0} 个结果`;
    }
    if (input.imageSearchResult) {
      return `找到 ${input.imageSearchResult.results.length} 张配图`;
    }
    if (input.toolSearchResult) {
      const count = input.toolSearchResult.matchedTools.length;
      return count > 0 ? `找到 ${count} 个工具` : '未找到匹配工具';
    }
    if (input.builtinPreviewResult?.summary) {
      return input.builtinPreviewResult.summary;
    }
    if (input.externalTool) {
      return mcpToolBusinessSummary(
        input.externalTool.publicName,
        summarizeExternalToolInput(input.externalTool.input),
      );
    }
    return '工具调用已完成';
  }
}
