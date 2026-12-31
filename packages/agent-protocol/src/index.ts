import { z } from 'zod';
import { messageWidgetSchema } from './widgets/contracts.js';
import { AGENT_PROTOCOL_LIMITS, AGENT_TOOL_NAMES } from './common/constants.js';
import {
  fileSearchInputSchema,
  fileSearchResultSchema,
  fileReadLinesInputSchema,
  fileReadLinesResultSchema,
  fileReadInputSchema,
  fileReadResultSchema,
  createFileInputSummarySchema,
  createFileResultSchema,
  artifactRefSchema,
  createReportResultSchema,
  createReportInputSummarySchema,
} from './files/contracts.js';
import {
  bashInputSummarySchema,
  bashPublicToolResultSchema,
  bashTerminalViewSchema,
  executeCommandInputSummarySchema,
  jobKillInputSchema,
  jobListInputSchema,
  jobOutputInputSchema,
  sandboxJobToolTextResultSchema,
} from './sandbox/contracts.js';
import {
  pptExportInputSummarySchema,
  pptExportResultSchema,
} from './presentation/contracts.js';
export * from './common/problem.js';
export * from './common/status.js';
export * from './common/constants.js';
export * from './common/source-url.js';
export * from './sessions/contracts.js';
export * from './web-fetch/contracts.js';
export * from './files/contracts.js';
export * from './presentation/contracts.js';
export * from './sandbox/contracts.js';
export * from './sandbox/bash-render.js';
export * from './widgets/contracts.js';
export * from './mcp/contracts.js';
export * from './mcp/icons.js';
export * from './auth/contracts.js';
export * from './tools/external-tool.contracts.js';
export * from './tools/mcp-display.js';
export * from './memory/contracts.js';
import {
  memoryWriteInputSummarySchema,
  memoryWriteResultSchema,
} from './memory/contracts.js';
import {
  webFetchInputSchema,
  webFetchPassageSchema,
  webFetchResultSchema,
  webFetchStatsSchema,
} from './web-fetch/contracts.js';
import {
  externalToolInputSchema,
  externalToolOutputPreviewSchema,
  externalToolResultSchema,
  externalToolSubKindSchema,
} from './tools/external-tool.contracts.js';

// 标识当前前后端共享协议版本，协议发生不兼容变化时递增。
export const protocolVersion = '0.19.0';

// 计划步骤的有限状态集合，前后端只使用这三种状态。
export const planStepStatusSchema = z.enum(['pending', 'in_progress', 'completed']);
// 单个计划步骤的共享协议校验。
export const planStepSchema = z
  .object({
    step: z.string().trim().min(1).max(AGENT_PROTOCOL_LIMITS.planStepMaxLength),
    status: planStepStatusSchema,
  })
  .strict();
// 完整计划快照；每次 update_plan 调用都会整体替换旧快照。
export const planSnapshotSchema = z.object({
  explanation: z.string().trim().min(1).optional(),
  plan: z.array(planStepSchema).max(AGENT_PROTOCOL_LIMITS.planStepsMax),
});
// update_plan 的输入与服务端计划快照使用同一协议。
export const updatePlanInputSchema = planSnapshotSchema;

export const reasoningEffortSchema = z.enum(['off', 'low', 'high', 'max']);
export const reasoningCapabilitySchema = z.object({
  supported: z.boolean(),
  levels: z.array(reasoningEffortSchema),
  default: reasoningEffortSchema,
});
export const modelContextProfileSchema = z.object({
  contextWindowTokens: z.number().int().positive(),
  maxOutputTokens: z.number().int().positive(),
  compactionTriggerTokens: z.number().int().positive(),
  toolResultMaxTokens: z.number().int().positive(),
  toolResultsRoundBudgetTokens: z.number().int().positive(),
  tokenizer: z.literal('deepseek-v3'),
  source: z.string().min(1),
  verified: z.boolean(),
});
export const modelRunProfileSchema = z.object({
  provider: z.string().min(1),
  model: z.string().min(1),
  reasoningEffort: reasoningEffortSchema,
  reasoningFormat: z.string().min(1).optional(),
});

// 供应商实际 Usage 与本地估算严格分离；供应商未返回的字段必须保留为 null。
export const modelRoundObservationSchema = z.object({
  roundSequence: z.number().int().positive(),
  attempt: z.number().int().positive(),
  promptTokens: z.number().int().nonnegative().nullable(),
  completionTokens: z.number().int().nonnegative().nullable(),
  cachedTokens: z.number().int().nonnegative().nullable(),
  estimatedPromptTokens: z.number().int().nonnegative(),
  durationMs: z.number().int().nonnegative(),
  firstTokenAtMs: z.number().int().nonnegative().optional(),
  firstTokenKind: z.enum(['reasoning', 'text', 'tool_call']).optional(),
  finishReason: z.string().nullable(),
  incompleteReason: z.string().min(1).optional(),
});

export const runObservabilitySchema = z.object({
  version: z.literal(1),
  modelRounds: z.array(modelRoundObservationSchema),
  totals: z.object({
    promptTokens: z.number().int().nonnegative().nullable(),
    completionTokens: z.number().int().nonnegative().nullable(),
    cachedTokens: z.number().int().nonnegative().nullable(),
    estimatedPromptTokens: z.number().int().nonnegative(),
    modelRoundDurationMs: z.number().int().nonnegative(),
  }),
});
export const runContextDebugSchema = z.object({
  version: z.literal(1),
  roundSequence: z.number().int().positive(),
  attempt: z.number().int().positive(),
  estimatedInputTokens: z.number().int().nonnegative(),
  promptBudget: z.number().int().nonnegative().nullable(),
  compactionTriggered: z.boolean(),
  finalResponseOnly: z.boolean(),
  messages: z.array(z.unknown()),
  // 本轮模型输出，与发送给模型的 messages 分离，便于调试完整观察一轮输入/输出。
  response: z.unknown().optional(),
  tools: z.array(z.unknown()),
  mcp: z
    .object({
      catalogGeneration: z.number().int().nonnegative(),
      toolCount: z.number().int().nonnegative(),
      latchedToolCount: z.number().int().nonnegative().optional(),
      exposedToolCount: z.number().int().nonnegative().optional(),
      deferredCount: z.number().int().nonnegative().optional(),
      activatedCount: z.number().int().nonnegative().optional(),
    })
    .optional(),
  memoryInjection: z
    .object({
      includedMemoryIds: z.array(z.string()),
      includedSimilarities: z.record(z.number()).optional(),
      omitted: z.array(z.object({ memoryId: z.string().optional(), reason: z.string() })),
      tokenEstimate: z.number().int().nonnegative(),
      queryEmbedFailed: z.boolean().optional(),
    })
    .optional(),
});
export const publicModelConfigSchema = z.object({
  id: z.string().min(1),
  label: z.string().min(1),
  reasoning: reasoningCapabilitySchema,
  supportsVision: z.boolean().optional(),
  context: modelContextProfileSchema.optional(),
});
export const memoryIndexingStatusSchema = z.enum(['ready', 'pending', 'failed']);

export const memoryRecordViewSchema = z.object({
  memoryId: z.string().min(1),
  kind: z.string().min(1),
  title: z.string().min(1),
  summary: z.string().min(1),
  status: z.string().min(1),
  confidence: z.enum(['low', 'medium', 'high']),
  freshness: z.enum(['fresh', 'stale', 'unknown']),
  importance: z.enum(['low', 'medium', 'high']),
  indexingStatus: memoryIndexingStatusSchema,
  createdAt: z.string().datetime(),
  updatedAt: z.string().datetime(),
});

export const memoryListResponseSchema = z.object({
  memories: z.array(memoryRecordViewSchema),
  activeCount: z.number().int().nonnegative(),
});

export const memorySettingsViewSchema = z.object({
  allowAgentWrite: z.boolean(),
});

export const publicAgentConfigSchema = z.object({
  defaultModel: z.string().min(1),
  models: z.array(publicModelConfigSchema).min(1),
  capabilities: z
    .object({
      memoryRead: z.boolean(),
      memoryWrite: z.boolean(),
    })
    .optional(),
});

// 定义供应商适配层输出的标准化函数调用。
export const toolCallSchema = z.object({
  id: z.string().min(1),
  name: z.string().min(1),
  arguments: z.record(z.unknown()),
});

// 定义应用工具执行器返回的标准化结果。
export const toolResultSchema = z.object({
  toolCallId: z.string().min(1),
  content: z.string(),
  isError: z.boolean().default(false),
});

// 定义后端当前支持的搜索供应商标识。
export const searchProviderSchema = z.enum(['bocha', 'serp']);

// 定义不同搜索供应商归一化后的网页线索。
export const searchResultSchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  url: z.string().url(),
  domain: z.string().min(1),
  snippet: z.string(),
  publishedAt: z.string().optional(),
  source: z.string().optional(),
});

// 定义 web_search 返回给模型和前端的统一结果。
export const searchToolResultSchema = z.object({
  query: z.string().min(1),
  provider: searchProviderSchema,
  results: z.array(searchResultSchema).max(AGENT_PROTOCOL_LIMITS.searchResultsMax),
});

export const imageSearchOrientationSchema = z.enum(['landscape', 'portrait', 'square']);

export const imageSearchInputSummarySchema = z.object({
  query: z.string().min(1),
  orientation: imageSearchOrientationSchema.optional(),
  color: z.string().min(1).optional(),
  count: z.number().int().min(1).max(AGENT_PROTOCOL_LIMITS.imageSearchResultsMax).optional(),
});

export const imageSearchResultItemSchema = z.object({
  id: z.string().min(1),
  provider: z.string().min(1),
  url: z.string().min(1),
  sourceUrl: z.string().url().optional(),
  width: z.number().int().positive(),
  height: z.number().int().positive(),
  avgColor: z.string().optional(),
  alt: z.string().optional(),
  photographer: z.string().optional(),
  photographerUrl: z.string().url().optional(),
});

// 定义 image_search 返回给模型和前端的统一结果（屏蔽底层多图源差异）。
export const imageSearchToolResultSchema = z.object({
  query: z.string().min(1),
  providers: z.array(z.string().min(1)),
  results: z.array(imageSearchResultItemSchema).max(AGENT_PROTOCOL_LIMITS.imageSearchResultsMax),
});

// 定义 assistant metadata 中可恢复的工具执行摘要。
const toolExecutionBaseSchema = z.object({
  toolCallId: z.string().min(1),
  status: z.enum(['completed', 'failed', 'cancelled']),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime(),
  durationMs: z.number().int().nonnegative(),
  resultCount: z.number().int().nonnegative().optional(),
  succeededCount: z.number().int().nonnegative().optional(),
  failedCount: z.number().int().nonnegative().optional(),
  skippedCount: z.number().int().nonnegative().optional(),
  passageCount: z.number().int().nonnegative().optional(),
  networkAttemptCount: z.number().int().nonnegative().optional(),
  artifactId: z.string().min(1).optional(),
  previewArtifactId: z.string().min(1).optional(),
  outputRef: z.string().min(1).optional(),
  outputBytes: z.number().int().nonnegative().optional(),
  outputPreview: z.string().optional(),
  outputCharCount: z.number().int().nonnegative().optional(),
  error: z
    .object({
      code: z.string().min(1),
      detail: z.string().min(1),
      retryable: z.boolean().optional(),
    })
    .optional(),
});

export const toolSearchInputSummarySchema = z.object({
  query: z.string(),
  limit: z.number().int().min(1).max(20).optional(),
});

export const toolSearchResultSummarySchema = z.object({
  query: z.string(),
  matchedTools: z.array(z.string()),
  activatedCount: z.number().int().nonnegative(),
});

export const skillsListInputSummarySchema = z.object({
  query: z.string().optional(),
  limit: z.number().int().min(1).max(100).optional(),
});

export const skillsReadInputSummarySchema = z.object({
  name: z.string().min(1),
  version: z.string().optional(),
});

export const mcpResourcesListInputSummarySchema = z.object({
  server: z.string().min(1),
});

export const readMcpResourceInputSummarySchema = z.object({
  server: z.string().min(1),
  uri: z.string().min(1),
});

export const mcpAddServerInputSummarySchema = z.object({
  serverName: z.string().min(1),
  url: z.string().min(1),
  headerKeys: z.array(z.string()).optional(),
  enabled: z.boolean().optional(),
  defaultApproval: z.enum(['auto_execute', 'require_approval']).optional(),
});

export const builtinToolPreviewResultSchema = z.object({
  preview: z.string(),
  charCount: z.number().int().nonnegative(),
  truncated: z.boolean(),
  count: z.number().int().nonnegative().optional(),
  summary: z.string().optional(),
});

// 根据工具名约束可持久化的执行输入，防止搜索和读取参数混淆。
export const toolExecutionSnapshotSchema = z.discriminatedUnion('toolName', [
  toolExecutionBaseSchema.extend({
    toolName: z.literal('web_search'),
    input: z.object({ query: z.string().min(1) }),
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.imageSearch),
    input: imageSearchInputSummarySchema,
    imageResults: imageSearchToolResultSchema.shape.results.optional(),
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.toolSearch),
    input: toolSearchInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('create_report'),
    input: createReportInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('web_fetch'),
    input: webFetchInputSchema,
    stats: webFetchStatsSchema.optional(),
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('approval_test'),
    input: z.object({ message: z.string().min(1).max(500) }),
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('get_current_time'),
    input: z.object({}),
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.memoryWrite),
    input: memoryWriteInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('search_file'),
    input: fileSearchInputSchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('read_file_lines'),
    input: fileReadLinesInputSchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('read_file'),
    input: fileReadInputSchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('create_file'),
    input: createFileInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.pptExport),
    input: pptExportInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('execute_command'),
    input: executeCommandInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal('bash'),
    input: bashInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.jobOutput),
    input: jobOutputInputSchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.jobList),
    input: jobListInputSchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.jobKill),
    input: jobKillInputSchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.skillsList),
    input: skillsListInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.skillsRead),
    input: skillsReadInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.listMcpResources),
    input: mcpResourcesListInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.listMcpResourceTemplates),
    input: mcpResourcesListInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.readMcpResource),
    input: readMcpResourceInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.mcpAddServer),
    input: mcpAddServerInputSummarySchema,
  }),
  toolExecutionBaseSchema.extend({
    toolName: z.literal(AGENT_TOOL_NAMES.externalTool),
    publicName: z.string().min(1),
    subKind: externalToolSubKindSchema,
    input: externalToolInputSchema,
    outputPreview: externalToolOutputPreviewSchema.optional(),
    outputCharCount: z.number().int().nonnegative().optional(),
  }),
]);

// 标识来源 URL 在当前 assistant run 中如何进入模型规划范围。
export const sourceProvenanceSchema = z.enum([
  'user_provided',
  'search_clue',
  'model_proposed',
  'unknown',
]);

// 定义去重后保存的来源线索及其关联工具调用。
export const searchSourceSnapshotSchema = searchResultSchema.extend({
  kind: z.literal('clue').default('clue'),
  used: z.boolean(),
  provider: searchProviderSchema,
  provenance: sourceProvenanceSchema.default('search_clue'),
  retrievedAt: z.string().datetime(),
  toolCallIds: z.array(z.string().min(1)).min(1),
});

// 定义 assistant metadata 中可恢复的已读网页。
export const webFetchSourceSnapshotSchema = z.object({
  kind: z.literal('fetched'),
  used: z.boolean(),
  provenance: sourceProvenanceSchema.default('unknown'),
  id: z.string().min(1),
  requestedUrl: z.string().url(),
  finalUrl: z.string().url(),
  normalizedUrl: z.string().url(),
  title: z.string().min(1),
  author: z.string().min(1).optional(),
  publishedAt: z.string().min(1).optional(),
  language: z.string().min(1).optional(),
  contentType: z.string().min(1),
  retrievedAt: z.string().datetime(),
  contentHash: z.string().min(1),
  cacheStatus: z.enum(['hit', 'miss']),
  truncated: z.boolean(),
  passages: z.array(webFetchPassageSchema).max(AGENT_PROTOCOL_LIMITS.webFetchPassagesMax),
  toolCallIds: z.array(z.string().min(1)).min(1),
  contentRef: z.string().min(1).optional(),
  contentBytes: z.number().int().nonnegative().optional(),
});

// 定义调研 Workbench 可以恢复的线索和已读网页联合。
export const researchSourceSnapshotSchema = z.union([
  searchSourceSnapshotSchema,
  webFetchSourceSnapshotSchema,
]);

// 会话列表/详情恢复时携带的轻量来源摘要，避免在首屏加载完整 passages/snippet。
export const sourceSummarySchema = z.object({
  id: z.string().min(1),
  title: z.string().min(1),
  url: z.string().url(),
  domain: z.string().min(1),
  kind: z.enum(['clue', 'fetched']),
  used: z.boolean().default(false),
});

// 定义 assistant turn 中连续流式 Markdown 文本块。
// roundSequence + blockSequence 是业务展示顺序，不等同于 SSE event seq。
export const assistantTextBlockSchema = z.object({
  id: z.string().min(1),
  type: z.literal('text'),
  roundId: z.string().min(1).optional(),
  roundSequence: z.number().int().positive().optional(),
  blockSequence: z.number().int().nonnegative().optional(),
  content: z.string().min(1),
  phase: z.enum(['pending', 'process', 'final']).optional(),
});

export const assistantReasoningBlockSchema = z.object({
  id: z.string().min(1),
  type: z.literal('reasoning'),
  roundId: z.string().min(1),
  roundSequence: z.number().int().positive(),
  blockSequence: z.number().int().nonnegative(),
  content: z.string().min(1),
  startedAt: z.string().datetime().optional(),
  completedAt: z.string().datetime().optional(),
  durationMs: z.number().int().nonnegative().optional(),
});

// 定义 assistant turn 中可原位更新的透明工具活动块。
export const assistantToolActivityBlockSchema = z.object({
  id: z.string().min(1),
  type: z.literal('tool_activity'),
  widgets: z.array(messageWidgetSchema).max(20).optional(),
  /** @deprecated Legacy domain slice; preserved for historical session playback. */
  market: z.unknown().optional(),
  roundId: z.string().min(1).optional(),
  roundSequence: z.number().int().positive().optional(),
  blockSequence: z.number().int().nonnegative().optional(),
  toolCallId: z.string().min(1),
  toolName: z.string().min(1),
  status: z.enum(['running', 'completed', 'failed', 'cancelled']),
  title: z.string().min(1),
  summary: z.string().min(1).optional(),
  startedAt: z.string().datetime(),
  completedAt: z.string().datetime().optional(),
  durationMs: z.number().int().nonnegative().optional(),
  presentation: z.literal('terminal').optional(),
  description: z.string().min(1).optional(),
  exitCode: z.number().int().nullable().optional(),
  exitSignal: z.string().min(1).nullable().optional(),
  terminalView: bashTerminalViewSchema.optional(),
  /** MCP 工具图标原始 src（https / data URI；Web 经同源代理展示）。 */
  iconSrc: z.string().min(1).max(8192).optional(),
});

// 安全边界消费的 Steer，作为 assistant 流中的用户时间线节点保存。
export const assistantUserInterventionBlockSchema = z.object({
  id: z.string().min(1),
  type: z.literal('user_intervention'),
  roundId: z.string().min(1),
  roundSequence: z.number().int().positive(),
  blockSequence: z.number().int().nonnegative(),
  inputId: z.string().min(1),
  content: z.string().min(1),
});

export const assistantArtifactBlockSchema = artifactRefSchema.extend({
  id: z.string().min(1),
  type: z.literal('artifact'),
  roundId: z.string().min(1).optional(),
  roundSequence: z.number().int().positive().optional(),
  blockSequence: z.number().int().nonnegative().optional(),
});

// 约束文本和工具活动按真实发生顺序组成 assistant 内容时间线。
export const assistantContentBlockSchema = z.discriminatedUnion('type', [
  assistantTextBlockSchema,
  assistantReasoningBlockSchema,
  assistantToolActivityBlockSchema,
  assistantUserInterventionBlockSchema,
  assistantArtifactBlockSchema,
]);

// 定义 assistant 消息携带的轻量 Agent 与 Workbench 快照。
export const assistantAgentMetadataSchema = z.object({
  model: z.string().min(1),
  deliveryStatus: z.enum(['streaming', 'completed', 'failed', 'cancelled']).optional(),
  runId: z.string().min(1).optional(),
  draftVersion: z.number().int().nonnegative().optional(),
  lastEventSequence: z.number().int().nonnegative().optional(),
  blocks: z
    .array(assistantContentBlockSchema)
    .max(AGENT_PROTOCOL_LIMITS.assistantContentBlocksMax)
    .optional(),
  context: runContextDebugSchema.optional(),
  plan: planSnapshotSchema.optional(),
  error: z.object({ code: z.string().min(1), detail: z.string().min(1) }).optional(),
  agent: z
    .object({
      toolCallCount: z
        .number()
        .int()
        .nonnegative()
        .max(AGENT_PROTOCOL_LIMITS.agentMetadataExecutionsMax),
      executions: z
        .array(toolExecutionSnapshotSchema)
        .max(AGENT_PROTOCOL_LIMITS.agentMetadataExecutionsMax),
      sources: z.array(researchSourceSnapshotSchema).default([]),
      sourceSummaries: z.array(sourceSummarySchema).max(50).optional(),
      detailRef: z.string().min(1).optional(),
    })
    .optional(),
});

/** 会话列表等轻量读路径可能省略 model；恢复 Workbench 时使用。 */
export const assistantAgentMetadataRestoreSchema = assistantAgentMetadataSchema
  .omit({ model: true, agent: true })
  .extend({
    model: z.string().min(1).default('restored'),
    agent: z
      .object({
        toolCallCount: z
          .number()
          .int()
          .nonnegative()
          .max(AGENT_PROTOCOL_LIMITS.agentMetadataExecutionsMax)
          .default(0),
        executions: z
          .array(toolExecutionSnapshotSchema)
          .max(AGENT_PROTOCOL_LIMITS.agentMetadataExecutionsMax),
        sources: z.array(researchSourceSnapshotSchema).default([]),
        sourceSummaries: z.array(sourceSummarySchema).max(50).optional(),
        detailRef: z.string().min(1).optional(),
      })
      .optional(),
  });

export const assistantResearchProjectionSchema = z.object({
  executions: z
    .array(toolExecutionSnapshotSchema)
    .max(AGENT_PROTOCOL_LIMITS.agentProjectionExecutionsMax),
  sources: z.array(researchSourceSnapshotSchema),
  blocks: z
    .array(assistantContentBlockSchema)
    .max(AGENT_PROTOCOL_LIMITS.assistantContentBlocksMax)
    .default([]),
  context: runContextDebugSchema.optional(),
  plan: planSnapshotSchema.optional(),
});

export const runDetailResponseSchema = z.object({
  runId: z.string().min(1),
  messageId: z.string().min(1),
  schemaVersion: z.number().int().positive(),
  executions: z
    .array(toolExecutionSnapshotSchema)
    .max(AGENT_PROTOCOL_LIMITS.agentProjectionExecutionsMax),
  sources: z.array(researchSourceSnapshotSchema),
  blocks: z
    .array(assistantContentBlockSchema)
    .max(AGENT_PROTOCOL_LIMITS.assistantContentBlocksMax)
    .default([]),
  context: runContextDebugSchema.optional(),
  plan: planSnapshotSchema.optional(),
});

export const runToolOutputUrlResponseSchema = z.object({
  url: z.string().min(1),
  expiresInSeconds: z.number().int().positive(),
  byteSize: z.number().int().nonnegative(),
  contentType: z.string().min(1),
});

// 定义 Web SSE 客户端消费的标准增量事件；Round/Block 字段让实时、重放和历史恢复同序。
const toolStartedEventSchema = z.discriminatedUnion('toolName', [
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('web_search'),
    title: z.string().min(1),
    input: z.object({ query: z.string().min(1) }),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.imageSearch),
    title: z.string().min(1),
    input: imageSearchInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.toolSearch),
    title: z.string().min(1),
    input: toolSearchInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('get_current_time'),
    title: z.string().min(1),
    input: z.object({}),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.memoryWrite),
    title: z.string().min(1),
    input: memoryWriteInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('approval_test'),
    title: z.string().min(1),
    input: z.object({ message: z.string().min(1).max(500) }),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('web_fetch'),
    title: z.string().min(1),
    input: webFetchInputSchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('search_file'),
    title: z.string().min(1),
    input: fileSearchInputSchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('read_file_lines'),
    title: z.string().min(1),
    input: fileReadLinesInputSchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('read_file'),
    title: z.string().min(1),
    input: fileReadInputSchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('create_file'),
    title: z.string().min(1),
    input: createFileInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('create_report'),
    title: z.string().min(1),
    input: createReportInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.pptExport),
    title: z.string().min(1),
    input: pptExportInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('execute_command'),
    title: z.string().min(1),
    input: executeCommandInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('bash'),
    title: z.string().min(1),
    input: bashInputSummarySchema,
    presentation: z.literal('terminal').optional(),
    description: z.string().min(1).optional(),
    terminalView: bashTerminalViewSchema.optional(),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('job_output'),
    title: z.string().min(1),
    input: jobOutputInputSchema,
    presentation: z.literal('job').optional(),
    jobId: z.string().min(1).optional(),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('job_list'),
    title: z.string().min(1),
    input: jobListInputSchema,
    presentation: z.literal('job').optional(),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('job_kill'),
    title: z.string().min(1),
    input: jobKillInputSchema,
    presentation: z.literal('job').optional(),
    jobId: z.string().min(1).optional(),
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.skillsList),
    title: z.string().min(1),
    input: skillsListInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.skillsRead),
    title: z.string().min(1),
    input: skillsReadInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.listMcpResources),
    title: z.string().min(1),
    input: mcpResourcesListInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.listMcpResourceTemplates),
    title: z.string().min(1),
    input: mcpResourcesListInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.readMcpResource),
    title: z.string().min(1),
    input: readMcpResourceInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.mcpAddServer),
    title: z.string().min(1),
    input: mcpAddServerInputSummarySchema,
    startedAt: z.string().datetime(),
  }),
  z.object({
    type: z.literal('tool.started'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.externalTool),
    title: z.string().min(1),
    publicName: z.string().min(1),
    subKind: externalToolSubKindSchema,
    input: externalToolInputSchema,
    iconSrc: z.string().min(1).max(8192).optional(),
    startedAt: z.string().datetime(),
  }),
]);

const toolCompletedEventSchema = z.discriminatedUnion('toolName', [
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('web_search'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: searchToolResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.imageSearch),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: imageSearchToolResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('web_fetch'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: webFetchResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('approval_test'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: z.object({ echoed: z.string() }),
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.toolSearch),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: toolSearchResultSummarySchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('get_current_time'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: z.object({
      iso: z.string(),
      date: z.string(),
      time: z.string(),
      timezone: z.literal('Asia/Shanghai'),
    }),
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.memoryWrite),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: memoryWriteResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('search_file'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: fileSearchResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('read_file_lines'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: fileReadLinesResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('read_file'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: fileReadResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('create_file'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: createFileResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('create_report'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: createReportResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.pptExport),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: pptExportResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('execute_command'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: bashPublicToolResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('bash'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: bashPublicToolResultSchema,
    presentation: z.literal('terminal').optional(),
    description: z.string().min(1).optional(),
    exitCode: z.number().int().nullable().optional(),
    exitSignal: z.string().min(1).nullable().optional(),
    jobId: z.string().min(1).optional(),
    terminalView: bashTerminalViewSchema.optional(),
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('job_output'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: sandboxJobToolTextResultSchema,
    presentation: z.literal('job').optional(),
    jobId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('job_list'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: sandboxJobToolTextResultSchema,
    presentation: z.literal('job').optional(),
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal('job_kill'),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: sandboxJobToolTextResultSchema,
    presentation: z.literal('job').optional(),
    jobId: z.string().min(1).optional(),
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.skillsList),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: builtinToolPreviewResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.skillsRead),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: builtinToolPreviewResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.listMcpResources),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: builtinToolPreviewResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.listMcpResourceTemplates),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: builtinToolPreviewResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.readMcpResource),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: builtinToolPreviewResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.mcpAddServer),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: builtinToolPreviewResultSchema,
  }),
  z.object({
    type: z.literal('tool.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.literal(AGENT_TOOL_NAMES.externalTool),
    publicName: z.string().min(1),
    subKind: externalToolSubKindSchema,
    input: externalToolInputSchema,
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    result: externalToolResultSchema,
  }),
]);

// 定义 Web SSE 客户端消费的标准增量事件。
export const chatStreamEventSchema = z.union([
  z.object({
    type: z.literal('plan.updated'),
    messageId: z.string().min(1),
    explanation: z.string().optional(),
    plan: z.array(planStepSchema),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
  }),
  toolStartedEventSchema,
  toolCompletedEventSchema,
  z.object({
    type: z.literal('reasoning.delta'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    delta: z.string().min(1),
  }),
  z.object({
    type: z.literal('model.round.completed'),
    observation: modelRoundObservationSchema,
    context: runContextDebugSchema.optional(),
  }),
  z.object({
    type: z.literal('tool.failed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    code: z.string().min(1),
    detail: z.string().min(1),
    retryable: z.boolean(),
  }),
  z.object({
    type: z.literal('tool.cancelled'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    toolCallId: z.string().min(1),
    toolName: z.string().min(1),
    completedAt: z.string().datetime(),
    durationMs: z.number().int().nonnegative(),
    code: z.string().min(1),
    detail: z.string().min(1),
  }),
  z.object({
    type: z.literal('reasoning.delta'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    delta: z.string().min(1),
  }),
  z.object({
    type: z.literal('message.delta'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    delta: z.string().min(1),
    phase: z.enum(['pending', 'commentary', 'final_answer']).nullable().optional(),
  }),
  z.object({
    type: z.literal('message.phase.completed'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
    phase: z.enum(['commentary', 'final_answer']),
  }),
  z.object({
    type: z.literal('message.discarded'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('user.intervention'),
    messageId: z.string().min(1),
    blockId: z.string().min(1),
    inputId: z.string().min(1),
    content: z.string().min(1),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.literal('message.completed'),
    messageId: z.string().min(1),
    model: z.string().min(1),
  }),
  z.object({
    type: z.literal('stream.failed'),
    code: z.string().min(1),
    detail: z.string().min(1),
  }),
]);

export const agentRunStatusSchema = z.enum([
  'queued',
  'running',
  'cancel_requested',
  'completed',
  'failed',
  'cancelled',
]);
export const pendingUserInputKindSchema = z.enum(['follow_up', 'steer']);
export const pendingUserInputStatusSchema = z.enum([
  'pending',
  'consumed',
  'rejected',
  'cancelled',
]);
export const pendingUserInputViewSchema = z.object({
  id: z.string().min(1),
  kind: pendingUserInputKindSchema,
  status: pendingUserInputStatusSchema,
  content: z.string(),
  sequence: z.number().int().positive(),
});
export const runtimeControlStateSchema = z.enum([
  'running',
  'pause_requested',
  'paused',
  'resuming',
  'waiting_for_user',
  'completed',
  'cancel_requested',
  'cancelled',
  'failed',
]);
export const runtimePhaseSchema = z.enum(['tool_loop', 'final_answer', 'terminal']);
export const runtimeControlSnapshotSchema = z.object({
  runId: z.string().min(1),
  state: runtimeControlStateSchema,
  phase: runtimePhaseSchema,
  activeInterrupt: z.lazy(() => pendingInterruptSnapshotSchema).optional(),
});
export const clarificationRequestSchema = z
  .object({
    question: z.string().trim().min(1).max(AGENT_PROTOCOL_LIMITS.clarificationQuestionMaxLength),
    options: z
      .array(z.string().trim().min(1).max(AGENT_PROTOCOL_LIMITS.clarificationOptionMaxLength))
      .max(AGENT_PROTOCOL_LIMITS.clarificationOptionsMax)
      .default([]),
    allowFreeText: z.boolean(),
  })
  .superRefine((value, context) => {
    if (!value.allowFreeText && value.options.length === 0)
      context.addIssue({ code: z.ZodIssueCode.custom, message: '必须提供至少一个选项。' });
    if (new Set(value.options).size !== value.options.length)
      context.addIssue({ code: z.ZodIssueCode.custom, message: '选项不能重复。' });
  });
export const toolApprovalDecisionSchema = z.object({
  itemId: z.string().min(1),
  toolCallId: z.string().min(1),
  argumentsHash: z.string().min(1),
  decision: z.enum(['approve', 'reject']),
});
const clarificationInterruptSnapshotSchema = z.object({
  interruptId: z.string().min(1),
  runId: z.string().min(1),
  kind: z.literal('clarification'),
  status: z.enum(['pending', 'resolved', 'cancelled']),
  createdAt: z.string().datetime(),
  roundId: z.string().min(1),
  roundSequence: z.number().int().positive(),
  payload: clarificationRequestSchema,
});
const toolApprovalInterruptSnapshotSchema = z.object({
  interruptId: z.string().min(1),
  runId: z.string().min(1),
  kind: z.literal('tool_approval'),
  status: z.enum(['pending', 'resolved', 'cancelled']),
  createdAt: z.string().datetime(),
  roundId: z.string().min(1),
  roundSequence: z.number().int().positive(),
  payload: z.object({
    items: z.array(
      z.object({
        itemId: z.string().min(1),
        toolCallId: z.string().min(1),
        toolName: z.string().min(1),
        input: z.unknown(),
        argumentsHash: z.string().min(1),
      }),
    ),
  }),
});
export const interruptSnapshotSchema = z.discriminatedUnion('kind', [
  clarificationInterruptSnapshotSchema,
  toolApprovalInterruptSnapshotSchema,
]);
export const pendingInterruptSnapshotSchema = z.discriminatedUnion('kind', [
  clarificationInterruptSnapshotSchema.extend({ status: z.literal('pending') }),
  toolApprovalInterruptSnapshotSchema.extend({ status: z.literal('pending') }),
]);
export const assistantDeliveryStatusSchema = z.enum([
  'streaming',
  'completed',
  'failed',
  'cancelled',
]);
export const createRunRequestSchema = z.object({
  content: z.string().trim().min(1).max(AGENT_PROTOCOL_LIMITS.sessionChatContentMaxLength),
  idempotencyKey: z.string().min(1).max(200),
  model: z.string().min(1),
  reasoningEffort: reasoningEffortSchema.optional().default('high'),
  skillNames: z.array(z.string().regex(/^[a-z0-9][a-z0-9._-]*$/i)).max(8).optional(),
  attachmentId: z.string().min(1).optional(),
  attachmentIds: z
    .array(z.string().min(1))
    // 请求体只约束附件总数；图片与文件的分类上限由服务端按 fileKind 校验。
    .max(AGENT_PROTOCOL_LIMITS.sessionAttachmentsMax)
    .optional()
    .refine((ids) => !ids || new Set(ids).size === ids.length, '附件不能重复'),
  artifactVersionContext: z
    .object({
      seriesId: z.string().min(1),
      baseArtifactId: z.string().min(1),
      expectedCurrentArtifactId: z.string().min(1),
      changeSummary: z.string().trim().min(1).max(500).optional(),
    })
    .strict()
    .optional(),
  canvasContext: z
    .object({
      clientId: z.string().min(1).max(128),
      projectId: z.string().min(1).max(128),
    })
    .strict()
    .optional(),
});
export const createRunResponseSchema = z.object({
  sessionId: z.string().min(1),
  runId: z.string().min(1),
  userMessageId: z.string().min(1),
  assistantMessageId: z.string().min(1),
  status: agentRunStatusSchema,
  eventsUrl: z.string().min(1),
});
export const runSnapshotSchema = z.object({
  runId: z.string().min(1),
  sessionId: z.string().min(1),
  status: agentRunStatusSchema,
  profile: modelRunProfileSchema,
  assistantMessageId: z.string().min(1),
  assistantContent: z.string(),
  blocks: z.array(assistantContentBlockSchema),
  executions: z.array(toolExecutionSnapshotSchema),
  sources: z.array(researchSourceSnapshotSchema),
  toolCallCount: z.number().int().nonnegative(),
  lastEventSequence: z.number().int().nonnegative(),
  observability: runObservabilitySchema.optional(),
  context: runContextDebugSchema.optional(),
  plan: planSnapshotSchema.optional(),
  error: z.object({ code: z.string().min(1), detail: z.string().min(1) }).optional(),
  createdAt: z.string().datetime(),
  startedAt: z.string().datetime().optional(),
  endedAt: z.string().datetime().optional(),
  control: runtimeControlSnapshotSchema.optional(),
  activeInterrupt: pendingInterruptSnapshotSchema.optional(),
  pendingUserInputs: z.array(pendingUserInputViewSchema).optional(),
});
export const runEventPayloadSchema = z.union([
  chatStreamEventSchema,
  runSnapshotSchema,
  z.object({ status: agentRunStatusSchema }),
  z.object({ code: z.string().min(1), detail: z.string().min(1) }),
  z.object({
    type: z.literal('plan.updated'),
    explanation: z.string().optional(),
    plan: z.array(planStepSchema),
    roundId: z.string().min(1),
    roundSequence: z.number().int().positive(),
    blockSequence: z.number().int().nonnegative(),
  }),
  z.object({
    type: z.enum([
      'run.pause_requested',
      'run.paused',
      'run.resuming',
      'run.resumed',
      'run.phase_changed',
    ]),
    control: runtimeControlSnapshotSchema,
    activeInterrupt: pendingInterruptSnapshotSchema.optional(),
  }),
  z.object({
    type: z.enum([
      'interrupt.created',
      'interrupt.resolved',
      'interrupt.cancelled',
      'run.waiting_for_user',
    ]),
    control: runtimeControlSnapshotSchema,
    interrupt: interruptSnapshotSchema,
  }),
  // Pending input updates currently carry the complete pending-input projection.
  z.object({
    type: z.literal('user_input.updated'),
    pendingUserInputs: z.array(pendingUserInputViewSchema),
    appliedSteerIds: z.array(z.string().min(1)).optional(),
    demotedSteerIds: z.array(z.string().min(1)).optional(),
    boundaryRoundSequence: z.number().int().positive().optional(),
  }),
]);
// RunStreamEvent.seq 只负责传输去重、gap detection 与 Checkpoint 水位；
// Snapshot Event 使用所携 Snapshot 的水位，不代表又发生了一次新的业务变化。
export const runStreamEventSchema = z.object({
  // C2-A keeps one-step read compatibility for streams emitted by a C1 server.
  // New producers always emit the current protocolVersion.
  version: z.union([
    z.literal(protocolVersion),
    z.literal('0.18.0'),
    z.literal('0.14.0'),
    z.literal('0.13.0'),
  ]),
  eventId: z.string().min(1),
  seq: z.number().int().nonnegative(),
  sessionId: z.string().min(1),
  runId: z.string().min(1),
  type: z.enum([
    'run.snapshot',
    'run.started',
    'model.round.completed',
    'reasoning.delta',
    'message.delta',
    'message.phase.completed',
    'message.discarded',
    'user.intervention',
    'plan.updated',
    'tool.started',
    'tool.completed',
    'tool.failed',
    'tool.cancelled',
    'run.cancel_requested',
    'run.completed',
    'run.failed',
    'run.cancelled',
    'run.pause_requested',
    'run.paused',
    'run.resuming',
    'run.resumed',
    'run.phase_changed',
    'interrupt.created',
    'interrupt.resolved',
    'interrupt.cancelled',
    'run.waiting_for_user',
    'user_input.updated',
    'plan.updated',
  ]),
  occurredAt: z.string().datetime(),
  payload: runEventPayloadSchema,
});
export const cancelRunResponseSchema = z.object({
  runId: z.string().min(1),
  status: z.enum(['cancel_requested', 'cancelled', 'completed', 'failed']),
});
export const runControlCommandSchema = z.discriminatedUnion('type', [
  z.object({ type: z.enum(['pause', 'resume', 'cancel']) }),
  z.object({
    type: z.literal('respond'),
    interruptId: z.string().min(1),
    payload: z.object({ answer: z.string().trim().min(1) }),
  }),
  z.object({
    type: z.literal('approve'),
    interruptId: z.string().min(1),
    decisions: z.array(toolApprovalDecisionSchema).min(1),
  }),
  z.object({
    type: z.literal('reject'),
    interruptId: z.string().min(1),
    decisions: z.array(toolApprovalDecisionSchema).min(1),
  }),
]);
export const runControlResponseSchema = z.object({
  runId: z.string().min(1),
  control: runtimeControlSnapshotSchema,
  snapshot: runSnapshotSchema,
});

export type ReasoningEffort = z.infer<typeof reasoningEffortSchema>;
export type ReasoningCapability = z.infer<typeof reasoningCapabilitySchema>;
export type ModelRunProfile = z.infer<typeof modelRunProfileSchema>;
export type ModelContextProfile = z.infer<typeof modelContextProfileSchema>;
export type ModelRoundObservation = z.infer<typeof modelRoundObservationSchema>;
export type RunObservability = z.infer<typeof runObservabilitySchema>;
export type RunContextDebug = z.infer<typeof runContextDebugSchema>;
export type RuntimeControlSnapshot = z.infer<typeof runtimeControlSnapshotSchema>;
export type ClarificationRequest = z.infer<typeof clarificationRequestSchema>;
export type ToolApprovalDecision = z.infer<typeof toolApprovalDecisionSchema>;
export type InterruptSnapshot = z.infer<typeof interruptSnapshotSchema>;
export type PendingInterruptSnapshot = z.infer<typeof pendingInterruptSnapshotSchema>;
export type InterruptKind = InterruptSnapshot['kind'];
export type RunControlCommand = z.infer<typeof runControlCommandSchema>;
export type RunControlResponse = z.infer<typeof runControlResponseSchema>;
export type PublicAgentConfig = z.infer<typeof publicAgentConfigSchema>;
export type PublicModelConfig = z.infer<typeof publicModelConfigSchema>;
export type MemoryRecordView = z.infer<typeof memoryRecordViewSchema>;
export type MemoryWriteInputSummary = z.infer<typeof memoryWriteInputSummarySchema>;
export type MemoryWriteResult = z.infer<typeof memoryWriteResultSchema>;
export type MemoryListResponse = z.infer<typeof memoryListResponseSchema>;
export type MemorySettingsView = z.infer<typeof memorySettingsViewSchema>;
export type ToolSearchInputSummary = z.infer<typeof toolSearchInputSummarySchema>;
export type ToolSearchResultSummary = z.infer<typeof toolSearchResultSummarySchema>;
export type SkillsListInputSummary = z.infer<typeof skillsListInputSummarySchema>;
export type SkillsReadInputSummary = z.infer<typeof skillsReadInputSummarySchema>;
export type McpResourcesListInputSummary = z.infer<typeof mcpResourcesListInputSummarySchema>;
export type ReadMcpResourceInputSummary = z.infer<typeof readMcpResourceInputSummarySchema>;
export type McpAddServerInputSummary = z.infer<typeof mcpAddServerInputSummarySchema>;
export type BuiltinToolPreviewResult = z.infer<typeof builtinToolPreviewResultSchema>;
export type ToolCall = z.infer<typeof toolCallSchema>;
export type ToolResult = z.infer<typeof toolResultSchema>;
export type ChatStreamEvent = z.infer<typeof chatStreamEventSchema>;
export type SearchProvider = z.infer<typeof searchProviderSchema>;
export type SearchResult = z.infer<typeof searchResultSchema>;
export type SearchToolResult = z.infer<typeof searchToolResultSchema>;
export type ImageSearchOrientation = z.infer<typeof imageSearchOrientationSchema>;
export type ImageSearchInputSummary = z.infer<typeof imageSearchInputSummarySchema>;
export type ImageSearchResultItem = z.infer<typeof imageSearchResultItemSchema>;
export type ImageSearchToolResult = z.infer<typeof imageSearchToolResultSchema>;
export type ToolExecutionSnapshot = z.infer<typeof toolExecutionSnapshotSchema>;
export type SourceProvenance = z.infer<typeof sourceProvenanceSchema>;
export type SearchSourceSnapshot = z.infer<typeof searchSourceSnapshotSchema>;
export type WebFetchSourceSnapshot = z.infer<typeof webFetchSourceSnapshotSchema>;
export type ResearchSourceSnapshot = z.infer<typeof researchSourceSnapshotSchema>;
export type SourceSummary = z.infer<typeof sourceSummarySchema>;
export type AssistantAgentMetadata = z.infer<typeof assistantAgentMetadataSchema>;
export type AssistantAgentMetadataRestore = z.infer<typeof assistantAgentMetadataRestoreSchema>;
export type AssistantResearchProjection = z.infer<typeof assistantResearchProjectionSchema>;
export type RunDetailResponse = z.infer<typeof runDetailResponseSchema>;
export type RunToolOutputUrlResponse = z.infer<typeof runToolOutputUrlResponseSchema>;
export type AssistantTextBlock = z.infer<typeof assistantTextBlockSchema>;
export type AssistantReasoningBlock = z.infer<typeof assistantReasoningBlockSchema>;
export type AssistantToolActivityBlock = z.infer<typeof assistantToolActivityBlockSchema>;
export type AssistantUserInterventionBlock = z.infer<typeof assistantUserInterventionBlockSchema>;
export type AssistantArtifactBlock = z.infer<typeof assistantArtifactBlockSchema>;
export type AssistantContentBlock = z.infer<typeof assistantContentBlockSchema>;
export type AgentRunStatus = z.infer<typeof agentRunStatusSchema>;
export type PendingUserInputKind = z.infer<typeof pendingUserInputKindSchema>;
export type PendingUserInputStatus = z.infer<typeof pendingUserInputStatusSchema>;
export type PendingUserInputView = z.infer<typeof pendingUserInputViewSchema>;
export type AssistantDeliveryStatus = z.infer<typeof assistantDeliveryStatusSchema>;
export type CreateRunRequest = z.infer<typeof createRunRequestSchema>;
export type CreateRunResponse = z.infer<typeof createRunResponseSchema>;
export type RunSnapshot = z.infer<typeof runSnapshotSchema>;
export type PlanStepStatus = z.infer<typeof planStepStatusSchema>;
export type PlanStep = z.infer<typeof planStepSchema>;
export type PlanSnapshot = z.infer<typeof planSnapshotSchema>;
export type RunStreamEvent = z.infer<typeof runStreamEventSchema>;
export type CancelRunResponse = z.infer<typeof cancelRunResponseSchema>;
export * from './projects/contracts.js';
