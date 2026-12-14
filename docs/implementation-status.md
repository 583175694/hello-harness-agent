# Implementation Status

> 文档类型：研发状态快照。它记录当前代码、验证结果和已知限制，不替代产品契约、架构文档或实施计划。
>
> 最后更新：2026-12-14（新增 **OTel + Arize Phoenix 研发轨迹可观测性**；2026-11-30 新增 §14 后端工程化与生产稳定性改造规划（待实施）；2026-10-19：**K5-B 已落地**（MCP deferred + Host `tool_search`，§10 MVP）；Agent **当前研发**：**K5-C** 多来源预算/trace；**C5/C6/C7** 状态见下；**C8 Browser**、**C9/C10 市场** 后置）

**用户反馈 / Bug 台账**：[38-user-feedback-bugs.md](./38-user-feedback-bugs.md)（解决后在该文档更新状态为「已解决」）。

### OTel + Arize Phoenix 研发轨迹可观测性（2026-12-14）

已落地面向研发内部排查的 **OpenTelemetry（OpenInference 语义约定）+ Arize Phoenix** 全链路轨迹追踪（契约与配置见 [50-otel-phoenix-trajectory.md](./50-otel-phoenix-trajectory.md)）：

- **追踪模块**：`apps/api/src/tracing/`（`@Global()` `TracingModule`、`TracingService`、`tracing.sanitize.ts`），使用 `@opentelemetry/exporter-trace-otlp-proto` + `BatchSpanProcessor` 异步导出；`OTEL_TRACING_ENABLED=false` 时零开销 no-op，开启时支持密钥脱敏与 `OTEL_TRACE_MAX_ATTR_CHARS`（默认 `16384`）截断。
- **埋点链路**：`agent.run`（`RunExecutor.execute`）→ `context.compaction` / `compaction.llm`（`ContextEngineeringService`）→ `llm.round` / `tool.execute`（`AgentRuntimeService`），覆盖 TTFT（`harness.ttft_ms`）、解码耗时与吞吐（`harness.decode_ms`、`harness.tokens_per_sec`）、缓存命中率（`harness.cache_hit_pct`）、上下文预算占用（`harness.context_utilization_pct`）、实际暴露工具列表（`harness.exposed_tool_names`）及完整 OpenInference 对话消息。
- **数据库侧留痕**：扩展 `modelRoundObservationSchema`（`firstTokenAtMs`、`firstTokenKind`）与 `RunRepository.finishStep`，将每轮 TTFT 同步持久化到 `agent_run_steps.metadata`（零 Prisma migration）。
- **部署与安全**：`dev/phoenix-local/docker-compose.yml` 单容器仅绑定 `127.0.0.1:6006`，生产通过 SSH 本地端口转发访问，不暴露公网。验证：`tracing.sanitize.spec.ts`、`tracing.service.spec.ts` 及 `apps/api` 全量单测、typecheck 通过，并完成本地 Phoenix 真实链路入库验证。

### C6 Skills 第一阶段（2026-10-01，2026-10-14 暂停雕琢）

已落地最小闭环：进程内 Skill Registry、`skills.list` / `skills.read`、K5 Catalog/显式 Skill 注入、Run `skillNames`、Web Lexical Composer（`/`、`+`、mention、空态）。**`bundled-skills` 目录当前为空壳**，线上 Catalog 为空；**Skills 产品化主线暂停**，遗留 Backlog 见 [40-c6-skills §4.9](./40-c6-skills.md#49-skills-主线暂停与遗留清单)。Skill 不改变 Tool Policy、Sandbox 或审批边界。仍不包含 DB 持久化 Skill、Marketplace（C10 Skills / C9 MCP）、用户自定义 Skill MVP。验证：相关 API/Web 单测与 build；Composer E2E 仍待补。

**当前研发重心**：**K5-C**（统一 Context 预算与 trace；Skills/Memory 已接入 K5 编译入口）。**K5-B**（Tool Exposure + `tool_search`）已落地，默认 `MCP_TOOL_EXPOSURE_MODE=full`，双轨 benchmark 通过后再切 `deferred_search`。见 [39-k5](./39-k5-context-engineering.md) §6–§10、[40-c6](./40-c6-skills.md)、[41-c7](./41-c7-user-memory.md)。详见 §7.4 路线图。

### C7 User Memory MVP（2026-10-16）

**C7（Memory MVP）已落地**（契约与验收见 [41-c7-user-memory.md](./41-c7-user-memory.md) §12）：

- **存储**：`memory_records` + pgvector（无扩展时可 JSONB fallback）；`MemoryEmbeddingService` 对接 `MEMORY_EMBEDDING_*`；开发环境无 Key 时可 deterministic 伪向量。
- **写**：内置 **`memory_write`**（create/update/delete）、门控（调研句/密钥等拒绝）、dedup/supersede、`sourceRefs` 服务端挂载；Settings **`GET/POST/PATCH/DELETE /api/agent/memories`** 与 **`allowAgentWrite`** 开关；**无** Run-terminal Extractor 第二 LLM 流水线。
- **读**：每 Model Round 编译前 **`MemoryRetrieverService`** 向量 Top-K → Gate（相似度、embed 就绪、embeddingModel 一致、小集合 bypass 等）→ token 预算 → K5 **`withMemories`** 渲染 `<user_memory>` + disclaimer；**不提供**主 Agent 读记忆 Tool。
- **UI**：Settings「记忆」区（已生效列表、**共 N 条**、手动增删改、`indexingStatus`、读/写 capability 说明）；Conversation **`memory_write`** 走 `external_tool` 投影文案。
- **未包含**：**C7-C** Delegation Worker 读/写门控、ConsolidationJob、`memory-candidate` 审核流（协议字段若保留亦未接线）、project/org scope、读记忆 Tool。

验证：`apps/api/test/unit/memory/*`、`context-engineering.service.spec`（`<user_memory>` 注入）、protocol memory-write stream；合并提交 `dcc8094`（`feature/memory`）。生产需配置 Embedding 网关与 pgvector；`pnpm --filter @harness/api memory:backfill-embeddings` 补算未嵌入记录。

## 1. 当前结论

项目已经完成工程基线、持久化普通对话、General Web Research V1、Model-led Tool Boundary、C1 文件基础以及 **C2 Artifact & Report Generation（C2-A–C2-D）**。C3-A 已把 Sandbox 作为普通 Tool 接入 Runtime；**C3-B** 已将主工具改为 **`bash`**（`execute_command` 仅迁移期别名）：DSH 式 `renderBashResult()` 文本 Tool Message、默认 `auto_execute`、Host `BashCommandPolicyService` 触发的 network/install 升权审批、批准后当次 v1 egress allowlist、Terminal 投影与 spill Artifact 已落地，并在**本机 OpenSandbox + Docker**（`dev/opensandbox-local`）完成 Workbench 手工冒烟（echo/非零退出、普通命令不批、pip/curl 审批、Collect）。Sandbox 默认关闭，需 `SANDBOX_ENABLED` 与 Domain/API Key/带 digest 的镜像后才对模型可见。CI 使用 fake Provider（`pnpm --filter @harness/api test`）；真实 OpenSandbox 见 `dev/opensandbox-local` 与 docs/33 §1.5 UI 冒烟。模型可以通过 Bocha 或 Serper 发现网页线索，也可以直接提出公开 URL，再批量读取 1-5 个静态网页的可定位相关原文；正式交付物可通过 `create_report` 生成 Markdown Report，或通过 `create_file` 生成 Markdown/HTML/PDF/DOCX/XLSX 等 Artifact；同一逻辑产物支持 **C2-D** 线性版本（`ArtifactSeries`、`revise`/`restore`、Workbench「基于此版本修改」）。Runtime 只保留 **Tool Turn 预算**（默认 40 investigation turn + 3 delivery turn，同轮多 call 计 1 turn；见 [25-model-led-tool-boundary.md](./25-model-led-tool-boundary.md) §4）、模型/Tool 超时、取消和协议边界；已删除跨调用 URL/Passage 预算、连续无新增内容早停和 URL allowlist。

当前状态可以描述为“P8 Connection-Durable 时序加固、Context Engineering 第一阶段、K3 Control & HITL Kernel、K4 Agent Task Semantics、C1–C4 与 **C5 Workbench（C5-A/B）** 已落地；**C5 产品切片收口**，Sandbox job / dev server 类 **C5-C 后置**；**C6 Skills Phase 1** 与 **C7 User Memory MVP** 已落地并接入 K5 编译入口；Capability 与 Kernel **当前研发**为 **K5 Context Engineering 全面优化**”：Run 已与 Chat HTTP/SSE 解耦；每个 Model Round 在调用模型前统一编译 Context，使用本地 DeepSeek V3 tokenizer 估算输入，预留输出与安全空间，并支持 Tool Result 批次裁剪、封闭历史前缀压缩、压缩状态持久化、最终超限保护和最后一轮 Context 调试恢复；编译链已支持 MCP instructions、**Skill Catalog/显式 `<skills_context>`** 与 **向量召回 `<user_memory>`**。K3.1 将 Pause/Resume 收敛到进程内强类型生命周期边界；K3.2 在同一边界上实现 clarification/respond 与 tool approval/approve-reject；K3.3 已实现 Steer 和 Follow-up Queue；K4 增加了模型自主决定的 `update_plan` 控制工具、实时计划投影、Snapshot/SSE 持久化和输入框上方计划浮标；C1 已打通图片、多种文本/数据/文档附件、按需文件读取、附件预览、长文本粘贴外置和恢复链路。控制等待仍只存在 API 进程内，用户回答、审批结果、Steer、Follow-up、Plan Snapshot 和文件事实均按各自语义保存为 durable 业务事实。`NOTES.md`、`TODO.md`、Goal Reminder、搜索 fallback、Delegation 与 **C7-C** 仍未实现；C6 **bundled Catalog 仍为空壳**（Registry/Composer 可测，用户侧无预置 Skill 正文）。

评估体系当前暂缓建设。相关实现、配置、命令、数据和专题文档已于 2026-08-17 移除；普通 unit、integration、E2E 与 `agent-testkit` 回归测试继续保留。后续评估能力作为独立模块重新设计，不再阻塞当前 Context Engineering 或功能开发。

### C1 File & Multimodal Foundation 状态

C1 已完整实现并收口。图片链路覆盖最多四个附件的有序绑定、旧单附件请求兼容、失败保留与手动重试、取消上传、未绑定文件删除、剪贴板图片粘贴、多图预览、视觉模型输入和 Session 删除后的 COS 清理补偿。文件链路覆盖 TXT、Markdown、CSV、JSON、PDF 以及现代 DOCX/XLSX 的类型校验、异步解析、状态恢复、受限预览、规范化正文保存和基础定位信息；模型通过 `search_file` 定位关键词、通过 **`read_file`（`scope`: file / section / lines）** 按需读取（小文件一次给够、大文件 outline + 块读），不默认把完整正文注入 Context。解析阶段写入 Section 索引（`File.overview.sections`）；用户附件与 file-tool 结果 **不静默 spill**（见 [38-c1-file-read-and-search-tools.md](./38-c1-file-read-and-search-tools.md)）。Composer 已支持文件选择、拖拽、图片优先的剪贴板分流、长文本粘贴自动生成 TXT 附件、附件重试/取消/移除和多种文件预览。

C1 的数据库 migration、协议、FileStorage/COS、文件处理、Model Adapter、Run Context、Tool、Projection、Session 恢复和 Web Composer 均已接入。C1 的完成验证覆盖 API/Web/Protocol 单测、类型检查、lint、production build、数据库集成和真实浏览器交互；现代 Office 解析和 Office/PDF/TXT 文件预览已纳入本次完成范围并通过回归。C1 不包含 C2 Artifact/Report 生成，也不承诺 OCR、音视频转写、复杂 Office 版式、压缩包递归解析、密码保护文件、向量检索或全文索引。Compile 任务分轨（medium/large 仅 file_ref）、search 命中 `sectionId` 为 **P1**（设计见 doc 38）。

### C2 Artifact & Report Generation 状态

**C2-A–C2-D 已落地**（契约与验收见 [31-c2-artifact-and-report-generation.md](./31-c2-artifact-and-report-generation.md)）：

- **C2-A**：`create_file`、通用生成文件、Artifact、预览、下载与 Session 恢复。
- **C2-B**：`create_report`、Report 表与 ReportRef；多报告、材料引用校验；UI 以 Markdown Artifact 在 Workbench 预览/下载。
- **C2-C**：同一 `create_file` 按扩展名渲染 Markdown、HTML、PDF、DOCX、XLSX（`renderGeneratedFile`）；`html` FileKind 与协议/迁移已接入。
- **C2-C+（2026-09-29）**：`.html` 可选 **`contentMode: 'html'`**，交付完整原生 HTML（inline script/style；禁外链 script/stylesheet、iframe/embed）；与 Markdown→HTML 默认路径并存，契约见 [31 §6.2 / §6.4](./31-c2-artifact-and-report-generation.md)。
- **C2-D**：`ArtifactSeries` 与单调 `versionNumber`；`artifactVersionContext` 驱动 `revise`；恢复旧版本生成新版本（`restore`）；current 指针乐观并发；Workbench 版本列表与「基于此版本修改」/恢复确认。

自动化覆盖含 API 集成（版本链、并发冲突、Session 恢复等，见 `apps/api/test/integration/app.integration.spec.ts`）；`contentMode: html` 见 `generated-file.renderer` / protocol 单测。**仍延期**：专用 Report Workbench、单报告删除 UI、在线编辑、分支/合并、二进制 diff、跨格式产物组；**HTML 内嵌 COS/外链图片与 preview CSP 对齐**（`img-src 'self' data:`）待后续。C2 后续增强不阻塞主线，见 docs/31 §6.12。

### C3 Agent Sandbox 状态

C3 前置 Provider / Cloud Execution PoC 已通过。当前首版选择 OpenSandbox + Docker。**日常开发**在仓库 `dev/opensandbox-local/` 启动 `opensandbox-server@0.2.3`（`127.0.0.1:28473`），Harness `.env` 指向本地 Domain/API Key/镜像 digest；腾讯云 x86_64 仍可作为部署 backend（VPC `10.1.24.2:28473` 或公网，见 docs/33 §1.5）。C3 方向、C3-A 冻结契约与验收记录见 [33-c3-agent-sandbox-cloud-execution.md](./33-c3-agent-sandbox-cloud-execution.md)。

C3-A 已实现 `SandboxManager`、`SandboxProvider`、`OpenSandboxProvider`（`@alibaba-group/opensandbox@0.1.11`）、fake Provider、Run-scoped Session、Stage/Collect、Artifact 导入、timeout/cancel grace、Web/API 投影显式分支。默认完全 deny 网络、未配置则 fail-closed。

**C3-B 已落地**（详见 [33-c3-agent-sandbox-cloud-execution.md §6.2](./33-c3-agent-sandbox-cloud-execution.md#62-c3-bdsh-前台-bash-对齐--策略审批改版) 与 **§6.2.4 验收记录**）：主工具 **`bash`**（`BashTool` + Registry 别名 `execute_command`）；`BashCommandPolicyService` + Runtime 动态 `tool_approval`；`renderBashResult()` / spill；OpenSandbox 当次 egress boost（`sandboxEgressAllowlistV1`）；Terminal `tool_activity` 与 system prompt 专段。

**C3-C 已落地（代码 + 单测；live 手工签字见 docs/33 §6.3.4）**：Session 级 Sandbox + Prisma `sandbox_instances` + Run **lease**（`releaseRunLease`）；`bash.run_in_background` 与 `job_output` / `job_list` / `job_kill`；`SandboxJobWatcher` 默认 **wakeup**（`quiet` / `maxConsecutiveWakes`）；egress v2 词法 host + 扩展 allowlist + 结构化 audit；orphan 扫描骨架；审批 UI 展示 bash `inputFiles`；模型 definitions 不再暴露 `execute_command` 别名（Snapshot 只读保留）。

**C3-D 已落地（D0–D3）**：专用镜像 [`dev/opensandbox-local/Dockerfile.harness-sandbox-browser`](../dev/opensandbox-local/Dockerfile.harness-sandbox-browser)；`bash` 注入 `AGENT_BROWSER_SESSION*`；`agent-browser` + URL → network 策略；PNG 等截图 **`output` Collect** → Artifact（`fileKind: image`）；OpenSandbox 回归靠 Workbench 冒烟与单测。**当前阶段** Sandbox **network 类 bash 免批**，按命令内 HTTPS 域名动态放行 OpenSandbox egress；**install 仍 K3.2 审批**。固定 Host 白名单模式见 `apps/api/src/sandbox/sandbox-config.ts` 内 `SANDBOX_EGRESS_HOST_ALLOWLIST_ENFORCED`（代码常量，默认 false）。实施方案与验收 [docs/34](./34-c3-d-session-browser-agent.md)、[docs/33 §6.4.4](./33-c3-agent-sandbox-cloud-execution.md#644-c3-d-验收与冒烟)。D4 薄 Tool / 规模化 **后置**。

### C4 MCP Client 状态

**C4（C4-A / C4-B / C4-C）已完成**（设计、验收见 [35-c4-mcp-client.md](./35-c4-mcp-client.md) §12.1–§12.2）：

- HTTP MCP、Admin/Settings、凭证加密、Registry 合并、Run 快照与 `mcpCatalogStale` 护栏、`tool_approval`。
- B1：PUT 编辑、`enabledTools` allowlist、「可用 N / 共 M」。
- B2：MCP instructions → Context Engineering。
- B3：degraded 文案、Context 预览 MCP 行、definitions token warn。
- B4：Host `list_mcp_resources` / `list_mcp_resource_templates` / `read_mcp_resource`。
- **C4-C**：Host 工具 **`mcp_add_server`**；用户粘贴 JSON/CLI/混合文本，由**模型**识别 `serverName`/`url`/`headers` 后调用；Host 校验 HTTPS/SSRF、加密凭证、user scope 写入并 reconcile（§5.4；代码 `0b4e19c`）。

大 catalog 未配 allowlist 时仍 **整包 definitions**（过渡态）；按需 expose / CE 预算属后续 **Kernel K5** 规划，**暂无独立设计文档**。stdio、Session 级 MCP、OAuth 不在 C4 范围。

### C5 Workbench 状态

**C5-A 已完成**（产品契约 [37-c5-workbench-ui-and-preview.md](./37-c5-workbench-ui-and-preview.md) §10–§11；Web 分支 `feature/c5-workbench-ui`）：

- 信息架构：右侧 **实时跟随 / 文件 / 调试上下文** 三 Tab；不再在 Workbench 内重复执行时间线。
- 布局：`react-resizable-panels` 会话 | 工作台，默认约 40/60，比例持久化 `pipishrimp.agent.split`；收起工作台后会话全宽。
- 工具结果：全宽单步视图 + 底栏 **Slider** 与 ◀ ▶；`update_plan` 不计入 Slider；手动切换后 **pinned** +「回到最新」。
- 文件：列表/详情、版本 chip、Markdown/文本/HTML iframe 预览、下载、C2-D revise/restore。
- Context：最后一轮 CE 调试 JSON。

**C5-B 已完成**（[37-c5 §15–§16](./37-c5-workbench-ui-and-preview.md)）：Agent 生成 `.html` 的 preview 读 **original**（与 download 字节一致）并返回 `text/html` + 冻结 CSP（含 `script-src 'unsafe-inline'`、`connect-src 'none'`）/ `Referrer-Policy: no-referrer`；Workbench iframe `sandbox="allow-scripts allow-same-origin allow-popups"`；交付物详情与 **实时跟随** 内联 artifact 预览（iframe 高度拉满、圆角壳）；顶栏「在新窗口打开 / 下载」；C2 Markdown→HTML / 原生 HTML 外壳可含 `<base target="_blank">`。**已知**：preview CSP 下外链 CDN 资源可能与下载本地打开不一致；COS 直链图片需后续 `img-src` 或同源代理方案。

**C5 交付物预览补充（2026-09-30）**：Agent 生成的 **DOCX / PDF / XLSX** 在 Workbench **文件** Tab 与实时跟随内联卡片中，通过现有 preview API 读取 **normalized 正文**，用 `DeliverableMarkdownPanel`（`MarkdownContent variant="report"`）展示结构预览，并提示 **下载的 Office/PDF 二进制才是版式权威**（见 [37-c5 §5.1](./37-c5-workbench-ui-and-preview.md)）。Markdown / 文本 / HTML 路径不变。

**C5 壳层（2026-09-29）**：默认 **浅色** 主题；主题切换迁入 **设置**；会话顶栏 **WORKBENCH** 打开工作台（关闭侧文案对称）。**工具结果**：MCP / 业务工具输入与结果使用 **JsonViewer** 全高布局与业务摘要（非字符数截断预览）。

**C5 产品阶段**：**已完成**（C5-A + C5-B 满足 Workbench IA、交付物预览与 Agent 生成 HTML 安全预览；前台 `bash` 终端已在 C5-A 覆盖）。**不阻塞**后续 Kernel/Capability 切片。

**C5 后置 Backlog（低优先级）**：

- **C5-C**：Sandbox **job 卡片**、构建日志跟随、spill/Collect 深链、（可选）dev server / dist **代理预览** — 触发条件：Sandbox 建站/长构建 Run 占比升高或用户反馈 job 摘要难用；日常以前台 `bash` + C5-B 静态 Artifact 为主时可不做。
- **Workbench 视觉精修**（Lovart 级间距/动效）、Tab copy 统一、artifact focus 直达文件 Tab — 独立样式迭代。
- **Preview 增强**：COS/外链图片与 CSP 对齐、独立 preview 子域 — 与 C2/C5 安全策略单独立项。

### C3-B 相对 C3-A 的能力快照（已对齐）

| 能力 | C3-B 现状 |
| --- | --- |
| 工具名 | `bash`（definitions）；`execute_command` → 同 Handler 别名 |
| 参数 | 必填 `description`；`workdir`（入参 `cwd` 兼容一轮） |
| timeout | 默认 120s，上限 600s（外层 +10s grace） |
| 审批 | 静态 `auto_execute`；bash **install** 由 Host 策略 interrupt；**network 自动 egress boost** |
| 模型 Tool Message | 成功时 `renderBashResult()` 纯文本 |
| 截断 / spill | tail 优先；超长 → Host Artifact + `artifact:<id>` 行 |
| 容器 env | `NO_COLOR` / `TERM=dumb` / `HARNESS_*` |
| UI | Terminal 卡片 + description + struct `exitCode` |
| 测试 | `bash-render`、`bash-command-policy`、`bash.tool` 单测；`pnpm build` 通过 |

详细边界与未签字项（spill 点开、同 Run marker 回归、live `curl example.com`）见 [33-c3-agent-sandbox-cloud-execution.md](./33-c3-agent-sandbox-cloud-execution.md)。

### C3-C 实施差距（相对 C3-B，待开工）

| 能力 | C3-B 现状 | C3-C 目标 |
| --- | --- | --- |
| Sandbox 键 | **sessionId** + Run lease | 同左（已实现） |
| 持久化 | **`sandbox_instances`** + reconnect/orphan | 同左 |
| bash | 前台 + **`run_in_background`** | 同左 |
| 工具 | **`job_*` 三工具** | 同左 |
| 长任务通知 | **wakeup** / quiet / follow-up 降级 | 同左 |
| egress | v1 + **扩展表 + host 审计** | 同左 |
| 审批 UI | + **`inputFiles`** | 同左 |
| 别名 | 模型侧 **仅 `bash`** | 同左 |

建议实施顺序见 docs/33 §6.3.3（C3-C1 → C3-C4）。实现默认、egress v2 env、OpenSandbox reconnect 降级见 **§6.6.6–§6.6.8**；手工验收项 **§6.3.4 第 8–9 条**。

Model-led Tool Boundary 已落地为协议 `0.8.0`：模型负责语义规划，Runtime 只执行模型决策和通用执行边界，Tool 只执行能力并返回 canonical 结构化结果，Runtime 统一序列化 Tool Message，Projection 派生 provenance 并按 URL/contentHash 归并 canonical source。`ToolRunState`、`WebResearchRunState`、Tool `modelContent/control` 和跨调用 URL allowlist 已删除；没有新增 Runtime Decision Policy、Web Research Policy 或 Tool observation 预算协议。详见 [25-model-led-tool-boundary.md](./25-model-led-tool-boundary.md)。

Connection-Durable 不引入 Redis，也不实现服务端重启后的自动续跑：PostgreSQL 保存 Run/Step/assistant checkpoint，进程内 Event Hub 保存 checkpoint 水位后的 Event Tail，客户端通过 Run Snapshot、SSE cursor 和重新订阅恢复；服务端重启遗留 active Run 收敛为 `failed + RUN_INTERRUPTED`。当前代码已采用 Ordered Model Rounds、Canonical Live Projection、versioned Checkpoint、Event Tail、Latest Live Snapshot fallback 和最小状态 CAS。详见 [26-connection-durable-agent-loop.md](./26-connection-durable-agent-loop.md)。

## 2. 从空项目到当前 Agent 的阶段演进

这一节记录的不是功能清单，而是每个实际阶段面对的问题、采取的方案、留下的边界和下一步动因。它用于解释项目为什么演进成现在的形态，避免后续只看到最终代码而丢失关键工程判断。

### 阶段一：从空仓库到可运行工程基线

**当时的问题**：项目没有可启动的 Web/API、数据库、共享协议、配置校验和测试入口。此时直接开发 Agent Loop，会把业务问题与环境、协议和部署问题混在一起，后续无法判断失败来自模型还是工程基线。

**解决方式**：建立 pnpm monorepo、React/Vite、NestJS、Prisma/PostgreSQL、共享协议包、环境变量校验、健康检查、日志脱敏、Vitest、integration test 和 Playwright 基线。生产 `/agent` 只展示真实空状态和明确的 capability unavailable；复杂 Workbench 状态先放在 development-only Preview，不用假数据冒充生产能力。

**阶段结果**：仓库从空项目变成了可以确定性安装、启动、检查和部署的应用骨架。前后端、协议、数据库和测试的责任边界先于智能能力稳定下来。

**仍未解决**：没有真实模型、会话、流式回答或 Agent 行为。下一阶段需要先打通最小 AI 对话闭环，而不是同时引入工具、Memory 和多 Agent。

### 阶段二：从普通 HTTP 接口到基础 AI 对话

**当时的问题**：模型供应商存在 base URL、模型名和流式协议差异；如果前端直接依赖供应商响应，Provider chunk、错误结构和密钥边界会扩散到整个系统。非流式回答又无法满足长生成过程中的用户反馈。

**解决方式**：使用 OpenAI 官方 SDK 接入 OpenAI-compatible Chat Completions，并通过项目内 `ModelAdapter`、canonical message 和模型事件隔离供应商协议。API 把模型文本转换为 Chat SSE，Web 使用乐观 user message 和空 assistant 占位实时追加 delta；长度截断、供应商失败和客户端断开都有明确失败语义。

**阶段结果**：形成了“用户提交 -> 后端模型调用 -> SSE 增量回答”的真实基础 AI 对话，模型与 Web 不再直接耦合。

**仍未解决**：对话历史仍需要可靠事实源，会话刷新、切换、并发和失败后的数据一致性尚未解决。下一阶段需要先把 Session/Message 持久化做扎实。

### 阶段三：从一次性对话到可恢复会话

**当时的问题**：如果由前端回传完整历史，浏览器缓存会成为上下文事实源；刷新、后台生成、会话切换和未来多端访问都可能产生历史分叉。流式过程中先写什么、失败时保存什么也缺少确定性规则。

**解决方式**：PostgreSQL 成为 Session/Message 权威来源，Web 只提交当前用户内容；API 先持久化 user message，再读取数据库最近 20 条消息，完整 assistant 回答成功后才落库。增加 session-scoped 执行注册表、会话 CRUD、标题生成、级联删除、前端分会话缓存和 URL 恢复。失败时保留用户已提交事实，但不持久化不完整 assistant 内容。

**阶段结果**：普通 AI 对话具备刷新恢复、会话切换、并发隔离和确定性持久化语义，前端缓存回归为低延迟投影而不是事实源。

**仍未解决**：模型只能依靠已有对话知识回答，不能主动获取外部信息。下一阶段需要引入 Function Calling，但必须由应用拥有循环、校验和预算，而不是把工具执行权交给模型或前端。

### 阶段四：从 AI 对话到会调用工具的 Agent

**当时的问题**：模型返回的 Function Calling 参数可能跨 chunk、JSON 不完整、工具不存在或参数无效；同一响应还可能声明多个调用。只有 `tools` 参数而没有应用侧循环、权限、预算和生命周期，就不是可控 Agent。

**解决方式**：实现 `AgentRuntimeService`、Tool Catalog、通用 Registry 和 `AgentTool` 契约。Runtime 聚合 tool-call chunk、解析并校验参数、串行执行工具、把 assistant tool-call message 与 canonical tool result 放回上下文，再让模型继续决策。当前使用 40 次通用工具调用上限，并支持取消传播、工具生命周期事件和 Workbench Activity/Sources 投影；首个真实工具是统一 Provider 边界后的 `web_search`。历史中曾短暂引入通用领域状态和 Tool 控制意图，Model-led 迁移已经删除这些间接决策入口。

**阶段结果**：系统从“模型生成文本”升级为“模型决定下一步、应用确定性执行并继续循环”的基础 Agent，用户可以看到真实工具进度和搜索 clue。该阶段先完成 Runtime 的工具名称中立化，后续 Model-led 迁移又删除了领域状态与控制意图构成的间接反向依赖。

**仍未解决**：搜索摘要只是线索，模型没有真正读取网页正文；重复 URL、模型自造 URL、低质量页面和上下文膨胀仍可能损害回答。下一阶段需要建设有界 Web Fetch 和来源语义。

### 阶段五：从搜索 Agent 到有边界的 General Web Research

**当时的问题**：直接把网页 HTML 注入模型会带来脚本/导航噪声、Prompt Injection、上下文浪费和无法定位原文；多轮 Fetch 还会绕过单次限制，重复读取 URL 或正文，并在无新信息时继续消耗资源。

**解决方式**：实现 `web_fetch` 的 URL/DNS/redirect guard、Crawlee 有界获取、Readability 正文提取、canonical Markdown、Document Quality Gate、字符 n-gram 相关性筛选和可定位 Passage。单次调用内去重等价 URL，并用固定 24,000 code-point 输出上限控制返回材料；跨调用是否重试、换源或停止由模型决定。Workbench 区分 clue、fetched 和轻量 used 来源，Projection 记录 provenance 并归并 canonical source。

**后续加固**：在能力闭环完成后，本阶段删除会误伤健康长任务的 Agent run 总截止时间，并完成 Model-led 边界迁移。当前保留普通模型单轮 120 秒、最终回答单轮 30 秒、Search 外层 10 秒、Fetch 整批外层 45 秒、Fetch 单 URL transport 20 秒和用户取消；用 40 次通用工具调用保证循环结构性收敛。达到调用上限后的最终回答完全省略工具定义，服务端整轮缓冲并校验空响应、长度截断、结构化工具调用和 DSML；上游失败日志保留脱敏后的真实原因。

**阶段结果**：形成了 `search -> fetch -> relevant passages -> answer` 的完整联网调查闭环。Agent 不只“搜到链接”，而是基于真正读取过的公开静态网页完成普通回答，并能在 Tool 失败后由模型决定重试、换源或受限交付。健康长任务不再被总时钟误杀，单操作故障仍能隔离；异常工具循环有确定上限；Tool 不共享或维护跨调用规划状态。

**当前仍未解决**：

- Runtime 仍属于一次 Chat 请求内的内存循环，没有持久化 Run/Step/Event、断线 replay、后台继续执行、真正的 steer 和可恢复 cancel。
- 上下文仍主要使用最近消息和本轮完整 Tool Result，没有全局 Context Engineering、精确 Token 预算、材料选择/压缩/淘汰和最终回答空间预留；连续大结果可能触发模型上下文限制。
- Search 仍是单 Provider，没有 fallback、运行内熔断或失败查询抑制；重复上游失败会安全地消耗 40 次额度，但不够高效。
- `used` 只表示最终回答出现了来源 URL，不是逐句 Evidence/Citation；当前 Report Artifact 不提供逐主张引用校验或独立复核。
- Fetch 只覆盖公开静态网页；JavaScript 页面、PDF、登录态内容、浏览器操作和完整公网 SSRF/DNS rebinding 防护尚未实现。

**下一阶段结论**：Connection-Durable Agent Loop 与 Reasoning Context Transcript 已完成。普通 Conversation 已隐藏 raw reasoning、恢复 text/tool 时序，并只回放 Tool Call 协议需要的 reasoning；下一阶段进入 Context Engineering，不横向增加工具。

### 阶段六：从请求内 Tool Loop 到 Connection-Durable Agent Loop

**当时的问题**：Agent 执行生命周期依附于一次 Chat HTTP/SSE 请求。浏览器刷新、会话切换或网络断开会结束 SSE，后台执行容易被错误地当成连接取消；未完成的 assistant 内容、工具活动和来源主要存在于请求内存，重新连接后无法可靠判断 Run 是否仍在执行、已经完成，或应该从哪里继续显示。实际切换会话场景还暴露了 Event 到达顺序、业务 Block 顺序、Snapshot 版本和客户端 cursor 之间不一致的问题。

**解决方式**：将一次用户提交建模为独立 `AgentRun`，创建事务同时写入 user message、assistant draft 和 queued Run，提交后由后台 `RunExecutor` 独立驱动现有 Model-led Tool Loop；SSE 只作为观察通道，不再拥有执行生命周期。PostgreSQL 保存 Run/Step、assistant draft 和完整 UI Projection Checkpoint；进程内 `ActiveRunRegistry + RunEventHub` 维护 run-scoped sequence、Live Snapshot、Checkpoint 水位后的 Event Tail、replay/snapshot fallback 和有界 subscriber 队列。协议增加 `roundId + roundSequence + blockSequence`，把传输顺序和模型 Content/Tool Block 业务顺序分开；客户端只在成功应用连续事件后推进 cursor，旧 Snapshot 不能覆盖新状态。Create、Cancel、terminal transaction 和 reconciliation 使用幂等键、状态 CAS、heartbeat 与明确的终态规则；服务重启不自动续跑，遗留 Run 收敛为 `RUN_INTERRUPTED`。

**阶段结果**：客户端断线、刷新和切换会话不会取消后台 Run；重连时可以先读取 Snapshot，再按 cursor 精确 replay Event Tail，无法连续 replay 时回退到完整 Snapshot。实时流、历史恢复和持久化消息统一使用稳定的文本/工具块顺序，终态只有在数据库提交成功后才向客户端广播。8 月 13 日又将 Round/Block 字段收紧为必填，统一服务端与前端的 Block canonical sort，并补充顺序诊断日志和流式消息局部渲染优化。阶段六把原本依附请求的 Tool Loop 变成了具备后台生命周期、连接恢复、阶段性持久化和可诊断时序不变量的 Durable Run。

**当前仍未解决**：没有服务端重启后的 Runtime 自动恢复、多实例 Worker lease、数据库 Event Log、Redis、Tool exactly-once 或跨进程接管。K4 的 Plan 是轻量 UI/Context 语义，不扩展为持久化任务编排器，也不包含自动 Goal/Observation 评估、no-progress 检测或强制完成闸门。Event Tail 的软/绝对上限和 checkpoint 失败后的额外强制收敛移入后续 Reliability Backlog。Skills、Memory、文件化任务状态、Goal Reminder 和 Delegation 按后续阶段独立推进。

### Reasoning Context Transcript（断代升级已实施）

OpenAI-compatible Adapter 已捕获并选择性回放 DeepSeek `reasoning_content`，Runtime 使用 canonical reasoning、assistant Tool Call 和 Tool Result transcript；跨用户轮次不再从 Message 正文猜测模型上下文。普通 Conversation 不展示 raw reasoning，text 与 Tool Activity 按真实时序展示且首版不折叠；旧 reasoning event/block 仅保留协议兼容解析。

实现已落地：Model Adapter 负责供应商 reasoning 编解码和能力校验，Runtime/Repository 持久化并恢复 canonical transcript。后续用户轮次按顺序回放 reasoning + Tool Call + Tool Result 原子单元与 final answer，但不回放无 Tool Call 最终 Round 的 reasoning。Composer 通过 Public Config 提供 Flash/Pro 和 `off/low/high/max` 四档选择，模型与推理强度在 Run 创建时冻结并纳入幂等 hash。失败、取消、进程中断和未闭合 Tool Call 不进入 committed history；Session 删除级联清理 transcript。Context Engineering 已在该 canonical transcript 之上实现第一阶段编译、预算、裁剪和压缩。详细设计见 [27-reasoning-context-transcript.md](./27-reasoning-context-transcript.md) 与 [03-context-engineering.md](./03-context-engineering.md)。

本轮 review 加固了模型透传和完整性边界：ChatService 使用 Run 冻结模型，不再用默认模型覆盖用户选择；Snapshot profile 改为必填；未知模型直接拒绝；transcript 校验孤立 Tool Call 和缺失 Tool Result；前端不再兼容渲染最终回答之后的非法 reasoning/tool 顺序。Run 执行链由 `RunRepository.loadTranscript()` 组装上下文并调用 `ChatService.streamPrepared()`（仅映射 SSE/投影/transcript 回调）；assistant 终态仅由 `RunRepository.terminal` 落库。legacy `prepareSessionStream()`、进程内 `SessionExecutionRegistry`、无状态 `chatRequestSchema` 与 Chat 内 `AssistantDeliveryRepository` 注入已移除；`AssistantDeliveryRepository` 类保留供 Run 终态与单测复用（后续可并入 Run 写模块）。

### DeepSeek V4 Model Adapter 上下文优化（已实施）

DeepSeek V4 的 Thinking + Tool Calling 上下文不是普通 OpenAI-compatible 文本历史：与 Tool Call 同轮生成的 `reasoning_content` 属于供应商原生工具协议单元，后续请求必须连同 assistant content、Tool Call 和对应 Tool Result 完整回传；但无 Tool Call 最终回答的 reasoning 不需要进入下一用户轮次。若把两类 reasoning 一律丢弃，会破坏历史工具链；若一律回放，又会把无协议价值的最终推理持续带入上下文，增加上下文占用并扩大 raw reasoning 的暴露面。

当前 `OpenAICompatibleModelAdapter` 已把差异收敛在供应商边界：流式解码 DeepSeek `reasoning_content` 并向 Runtime 输出供应商无关的 reasoning delta，由 Runtime 聚合为 canonical reasoning；请求编码时仅为包含 Tool Call 的 assistant message 恢复原生 `reasoning_content`，普通最终回答只发送 `content`。`thinking.type` 与 `reasoning_effort` 由冻结的 Run profile 映射，当前 run 选择 `off` 只关闭新 reasoning 生成，不删除历史 Tool Call 协议仍需要回放的 reasoning。Repository 也只对这类 native reasoning tool-call unit 校验 provider 与 `reasoningFormat` 兼容性，允许不依赖原生 reasoning 的普通最终回答跨模型继续使用。

这项优化同时保留三条边界：canonical transcript 完整保存模型事实，Model Adapter 独占供应商私有字段的编解码，Conversation/Workbench 不展示 raw reasoning。对应测试覆盖了 Tool Call reasoning 的选择性回放、最终 Round reasoning 的剥离、跨 provider/format 兼容拒绝、`reasoningEffort=off` 下的历史协议回放，以及 reasoning 不进入用户 SSE/内容块。详细协议与失败策略见 [27-reasoning-context-transcript.md](./27-reasoning-context-transcript.md)。

### Context Engineering 第一阶段基线（已实施）

每个 Model Round 调用模型前，`ContextEngineeringService.compileRound()` 都会基于受控 Model Profile 计算 `contextWindow - maxOutput - safetyMargin`，把 canonical messages 与 Tool Definitions 一起交给本地 DeepSeek V3 tokenizer 估算。达到 100,000 token 触发线时，系统只摘要封闭的历史前缀，保留最近 12 条消息及完整 Tool Call/Tool Result 边界。当前 Run 内的最新摘要由 Runtime 保存在内存并立即注入后续轮次；只有 Run 成功完成时，才与 Transcript 原子提交为 Session 正式状态，失败或取消时自然丢弃。压缩后仍超预算时先清理一个最早旧 Tool Result，仍然超限则返回明确的 `CONTEXT_BUDGET_EXCEEDED`。

同一 Model Round 产生多个大型 Tool Result 时，Runtime 先收集完整批次，Context Engineering 扣除既有 messages 和 Tool Definitions 的固定成本，再按模型声明顺序公平分配剩余预算，并使用首尾保留策略裁剪。裁剪完成后 Runtime 严格按 `assistant(toolCalls) -> tool(result)` 写入 canonical transcript，避免破坏供应商工具协议。

Workbench 的 Context Tab 只保留当前 Run 最后一轮快照，Run 结束和页面刷新后仍可恢复。调试 JSON 明确区分 `messages`（本轮模型输入）与 `response`（本轮模型输出），同时展示 tools、预算、估算值和是否触发压缩。Skills 与 User Memory 已通过 K5 **`skills` / `memories` 候选字段**注入（见 [39-k5](./39-k5-context-engineering.md) §2）；尚未实现的是 K5 侧的**统一多来源预算/trace、Catalog 总量 cap、任务相关 Skill 筛选**以及 Goal Reminder / `NOTES.md` / `TODO.md` 文件化任务状态。

## 3. 已完成

### 工程与基础设施

- pnpm workspace 已建立。
- Web：React + Vite + TypeScript。
- API：NestJS，监听 `4318`。
- PostgreSQL：本机 PostgreSQL 服务，监听 `5432`。
- Prisma schema、migration、数据库 readiness 和本地用户初始化已接入。
- canonical 协议包和 agent-testkit 已建立；Chat、Function Calling、搜索结果、工具生命周期 SSE 和可恢复快照均由共享 Zod schema 约束。
- 配置校验、请求 ID 和敏感字段脱敏已接入；生产环境保留结构化 JSON 日志。
- 开发环境日志已切换为彩色中文单行格式，关闭常规 HTTP 请求/响应明细和 Nest 启动路由噪声；模型链路只记录生成开始、首字响应、完成或失败，并提供会话短 ID、模型、上下文条数、首字耗时、总耗时和输出字数。
- OpenAI 官方 SDK 和 OpenAI-compatible Chat Completions 已接入；模型 ID、Base URL、能力和请求参数由 `apps/api/src/model/model-catalog.ts` 管理，只有 `OPENAI_API_KEY` 从环境变量读取。
- DeepSeek V4 Thinking + Tool Calling 已通过 Model Adapter 做上下文特化：解码 `reasoning_content` 分片并由 Runtime 聚合，仅对历史 Tool Call 原子单元做 native replay，最终回答 reasoning 不进入下一轮请求；provider/format 兼容检查、Run reasoning profile 和用户投影隐藏边界均已落地并有单测覆盖。
- Context Engineering 第一阶段已接入每个 Model Round：本地 DeepSeek V3 tokenizer 统一估算 messages 与 Tool Definitions，按 Model Profile 预留最大输出和安全空间，支持 Tool Result 批次裁剪、封闭历史前缀压缩、Session 级摘要状态和明确的最终超限错误；K5 最小接入已支持 MCP instructions、**Skills**（`<skill_catalog>` / `<skills_context>`）与 **User Memory**（`<user_memory>`）。
- **C6 Skills Phase 1**：`SkillRegistryService`、`skills.list` / `skills.read`、`GET /api/skills`、Run `skillNames`、Lexical Composer Skill 入口与用户气泡回放。
- **C7 User Memory MVP**：`memory_records` + pgvector、`memory_write`、`MemoryRetrieverService`、Settings 记忆 CRUD 与 Agent 写开关、Injection trace。
- C1 文件与多模态基础已完成：支持图片、TXT、Markdown、CSV、JSON、PDF、DOCX、XLSX 附件的上传、校验、解析、状态恢复、预览、消息绑定和模型消费；原始文件与规范化正文通过 FileStorage/COS 保存，数据库只保存文件元数据、状态、哈希、解析器版本和对象引用。
- C1 文件按需读取（C1-B.2+ / doc 38 P0）：`read_file` 三 scope + Section 索引；`read_file_lines` 仅历史 transcript / Registry 别名解析；`search_file` 独立定位；`fileReadLinesMax` 150、`fileReadResultMaxCharacters` 24_000、CE file-tool 1.5× `toolResultMaxTokens`；**同轮** file-tool 超限返回 `FILE_CONTEXT_RESULT_TOO_LARGE` 不 spill。Tool / System 读稿 playbook 已加强（`read_file`、`search_file`、`CHAT_SYSTEM_PROMPT`、`file_ref` 大文件 hint）。
- **CE P0.5（已实现，2026-09-30）**：历史折叠不对 file-tool 做 `[Tool Result stored]`；`RECENT_TOOL_UNITS_TO_KEEP = 3`；单测见 `context-engineering.service.spec.ts`。docx 审阅冒烟：Session `335d9f96-e8c6-4de9-a242-f99e7a64c769`。详见 [03-context-engineering.md](./03-context-engineering.md) §13、[38-c1-file-read-and-search-tools.md](./38-c1-file-read-and-search-tools.md) §7 / §14。
- **C1 读稿产品口径（2026-09-30，无代码变更）**：`search_file` 维持独立工具；无标题 docx 全文任务 **允许 lines 分块读满**（不强制 section/search）；**暂不**做 outline sections 封顶（P1-a）与 `readingGuide`（P1-b）。见 [38-c1-file-read-and-search-tools.md](./38-c1-file-read-and-search-tools.md) §14。
- C1 Composer 附件交互已完成：支持多附件有序管理、图片剪贴板粘贴、长文本粘贴自动外置为 TXT、失败重试、取消/移除、Office/PDF/TXT 等文件预览和无障碍附件操作。
- Workbench 已增加当前 Run 的 Context 调试视图；Run 结束及刷新后保留最后一轮快照，JSON 分离展示模型输入 `messages` 与本轮输出 `response`，并支持主题色、长内容换行和复制。
- 评估体系已从当前工作区移除；普通 unit、integration、E2E 与 `agent-testkit` 工程回归能力保留。
- 已实现 **Tool Turn 预算与调查/交付分池**（[25-model-led-tool-boundary.md](./25-model-led-tool-boundary.md) §4）：默认 40 investigation turn + 3 delivery turn（仅 `create_file` / `create_report`），`update_plan` 不计 turn；`toolCallCount` 仅观测。支持分片 arguments 聚合、参数校验、串行执行、phase 拒绝与 `final_only` 无工具最终回答。
- 模型调用已通过 `ModelAdapter` 与 OpenAI SDK 隔离；`AgentRuntimeService` 只依赖 canonical message、模型事件和工具契约。
- 工具层已拆为 `AgentTool`、集中式 Tool Catalog 和通用 Registry；新增工具不再需要把业务逻辑写入 Registry。
- Chat 链路已拆出 Runtime、搜索投影、assistant 交付仓库、标题服务和 SSE Writer，`ChatService` 只保留会话准备与兼容事件编排。
- 模型流、Runtime 事件流和 Chat SSE 继续使用 `AsyncGenerator` 表达逐步产出；单次数据库操作、工具执行和标题生成使用普通 `async/await`。
- 模型只看到统一 `web_search({query})`；后端通过 `SEARCH_PROVIDER=bocha|serp` 启用一个 Provider，每次返回最多 10 条标准化结果。
- 模型同时可以调用 `web_fetch({urls, query?})`，每次读取 1-5 个公开静态网页；批量结果支持逐项 `succeeded/failed/skipped` 的部分成功语义和无控制含义的单次 `stats`。
- Runtime 不创建或传递领域 run state；Tool 上下文只包含 session/message/tool-call 标识和组合取消信号。
- Search 与 Fetch 在可用时同时暴露；模型可以 Fetch 任意通过安全 Guard 的公开 URL，Projection 将来源派生为 `user_provided/search_clue/model_proposed/unknown`。
- 每个 assistant run 按 **Tool Turn** 分池收敛（默认 40 investigation + 3 delivery → `final_only`）；`toolCallCount` 仅观测。普通模型单轮最多 120 秒，最终回答单轮最多 30 秒，Search 外层 Tool timeout 为 10 秒，Fetch 整批外层 Tool timeout 为 45 秒，Fetch 单 URL transport timeout 为 20 秒。
- `DocumentQualityGate` 在写入 LRU 和 Passage Ranking 前拒绝过短正文、登录/付费墙/验证码、JavaScript 空壳和高度重复模板；query 无相关 Passage 返回稳定错误。
- Web Fetch 使用无持久化 Crawlee `HttpCrawler`、最小 URL/DNS/逐跳重定向安全校验、5 MiB 流式响应上限、20 秒超时和一次有限重试；不携带 Cookie、Authorization、代理或用户 Header。
- HTML 通过 JSDOM、Mozilla Readability、Turndown + GFM 转换为 canonical Markdown；字符 n-gram Ranker 只返回连续抽取式原文，Locator 同时保存 quote、Unicode code-point position 和 sectionPath。
- 完整 canonical Markdown 只存在于请求生命周期和 15 分钟、32 MiB 的进程内 LRU；模型、SSE 和 Message metadata 只消费或保存整批不超过 24,000 code points 的有界 Passage。
- Bocha/Serper Adapter 已统一标题、URL、domain、摘要、发布日期和来源字段；搜索超时为 10 秒，不记录 Key 或原始响应。
- 普通对话和启用 Tools 的模型轮次都支持真实 SSE 流式输出；当前实现即时交付 Content 首字，每次模型请求创建稳定的 `roundId/roundSequence`，Adapter 为 Content 与 Tool Call 统一生成 `blockSequence`。混合 Round Content 解释为 Tool Call 前言，无 Tool Call Round Content 解释为最终正文；Projection 和前端按稳定位置更新，不按 SSE 到达顺序简单追加。
- assistant turn 的用户投影使用有序 `text/tool_activity` 内容块；raw reasoning 与用户投影分离，工具开始插入一次，完成、失败或取消按 `toolCallId` 原位更新，成功交付后将相同顺序保存到 Message metadata。
- `tool.started` 由 API 下发稳定用户可见标题；正常取消和 AbortError 都投影为独立 `tool.cancelled`，不会误标失败或遗留永久运行状态。
- Run 执行链从 durable canonical transcript 恢复模型上下文，不注入 Tool Activity 的展示文案。
- Prisma 已实现 `Session`、`Message` 及数据库级联删除；会话和消息固定归属 `local-user`。
- 已实现会话创建、列表、详情、重命名、置顶、删除、session-scoped Chat SSE 和模型标题生成 API。
- 普通对话上下文由 API 从 PostgreSQL 读取最近 20 条消息，Web 不再提交完整历史。
- 首次发送前只保留本地空白草稿；首次发送创建 Session，用户消息先落库，完整 assistant 回复结束后再落库。
- 不同 Session 可并行生成；同一 Session 由内存执行注册表限制为单流，活跃会话禁止删除。
- 用户消息、模型消息和后续报告共用 `MarkdownContent` 组件，支持 GFM、代码块、表格和安全外链。
- 根目录 `pnpm dev` 会分别启动 Web/API，等待健康检查通过后输出可点击地址。

### Web 工作台

- `/agent` 已接入真实 Session Sidebar、Conversation、Composer 和 URL 恢复。
- `/agent?session=<sessionId>` 可刷新恢复；无有效参数时打开最近会话，无会话时进入未持久化空白草稿。
- Web 按 `sessionId` 保存独立消息缓存和 pending 状态，切换会话不会让后台 delta 串入当前视图。
- 首轮回复完成后异步请求模型标题；失败保留临时标题，不影响聊天交付。
- 删除会话有确认交互；删除当前、非当前和最后会话分别按约定选择恢复落点。
- Sidebar 会话项采用单行标题和按需 `…` 菜单，不展示时间或装饰图标；重命名和置顶状态可跨刷新恢复。
- 生产空状态不渲染空 Workbench。
- 生产聊天先以内联 Activity 展示工具调用；第一条 clue 或 fetched Source 到达后才自动打开 Workbench，用户手动收起后本轮不再强制打开。
- Sources 使用 `R1` 标识搜索 clue、使用 `F1` 标识已读取网页，并以 `used` 区分最终回答中出现的链接；这不等同于逐句事实支撑验证。
- fetched Source 卡片展示来源元数据、缓存状态、截断状态、可展开 Markdown 原文、sectionPath 和 code-point 区间。
- 最终 assistant metadata 保存有序内容块、工具执行与来源轻量快照；刷新、切换会话或点击历史 Tool Activity 均可恢复 Workbench。
- `/agent/preview?state=...` 仅在开发环境启用。
- Preview 已覆盖 empty、direct-answer、search/fetch running、fetch candidate/failed、waiting、steer、cancelling、cancelled、failed、sources 和 legacy report fixture 等开发状态；Report fixture 不代表生产版专用 Report Workbench。
- Conversation 已移除独立 RunCard，工具调用以紧凑 Tool Activity 穿插在 assistant 文本中展示，避免同一执行状态重复投影。
- 点击内联 Tool Activity 可以打开 Workbench 并定位到对应 execution。
- Activity 已实现 execution timeline、当前调用详情、auto-follow 和手动 pinned 行为。
- Workbench 已实现 Activity、Sources、Report 统一外壳和动态 Tab；没有内容时不显示空工具 Tab。
- Composer 支持 Enter 发送、Shift+Enter 换行；提交后立即清空输入框，用户消息和流式 assistant 占位即时显示。
- Workbench、Tab、Activity detail 和内联 Tool Activity 已加入克制动画，并支持 `prefers-reduced-motion`。
- 使用现有 `lucide-react` 图标库；本地资源目录为 `apps/web/src/assets/`。
- 前端已按 `components`、`fixtures`、`model` 和 `config` 拆分 Agent feature；页面层继续集中维护 session 选择、缓存和 SSE 生命周期，避免同一状态机出现多个事实源。
- 跨前后端协议已按 `common`、`sessions` 拆分内部模块；共享限制、工具名和错误码，以及 API/Web 各自的稳定配置均已集中治理。
- 新增和重构的业务函数已补充精简中文注释；对象型常量的每个字段均单独说明用途。

## 4. 可用入口

```text
Web production:  http://127.0.0.1:4317/agent
Web preview:     http://127.0.0.1:4317/agent/preview?state=tool-running-open
API health:      http://127.0.0.1:4318/healthz
API readiness:   http://127.0.0.1:4318/readyz
PostgreSQL:      127.0.0.1:5432
```

启动前需要准备 `.env`、依赖和 PostgreSQL：

```bash
pnpm install
pnpm db -- setup
pnpm dev
```

`pnpm dev` 输出的 Web/API 地址以当前配置为准；如果 `4317` 或 `4318` 已被占用，启动脚本会直接报告冲突，不会打印误导性的成功链接。PostgreSQL 使用本机服务，不再依赖 Docker。

首次完成 `pnpm db -- setup` 后，日常开发只需运行 `pnpm dev`；PostgreSQL 由本机服务管理。

## 5. 验证记录

最近一次工程验证（单元 + 集成；UI 用手工 / agent-browser，无 Playwright E2E 脚本）：

```text
pnpm check
pnpm test:integration
```

2026-09-09 完成 C1 File & Multimodal Foundation 全量收口。代码与回归覆盖图片多附件、文件上传与解析、现代 DOCX/XLSX、PDF/TXT/Office 预览、COS 规范化正文、`search_file`/`read_file_lines` 按需读取、长文本粘贴外置为 TXT、失败重试/取消/移除、Session 恢复和消息附件绑定；对应完成提交为 `7f5a747`，后续补充提交为 `c2524b4` 与 `bec0e76`。本轮文档记录以这些已落地代码和测试为准；C1-C 的 OCR、复杂版式、压缩包、密码保护文件、向量检索和全文索引不计入已完成范围。

本次 C1 相关验证包括 API 文件处理、COS 重建与失败重试、按需文件工具和 Context 编译单测，Web Composer/Conversation 附件与预览回归，以及既有的类型检查、lint、production build、数据库集成和真实浏览器验证。工作区中原有的 `docs/c1-file-multimodal-foundation.md` 删除、`docs/30-c1-file-multimodal-foundation.md` 和 `docs/31-c2-artifact-and-report-generation.md` 新增属于既有分支变更，本次只更新状态与面试知识文档。

2026-08-18 完成 Context Engineering 第一阶段、Context Workbench 调试视图和最终 Round 输入/输出分离后执行：

```text
pnpm typecheck
pnpm lint
pnpm test
pnpm build
```

结果为全量通过：API unit 74 项、Web unit 31 项、Protocol unit 13 项、DeepSeek tokenizer unit 3 项和 agent-testkit unit 1 项通过；production build 通过。新增回归验证同批大型 Tool Result 的共享预算裁剪、封闭历史前缀压缩与摘要状态持久化、压缩后按实际编译 Context 计算 Tool Result 剩余预算、43K Context 下保留实质搜索内容、`assistant(toolCalls) -> tool(result)` 顺序，以及最终 assistant 输出进入最后一轮 Context Debug 的 `response` 字段。

2026-08-14 完成 reasoning 用户投影隐藏、Tool 时序恢复和选择性回放后执行：

```text
pnpm --filter @harness/api test
pnpm --filter @harness/web test
pnpm --filter @harness/agent-protocol test
pnpm --filter @harness/api typecheck
pnpm --filter @harness/web typecheck
pnpm lint
pnpm build
pnpm test:integration
git diff --check
```

结果为 API unit 67 项、Web unit 27 项、Protocol unit 13 项和 API integration 10 项通过；类型检查、lint、build、本次变更文件 Prettier 检查和 diff whitespace 检查通过。仓库级 `pnpm format:check` 仍被 6 个本次未修改的既有文件阻塞，未为本任务改写这些无关文件。

2026-08-14 完成 Reasoning Context Transcript 断代升级、模型配置控件和 review 加固后执行：

```text
pnpm --filter @harness/api test
pnpm --filter @harness/web test
pnpm --filter @harness/agent-protocol test
pnpm --filter @harness/api typecheck
pnpm --filter @harness/web typecheck
pnpm --filter @harness/api lint
pnpm --filter @harness/web lint
pnpm test:integration
git diff --check
```

结果为 API unit 62 项、Web unit 25 项、Protocol unit 13 项和 API integration 10 项通过；类型检查、lint 和 diff whitespace 检查通过。本轮按要求未重复执行 Playwright E2E；此前一次 E2E 为 15/16 通过，唯一失败是移动端 workbench 测试 teardown 超时，与本轮 reasoning/model 控件无关。

2026-08-05 完成会话持久化、Sidebar 操作和日志治理后再次执行：

```text
pnpm lint
pnpm typecheck
pnpm test
pnpm build
pnpm test:integration
git diff --check
```

结果为全量 lint、typecheck、unit test 和 build 通过；API integration 共 9 项通过。另使用临时 API 端口验证开发日志：启动过程仅输出一条中文就绪信息，访问 `/healthz` 不产生请求头、响应对象或 `request completed` 噪声。

2026-08-05 完成 Function Calling、联网检索和生产 Workbench 投影后再次执行：

```text
pnpm check
pnpm test:integration
git diff --check
```

结果为 workspace lint、typecheck、41 项 unit test 和 production build 全部通过，API integration 9 项通过。新增回归覆盖模型长度截断不落库、工具失败后的受限回答、重复 URL 来源合并，以及 20 次通用工具预算耗尽后的强制最终回答。另使用 Mock model/provider 验证完整工具闭环，没有在自动测试中请求真实搜索 API；使用 1440×900 和 390×844 视口检查生产 Workbench 结构与 Sources 列表，无横向溢出或内容遮挡。

2026-08-06 完成后端职责拆分、前端 feature 拆分、协议包内部拆分和常量治理。模型流式处理、Function Calling 循环、工具执行、搜索投影、持久化和 SSE 传输现在具备独立边界；本轮属于保持既有产品行为的结构重构，不新增用户可见能力。详细取舍见 `docs/22-code-refactor-plan.md`。

2026-08-07 修复 Tools 可用时模型文本被整轮缓冲的问题，并将 Conversation 升级为可恢复的有序内容块。Runtime 现在在模型吐字时立即 yield；Web 按 `blockId` 合并文本并按 `toolCallId` 原位更新 Tool Activity；成功消息持久化相同的 `text → tool_activity → text` 顺序。独立 RunCard 已从生产组件、状态类型和 Preview fixture 中删除。深度复核后又补齐了 `tool.cancelled` 全链路、异常工具终态、服务端 Activity 标题以及流式期间乐观消息 ID 到服务端 Workbench ID 的定位。

同日深度复核后执行 workspace lint、typecheck、unit test、production build、API integration 和 Playwright E2E。新增回归直接验证：Tools 可用时首个 delta 早于模型流结束、`text → tool_activity → text` 顺序、工具终态原位更新且不重复、取消与失败分离、未来工具实时/恢复标题一致，以及 assistant 仍使用乐观 ID 时能够定位服务端 Workbench。

2026-08-08 完成 Web Fetch V1 与 Evidence Candidate 管道后执行 `pnpm check`、API integration、Playwright E2E 和 `git diff --check`。共享协议、API、Web 与 testkit 共 60 项 unit test 通过，API integration 9 项通过，Playwright desktop/mobile 共 16 项通过。新增回归覆盖批量输入与部分成功、URL/DNS/重定向安全、Crawlee 无持久化抓取、正文提取、字符 n-gram、Unicode Locator、缺失父级标题时的非稀疏 sectionPath、新建草稿同步清空 session ref、来源升级后的唯一 R/F 编号、24,000 字符批次预算、LRU cache、10 URL 运行预算、Search→Fetch 来源升级、candidate 恢复和 `R/F` 标识。另用 Agent Browser 真实执行多轮 Search→Fetch→回答，并在 1440×900 与 1280×800 下检查：Candidate、刷新恢复和直接回答均符合预期，body、workspace 和 Passage 无横向溢出，浏览器控制台无遗留错误。

2026-08-10 完成 General Web Research V1 hardening 后执行 `pnpm check`、`pnpm test:integration`、`pnpm test:e2e` 和 `git diff --check`。workspace lint、typecheck、production build 全部通过；共享协议 12 项、API 44 项、Web 17 项、testkit 1 项 unit test 通过，API integration 9 项通过，Playwright desktop/mobile 16 项通过。新增回归覆盖 Runtime Policy 常量、URL 确定性规范化、Search/Fetch 稳定工具集、用户直链/Search clue 来源登记、模型自造 URL 网络前拒绝、Run Ledger 的 URL/正文去重与早停、Document Quality Gate、动态 Passage 预算、partial-success skipped、同一模型响应的后续调用静默补齐、当时实现的内部调查超时与强制最终回答，以及最终回答带追踪参数 URL 的 `used` 规范化匹配。自动验收没有请求真实外部搜索或网页 Provider。该条是历史验收记录，其中的内部调查超时已于 2026-08-11 被单轮模型超时替代。

2026-08-11 完成 Agent 运行边界和 Runtime 工具中立化重构。删除会误伤正常长任务的 120 秒 Agent 总截止时间，改为普通模型单轮 120 秒、最终回答单轮 30 秒以及 Search/Fetch 各自 10/20 秒的故障隔离；保留 20 次通用工具调用、25 个 URL、60,000 Passage 字符和连续两次无新增内容等结构性边界。强制最终回答不再发送任何工具定义，服务端完整缓冲并拒绝 DSML 或结构化工具调用污染，最多重试一次；污染内容不会进入 SSE、数据库或后续上下文。

同次重构将 URL provenance、URL/正文去重、Web 资源预算和无新增内容状态从 Runtime 下沉到 `WebResearchRunState`，Runtime 只创建通用 `ToolRunState`，按统一契约执行任意命名工具并处理 `logFields`、`disableTools` 和 `forceFinalAnswer`。上游调用失败日志继续保留脱敏后的真实原因、HTTP 状态、请求 ID、上游地址和响应摘要。执行 `pnpm check` 与 `git diff --check` 全部通过：Protocol 12 项、API 56 项、Web 18 项、Testkit 1 项 unit test 通过，workspace lint、typecheck 和 production build 全部通过。本轮没有重复执行依赖数据库或浏览器环境的 integration/E2E。

2026-08-12 完成 Connection-Durable Agent Loop 第一版实施与当时验收。新增 `AgentRun/AgentRunStep`、Run 幂等键和 active Session partial unique index；创建、后台执行、draft flush、语义 Step、terminal transaction、heartbeat/restart reconciliation、独立 cancel 和优雅停机收敛全部接入。新增 Run Event Hub 的 run-scoped sequence、Ring Buffer、snapshot fallback、多 subscriber、有界队列和 terminal close；Web 首次提交、刷新、切换会话、断网重连统一走 `createRun -> observeRun`，并保留失败/取消草稿终态。当时验证结果为 Protocol 13、API unit 58、API integration 10、Web unit 19、Playwright E2E 16 全部通过；workspace lint、typecheck、production build 和 `git diff --check` 全部通过。后续真实切会话场景暴露并确认了 Model Round/Block 排序、Snapshot/sequence、cursor 和状态竞争问题，因此该记录只表示第一版基线验收，不表示时序加固已经完成。当时明确不实现服务端重启自动续跑、多实例 Worker lease、数据库 Event Log、Redis、逐 token 持久化和 Context Engineering；Context Engineering 已于 2026-08-18 完成第一阶段基线。

2026-08-12 完成 Connection-Durable Agent Loop 时序加固与真实黑盒验收。协议升级到 `0.9.0`，为文本和工具事件增加 `roundId + roundSequence + blockSequence`；Adapter 按 Provider 全局 index 或 Block 首次出现顺序建立 Ordered Model Rounds，普通 Tool Round 的 Content 首字继续即时交付，Projection 按稳定位置创建或原位更新 Block。Active Run 统一维护同版本 `liveProjection/liveSequence`、不可变版本化 Checkpoint 和 Checkpoint 水位后的 Event Tail；Checkpoint 串行写入并仅在成功后清理已覆盖 Event，Latest Live Snapshot、连续 Tail replay 与实时流得到相同 `blocks[]`。SSE 订阅消除 replay/live 空窗，Web 只在成功应用连续 Event 后推进 cursor，并拒绝旧 Session Detail、Snapshot 或异步 HTTP 结果覆盖新状态。terminal Event 改为数据库 CAS/checkpoint 成功后再广播，queued cancel、cancel/complete 竞争和 reconciliation owner 条件均按不可逆状态机收敛。

同轮真实 `agent-browser` 黑盒测试覆盖长任务的多次 Search/Fetch、生成中切换并切回 Session、浏览器离线重连、active Run 刷新恢复、不同 Session 并行 Run、取消隔离、双击提交去重、Pixel 7 移动布局和三轮上下文对话。DOM 稳定保持“Round 前言文本 -> Tools -> 下一轮文本 -> 最终正文”；刷新后恢复 3 条 user、3 条 assistant 以及全部 Tool Block，控制台无错误。测试还发现“新建 Session 后立即提交”时 React state 与 `selectedSessionIdRef` 可能被旧 Effect 写回的独立竞争，现已用同步 setter 同时更新 state/ref 并增加回归测试。核心 Durable Loop 文件已补充中文设计意图与不变量注释。最终执行 `pnpm typecheck`、`pnpm lint`、`pnpm test`、`pnpm build`、`pnpm test:integration`、`pnpm test:e2e` 和 `git diff --check` 全部通过：Protocol 13、API unit 59、Web unit 21、Testkit 1、API integration 10、Playwright desktop/mobile 16 项成功。当前目标仍是 API 进程存活期间的 Connection Durable，不新增 Prisma migration、数据库 Event Log、Redis、Worker lease、Runtime resume 或 Tool exactly-once。

2026-08-21 完成 K3.1 Runtime Lifecycle 与 K3.2 HITL 实施收口。K3.1 通过强类型 `RuntimeLifecycleController` 管理 `before_model_request`、`model_round_classified`、`tool_dispatch_ready`、`tool_batch_committed`、`final_answer` 和 `terminal` 边界；Pause 只在完整 Tool Batch 后或下一轮模型请求前等待，Resume 唤醒同一个 Runtime，不重建 Executor、不重复模型轮次或工具调用。K3.2 在同一进程内等待机制上实现结构化 Clarification 和 Tool Approval：`respond` 将回答作为 clarification transcript fact 进入下一轮 Context；`approve/reject` 恢复原 Dispatch Plan 或生成闭合的 synthetic Tool Result；审批前不产生 `tool.started`。

本轮协议升级到 `0.13.0`，新增 `clarification_request/clarification_response` Transcript 类型和 `ModelTranscriptItem.metadata`。Clarification request/response 保存同一 `interruptId`；Tool Control Outcome 写入现有 metadata，区分 `approved_by_user`、`rejected_by_user` 和 `rejected_by_policy`，Provider Adapter 不向供应商透传内部审计字段。新增无副作用 `approval_test` 工具作为审批流程夹具，Web 提供澄清表单和批量审批 UI；不实现 Steer、Follow-up Queue、持久化 Interrupt/Checkpoint/Command、服务重启恢复或多实例迁移。

验证记录：`pnpm check` 通过（lint、typecheck、production build、Protocol 15、API unit 99、Web unit 33）；`pnpm test:integration` 11/11 通过；`pnpm test:e2e` 20 passed、2 skipped；`git diff --check` 通过。另用有头 `agent-browser` 完成 approve、reject 和 clarification 三条真实模型路径：审批前无 Tool Activity，approve 只执行一次并最终 completed，reject 不执行工具但保留 synthetic result，clarification 回答后同一 Run 进入下一轮并 completed。数据库抽查确认控制结果 metadata 和 request/response 的 interruptId 均正确。

2026-08-11 随后完成 Model-led Tool Boundary 代码迁移，协议升级到 `0.8.0`。删除 `ToolRunState`、`WebResearchRunState`、Tool `modelContent/control`、跨调用 URL/Passage 预算、URL allowlist 和领域早停；Runtime 统一序列化 canonical `output/error`，Tool 失败可由模型下一轮继续处理。Search/Fetch 外层 timeout 分别为 10/45 秒，Fetch transport timeout 保持 20 秒；Projection 派生 provenance，Execution 完整保留，Source 按 URL/contentHash 归并。后续验收补齐混合 Tool Call 计数、实时/恢复 canonical merge、Fetch stats 全分支与真实 retry 计数。最终执行 `pnpm check`、API integration、Playwright E2E 和 `git diff --check`：Protocol 12 项、API 52 项、Web 19 项、Testkit 1 项 unit test，API integration 9 项和 Playwright desktop/mobile 16 项全部通过。

覆盖范围包括：

- Web lint、TypeScript typecheck、unit tests、production build。
- API health/readiness 和 capability boundary integration tests。
- Session CRUD、置顶排序、重命名、详情恢复、local-user 归属、级联删除、并发冲突、活跃删除和标题 fallback。
- 开发/生产日志配置分支、HTTP 自动访问日志关闭，以及模型生成关键耗时日志。
- Web 首次发送绑定真实 Session、session-scoped SSE、URL 刷新恢复和持久化 Markdown 消息。
- Function Calling 直接回答、搜索执行、工具错误与快照持久化；Bocha/Serper 请求和结果归一化使用 Mock 验证。
- Web 工具生命周期 SSE、实时 Sources 投影和 assistant metadata 恢复。
- Playwright desktop/mobile E2E。
- production 空状态无空 Workbench。
- running / Sources / Report / waiting / failed / cancel fixture。
- Conversation 内联 Tool Activity 到 Workbench 的定位、状态切换和 1280px 布局。

## 6. 当前未完成

以下内容仍按 `docs/17-implementation-plan.md` 和相关契约文档执行，不能从 Preview 状态推断已经完成：

- 专用 Report Workbench、单报告删除 UI、ReportRef/reportId 的 Session 恢复，以及报告版本和编辑能力；当前 Markdown Report Artifact 的预览、下载和 Session 恢复已完成。
- 服务端重启后自动接管执行中的 Run、多实例 Worker lease、Provider cursor 和通用 Tool 副作用幂等；重启遗留 active execution 仍收敛为 `RUN_INTERRUPTED`。K3.1 Pause/Resume 仅存在于 API 进程内，重启、多实例切换和 Runtime Registry 丢失后的控制恢复不在承诺范围内。
- 搜索 fallback；正式 Evidence、逐主张引用校验和独立报告复核仍不属于当前范围。
- C1 已完成；后续文件方向仅包括 OCR、更多格式、复杂版式和更强索引等明确的 C1-C 增强，不得再将 C1-A/C1-B 作为未完成项重复排入当前主线。
- K3.1 Pause/Resume、Runtime Lifecycle Hook、统一 control command API 和控制 SSE 已实现；K3.2 Clarification、Tool Approval、统一 Interrupt Snapshot 和 Transcript 业务事实已实现；K3.3 Steer 与 Follow-up Queue MVP 已实现。尚未完成的是面向真实写操作的副作用风险策略、能力接入、审批失效与完整审计，以及按未来部署需求另行设计的跨进程 Human-in-the-loop。独立 cancel、Run SSE、sequence/replay 和 snapshot fallback 已完成。
- C6：Skills Phase 1 **已落地**；产品化 Backlog（bundled 内容、E2E、C10 市场、用户自定义 Skill）见 [40-c6 §4.9](./40-c6-skills.md#49-skills-主线暂停与遗留清单)；`NOTES.md` / `TODO.md` **不在路线**（K4 Plan 覆盖）。
- C7：**MVP 已落地**；**C7-C** Delegation Worker 门控与 Consolidation **未做**；C8（后置）：Browser / Computer Use；Delegation、Worker 和多用户认证见 P11/L4。
- 长 Agent Loop 的 Goal Reminder/Attention Refresh 尚未实现；当前只保留最近消息、当前任务和 Tool Call/Result 协议完整性，等多来源 Context 形成真实需求后再建设相关性选择、优先级和预算分配。
- 评估体系尚未重新设计；当前不存在可运行的 Benchmark、Judge、Grader 或正式 Baseline。

### General Web Research V1 完成边界

当前 `web_search -> web_fetch -> 相关原文 Passage -> 普通回答` 已按本阶段边界完成：

以下勾选项描述当前代码已经实现的 V1 与 Model-led 行为：

- [x] 单次 Fetch 的等价 URL 去重、`succeeded/failed/skipped` 部分成功和无控制语义的 `stats`。
- [x] Search/Fetch 保持稳定工具集；Fetch 接受任意通过 Guard 的公开 URL，provenance 不参与权限判断。
- [x] Execution 完整保留；Projection 按 input/final/normalized URL 或 contentHash 归并 canonical source，并聚合 toolCallIds。
- [x] Document Quality Gate、query 无关正文错误和单批 24,000 code-point Passage 输出上限。
- [x] 跨调用重试、换源和停止由模型决定；Runtime 和 Tool 不维护 Web Research 规划状态。
- [x] `clue/fetched + used` 来源协议、确定性 URL 匹配、已读来源优先 fallback 和 Workbench 恢复。
- [x] 用户直链 Fetch Prompt、普通模型单轮 120 秒超时、最终回答单轮 30 秒超时和用户 Abort 分离；Agent run 无总截止时间。
- [x] Workbench 展示本次成功/失败/跳过、网络请求、相关 Passage 和采用/已读/线索数量。
- [ ] 公网/多用户部署前的连接 IP pinning、网络出口隔离和完整 DNS rebinding 防护仍属后续安全加固。
- [x] Model-led Tool Boundary：已删除 Tool 控制意图、`modelContent`、Web 跨调用规划状态和 URL allowlist；Runtime 统一序列化 `output/error`，保留 **Tool Turn** 分池（§25）、Tool 外层超时及 Fetch 能力安全，由 Projection 派生 provenance 和 canonical source。

Model-led 迁移的完成标准已经满足：对需要联网的普通用户问题，Agent 能自主找到并读取公开静态网页，由模型根据 Tool Result 决定继续、换源或回答；Tool 失败不会自动终止 Runtime，**Tool Turn 预算**触顶（investigation → delivery → `final_only`）后能够基于已有材料平稳收尾。Fetch 继续过滤非法、无效和低质量内容，Execution 完整保留，Workbench 的重复来源由 Projection 归并。

### Runtime 工具名称中立化（历史步骤，Model-led 迁移已完成）

`AgentRuntimeService` 已移除对 Search/Fetch 名称、Web URL 解析、领域资源账本和专属指标字段的依赖。Runtime 不再创建 `ToolRunState`，只传递关联标识和取消信号；Tool 不能通过控制字段改变主循环。

历史架构复核确认“工具名称中立”不等于“决策权中立”。本次迁移已经删除 `forceFinalAnswer`、`WebResearchRunState` 等契约和状态，让模型负责语义决策，Runtime 只维护通用执行状态与边界，Tool 只返回结构化结果，Projection 派生来源事实。

### 后续阶段边界

- Context Engineering 第一阶段已经覆盖 System Prompt、历史消息、用户输入、Assistant Tool Calls、Tool Results、Tool Definitions 和最终回答预留；当前冻结这一最小基线，不继续扩展通用 Fragment、Trace、审计或 Attention Engine。
- Skills、Memory、`NOTES.md` 和 `TODO.md` 落地后，再基于真实来源增加相关性选择、优先级、预算分配与 Goal Reminder；不提前为尚不存在的数据源冻结抽象接口。
- Connection-Durable Agent Loop 已按独立方案完成后台执行和客户端断线恢复；Delegation 再实现 Worker 独立上下文和大规模 Wide Research。这些能力都不属于当前 Web Fetch 模块本身。
- 正式 `EvidenceSource`、report-scoped `[Sx]`、同模型复核和 Citation Validator 不阻塞当前阶段，也不在本次架构中承诺实现。
- JavaScript Browser Fetch、PDF、登录态网页、页面操作和其他来源格式属于独立的工具能力扩展，不并入当前阶段。

## 7. 后续优先级计划

> 本节是 Context Engineering 第一阶段之后的执行顺序。规划区分 **Agent Kernel（内核）** 与 **Capability（功能能力）**；Capability 通过统一 Action/Artifact/Source 协议接入，不反向改变 Runtime 语义。编号是规划编号，不表示已经实现。
>
> **当前阶段（2026-10-19）**：**C5 已完成**（C5-A/B + C2 原生 HTML）。**C7 User Memory MVP 已完成**（[41-c7](./41-c7-user-memory.md)）。**C6 Skills** Phase 1 已完成、**产品化暂停雕琢**。**K5-B 已完成**（Tool Exposure + `tool_search`，[39-k5 §10](./39-k5-context-engineering.md#10-mvp-边界冻结2026-10-16)）。**Agent 侧当前研发**：**K5-C**（[39-k5 §7](./39-k5-context-engineering.md#7-统一-context-预算k5-c)）。**C5-C**（job/构建日志/dev server）**后置 Backlog**。**C8 Browser / Computer Use**、**C9/C10 市场** 后置。**L6** 不在本节排期。K6/K7 为后置治理与交付质量；写操作继续复用 **K3.2 `tool_approval`** 与 Sandbox 策略。

### 7.0 当前 Agent 侧高优先级（共识快照）

| 编号 | 项 | 状态 | 说明 |
| --- | --- | --- | --- |
| C5 | Workbench + HTML 安全预览（C5-A/B） | **已完成** | 产品阶段收口；见 [37-c5](./37-c5-workbench-ui-and-preview.md) |
| C5-C | Sandbox job / 构建 / dev server 工作台 | **Backlog（低）** | job 卡片、日志跟随、代理预览等；按需启动，不阻塞 K5/C6 |
| K5-B | Tool Exposure + Host `tool_search` | **已完成** | §10 MVP：`ToolExposureService`、`ToolSearchTool`、Runtime gate/activate、debug 四计数；默认 exposure `full` |
| K5-C | 多来源预算 / trace / CE 仲裁 | **当前研发** | [39-k5 §7](./39-k5-context-engineering.md#7-统一-context-预算k5-c)；辩证 [§9](./39-k5-context-engineering.md#9-设计辩证与决策2026-10-16) |
| C6 Skills | [40-c6-skills.md](./40-c6-skills.md) | **暂停雕琢** | Phase 1 已落地，Backlog [§4.9](./40-c6-skills.md#49-skills-主线暂停与遗留清单) |
| C7 User Memory | [41-c7-user-memory.md](./41-c7-user-memory.md) | **MVP 已完成** | 写 Tool + 向量读 + Settings；**C7-C** Delegation 后置 |
| C8 | Browser Use / Computer Use | **与 Desktop P1 对齐** | 本机向见 [00-desktop-client-roadmap.md](./00-desktop-client-roadmap.md)；Sandbox 底座 C3-D |

**明确不在当前 Agent 高优先级**：文件化 Notes、`TODO.md`、Goal Reminder 文件、L6 Mobile/Desktop 客户端工程（客户端单独规划，例如 [36-mobile-agent-frontend.md](./36-mobile-agent-frontend.md)）。

### 7.1 Agent Kernel 主线

```text
K1  Connection-Durable Runtime                  已完成
K2  Context Engineering 第一阶段                 已完成
K3  Control & HITL Kernel                        基本完成，K3.3 正在最终回归收口
    K3.1 Interrupt & Resume Kernel
      - 进程内 Runtime 生命周期安全边界与 Pause / Resume
      - Cancel 沿用现有 AbortController，并能唤醒 paused Runtime
    K3.2 HITL：Clarification & Tool Approval
      - clarification → respond → 下一轮 Model Round
      - tool_approval → approve / reject → 原 Dispatch Plan / Control Outcome
    K3.3 Steer & Follow-up Queue

K3.1 第一批已完成 Runtime Lifecycle 重构：以 `before_model_request`、`model_round_classified`、`tool_dispatch_ready`、`tool_batch_committed`、`final_answer` 和 `terminal` 建立强类型边界，Pause Hook 只在完整 Tool Batch 后或下一轮模型请求前等待；不新增数据库表/字段，不持久化 Interrupt、Checkpoint、Command 或幂等键，不引入多实例 Worker lease。详见 [28-release-control-and-hardening.md](./28-release-control-and-hardening.md)。

K3.2 已实施并验证：完成 `clarification Interrupt → respond → 下一轮 Model Round` 与 `tool_approval Interrupt → approve / reject` 两条 HITL 路径，复用 K3.1 生命周期边界和进程内等待机制；Clarification 事实与 Tool Control Outcome 写入现有 Transcript。K3.3 已完成 Steer 安全边界消费、Follow-up FIFO 调度、pending input 持久化和 Workbench 交互，当前只做最终缺陷回归。持久化 Interrupt、Checkpoint、Command 和跨进程恢复仍需另行冻结。详见 [28-release-control-and-hardening.md](./28-release-control-and-hardening.md)。

K3 已经提供后续能力使用的 Control & HITL Kernel。**K6** 聚焦真实副作用能力所需的可信风险策略、授权约束和审计。Retry Current Step、执行中自动接管、多实例 Worker、Provider/Search 韧性、系统性安全加固和完整评估/可观测平台移入后续 Backlog，不属于当前 K3 实施范围。

K4  Agent Task Semantics                         已完成：Plan and Execute、计划投影与恢复
    - Goal、Constraints、Success Criteria（明确任务目标、限制条件和完成标准）
    - Subgoal、Progress、Observation、Blocker（记录子目标、进度、观察结果和阻塞原因）
    - Completion Policy、轻量 Verification（定义何时算完成，并做基本结果检查）
    - Re-plan / no-progress 检测（发现计划失效或长时间没有进展时重新规划）
    - Task State 持久化并按预算注入 Context（保存任务状态，并在上下文预算内恢复给模型）

K5-B Tool Exposure + Host tool_search              **已完成**（[39-k5 §10](./39-k5-context-engineering.md#10-mvp-边界冻结2026-10-16)）
K5-C Context 预算 / trace / 多来源仲裁             **当前研发**（[39-k5 §7](./39-k5-context-engineering.md#7-统一-context-预算k5-c)）

K6  Side-effect Policy & Governance               后置加强
    - 可信 Action 风险元数据与 Policy：区分 read-only、受任务意图授权的可逆写入、需确认写入和禁止操作；风险结论不能由模型自行声明
    - 不可变审批绑定：展示目标、影响、canonical 参数和风险原因；批准只授权原 argumentsHash，参数或目标变化必须重新审批
    - 真实副作用能力接入：本地文件覆盖/删除、外部发送、Code Execution、Browser Use 和 MCP 写操作逐项接入同一 Policy/Interrupt，不允许能力自行绕过
    - 执行结果与审计：记录 policy version、风险级别、决策来源、操作者、时间、批准摘要和最终执行结果；拒绝、取消和过期保持不同语义
    - 失效与竞态：审批超时/过期、审批后取消、重复响应、Tool 启动前状态变化和批量部分批准必须确定性收敛
    - 可逆操作恢复契约：能力可撤销时记录 undo/compensation 信息；不可逆或外部发送必须采用更严格的显式确认
    后续部署升级条件，不作为当前本地单实例 K6 门槛：
    - durable Interrupt/Command 幂等、服务重启后继续等待、多实例命令路由
    - Tool exactly-once、execution_unknown 对账和跨进程副作用恢复

K7  Evidence / Citation / Completion Verification 后置加强（横切，与 K6 同期或略晚）
    - Passage -> Evidence -> Claim -> Citation（从原文片段提取证据，支撑具体结论并生成引用）
    - 来源定位、引用校验和证据覆盖（确认引用能定位原文，并覆盖回答中的关键主张）
    - 最终交付前的任务完成检查与限制说明（交付前检查是否完成，并明确已知局限）
```

K3 已经完成通用控制和 HITL 机制；K4 已完成轻量任务语义与计划投影。**C4 已闭环**；**C5（C5-A/B）已收口**，C5-C 后置；**C6 Phase 1** 与 **C7 MVP** 已落地；**K5-B 已落地、K5-C 为当前 Agent 研发主线**（§7.4）；K6/K7 为后置 Kernel 加强项，实施时再拆文档与里程碑。

### 7.2 Capability 主线

```text
C1  File & Multimodal Foundation                  已完成：图片、通用文件、按需读取与 Composer 附件能力
    - 已交付：上传并绑定 Session / Run 的文件；图片、TXT、Markdown、CSV、JSON、PDF、DOCX、XLSX 解析与预览
    - 已交付：图片视觉输入、文件安全检查、大小限制、解析状态、失败恢复和 Context 引用
    - 已交付：PDF 页码、文本行号/字符范围、CSV/JSON/Office 基础结构和 contentHash 等定位元数据
    - C1-C：OCR、音视频转写、复杂 Office 版式、压缩包递归解析、密码保护文件、向量检索和全文索引

C2  Artifact & Report Generation                  已完成（C2-A–C2-D + 原生 HTML）
    - C2-A/C2-B：通用生成文件、正式 Markdown Report、多报告、预览、下载和恢复
    - C2-C：Markdown、HTML、PDF、DOCX、XLSX 多格式 `create_file` 闭环
    - C2-C+：`contentMode: 'html'` 原生单页 HTML 交付（inline JS/CSS；与 C5-B preview 对齐，见 docs/31 §6.4）
    - C2-D：线性不可变版本、revise/restore、并发冲突、Session/Workbench 恢复
    - 后续（非 C2 主线）：专用 Report Workbench、来源联动、模板/产物组等（docs/31 §6.8–§6.12、§7.8）

C3  Agent Sandbox & Cloud Execution Environment   高优先级
    - 前置 PoC 已通过：OpenSandbox + Docker 本地/腾讯云验证，Shell/Python、Workspace 状态、文件回传和清理闭环已确认
    - C3-A 已落地并本机验收：SandboxManager/Provider、Collect、Stage；启动见 `dev/opensandbox-local/` 与 docs/33 §1.5
    - C3-B 已落地并本机验收：bash、Bash 策略 v1、动态升权审批、文本 Tool Result、Terminal UI（docs/33 §6.2.4）
    - C3-C 已落地：Session Sandbox、job_*、wakeup 完成通知、egress v2、orphan（docs/33 §6.3、§6.6）
    - C3-D 已落地：Session 内 Chromium + agent-browser（[docs/34](./34-c3-d-session-browser-agent.md)、docs/33 §6.4.4）
    - C3 后置：镜像矩阵/预热/多 Provider/成本/复杂产物等（docs/33 §6.4.1）
    - 采用 Sandbox as a Tool：Agent Runtime、Tool Registry、Policy、Credential、Audit 和 Artifact 留在可信 Host
    - C3-B 起主模型 Tool 为 bash；C3-A 为 execute_command
    - Run 内多次 Tool Call 共享受控 Workspace 和必要状态，输出文件经 Host 校验后进入 File / Artifact 链路
    - 进程、CPU/Memory/Disk/Time、文件和网络隔离；可取消、可审计、可清理，Sandbox Provider 保持可替换

C4  MCP Client & Tool Ecosystem                   **已闭环（C4-A / C4-B / C4-C）**（[35-c4-mcp-client.md](./35-c4-mcp-client.md)）
    - C4-A：HTTP MCP、Registry 合并、Run 快照 + generation 护栏、Settings（含折叠卡片、启用/批准 PATCH）、凭证加密、`tool_approval`
    - C4-B（§12.1）：**已落地 + 2026-09-24 手工签字** — B1 Settings（PUT/allowlist、「可用/共」）、B2 instructions→CE、B3 Context/degraded/stale、B4 Host list/read resource（**Tinyfish**）；**不做** stdio / Session 覆盖 / OAuth
    - C4-C（已完成）：`mcp_add_server` / 从消息添加 MCP（§5.4、§12.2）

C5  Workbench 升级 & Website Preview              **已完成**（产品阶段：C5-A + C5-B）
    - **C5-A**：三 Tab、Resizable、Slider、交付物列表/版本/Context；前台 **bash** 终端主视图
    - **C5-B**：Agent 生成 HTML Host preview + CSP + iframe sandbox；配合 C2 **`contentMode: html`**
    - **C5-C（Backlog，低优先级）**：job 卡片、构建日志、dev server 代理预览等 — 见 §7.0；不阻塞当前主线

C6  Skills                                          **Phase 1 已落地，暂停雕琢**（[40-c6-skills.md](./40-c6-skills.md)）
    - 可复用 Skill、任务模板和输出契约
    - **本阶段不做**：`NOTES.md` / `TODO.md` 文件化待办（由 K4 Plan 承担）

C7  User Memory                                     **MVP 已完成**（[41-c7-user-memory.md](./41-c7-user-memory.md)）
    - 已交付：`memory_write`、pgvector 检索、K5 `<user_memory>`、Settings CRUD 与条数展示
    - 后置：**C7-C** Delegation Worker 读门控；可选 ConsolidationJob

C8  Browser Use / Computer Use                    **与 L6 Desktop P1 对齐**（产品优先级见 [00-desktop-client-roadmap.md](./00-desktop-client-roadmap.md) D-STD-10/11；C3-D 为 Sandbox 底座）
    - 本机 Browser/Computer：Desktop 标配；Host 能力规格与 **K3 HITL** 同步演进
    - Sandbox 内 agent-browser 等保留；统一 **K6** 页面写策略 **后置**

C9  MCP Marketplace                               **规划，未启动**（C 系列后置；专项文档待建）
    - MCP 连接器/Server 的发现、目录与安装体验（在 C4 Host Client 之上；不改变 DB+reconcile 事实源）
    - 与 C4 Settings、`mcp_add_server`、K5 大 catalog 暴露策略有依赖关系；**非**通用 runtime 插件商店（与 [00-agent-core-roadmap](./00-agent-core-roadmap.md) 一致）

C10 Skills Marketplace                            **规划，未启动**（C 系列后置；专项文档待建）
    - 可安装 Skills/能力包的发现与分发（依赖 **C6** 本体语义；**非** IDE 插件热加载、**非**远程 Nest 工具市场）
    - 与 C9 分轨：C9 偏工具/MCP 扩展，C10 偏工作流与能力组合
```

文件和图片上传共享同一 Artifact/Source 底座；**C5 产品阶段已完成**（Workbench + 静态 HTML 预览）；**C3 Sandbox** 执行面已具备，**C5-C** 级 job/dev server 工作台深化按需再做。Browser/Computer Use：Sandbox 执行在 C3-D；本机向产品语义 **C8** 与 Desktop P1 对齐（见 [00-desktop-client-roadmap.md](./00-desktop-client-roadmap.md)）。MCP 保持 **Registry + HITL**；**K6** Policy 后置；Context 与大 catalog 见 **K5（当前研发）**。

### 7.3 低优先级扩展

```text
L1  Retrieved Image Rendering                    低优先级
    - 检索图片的 MediaSource、缓存/代理、来源、版权和回答内渲染

L2  Third-party Connectors                       低优先级
    - GitHub、Notion、Slack、钉钉、飞书、Drive、邮箱、Jira 等
    - 优先通过 MCP 接入；受资质、授权和维护成本影响，暂不作为核心前置
    - 目录与一键安装类体验见 **C9 MCP Marketplace**，不在 L2 重复展开

L3  Background Tasks / Schedule                  低优先级
    - 定时任务、后台运行、通知、长期监控和 Gateway/Queue 能力
    - 等单次 Task、Task State 和恢复语义稳定后再做

L4  Delegation / Worker                          后期
    - 多 Worker、并行任务、父子 Run、预算分配和结果合并

L5  Cost / Quality / Runtime Console             最后建设展示层
    - Token、费用、Provider 健康、Tool 耗时、失败率、任务成功率和评估趋势
    - 数据采集和控制台均按后续真实需求建设，不属于当前 K3 范围

L6  Mobile / Desktop Clients                     **独立于 §7 Agent 主线排期**
    - Web、桌面端和移动端均作为 Task/Run/Event/Artifact/Approval 的客户端
    - 不为多端重新定义 Agent Kernel 或业务协议
    - Mobile 方案见 [36-mobile-agent-frontend.md](./36-mobile-agent-frontend.md)
    - Desktop：**产品总指挥**见 [00-desktop-client-roadmap.md](./00-desktop-client-roadmap.md)（标配 P1 / 差异化 P2–P4；工程壳优先）
    - Desktop 本机 Browser/Computer、stdio MCP、本机 Skills：**P1**（与 C8/C4/C6 Host 规格同步演进）

L7  Multi-user / Remote Storage / Operations      更后期
    - 认证、权限、Workspace、远程对象存储、多租户和团队协作
```

### 7.4 推荐执行顺序

```text
【已完成基线】
K3 Control & HITL Kernel（基本完成）
  -> K4 Agent Task Semantics（已完成）
  -> C1 File & Multimodal Foundation（已完成）
  -> C2 Artifact & Report（C2-A–C2-D，已完成，docs/31）
  -> C3 Sandbox（C3-A–C3-D，已完成，docs/33 / docs/34）
  -> C4 MCP Client（C4-A/B/C，已完成，docs/35）
  -> C5 Workbench + HTML 安全预览（C5-A/B，已完成，docs/37）
  -> C2 原生 HTML（`contentMode: html`，已完成，docs/31 §6.4）

【当前 Agent 研发主线】
  -> K5-B Tool Exposure + tool_search（已完成）
  -> K5-C 多来源预算与 Context trace（当前）

【Capability 近期已完成】
  -> C7 User Memory MVP（2026-10-16，docs/41）
  -> C6 Skills Phase 1（Registry/Composer/K5；Catalog 内容 Backlog）

【Capability Backlog（低优先级，按需）】
  -> C5-C Sandbox job / 构建日志 / dev server 工作台深化（见 docs/37 §10）
  -> C6 Skills 产品化（Backlog 见 40-c6-skills §4.9）

【Capability 后置（客户端就绪后）】
  -> C8 Browser Use / Computer Use（本机向以 Desktop P1 为准；Sandbox 向 C3-D 已具备）

【Capability 后置（市场与生态，专项文档待建）】
  -> C9 MCP Marketplace（建议在 K5 推进后）
  -> C10 Skills Marketplace（建议在 C6 本体恢复后）

【后置：治理与交付质量】
  -> K6 Side-effect Policy & Governance（MCP/C8/Sandbox 写能力统一 Policy 与审计）
  -> K7 Evidence / Citation / Completion Verification（报告/回答引用与交付检查）

【低优先级扩展】
  -> L1/L2/L3
  -> L4 Delegation / Worker
  -> L5 成本/质量/运行控制台（展示层最后；采集可随 Capability 逐步埋点）

【客户端（不在本节顺序内）】
  -> L6 Desktop / Mobile（独立排期；Desktop P1 与 C8 本机能力对齐推进）
```

第三方连接器优先走 C4 MCP；**C9/C10** 为后置市场类 Capability，不改变 Host MCP 主架构；Background Tasks 非当前前置；L5 控制台最后建设。

本阶段的产品目标是建设 **AI Agent 工作台（Host + Web）**：用户可以输入文字、文件和图片，Agent 在可控、可恢复、可验证的 Task Loop 中调用内置工具、Agent Sandbox、MCP、**Skills** 与 **跨 Session 用户记忆**，并生成回答、报告、表格或可预览网站；**Browser/Computer Use 与独立客户端**在 Agent 能力就绪后复用同一套 canonical protocol，但不阻塞当前 **K5** 切片。

P8 的完成标准仍然不是“再增加一个工具”，而是现有 `Chat -> Agent Loop -> Tool/Artifact -> Final Answer -> Persistence/Recovery` 链路具备一致事实、可诊断失败、用户可控和最小恢复能力。

## 8. 关联文档

- 产品与范围：[docs/00-agent-core-roadmap.md](./00-agent-core-roadmap.md)
- Desktop 客户端总指挥：[docs/00-desktop-client-roadmap.md](./00-desktop-client-roadmap.md)
- 实施阶段：[docs/17-implementation-plan.md](./17-implementation-plan.md)
- Reasoning 与完整上下文：[docs/27-reasoning-context-transcript.md](./27-reasoning-context-transcript.md)
- 前端契约：[docs/19-agent-frontend.md](./19-agent-frontend.md)
- Workbench 契约：[docs/20-agent-workbench.md](./20-agent-workbench.md)
- API 协议：[docs/11-api-protocol.md](./11-api-protocol.md)
- 工程结构：[docs/18-project-structure.md](./18-project-structure.md)
- 面试知识点：[docs/interview-knowledge.md](./interview-knowledge.md)
- Web Fetch 设计：[docs/23-web-fetch-tool.md](./23-web-fetch-tool.md)
- Connection-Durable Agent Loop：[docs/26-connection-durable-agent-loop.md](./26-connection-durable-agent-loop.md)
- C3 Agent Sandbox 与云端执行环境：[docs/33-c3-agent-sandbox-cloud-execution.md](./33-c3-agent-sandbox-cloud-execution.md)
- C4 MCP Client：[docs/35-c4-mcp-client.md](./35-c4-mcp-client.md)
- C5 Workbench UI：[docs/37-c5-workbench-ui-and-preview.md](./37-c5-workbench-ui-and-preview.md)

## 9. 维护规则

- 每完成一个可验证的阶段或跨模块切片，更新本文件的“当前结论”“已完成”“验证记录”和“下一阶段建议”。
- 设计变更写入对应契约文档，不在本文件复制完整规范。
- 所有状态必须区分 production capability、development-only fixture 和 planned capability。
- 每次更新保留日期，并记录实际执行过的验证命令。

## 10. K3.3 Steer & Follow-up MVP（已实施）

### 10.1 当前结论

K3.3 已完成 Pending User Input 持久化事实层、Follow-up FIFO 调度、Steer 安全边界消费、Snapshot/SSE canonical 状态和 Workbench Composer 交互。运行中的普通消息默认进入 `follow_up/pending` 队列；用户明确点击“引导模型”后才原子升级为 `steer`。Follow-up 在当前 Run `completed` 后自动领取并通过既有 `RunCommandService` 创建下一条普通 Run，失败或取消后队列保留并等待显式恢复。

### 10.2 实际遇到的问题

- Follow-up 提交后曾被立即渲染成右侧用户消息，导致 UI 暗示它已经进入当前 Runtime Context。
- 第一轮完成后 Follow-up 曾停留在队列，用户被错误地要求点击“引导模型”；这混淆了 Follow-up 与 Steer 的职责。
- 多条 Follow-up 后端已经按 FIFO 执行，但前端没有及时发现新 Run，必须刷新页面才能看到后续用户消息和 Assistant 内容。
- Follow-up 新 Run 执行期间再次发送消息时，前端短暂把 Session 判断为空闲，错误调用普通 Create Run，收到 active-run 冲突。

### 10.3 解决方案和边界

- 新增 `PendingUserInput` 模型、Session sequence、幂等键和 CAS 状态转移；pending 输入不写正式 Message/Transcript。
- Follow-up 领取后才创建正式 user Message、assistant draft 和 queued Run；队列卡片和正式用户气泡的出现时机明确分离。
- terminal `completed` 路径直接领取最早 pending Follow-up，复用普通 Run 创建/执行链路；failed/cancelled 不自动消费，使用会话级“继续 Follow-up 队列”恢复。
- Steer 仅在 `tool_batch_committed -> before_model_request` 边界批量消费，按 sequence 写入 canonical transcript，metadata 标注 `source: "steer"`；不会打断 Model Call、Tool Batch 或 final answer。
- terminal 后前端使用短暂幂等重试读取 Session Detail，发现新 active Run 后立即加载正式 user message 并启动下一轮 SSE observer，避免刷新依赖。
- 发送入口同时使用最新 `pendingSessionsRef` 和 Session `activeRunId` 判断运行态；Follow-up 新 Run 切换窗口内再次发送的消息继续进入队列，不再创建并发 Run。

### 10.4 验证结果

- Web TypeScript 编译通过。
- Web Vitest：33 tests passed。
- 真实浏览器验证覆盖：运行中提交 Follow-up 不显示正式 user bubble；Follow-up 自动执行；多条 Follow-up 严格串行；第二条在前一条完成后无需刷新进入正式对话；运行中继续发送消息进入队列。
- 已知边界：MVP 仍是单 API executor 实例；服务重启后的 active Runtime 不自动续跑，Follow-up 队列保留；没有 Redis、分布式 dispatcher 或 Steer 智能合并。

## 11. K4 Agent Task Semantics：Plan and Execute（已实施）

### 11.1 K4 之前的问题

K4 之前，Runtime 虽然已经支持 Model-led Function Calling，但模型只能通过普通 Business Tool 逐步执行，缺少一份稳定、结构化、可展示的任务计划。复杂任务存在三个问题：用户无法知道 Agent 当前处于哪一步；模型的规划只能隐含在自然语言或工具调用顺序中；刷新、重连和 Run Snapshot 恢复时，前端无法可靠恢复计划状态。若把计划当成普通工具，还会错误地进入 Business Tool 审批、配额和 Activity 投影。

### 11.2 K4 的解决方式

- 在共享协议中增加 `PlanStepStatus`、`PlanStep`、`PlanSnapshot` 和 `plan.updated` 事件，并统一步骤数、文本长度和 JSON 大小限制。
- 将 `update_plan` 作为内置 Function Calling 工具，与 Business Tool 定义分离；模型自主判断是否需要计划，简单任务不强制规划。
- 新增独立 `PlanHandler`，只负责 JSON 解析和计划校验；合法调用整体替换 Runtime 当前计划，非法调用返回 Tool Result，不终止 Run。
- Runtime 按模型返回的 `blockSequence/providerIndex` 继续处理计划、文本和 Business Tool，不改变原始顺序；计划不进入审批、不计入 Business Tool 配额，也不产生普通工具卡片。
- `plan.updated` 进入 Chat Projection、Run Snapshot、Event Tail、SSE 和 assistant metadata；Web 只消费服务端计划投影，在输入框上方显示“第 N / M 步”浮标和悬停详情。
- 计划状态不参与 Run 完成判定；模型仍通过普通 Agent Loop 生成最终回答。计划完成、清除或 Run 进入终态后，浮标自动隐藏。

### 11.3 关键实现位置

```text
apps/api/src/tools/builtin-tool-definitions.ts
  内置 Function Calling 声明

apps/api/src/agent-runtime/plan.handler.ts
  计划参数解析与业务校验

apps/api/src/agent-runtime/agent-runtime.service.ts
  工具分流、currentPlan、plan.updated 和下一轮 Plan Context

apps/api/src/chat/chat.service.ts
  计划 Projection 与 Chat SSE 转发

apps/api/src/runs/run-event-hub.ts
apps/api/src/runs/run.executor.ts
apps/api/src/runs/run.repository.ts
  Snapshot reducer、Checkpoint、持久化和恢复

apps/web/src/app.tsx
  Snapshot/Event 投影

apps/web/src/features/agent/components/conversation.tsx
  输入框上方计划浮标
```

### 11.4 验证结果与边界

真实模型使用 DeepSeek V4 Flash 验证了简单任务不创建计划、明确计划任务创建计划、复杂任务自主创建计划、计划与多次 Search/Fetch 协同执行、计划浮标更新以及用户取消 Run。七组用例均能继续生成最终回答；30 步请求被模型归纳为 7 个阶段，没有机械生成大量步骤。

API 类型检查、lint 和 100 个 API unit tests 通过；Web 类型检查通过，Web 测试仅保留一个既有的后台流重复详情请求失败，与 Plan 逻辑无关。K4 不承诺模型对每个复杂任务 100% 创建计划，也不实现服务端重启后的 Runtime 自动续跑、持久化 Plan 历史版本或 Goal/Observation 级自动评估。

## 12. C6 Skills 第一阶段（已实施）

### 12.1 当前结论

C6 第一阶段已完成最小可用闭环：进程内 Skill Registry、`skills.list`/`skills.read` 工具、K5 精简 Catalog、显式 Skill 注入，以及消息 `/skill-name`、Composer 选择和 Run 配置三种入口。显式 Skill 通过 Registry 直接注入完整 `<skill_content>` 并跳过 Catalog；未显式指定时先注入 Catalog，模型可在运行中调用两个 Skill 工具延迟加载内容。Skill 只提供上下文，不改变工具策略、Sandbox 或审批边界。

### 12.2 验证结果

- API Skill Registry 单元测试覆盖元数据、查询、版本和未知 Skill 错误。
- 真实浏览器验证覆盖 Composer 选择、`/concise-chinese` 前缀、隐式 Catalog，以及模型实际调用 `skills.list` 和 `skills.read`。
- 验证命令：`pnpm --filter @harness/api test`（257 tests passed）、`pnpm build`（通过）；`pnpm --filter @harness/web test` 有 6 个既有 Workbench 文案断言失败，`pnpm typecheck` 有既有 `agent-protocol` 测试类型错误，`pnpm lint` 有既有未使用导出错误。

### 12.3 未实现范围

第一阶段暂不实现远程 Skill Provider、Marketplace（C10）、语义 Skill 检索、复杂排序、分页、大规模 Catalog 优化、依赖解析和持久化运行时注册项；User Memory 已由 **C7 MVP** 独立交付（见 §C7 与 [41-c7-user-memory.md](./41-c7-user-memory.md)）。

## 13. C7 User Memory MVP（已实施）

### 13.1 当前结论

C7 MVP 完成「写 Tool + 写入时 embed + 编译前向量召回 + K5 注入 + Settings 管理」闭环。模型通过 **`memory_write`** 持久化跨 Session 偏好与稳定事实；读路径**不提供**读记忆 Tool，避免模型绕过 Retriever/Gate。注入块带 disclaimer，优先级低于当前用户指令与 System/Tool Policy。

### 13.2 验证结果

- API unit：`memory.eligibility`、`memory.service.write`、`memory.retriever`、`memory.retrieval.gate`、`memory.utils` 等。
- Context Engineering：`withMemories` 渲染 `<user_memory>`（`context-engineering.service.spec.ts`）。
- Protocol：`memory-write-stream` 事件形状。
- 合并：`dcc8094`（`feature/memory` → main）。

### 13.3 未实现范围

**C7-C**（Worker 读/写门控、ConsolidationJob）、Run-terminal Extractor、`memory-candidate` 审核 API 接线、读记忆 Tool、project/org scope。Embedding/pgvector 未配置时读路径降级或空注入，Settings 应展示 indexing 状态而非假装已召回。

## 14. 后端工程化与生产稳定性改造规划（2026-11-30，待实施）

> 本节记录 `planned` 状态的后端工程化与生产稳定性改造项，用于指导后续从“功能可用”向“生产级高可用、可观测、可运维、可评估”演进。

### 14.1 背景与现状缺口

- **线上卡死事故复盘（2026-11-30）**：生产 `hello-harness-agent.service` 发生 Node.js 主线程（Event Loop）持续 100% CPU 阻塞事故，触发于 `web_fetch` / `mcp__stock_api__rt_us_k` 工具调用期间，导致 `127.0.0.1:4318` 监听队列（`Recv-Q`）与已建立连接缓冲区大量积压、全站请求无响应；同时由于进程未退出，systemd `Restart=on-failure` 无法触发自愈。
- **当前部署与运维约束**：生产单机（约 `3.6Gi` 内存，Swap 已使用约 `1.1Gi`）混部多套应用与数据库（`hello-harness-agent`、`hello-deepseek`、`recruitment-system`、`daily-stock-analysis`、`opensandbox`、`PostgreSQL`、`MySQL`），缺少进程级资源硬隔离、集中式日志/指标/告警、自动备份与自动化发布回滚机制。

### 14.2 改造项清单（Planned）

1. **稳定性与抗崩溃能力**
   - **CPU 密集型与不可信任务隔离**：将 `web_fetch`（`JSDOM` / `Readability` / `Turndown`）、文档解析（`pdf-parse` / `officeparser` / `docx` / `exceljs`）、图片处理（`sharp`）及大体积 token 估算迁移至 `worker_threads`（如 `piscina` 线程池）或独立子进程，并增加硬超时（超时 `terminate()`）与输入体积上限。
   - **进程假死自愈与资源限额**：为 `deploy/hello-harness-agent.service` 增加 Watchdog 或外部 `/healthz` 探活自动重启机制；配置 `MemoryMax`、`CPUQuota` 与 Node `--max-old-space-size`，防止单服务拖垮整机。
   - **过载保护**：补齐接口限流（Nginx `limit_req` / `@nestjs/throttler`）、单用户与全局并发 Run 上限（超限排队或快速返回 `429`），以及外部依赖（LLM / MCP / 网页抓取）的熔断与降级策略。
   - **服务隔离与架构解耦**：将核心服务与混部项目隔离（独立机器或容器 cgroup 限额）；后续将长耗时 Run 队列与 SSE 事件总线外置（如 Redis / BullMQ），支持零停机发布与多实例横向扩展。

2. **可观测性体系（日志 / 指标 / 追踪 / 告警）**
   - **日志集中检索**：基于现有 `nestjs-pino` 结构化 JSON 日志接入腾讯云 CLS 或轻量 Grafana + Loki，替代手工 SSH + `journalctl` 排查。
   - **核心指标监控**：暴露 Event Loop Lag（主线程卡顿预警）、HTTP QPS / P95 / P99 / 5xx 率、活跃 SSE 连接数、并发 Run 数、堆内存与 GC 耗时、工具耗时与失败率。
   - **异常追踪与主动告警**：接入 Sentry（或轻量 GlitchTip）聚合线上异常堆栈；配置飞书 / 钉钉 / 企微 Webhook 告警（`/healthz` 探测失败、5xx 突增、CPU 持续 >90%、内存/磁盘 >85%）。
   - **Agent 链路追踪**：接入 Langfuse，可视化每次 Run 的多轮调用树、完整 Prompt/Completion、Token 成本与 Prompt Cache 命中率。

3. **数据管理与持久化治理**
   - **自动备份与恢复演练**：每日定时执行 `pg_dump` 压缩并上传腾讯云 COS（复用现有 COS SDK 能力），定期开展真实恢复演练。
   - **生命周期与磁盘清理**：为 `artifacts/`、`.cache`、临时文件及持续膨胀的历史表建立 TTL 与冷数据归档清理任务，防止磁盘写满（当前 `/` 使用率已达 `72%`）。
   - **内部运维与数据管理后台（Admin Console）**：提供活跃 Run 监控与一键强制终止、用户用量与 Token 成本统计、会话/Trace 回放、模型路由与功能开关管理。
   - **数据库治理**：开启 Postgres `pg_stat_statements` 慢查询监控、严格控制连接池上限、规范无锁/兼容 Schema 迁移。

4. **Agent 评估与成本治理**
   - **离线评测集（Offline Evals）**：建设 30–50 条核心场景 Golden Dataset，结合确定性断言（工具选择、参数 Schema 校验、耗时与 Token 预算）和 LLM-as-a-Judge 回归打分。
   - **线上 Bad Case 回流**：将用户点踩、重试、工具报错、异常取消样本沉淀回评测集，形成“发现问题 → 入库评测 → 修复验证”闭环。
   - **Token 成本与预算治理（FinOps）**：落地单用户/单日费用熔断、单次 Run 预算上限与 Prompt Cache 命中率监控（重点治理上下文前缀抖动与超大 MCP definitions 占用）。

5. **发布、部署与环境隔离（CI/CD）**
   - **自动化发布与回滚**：通过 GitHub Actions 自动构建、执行 `prisma migrate deploy`、发布后自动运行冒烟测试（`deploy/smoke-chat.cjs`），失败自动回滚至上一版本。
   - **环境隔离**：建设与生产隔离的 Staging 预发环境（独立数据库、COS 与 API Key），避免直接在生产环境试错。

6. **安全与风控基线**
   - 补齐 `web_fetch` 302 重定向后的 SSRF 二次校验、响应体大小硬上限、上传文件类型与大小白名单。
   - 持续审计日志与异常堆栈脱敏，确保 `.env` 密钥、用户 Token 与 MCP 凭证不泄露。

### 14.3 落地优先级路线图（P0 / P1 / P2）

| 优先级 | 改造项 | 目标 | 状态 |
| --- | --- | --- | --- |
| P0 | `web_fetch` 与重解析 Worker 隔离 + 硬超时 + 体积上限 | 杜绝单请求阻塞 Node 主线程导致全站卡死 | planned |
| P0 | 服务探活自愈 + 资源硬限额 + Webhook 告警 | 进程假死自动恢复、资源不互踩、故障分钟级感知 | planned |
| P0 | 每日 Postgres 自动备份至 COS + 基础限流与并发 Run 控制 | 保障核心数据可恢复、防止突发流量打垮服务 | planned |
| P1 | 集中日志（CLS/Loki）+ Sentry + Langfuse 接入 | 故障与 Agent 链路可快速检索、可追踪 | planned |
| P1 | 最小化 Admin 运维后台 + 定时磁盘/冷数据清理脚本 | 支持活跃 Run 强停、成本排查与磁盘水位控制 | planned |
| P1 | GitHub Actions 自动发布、迁移与冒烟回滚 + Staging 环境 | 消除手工部署风险，隔离研发测试与生产环境 | planned |
| P2 | Agent 离线评测集（Eval）+ 线上 Bad Case 回流 + FinOps 预算 | 保障 Prompt/工具迭代质量可控、Token 成本可治理 | planned |
| P2 | 核心服务独立部署 + Run 队列/SSE 总线外置解耦 | 消除混部干扰，支持零停机发布与多实例扩展 | planned |

---

## 15. 通用图片搜索工具与同源媒体缓存（2026-12-10，已完成）

### 15.1 已完成能力

1. **对外单一通用工具 `image_search`**（[image-search.tool.ts](../apps/api/src/tools/image-search.tool.ts)）：
   - 与 `web_search`、`web_fetch` 同级的基础检索能力，支持 `query`、`orientation`（`landscape` / `portrait` / `square`）、`color`、`count`（默认 3，上限 5）。
   - 已在 `packages/agent-protocol`、`packages/agent-conversation`、`apps/api/src/chat/chat.service.ts`、`apps/api/src/projection/research-projection.collector.ts` 与 `apps/api/src/agent-runtime/tool-batch-scheduler.ts` 全链路注册，支持同批只读并行与 Run 级幂等去重。
2. **可扩展多图源内部层**（`apps/api/src/image-search/`）：
   - 定义 `ImageSearchProviderAdapter` 接口与 `IMAGE_SEARCH_PROVIDERS_TOKEN` 多源注入列表（[image-search.module.ts](../apps/api/src/image-search/image-search.module.ts)），当前已接入 `PexelsImageProvider`（[pexels-image.provider.ts](../apps/api/src/image-search/providers/pexels-image.provider.ts)）与 `PixabayImageProvider`（[pixabay-image.provider.ts](../apps/api/src/image-search/providers/pixabay-image.provider.ts)）。
   - `ImageSearchService` 读取 `IMAGE_SEARCH_PROVIDERS`（逗号分隔，默认 `pexels,pixabay`）按优先级路由：主源失败自动降级次源、候选不足自动补位，并提供 10 分钟查询内存缓存。
3. **同源本地媒体缓存与分发**：
   - `ImageMediaCacheService`（[image-media-cache.service.ts](../apps/api/src/image-search/image-media-cache.service.ts)）将选中图片原子落盘至 `<ARTIFACT_ROOT>/media-cache/images/`（并发下载去重 + 8MB 上限 + 正则文件名白名单防路径穿越）。
   - `ImageMediaController`（[image-media.controller.ts](../apps/api/src/image-search/image-media.controller.ts)）提供 `@Public()` 端点 `GET /api/media/images/:fileName`（强缓存头 + `nosniff`），工具统一返回 `/api/media/images/...` 同源路径，直接兼容聊天 Markdown、正式报告与带 `img-src 'self' data:` CSP 的 HTML Artifact 预览。
4. **前端图文展示与交互细节优化**（[markdown.css](../apps/web/src/styles/markdown.css)、[styles.css](../apps/web/src/styles.css)）：
   - 聊天正文图片限制为 `max-width: min(100%, 480px); max-height: 320px; object-fit: cover;`，报告内为 `640×400px`；采用 `1px` 内嵌纯黑/纯白透明度描边（`oklch(0 0 0 / 0.1)` / `oklch(1 0 0 / 0.1)`）。
   - 修复 Streamdown `image-wrapper` 与内层 `<img>` 在 `max-height` 裁剪下右侧多出灰色 hover 蒙版的问题；将图片右下角下载按钮优化为深色半透明毛玻璃样式；取消 PPT 模板分类 tab（`.ppt-gallery__tab`）字重加粗（`500 → 400`）。

### 15.2 验证记录

- 单元测试：`apps/api/test/unit/image-search/`（4 个文件）与 `apps/api/test/unit/tools/image-search.tool.spec.ts` 共 6 个测试文件、15 条用例全部通过；`apps/web/src/components/markdown-content.test.tsx` 4 条用例通过。
- 类型检查：全仓 `pnpm typecheck` 通过，0 错误。
- 端到端实测：聊天直接图文回复、正式 Markdown 报告以及带严格 CSP 的单页 HTML 图文攻略均已正常检索并加载同源配图。
