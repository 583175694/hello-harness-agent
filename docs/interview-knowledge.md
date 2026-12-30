# 阶段面试知识点（实战问题与工程取舍精炼版）

> 文档用途：聚焦本项目**真实遇到的问题、定位过程、解决记录、竞态处理与关键工程取舍**，作为面试复盘与深挖提纲。
> 基础架构、完整契约与演进链路见外层专题文档（如 [03-context-engineering.md](./03-context-engineering.md)、[05-tooling-execution.md](./05-tooling-execution.md)、[19-agent-frontend.md](./19-agent-frontend.md) 等），本篇不再重复基础流水账。

## 1. 项目一句话定位与能力边界

基于 pnpm workspace 的多用户、多端 Agent 工作台（Web React/Vite + Native Android/iOS/Harmony + NestJS + PostgreSQL/pgvector + 腾讯云 COS）。已落地能力包括：多用户认证（手机/邮箱验证码 + AdminGuard）、持久化对话与 DeepSeek V4 reasoning 适配、Chat Completions + Responses API 双协议、Model-led Function Calling（`40+3` Turn 分池 + 只读 4 并发）、`web_search`/`web_fetch`、Connection-Durable Run（含中断保留 partial text）、Context Engineering（160k 增量压缩 / 85% 预压缩 / 128k 步进折叠 / Responses 原生 `tool_search`）、K3 Runtime Control/HITL/Steer/Follow-up、K4 `update_plan`、C1 文件与多模态（9 图 / 4 文件）、C2 Artifact/Report/公开版本锁定 HTML 分享与 AI PPT v2、C5 Workbench 双 Tab/Slider/HTML 安全预览、C3 OpenSandbox（`bash`/`job_*`/`agent-browser`/404 自动重建）、C4 HTTP MCP + `deferred_search`、C6 Skills（`ai-ppt-html`）、C7 跨 Session 用户记忆、项目工作空间（跨会话引用与项目隔离）、`image_search`（多源降级 + 同源缓存）、Token 用量账本及 OTel + Arize Phoenix 轨迹追踪。

## 2. DeepSeek V4 Thinking + Tool Calling 协议坑与请求前硬校验

### 2.1 `reasoning_content` 协议契约与“完整保存、选择性编译”

DeepSeek V4 虽然兼容 OpenAI Chat Completions 外形，但 Thinking + Tool Calling 下工具轮会返回 `reasoning_content + content + tool_calls` 组成的**原子协议单元**。后续请求若只回传 `content + tool_calls` 会破坏工具链上下文校验；若把所有历史 reasoning 无差别回放，又会让最终回答的内部推理持续膨胀上下文。

项目采用“完整保存、选择性编译”两层边界：Model Adapter 解码私有 `reasoning_content`；Runtime/Repository 只持久化供应商无关的 canonical transcript；请求编码时 Adapter 仅对 `message.reasoning && message.toolCalls?.length` 的工具单元恢复 `reasoning_content`，最终回答只回放 `content`。关键不变量：

1. 工具单元内 `reasoning + content + tool_calls + tool_result` 原子绑定，不可拆分。
2. `reasoningEffort=off` 只关闭当前 Run 新推理，历史工具单元仍必须回放 `reasoning_content`。
3. 只有需要 native reasoning replay 的历史工具单元才校验 `provider` 与 `reasoningFormat`，避免无工具普通回答阻塞跨模型复用。
4. 流式阶段 `reasoning_content`、`content`、`tool_calls` 跨 chunk 到达，Adapter 按 provider index 聚合参数并分配稳定 `blockSequence`；Round 结束后再判定本轮 `content` 是工具前言还是最终回答，raw reasoning 不进入用户 SSE 与 UI。

### 2.2 请求前 Transcript 完整性硬校验（防 400 与半截 Run）

- **问题**：历史缺少配对 `reasoning` 或出现 orphan `tool` message（有结果无对应 `assistant.tool_calls`）时，供应商会在下一轮直接返回 `400`；若到流式阶段才失败，用户看到半截 Run 且难定位根因。
- **解决**：Model Adapter 编码前执行 `model-transcript-integrity` 校验，`compileRound` 输出侧同样拒绝 orphan tool；校验失败直接以 **`MODEL_TRANSCRIPT_INTEGRITY_ERROR`** 收敛，不发无效上游请求。配合 §6 的 **transcript unit** 边界切分，避免 compaction/collapse 拆断 Tool Unit。

## 3. 流式对话一致性、SSE 分块边界与会话并发锁

- **Optimistic UI 与本地事务顺序**：为保证用户消息不等待模型完成、输入框不残留旧草稿，且展示层不污染模型上下文，`user message`、空 `assistant` 占位与 `setPrompt('')` 必须在 `fetch` 前同步完成；SSE 只向既有占位追加 delta。前端状态保留原始 Markdown，下一轮上下文只从数据库原始文本读取。
- **三种不可混淆的字节/事件边界**：`网络 chunk != UTF-8 字符 != SSE event`。Web 端使用 `new TextDecoder()` 配合 `{ stream: !done }` 保留跨 chunk 的多字节中文字符，并用 `buffer.split('\n\n')` 缓冲半截事件，直到收到 `message.completed` + 真实 `messageId` 才算完整交付。
- **会话级执行锁时机**：支持切换会话后后台继续生成（Web 按 `sessionId` 维护状态，API 用内存 `Set<sessionId>` 隔离并发）。Controller 必须在发送 SSE 响应头**之前**完成归属校验、加锁与 `user message` 落库，否则并发冲突无法返回标准 HTTP `409` Problem Details；删除活跃 Session 返回 `409 SESSION_BUSY`，防止流结束时向已删除会话回写。

## 4. 实战案例：长链路 Agent 活性与边界治理（120s 超时误杀 → Model-led）

### 4.1 问题背景与日志定位

早期为防 Agent 无限调用工具，研究阶段设置了 **120 秒墙上时钟硬超时**。短任务正常，但全球股票分析等合法深研任务需多轮 Search + 读取十几个页面，即使每一步都健康，累计耗时仍超过 120s 导致被误杀。若直接取消超时，又会出现重复调用、上游连续失败、或到达边界后仍传 `tools` 导致供应商输出 DSML 文本污染 SSE 与数据库。

通过逐轮日志还原决策与工具耗时后确认：瓶颈不是单请求卡死，而是**把四种不同责任混在了同一个全局计时器里**：单次外部操作故障隔离、无界工具循环收敛、领域信息增益判断、以及无工具收尾清洁性。

### 4.2 四层边界与 Model-led 架构修正

第一版去掉了 120s 全局超时，拆成四层边界（单操作超时：模型 120s / 终答 30s / Search 10s / Fetch 20s；结构上限；`WebResearchRunState` 控制 25 URL / 60k 字符 / 连续两次无新增停止；`forceFinalAnswer` + 无工具缓冲校验重试一次）。

后续架构复盘发现：**`WebResearchRunState` 与 `forceFinalAnswer` 本质上是隐藏的第二套大脑**——Tool 仍在替模型决定何时停止，新工具接入只会复制更多领域 run state。最终修正为严格的 **Model-led Tool Boundary**（详情见 [05-tooling-execution.md](./05-tooling-execution.md)）：

- 删除 `ToolRunState`、`WebResearchRunState`、Tool `modelContent`、`forceFinalAnswer` 和 `disableTools`；模型是唯一语义 planner。
- Runtime 守住通用硬边界：**Tool Turn 分池**（默认 `40 investigation turn + 3 delivery turn` → `final_only`，`update_plan`/`tool_search` 不计 turn；只读工具 batch 支持 4 并发）、单操作超时、用户 Abort 与终答无工具缓冲校验（发现 DSML/结构化调用/空响应/截断则整轮丢弃重试一次）。
- Tool 只返回结构化结果；SSRF/DNS/重定向/大小限制留在 Fetch 内部（安全隔离，非任务规划）；URL provenance 改由 Projection 派生。

### 4.3 如何验证 Model-led 不是“只改了类型”

1. **计数与协议闭合**：Runtime 计数的是模型声明的 Tool Call（含失败、超时、非法参数、未知工具），而非 `tool.started` 数量；超限后第 N+1 次调用不执行但必须补齐 `TOOL_CALL_LIMIT_EXCEEDED` Tool Message，保证协议闭合后再进入无工具终答。
2. **双层投影一致**：Execution 记录每次真实调用，Source snapshot 按 URL/`contentHash` 归并 `toolCallIds`；用同一事件序列同时驱动 Live 状态与刷新恢复，断言 `SourceView` 一致，防止“流式两张卡、刷新剩一张”。
3. **反向断言**：确认 Runtime 不再依赖具体工具名或 `stats` 决定提前退出。

## 5. Connection-Durable Agent Loop：从“切换会话错位”到一致性架构

### 5.1 把“展示错位”还原成 9 个一致性问题

最初表象是“切换 Session 再切回来后，Tool Activity 与最终正文顺序错乱”。仅在前端排序无法根治，因为它暴露了三类底层撕裂：

1. Event 到达顺序被当成业务展示顺序（同一轮可混合 Content + 多个 Tool Call）。
2. Snapshot 中的 Projection 与对外 `eventSequence` 不属同一逻辑版本（先改 Snapshot 再发 Event）。
3. 内存事件窗口无水位语义；客户端未成功应用就推进 cursor；旧 HTTP Snapshot 覆盖更新的 Live Projection；terminal Event 先广播但 DB 事务失败；cancel/complete/reconcile 终态竞争；SSE 先 replay 后注册 subscriber 产生丢事件空窗；新建 Session 立即提交时 React state 与 ref 短暂分叉。

### 5.2 核心架构与关键不变量

- **传输与执行解耦**：`SSE close != Run cancel`，`subscriber == 0 != Run stop`，只有 Cancel API 触发取消。
- **最小充分存储选型**：当前只需浏览器断线、切会话、刷新恢复（假设 API 进程存活），故不提前引入 Redis/Event Store/Worker，采用 **`PostgreSQL Checkpoint@N + Event Tail(N, liveSequence] + Live SSE`**。Tail 达软上限强制 Checkpoint；持续失败触及绝对上限则明确使 Run 失败，绝不静默丢未持久化事件。
- **双正交坐标**：`eventSequence` 管传输/cursor/replay/Checkpoint 水位；`roundSequence + blockSequence` 管同一 Round 内 Content 与 Tool Call 的稳定业务位置。普通 Tool Round 的 Content 首字即时流式输出，Round 结束后再确定语义（有 Tool Call 为前言，无则为终答）。
- **同版本提交与 terminal CAS**：所有可见变化经统一 Event commit 先分配 `eventSequence` 再同步更新 Projection 与 Tail；terminal 先在内存提交精确 sequence，**执行 DB terminal CAS/checkpoint 成功后再广播**，DB 失败则回滚未广播状态。
- **Replay 与客户端防旧写**：订阅初始化在同一同步临界区内注册 subscriber 并捕获 Live sequence；客户端仅当 `seq === cursor + 1` 且成功写入目标 Session/Message 后才推进 cursor，旧 Snapshot/Session Detail 不得覆盖高 cursor 状态。
- **真机黑盒发现的竞争 Bug**：“新建 Session 后立即发送”时，旧 render Effect 会把旧 `sessionId` 写回 `selectedSessionIdRef`。修复方式是改用同步 setter 在同一浏览器任务内同时更新 React state 与 ref。
- **重启不自动续跑**：单 API 实例无 Worker lease 与 Tool exactly-once，重启或心跳超时由 `ownerInstanceId/heartbeat/version` reconciliation 统一收敛为 `failed + RUN_INTERRUPTED`，保留已有 draft 与 Sources 但不伪装续跑。

## 6. Context Engineering 与长链路性能治理

> 完整流程与演进见 [03-context-engineering.md](./03-context-engineering.md)。本节聚焦工程边界与踩坑：

- **Tool Result 预算为何放在 CE 而非 Tool 内部**：Tool 不感知当前窗口与同轮其他结果。`trimToolResults` 在 Tool Batch 结束后、落库前按 `toolResultsRoundBudgetTokens (16k) / N` 与 `toolResultMaxTokens (8k)` 分配预算（余量可回流）；超限优先 COS 落盘为 `FileOrigin.tool_result` + head-tail 预览 + `fileId` 指针（落盘失败 fail-open 保留原文），而 **`search_file` / `read_file_lines` 超限必须显式报错**，绝不静默外置以免模型误判已读全。
- **DeepSeek Verified Profile 与 KV-Cache 保护**：`contextWindowTokens = 1_000_000`，`maxOutputTokens = 384_000`（编译期扣减预算，`promptBudget = 1M - 384k - 5%`）。现网 `compactionTriggerTokens = 160_000`（含 **85% 后台异步预压缩** 与 **O(N) batching**），历史折叠改为 **128k 步进按需触发**（保留最近 **3** 个封闭 Tool Unit，`read_file` / `search_file` / `tool_search` 免折叠），避免高频改写前缀破坏供应商 KV-Cache。
- **Transcript Unit 切分防 400**：compaction 与 collapse 均按封闭 Tool Unit 移动前缀，摘要失败不推进 `coveredUnitCount` 并在必要时 rollback，配合 §2.2 阻断 orphan tool。
- **指针写回（`applyCollapsedToolPointers`）**：`compileRound` 每次基于当前 live messages 编译；若不把已折叠的 `[Tool Result stored: ...]` 按 `toolCallId` 写回内存 live transcript，长 Run 每轮都会重复 spill 落盘并导致 `fileId` 漂移。
- **长 reasoning 吐字变慢边界**：除 prompt 体积外，Durable Run Checkpoint 对 `message.delta` 与 `reasoning.delta` 按 **≥1s 或累计 ≥1KB** 批量落库（语义边界立即 flush），避免逐 token 写 PostgreSQL 拖慢流式吞吐。

## 7. K3 Runtime Control、HITL 与 Steer / Follow-up 竞态专题

### 7.1 生命周期边界与 HITL 屏障

Pause/Clarification/Approval 不由 SSE 消费者猜测时机，而是挂在 Runtime 强类型生命周期边界（`before_model_request`、`model_round_classified`、`tool_dispatch_ready`、`tool_batch_committed`、`final_answer`、`terminal`）：

- **Pause/Resume**：只在下一轮模型请求前或完整 Tool Batch 提交后等待，Resume 仅唤醒原 Promise，不重放轮次。
- **Clarification**：在 `model_round_classified` 创建进程内唯一 Interrupt，用户答复以 `clarification_response`（同 `interruptId`）进入下一轮 Context，不伪装成 Tool Result。
- **Tool Approval 批次屏障**：在 `tool_dispatch_ready` 冻结不可变 Dispatch Plan 后等待，批准前零 `tool.started`、零副作用；拒绝时为原 `toolCallId` 生成 synthetic canonical Tool Result 保持协议闭合；审计字段（`approved_by_user`/`rejected_by_user`/`rejected_by_policy`）写入 Transcript metadata 并在 Adapter 编码前剥离。

### 7.2 K3.3 Steer & Follow-up 与高频竞态 Q&A

- **为什么单建 `PendingUserInput` 表而不直接写 `Message`？**
  正式 Message 会立即进入后续 Context，无法表达“已发送但尚未被当前/下一轮消费”。`PendingUserInput` 提供 `pending/consumed/rejected/cancelled`、Session `sequence`、幂等键与 CAS：Follow-up 在当前 Run 完成后按 FIFO 领取并走标准 Create Run 创建正式 Message 与新 Run；Steer 仅当用户点击“引导模型”才原子升级为 `steer`，并在下一轮 `tool_batch_committed` 后批量写入 canonical transcript。
- **为什么 Follow-up 后端已执行，前端却要刷新才看到？**
  旧前端只在旧 Run terminal 后读一次 Session Detail，恰好撞上 terminal 广播与 Follow-up dispatcher 创建新 Run 之间的短事务窗口，读到“无 active Run”快照而漏掉新 Run。修复后 terminal 收尾对 Session Detail 做短暂幂等重试读取，发现新 active Run 即刻挂载正式 user message 与下一轮 SSE observer。
- **为什么 Follow-up 执行期间再发消息会报 `active-run` 冲突？**
  旧入口只读 React `pendingSessions` 状态，在新 Run 刚创建或 observer 切换窗口内状态尚未刷新，导致第二条消息误走普通 Create Run 而被后端唯一索引拦截。修复后同时检查最新 `pendingSessionsRef` 与当前 Session `activeRunId`，任一存在即转入 Pending User Input 队列。
- **`final_answer` 阶段提交 Steer 的竞态如何处理？**
  若 Steer 在终答请求前到达，可在 `onBeforeModelRequest(finalResponseOnly)` 直接降级为 Follow-up；若终答已开始流式输出，则在 Run 终态、下一轮 dispatcher 启动前再做一次条件降级作为第二道幂等保险（仅更新仍为 `kind=steer, status=pending` 的记录），既不丢消息也不伪装“本轮已应用”。
- **为什么 Follow-up 采用“按条发送”而非顶部统一按钮？**
  队列内（当前上限 3 条，第 4 条明确拒绝）每条消息可能是独立意图；Stop 后队列保留，用户需按指定 `pendingInputId` 原子领取并发起下一轮，避免混用 Steer 边界与 FIFO 调度。

## 8. 核心能力模块的关键难题与设计取舍（K4 / C1–C7 精选）

- **K4 `update_plan`**：定位为内置控制工具（`builtin-tool-definitions.ts` + `PlanHandler`）而非 Business Tool，因此不进入审批、配额与普通 Tool Activity；每次提交完整 `PlanSnapshot` 替换（`plan: []` 清空）避免增量合并与版本 CAS，且计划完成与否不决定 Run 结束。
- **C1 文件与多模态（[30-c1-file-multimodal-foundation.md](./30-c1-file-multimodal-foundation.md)）**：
  1. 多附件扩展需保持用户选择顺序、兼容旧 `attachmentId` 且禁止签名 URL 写入 Tool/Transcript。
  2. 正文迁至 COS 后需重建历史 `ready` 文件正文，COS 读取失败 fail-closed 保留重试态。
  3. Composer 粘贴优先级固定为「图片文件 → `text/plain` 超阈值（按 Unicode code points 计算，防中文/emoji 误判）转 `pasted-text.txt` → 默认文本」，回归锁死防短文本被吞。
  4. Office/PDF 预览结构严禁泄漏给模型上下文。
- **C2 Artifact & Report（[31-c2-artifact-and-report-generation.md](./31-c2-artifact-and-report-generation.md)）**：
  - `File` 管对象与读取、`Artifact` 管交付关系（`fileId` 给模型，`artifactId` 给 UI/API）；`publicToolInput` 只把标题/计数摘要写入 Event Tail，防巨型正文撑爆 Checkpoint。
  - 用单一 `create_file` 按扩展名走 `renderGeneratedFile` 生成真实 HTML/PDF/DOCX/XLSX（拒绝伪格式与静默降级），`.html` 支持 `contentMode: 'html'` 原生文档直写（禁外链 script/iframe）；`create_report` 额外落 `Report` 关联 `sourceIds`/`fileIds`，并用 `max_output_tokens` JSON 截断抢救保底报告落盘。
  - C2-D `ArtifactSeries` 采用线性不可变版本（revise/restore 均生成新 File/Artifact），通过 `UPDATE ... WHERE currentArtifactId = expected` 做乐观并发，拒绝并发覆盖。
- **C3 OpenSandbox（[33-c3-agent-sandbox-cloud-execution.md](./33-c3-agent-sandbox-cloud-execution.md)）**：
  - Host 含数据库凭证与 MCP secrets，严禁直接 `exec`；主工具收敛为 `bash` + `BashCommandPolicyService`，命中 network/install 时走 K3.2 升权审批并仅对**当次调用**注入 egress boost；超长输出 tail-priority spill 为 Host Artifact。
  - C3-C 升为 Session 级实例 + Run lease（404 自动重建），配 `run_in_background` 与 `job_output/job_list/job_kill` + `SandboxJobWatcher` wakeup；C3-D `agent-browser` 放沙箱而非 Host MCP，截图经 `output` Collect 成为图片 Artifact。
- **C4 HTTP MCP（[35-c4-mcp-client.md](./35-c4-mcp-client.md)）**：Run 创建时冻结 `catalogGeneration` + `definitions` 快照，执行期变更返回 **`mcpCatalogStale`**；大 Server 配 `enabledTools` allowlist 且 K5-B 默认 `deferred_search`；Resources 不注册为 `mcp__*`（防撑爆 definitions），由 Host 三工具按需读。
- **C5 Workbench HTML 预览（[19-agent-frontend.md](./19-agent-frontend.md)）**：`preview` 响应对 `agent_generated` HTML 读 `original` 并加严格 CSP（`connect-src 'none'`、`script-src 'unsafe-inline'`、`img-src 'self' data:`）+ `<iframe sandbox="allow-scripts allow-same-origin allow-popups">` + `<base target="_blank">`。这是刻意安全折中：外链 CDN 在 preview 中会被拦，与 `file://` 本地下载表现不同。
- **C6 Skills & C7 User Memory（[40-c6-skills.md](./40-c6-skills.md)、[41-c7-user-memory.md](./41-c7-user-memory.md)）**：Skill 只改变 Context（`ai-ppt-html` 已落地），永不扩大 Tool/Sandbox 权限；Memory 采用 **写用 `memory_write` Tool、读用每轮前 `MemoryRetrieverService` 向量召回**（防模型绕过相似度 Gate 与预算），并已将 `UserMemorySettings.allowAgentWrite` 统一为读写单开关，带 `activeCount === 0` 0ms 空库短路与查询熔断。

## 9. 复盘：C1 长文档读取上下文爆炸与 CE P0.5 治理（2026-09）

- **现象**：用户上传长 docx 要求通读/审阅，Run 内出现大量机械分页 `read_file_lines` 调用、每次仅读几十行，甚至出现 `bash` 解压 docx 绕过读工具的坏 case。
- **两层根因**：(1) 读工具原先仅靠小 cap 的 `read_file_lines`，缺乏大纲/分轨策略；(2) CE 历史折叠把 `read_file` 结果也收成 `[Tool Result stored: ...]` 指针，导致模型“读失忆”后反复重读或误读 spill 文件。
- **解决**：P0 推出 `read_file`（`file | section | lines` 三 scope）并放大 lines cap，明确 `search_file` 仅作定位；P0.5 在 CE 中将 `read_file`/`search_file` 设为**历史免折叠**，最近保留 Tool Unit 从 2 提到 3，验收允许规划好的 `lines` 分块通读无标题 docx。

## 10. 复盘：多模态输入 9/4 配额、Token 估算 Bug 与自引入回归（2026-11）

1. **9 图 / 4 文件配额拆分**：原共用“最多 4 个附件”导致 9 张截图场景被误拒；因 Zod schema 层仅见 `attachmentIds` 不见 `fileKind`，请求体保留 `sessionAttachmentsMax = 13` 总数护栏，分类上限下沉到 `RunCommandService` 加载附件后校验，错误码拆为 `TOO_MANY_IMAGE_ATTACHMENTS` / `TOO_MANY_FILE_ATTACHMENTS`（保留旧码兼容），四端 Composer 预占名额同步分类计数。
2. **`image_ref` 0-token 估算 Bug**：`toTokenizerMessage()` 原将 `image_ref` 渲染为空串，导致 9 张图在账面上等于 `0` token，压缩与超限判断全失真。改为 `estimated = textTokens + imageCount × 1024`（按单图上限保守高估，宁可提前回收历史图也不让上游拒单），并输出 `[image_ref fileId=...]`。
3. **`O(n²)` → 线性淘汰**：图片无文本可 `read_file`，超预算时允许从最旧起按 `fileId` 统一替换为 `[image omitted fileId=...]`；将“每省一张全量重算 token”的 `O(n²)` 改为先按 `(1024 - 占位估算)` 计算目标张数再用真实 tokenizer 校正。
4. **自引入 `hasFileReference` 阻塞压缩回归**：第一版误把 `image_ref` 也纳入 `findProtectedUnitStart()` 的 `hasFileReference`，导致首条消息带图时保护边界被拉回 0、`compact()` 直接 `return null`，整条会话静默失去压缩能力且无报错。通过构造“首图 + 大段历史（超当时 40k 触发线，现网已升至 160k）”探针用例暴露后，确立以**“能否重新取回原始内容”**区分保护（`file_ref`）与回收（`image_ref`）。
5. **已知边界**：当前图片省略仅单轮有效；每轮现签 COS URL 会打断供应商 KV prefix cache（彻底解需接稳定 `file_id`）；WebP 预览省传输字节不省模型 token。

## 11. 复盘：`image_search` 多源差异、CSP 与 Streamdown CSS 踩坑（2026-12）

- **多源差异与降级**：`ImageSearchProviderAdapter` 屏蔽 Pexels（`landscape|portrait|square`）、Pixabay（`horizontal|vertical`、`q ≤ 100`、14 枚举色、临时链接 ~24h 过期）与 Bocha 差异，支持按 `count + 2` 冗余拉取、单张失败静默跳过及主源异常自动降级，并加 10 分钟内存 TTL 缓存。
- **同源缓存代理（`/api/media/images/:fileName`）**：针对 HTML 预览强约束 `img-src 'self' data:` 拦截外链、海外图库 CDN 慢以及 Pixabay 链接过期问题，服务端即刻并发下载并原子落盘（`.tmp` + `rename`）到 `<ARTIFACT_ROOT>/media-cache/images/`，接口用严格正则 `/^[a-z0-9-]+-[a-zA-Z0-9_-]{1,80}\.(?:jpg|jpeg|png|webp)$/` 防路径穿越，同时为后续 PPTX 导出内联复用同一本地资产。
- **Streamdown 图片 hover 蒙版错位 Bug**：`.markdown-content img` 设 `max-height: 320px` 后，宽图因 `width: auto` 缩窄，但外层 `[data-streamdown='image-wrapper']` 仍保持原 `max-width`，导致右侧多出一截灰色蒙版且浅底下载按钮对比度不足。修复方式是将 `max-width` 上移到 wrapper、内层 `img` 设 `width: 100%; object-fit: cover;`，并将下载按钮改为深色毛玻璃 + `outline`。

## 12. 复盘：OTel + OpenInference + Arize Phoenix 轨迹落地（3 个真实 Bug，2026-12）

在 `apps/api` 基于 `@opentelemetry/api` + OpenInference 语义约定埋点 `agent.run` → `context.compaction`/`llm.round` → `tool.execute`，接入单容器 Arize Phoenix（仅监听 `127.0.0.1:6006`，线上靠 SSH 隧道访问，供研发内部排查 TTFT、解码吞吐与 `harness.cache_hit_pct`）。落地时遇到三个真实问题：

1. **`async *` 生成器跨 `yield` 污染 `AsyncLocalStorage`**：`AgentRuntimeService.run` 是 `async *` 生成器，内层 `llm.round` 若用 `startActiveSpan` 会在跨 `yield` 后污染上下文。最终普通 `async` 方法用 `TracingService.withSpan`，生成器内的 `llm.round` 改用显式 `startSpan()` + `finally { end() }`。
2. **Phoenix v22 默认鉴权 `401` + JSON `415` + `4317` 端口冲突**：`arizephoenix/phoenix:latest`（v22）默认开鉴权报 `401`；`@opentelemetry/exporter-trace-otlp-http` 默认发 JSON 触发 Phoenix `/v1/traces` 报 `415 Unsupported Media Type`（仅支持 Protobuf）；且 compose 默认 `4317` 端口与本项目 `apps/web` 的 `4317` 冲突。解决：切换 `@opentelemetry/exporter-trace-otlp-proto`，compose 移除 `4317`、绑定 `127.0.0.1:6006:6006` 并配 `PHOENIX_ENABLE_AUTH=false`。
3. **摘要回退路径单测回归**：在 `runCompactionModelCall` 的 `generateText` 回退分支无条件提前调用 `this.estimate(messages)`，导致原单测 `batches compaction units in O(N)` 断言 `summaryEstimateCalls === 1` 失败（变成 2 次）。改为仅在 `input.userId || this.tracing?.isEnabled()` 时按需估算；同时全量 Trace 属性经 `redactSecrets` 脱敏与 16KB 截断，工具原文不进 Trace 库，仅留 `harness.tool_call_id`。

## 13. 2026-12 新增工程要点

- **Responses API 原生 `tool_search`（[03-context-engineering.md](./03-context-engineering.md)）**：`model-catalog.ts` 通过 `api: 'chat_completions' | 'responses'` 与 `supportsNativeToolSearch` 分流；原生路径激活工具随 `tool_search_output` 下发，**不再追加进顶层 `tools[]`**，避免破坏前缀 KV-Cache（实测上下文开销约 `21k → 6.1k`，缓存命中 `24% → 92%`），非原生模型回退 Host `function` 版 `tool_search`。
- **AI PPT v2 双路径与 Visual Critic（[53-ai-ppt-v2-architecture.md](./53-ai-ppt-v2-architecture.md)）**：支持 `deckPlan`（12 主题模板）与 `htmlFileId`（16:9 HTML → PPTX）双路径并在 `bash.tool.ts` 拦截 `python-pptx` 直出；内置 SVG 光栅化、`image_search` 资产内联、WPS/PowerPoint 兼容后处理及 VLM Visual Critic 审校。
- **HTML Artifact 公开分享安全隔离（[31-c2-artifact-and-report-generation.md](./31-c2-artifact-and-report-generation.md)）**：`PublicArtifactSharesController` 对不可变 `artifactId` 提供公开只读链接，并通过 `buildPublicArtifactHtmlShareCsp` 在响应头强制注入 `sandbox allow-scripts allow-popups`（**显式剥离 `allow-same-origin`** 形成 opaque origin），阻断匿名页访问同源 Cookie/API，同时放行 `/api/media/images/...` 缓存配图。
- **中断 Run 保留部分正文 & Token 用量账本（[52-token-usage-ledger.md](./52-token-usage-ledger.md)）**：`run.repository.ts`（`closeOrRollbackActiveTranscript`）在 `cancelled` 与有进展 `failed` 终态保留已流出正文与已完成工具链，为未闭合 `tool_call` 补齐合成 `tool_result` 提交至长期 `ModelTranscriptItem`；`TokenUsageRecord` 按用户与请求维度记账供个人与 Admin 查询。

## 14. 复盘：项目工作空间如何跨会话复用资料，又不串项目（2026-12）

用户在会话 A 上传《印尼好搭子.docx》，没有保存为项目资料，在会话 B 直接问“我的印尼攻略里，核验编号是多少？”这里要分清两件事：**能复述行程，可能只看过旧回复。要核对原文，必须找到有权读取的附件正文。**

1. **先定范围，再做检索**。[HistoryPolicy](../apps/api/src/projects/history-policy.ts) 根据登录用户、会话归属和个人开关，同时约束提问方和来源方。默认项目优先参考本项目，也可引用同一用户的普通聊天和其他默认项目。仅限项目只查本项目，不读 C7 个人记忆，外部也查不到它。附件仍归原会话，跨会话只授权读取正文片段，不授予原件下载权限。
2. **重复提问挤掉原件，同名攻略又容易混用**。实测两份同名 DOCX 时，模型答出了指定项目的编号，还附带另一项目的编号。[HistoryRetrieval](../apps/api/src/projects/history-retrieval.ts) 为附件单独预留候选，识别到指定项目就限定来源，未指定时优先本项目，同名同分则先澄清。首版直接查 PostgreSQL，按关键词和文件名排序，每轮最多注入 6 条、1,500 Token。词项检索仍可能漏掉同义改写，项目内另有语义检索。
3. **检索后权限仍可能变化**。会话移出项目再移回，最终 `projectId` 相同，旧授权却应失效。Run 用 `historySnapshot` 记录来源和版本，模型请求与工具执行前复核会话 `scopeVersion`、项目 `policyVersion` 和用户设置。为防止旧回答转述已撤销的资料，首版还排除曾引用跨会话证据的会话中的助手回复，代价是部分无关回复也无法复用。
4. **读到正文后仍发起网页搜索**。真实模型曾把测试核验编号交给 `web_search`。[Runtime](../apps/api/src/agent-runtime/agent-runtime.service.ts) 对识别为本地核对的请求，在工具列表和执行入口同时限制网页搜索、网页读取和图片搜索。该规则只覆盖这三类工具，不能当作通用外发防护。

5. **项目内换个说法也能续聊**。[项目语义检索](../apps/api/src/projects/project-message-search.ts) 只缓存项目用户消息。写入、项目查询和 C7 在同一 Run 内对相同输入复用一次 Embedding 请求。先排除当前会话，再从最近 100 条有权查看的消息中筛出有效缓存，由 pgvector 精确计算余弦相似度，最多返回 3 个命中。写入时先按会话保留最新 100 条，再按项目保留最新 200 条，防止单个长会话挤掉其他会话的缓存。清理向量不影响原文和关键词检索。

[项目集成测试](../apps/api/test/integration/projects.integration.spec.ts) 将随机编号只写入 DOCX 正文，验证发送前不可见、发送后跨会话可读、删除后旧引用失效。另用 62 条后续提问复现原件被挤出候选窗口的问题。完整设计见 [59-project-workspace.md](./59-project-workspace.md)。

## 15. 追加规则

每个阶段只追加四类内容：
1. 实际使用的技术和边界。
2. 真实遇到的 bug 或设计难点。
3. 采取的解决方案和取舍。
4. 可以被测试或代码引用验证的工程事实（无真实难点时不强行制造“挑战”）。
