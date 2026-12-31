// 集中维护跨前后端共享的协议限制，避免表单与接口约束漂移。

/** 用户上传与 Agent 生成文件的统一体积上限（字节）。 */
export const AGENT_FILE_MAX_BYTES = 20 * 1024 * 1024;

export const AGENT_PROTOCOL_LIMITS = {
  // Session 标题和侧栏编辑框允许的最大字符数。
  sessionTitleMaxLength: 28,
  // 单次会话聊天请求允许提交的最大 Markdown 字符数。
  sessionChatContentMaxLength: 100_000,
  // 单条消息允许绑定的最大图片数量；与文本文件分开计算。
  sessionImageAttachmentsMax: 9,
  // 单条消息允许绑定的最大非图片附件数量；与图片分开计算。
  sessionFileAttachmentsMax: 4,
  // 单条消息允许绑定的附件总数上限；仅作为请求体边界，业务上限由图片/文件分别校验。
  sessionAttachmentsMax: 13,
  // 单次 Agent 运行的提示性工具调用参考值；Run 主收敛由 Tool Turn 分池，不能作为持久化硬顶。
  agentToolMaxCalls: 40,
  // Run 展示投影（executions）持久化上限；须覆盖调查+交付阶段真实可产生的调用数，超出时由归档层折叠。
  agentProjectionExecutionsMax: 128,
  // assistant metadata 中 agent 快照（executions / toolCallCount）读路径上限；须覆盖调查+交付阶段持久化的历史 Run。
  agentMetadataExecutionsMax: 128,
  // 调查阶段带业务工具的 Model Turn 上限（同轮多 call 计 1 turn）。
  agentInvestigationToolTurnMax: 40,
  // 交付阶段带业务工具的 Model Turn 上限（仅 create_file / create_report）。
  agentDeliveryToolTurnMax: 3,
  // 单条 assistant 消息允许持久化的有序内容块总数。
  assistantContentBlocksMax: 128,
  // 单次网页搜索允许提交的查询字符串最大长度。
  searchQueryMaxLength: 500,
  // 单次网页搜索向模型返回的最大结果数。
  searchResultsMax: 10,
  // 单次网页读取允许提交的最大 URL 数量。
  webFetchUrlsMax: 5,
  // 单次网页读取允许提交的证据查询最大长度。
  webFetchQueryMaxLength: 500,
  // 单个网页读取结果允许保存的最大 Passage 数量。
  webFetchPassagesMax: 6,
  // 单次文件搜索和行读取的输入、结果边界；正文按需进入 Context，不能无界返回。
  fileSearchQueryMaxLength: 500,
  fileSearchResultsMax: 8,
  fileSearchContextLines: 1,
  fileReadLinesMax: 150,
  fileReadResultMaxCharacters: 24_000,
  /** scope=file 小文件全文阈值（Unicode code points）；超出则返回 outline。 */
  fileReadSmallMaxCodePoints: 4_000,
  /** 大文件 read(scope=file) outline 可选 head/tail 预览行数。 */
  fileReadOutlinePreviewLines: 12,
  // 用户上传与生成产物允许的最大字节数（与 AGENT_FILE_MAX_BYTES 一致）。
  agentFileMaxBytes: AGENT_FILE_MAX_BYTES,
  // 用户上传文件解析为正文后的最大 Unicode 字符数（code points）；对用户提示优先展示体积上限。
  uploadParsedContentMaxCodePoints: 60_000,
  generatedFileMaxBytes: AGENT_FILE_MAX_BYTES,
  generatedFileMaxCodePoints: 40_000,
  // 正式报告与工具轮输出预算对齐，避免把超长正文塞进单次 tool-call JSON。
  createReportMaxCodePoints: 16_000,
  // AI PPT 单次输入上限：10 页或约 3 万字符，避免把 deck plan 塞满单次工具调用。
  pptExportMaxSlides: 20,
  pptExportMaxCodePoints: 30_000,
  generatedWorkbookMaxSheets: 10,
  generatedWorkbookMaxRowsPerSheet: 5_000,
  generatedWorkbookMaxCells: 100_000,
  generatedWorkbookMaxCellCodePoints: 32_000,
  clarificationQuestionMaxLength: 2_000,
  clarificationOptionsMax: 12,
  clarificationOptionMaxLength: 500,
  // 单个计划允许的最大步骤数，防止计划占满上下文或浮窗。
  planStepsMax: 20,
  // 单个步骤文本的最大长度，限制模型输出和持久化体积。
  planStepMaxLength: 500,
  // 计划快照序列化后的最大 UTF-8 字节数。
  planJsonMaxBytes: 16_384,
  // 外部/MCP 工具结果写入 SSE 与 execution 快照时的预览上限（Workbench 全量展示，仅超大结果截断）。
  externalToolOutputPreviewMax: 131_072,
  // Run 工具输出 COS 归档分级（与 docs/39 §4 对齐）。
  toolOutputInlineMaxBytes: 8192,
  toolOutputCosMinBytes: 8192,
  toolOutputCosRequiredBytes: 262_144,
  toolOutputPreviewMaxBytes: 8192,
  // AgentRunDetail.researchProjection 归档后 UTF-8 字节上限（防御性）。
  researchProjectionMaxBytes: 512_000,
  // 图片搜索单次返回的最大图片数量。
  imageSearchResultsMax: 5,
} as const;

// 集中维护协议中稳定的工具标识。
export const AGENT_TOOL_NAMES = {
  // 网页检索工具在 Function Calling 协议中的稳定名称。
  webSearch: 'web_search',
  // 图片检索工具在 Function Calling 协议中的稳定名称。
  imageSearch: 'image_search',
  // 网页读取工具在 Function Calling 协议中的稳定名称。
  webFetch: 'web_fetch',
  searchFile: 'search_file',
  listProjectFiles: 'list_project_files',
  stageProjectFiles: "stage_project_files",
  readFile: 'read_file',
  /** @deprecated 仅历史 transcript / 别名解析；新调用使用 read_file。 */
  readFileLines: 'read_file_lines',
  // 无副作用的审批链路验证工具；生产工具策略保持不变。
  approvalTest: 'approval_test',
  getCurrentTime: 'get_current_time',
  // Agent Loop 内置的计划控制工具，不属于 Business Tool。
  updatePlan: 'update_plan',
  createFile: 'create_file',
  createReport: 'create_report',
  /** 把受约束的 deck plan 渲染并导出为可编辑 PPTX；失败时降级为 HTML。 */
  pptExport: 'ppt_export',
  executeCommand: 'execute_command',
  bash: 'bash',
  jobOutput: 'job_output',
  jobList: 'job_list',
  jobKill: 'job_kill',
  listMcpResources: 'list_mcp_resources',
  listMcpResourceTemplates: 'list_mcp_resource_templates',
  readMcpResource: 'read_mcp_resource',
  /** 校验并写入当前用户的 HTTP MCP Server（user scope + reconcile）；配置由模型从用户文本语义识别后传入。 */
  mcpAddServer: 'mcp_add_server',
  skillsList: 'skills.list',
  skillsRead: 'skills.read',
  memoryWrite: 'memory_write',
  /** Host 内置：BM25 检索 deferred MCP 工具定义（DeepSeek Responses function 形态）。 */
  toolSearch: 'tool_search',
  // SSE 与 execution 快照中标识 MCP/外部工具的合成 discriminant。
  externalTool: 'external_tool',
} as const;

// 集中维护 API 与 SSE 共用的机器可读错误码。
export const AGENT_ERROR_CODES = {
  // 会话请求体不符合共享协议约束。
  invalidSessionRequest: 'INVALID_SESSION_REQUEST',
  // 请求的会话不存在或不属于当前本地用户。
  sessionNotFound: 'SESSION_NOT_FOUND',
  // 同一会话已有一个正在执行的模型流。
  sessionBusy: 'SESSION_BUSY',
  runNotFound: 'RUN_NOT_FOUND',
  runInterrupted: 'RUN_INTERRUPTED',
  idempotencyConflict: 'IDEMPOTENCY_CONFLICT',
  // 未配置模型供应商 API Key。
  modelNotConfigured: 'MODEL_NOT_CONFIGURED',
  // 模型供应商请求失败。
  modelRequestFailed: 'MODEL_REQUEST_FAILED',
  // SSE 模型流在传输过程中失败。
  modelStreamFailed: 'MODEL_STREAM_FAILED',
  // 模型输出触及供应商的长度限制。
  modelLengthLimit: 'MODEL_LENGTH_LIMIT',
  // 模型返回了空内容，无法交付 assistant 消息。
  modelEmptyResponse: 'MODEL_EMPTY_RESPONSE',
  // 模型完成了推理，但没有生成用户可见的最终正文。
  modelReasoningOnly: 'MODEL_REASONING_ONLY',
  // 单次模型轮次超过 Runtime 允许的等待时间。
  modelRoundTimeout: 'MODEL_ROUND_TIMEOUT',
  // 模型输出预算耗尽，响应以 incomplete 结束。
  modelOutputLimit: 'MODEL_OUTPUT_LIMIT',
  // 供应商模型流意外中断，且当前请求无法恢复。
  modelStreamInterrupted: 'MODEL_STREAM_INTERRUPTED',
  // 整个 assistant Run 超过累计执行时限。
  runDeadlineExceeded: 'RUN_DEADLINE_EXCEEDED',
  // 外层 Model Round 安全上限已用尽，仍未产出最终回答。
  runRoundLimitExceeded: 'RUN_ROUND_LIMIT_EXCEEDED',
  // 运行记录投影不符合持久化契约（例如条数超限且无法折叠）。
  runProjectionInvalid: 'RUN_PROJECTION_INVALID',
  // Context Engineering 在强制保留内容仍无法放入模型预算时返回。
  contextBudgetExceeded: 'CONTEXT_BUDGET_EXCEEDED',
  // 单条消息图片附件超过产品上限。
  tooManyImageAttachments: 'TOO_MANY_IMAGE_ATTACHMENTS',
  // 单条消息非图片附件超过产品上限。
  tooManyFileAttachments: 'TOO_MANY_FILE_ATTACHMENTS',
  // 历史版本共用的附件总数超限错误码，保留给旧客户端识别。
  tooManyAttachments: 'TOO_MANY_ATTACHMENTS',
  // Context Engineering 检测到 tool 声明与 tool 结果链不完整（常见于长对话压缩后）。
  modelTranscriptIntegrityError: 'MODEL_TRANSCRIPT_INTEGRITY_ERROR',
  // 当前 assistant run 已达到模型工具调用次数上限。
  toolCallLimitExceeded: 'TOOL_CALL_LIMIT_EXCEEDED',
  // 当前 Tool Phase 不允许该工具（例如交付阶段禁止 read_file / web_search）。
  toolPhaseRestricted: 'TOOL_PHASE_RESTRICTED',
  // 工具未在自身声明的外层执行时间内完成。
  toolTimeout: 'TOOL_TIMEOUT',
  // 模型返回的工具参数无法通过工具 Schema 校验。
  invalidToolArguments: 'INVALID_TOOL_ARGUMENTS',
  // 模型请求了未注册的工具名称。
  unknownTool: 'UNKNOWN_TOOL',
  // MCP 工具处于 deferred 且未通过 tool_search 激活，Host gate 拒绝执行。
  mcpToolNotActivated: 'MCP_TOOL_NOT_ACTIVATED',
  // 工具已注册但当前配置不足以执行。
  toolUnavailable: 'TOOL_UNAVAILABLE',
  // 通用工具调用在执行期间收到取消信号。
  toolCancelled: 'TOOL_CANCELLED',
  // 搜索请求在外部取消信号触发后终止。
  searchCancelled: 'SEARCH_CANCELLED',
  // 搜索 Provider 在规定时间内没有返回。
  searchTimeout: 'SEARCH_TIMEOUT',
  // 搜索 Provider 返回了不可用或错误响应。
  searchProviderFailed: 'SEARCH_PROVIDER_FAILED',
  // 图片搜索请求在外部取消信号触发后终止。
  imageSearchCancelled: 'IMAGE_SEARCH_CANCELLED',
  // 图片搜索 Provider 在规定时间内没有返回。
  imageSearchTimeout: 'IMAGE_SEARCH_TIMEOUT',
  // 图片搜索 Provider 返回了不可用或错误响应。
  imageSearchProviderFailed: 'IMAGE_SEARCH_PROVIDER_FAILED',
  // 网页读取工具参数不符合批量输入约束。
  fetchInputInvalid: 'FETCH_INPUT_INVALID',
  // 网页读取目标 URL 超过允许长度。
  fetchUrlTooLong: 'FETCH_URL_TOO_LONG',
  // 网页读取目标协议、主机或凭据不被允许。
  fetchUrlNotAllowed: 'FETCH_URL_NOT_ALLOWED',
  // 网页读取目标解析为本机、私网或其他受限地址。
  fetchPrivateAddress: 'FETCH_PRIVATE_ADDRESS',
  // 网页重定向目标不符合安全策略。
  fetchRedirectNotAllowed: 'FETCH_REDIRECT_NOT_ALLOWED',
  // 网页读取未在限定时间内完成。
  fetchTimeout: 'FETCH_TIMEOUT',
  // 网页读取收到调用方取消信号。
  fetchCancelled: 'FETCH_CANCELLED',
  // 网页来源拒绝请求或触发访问频率限制。
  fetchTooManyRequests: 'FETCH_TOO_MANY_REQUESTS',
  // 网页响应体超过允许的字节上限。
  fetchResponseTooLarge: 'FETCH_RESPONSE_TOO_LARGE',
  // 网页响应的 Content-Type 不在静态文本白名单中。
  fetchUnsupportedContentType: 'FETCH_UNSUPPORTED_CONTENT_TYPE',
  // 网页经过清洗后没有可用正文。
  fetchContentEmpty: 'FETCH_CONTENT_EMPTY',
  // 网页主要正文无法被确定性提取。
  fetchContentExtractionFailed: 'FETCH_CONTENT_EXTRACTION_FAILED',
  // 网页返回验证码、登录或付费墙等不可公开读取内容。
  fetchAccessBlocked: 'FETCH_ACCESS_BLOCKED',
  // 网页只有需要浏览器执行 JavaScript 后才能获得的内容壳层。
  fetchJsRenderRequired: 'FETCH_JS_RENDER_REQUIRED',
  // 网页正文有效，但没有与本次 query 相关的原文片段。
  fetchContentNotRelevant: 'FETCH_CONTENT_NOT_RELEVANT',
  // 当前批次已经包含等价 URL，本次重复输入被跳过。
  fetchDuplicateSkipped: 'FETCH_DUPLICATE_SKIPPED',
  // 网页上游返回无法继续处理的错误。
  fetchUpstreamFailed: 'FETCH_UPSTREAM_FAILED',
  fileNotReady: 'FILE_NOT_READY',
  fileNotFound: 'FILE_NOT_FOUND',
  fileSearchResultTooLarge: 'FILE_SEARCH_RESULT_TOO_LARGE',
  fileReadRangeTooLarge: 'FILE_READ_RANGE_TOO_LARGE',
  fileLineOutOfRange: 'FILE_LINE_OUT_OF_RANGE',
  fileSectionNotFound: 'FILE_SECTION_NOT_FOUND',
  fileReadResultTooLarge: 'FILE_READ_RESULT_TOO_LARGE',
  fileContextResultTooLarge: 'FILE_CONTEXT_RESULT_TOO_LARGE',
  fileStorageFailed: 'FILE_STORAGE_FAILED',
  generatedFileNameInvalid: 'GENERATED_FILE_NAME_INVALID',
  generatedFileTypeUnsupported: 'GENERATED_FILE_TYPE_UNSUPPORTED',
  generatedFileEmpty: 'GENERATED_FILE_EMPTY',
  generatedFileTooLarge: 'GENERATED_FILE_TOO_LARGE',
  generatedJsonInvalid: 'GENERATED_JSON_INVALID',
  generatedFileRenderFailed: 'GENERATED_FILE_RENDER_FAILED',
  generatedFileRenderUnavailable: 'GENERATED_FILE_RENDER_UNAVAILABLE',
  artifactNotFound: 'ARTIFACT_NOT_FOUND',
  artifactDeleted: 'ARTIFACT_DELETED',
  artifactDeleteConflict: 'ARTIFACT_DELETE_CONFLICT',
  artifactStorageFailed: 'ARTIFACT_STORAGE_FAILED',
  artifactVersionConflict: 'ARTIFACT_VERSION_CONFLICT',
  artifactRestoreConflict: 'ARTIFACT_RESTORE_CONFLICT',
  reportNotFound: 'REPORT_NOT_FOUND',
  reportDeleted: 'REPORT_DELETED',
  reportConflict: 'REPORT_CONFLICT',
  reportValidationFailed: 'REPORT_VALIDATION_FAILED',
  sandboxUnavailable: 'SANDBOX_UNAVAILABLE',
  sandboxStageFailed: 'SANDBOX_STAGE_FAILED',
  sandboxCollectFailed: 'SANDBOX_COLLECT_FAILED',
  sandboxSessionInvalidated: 'SANDBOX_SESSION_INVALIDATED',
  sandboxExecutionUnknown: 'SANDBOX_EXECUTION_UNKNOWN',
  // MCP Server 当前无可用连接或 client 未 ready。
  mcpUnavailable: 'MCP_UNAVAILABLE',
  // Run 绑定的 MCP catalog 世代与当前 live 不一致，禁止执行。
  mcpCatalogStale: 'MCP_CATALOG_STALE',
  // 未配置 HARNESS_SECRETS_MASTER_KEY 时拒绝写入 MCP 凭证。
  secretsMasterKeyMissing: 'SECRETS_MASTER_KEY_MISSING',
  mcpServerNotFound: 'MCP_SERVER_NOT_FOUND',
  mcpServerNameConflict: 'MCP_SERVER_NAME_CONFLICT',
  mcpRequiredServerUnavailable: 'MCP_REQUIRED_SERVER_UNAVAILABLE',
} as const;

export type AgentErrorCode = (typeof AGENT_ERROR_CODES)[keyof typeof AGENT_ERROR_CODES];
