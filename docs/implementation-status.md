# Implementation Status

> **定位**：现网能力状态总表与全局演进索引（Project Workspace 更新于 2026-12-31）。具体架构与硬参数见各专题文档；历史过程稿与远期草案已收纳至 [archive/README.md](./archive/README.md)。

## 1. 核心能力现状总表

### 1.1 Agent Kernel（内核主线）

| 编号 | 能力 | 状态 | 现网核心实现与权威文档 |
| --- | --- | --- | --- |
| **K1** | Connection-Durable Loop | **已落地** | Run 与 SSE 解耦、`ActiveRunRegistry` + `RunEventHub`、Checkpoint + Tail + CAS（[26](./26-connection-durable-agent-loop.md)） |
| **K2** | Context Engineering 基线 | **已落地** | `ContextEngineeringService`、DeepSeek V3 tokenizer、160k 增量压缩、85% 预压缩、128k 步进折叠（[03](./03-context-engineering.md)） |
| **K3** | Control & HITL（K3.1–K3.3） | **已落地** | `RuntimeControlState`（含 `waiting_for_user`）、`/commands`、`clarification`/`tool_approval`、Steer & Follow-up（[28](./28-release-control-and-hardening.md)） |
| **K4** | Agent Task Semantics | **已落地** | `update_plan` + `PlanHandler` + 计划浮标（[29](./29-agent-task-semantics.md)） |
| **K5** | Context 编排与 Tool Exposure | **K5-A/B 已落地，K5-C 演进中** | `skills`/`memories` 注入、默认 `deferred_search`、`deepseek-flash` 原生 `tool_search`、只读 4 并发（[03](./03-context-engineering.md)） |
| **K6 / K7** | Side-effect Policy / Citation | **后置** | 当前不做独立 `CitationValidator` 与多阶段复核流水线（[00-core](./00-agent-core-roadmap.md)） |

### 1.2 Capability 与平台能力

| 编号 | 能力 | 状态 | 现网核心实现与权威文档 |
| --- | --- | --- | --- |
| **C1** | 文件与多模态基础 | **已落地** | 图片视觉输入 + TXT/MD/CSV/JSON/PDF/DOCX/XLSX/PPTX/HTML(`c1-read-v2-html`) + `read_file`/`search_file`（[30](./30-c1-file-multimodal-foundation.md)） |
| **C2** | Artifact、报告与分享 | **已落地** | `create_file`/`create_report`、`ArtifactSeries` 版本链、公开版本锁定 HTML 分享、Zip 打包、`export-pptx`（[31](./31-c2-artifact-and-report-generation.md)） |
| **C3** | 云端沙箱与浏览器 | **已落地** | OpenSandbox Session 级沙箱、`bash`、`job_*`、`agent-browser`（D0–D3）、404 自动重建、`renew_intent`（[33](./33-c3-agent-sandbox-cloud-execution.md)） |
| **C4** | HTTP MCP Client | **已落地** | DB 加密配置、`catalogGeneration` 护栏、Resource 三工具、`mcp_add_server`（[35](./35-c4-mcp-client.md)） |
| **C5** | Workbench 与预览 | **已落地** | 双 Tab（`tool_results`/`deliverables`）、Resizable、Slider、`<=768px` Bottom Sheet、HTML CSP/sandbox（[19](./19-agent-frontend.md)） |
| **C6** | Skills | **Phase 1 已落地** | `SkillRegistryService` + `packages/bundled-skills/skills/ai-ppt-html/`；其余来源与市场 C10 后置（[40](./40-c6-skills.md)） |
| **C7** | User Memory | **MVP 已落地** | `memory_write` + pgvector + 读写统一开关 `allowAgentWrite` + 空库短路/熔断；C7-C 后置（[41](./41-c7-user-memory.md)） |
| **Projects** | Project Workspace | **Web 与 API 已上线** | 项目资料、会话流转、只读沙箱、记忆范围与项目内向量检索。[生产验收](./59-project-workspace.md#85-生产验收) · [检索边界](./60-history-file-retrieval.md) · [迁移与备份](../deploy/OPERATIONS.md#54-project-workspace) |
| **历史检索** | 普通聊天与项目 | **基础版已上线** | 范围过滤、有限候选、附件节选与来源复核。独立索引、普通聊天来源详情和完整评测待做。[检索设计](./60-history-file-retrieval.md) |
| **Auth** | 多用户认证与管理面 | **已落地** | 手机/邮箱验证码登录、`harness_session` Cookie、`AdminGuard`（[54](./54-auth-and-admin.md)） |
| **PPT v2** | AI PPT 双路径导出 | **已落地** | `deckPlan`（12 主题）+ `htmlFileId` 双路径、SVG 光栅化、图片内联、VLM Visual Critic（[53](./53-ai-ppt-v2-architecture.md)） |
| **Image** | 多源搜图与同源缓存 | **已落地** | `image_search`（`pexels,pixabay,bocha`）+ `/api/media/images/:fileName`（[51](./51-image-search-and-media-cache.md)） |
| **Usage** | 用户 Token 用量账本 | **已落地** | `TokenUsageRecord`、`GET /api/usage/me`、Admin 统计、Settings Usage Tab（[52](./52-token-usage-ledger.md)） |
| **OTel** | 轨迹可观测性 | **已落地** | OpenTelemetry + OpenInference + Arize Phoenix（`127.0.0.1:6006`）（[50](./50-otel-phoenix-trajectory.md)） |
| **Mobile** | Native 三端客户端 | **Phase A/B 主体落地** | Android（已内测“皮皮虾”）/ iOS / Harmony（ArkTS 引擎），双 Tab + 固定 `pipishrimp.cn`（[43](./43-native-mobile-clients-architecture.md)、[49](./49-android-internal-release.md)） |

## 2. 全局演进链路

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题（证据） | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **Loop 边界**<br>2026-08 | 请求内 SSE 循环 + 领域 `WebResearchRunState` + 25 URL/60k 早停 | 刷新断线丢 Run；Tool 反向控制 Runtime；总时长误杀长任务 | Connection-Durable Run + Model-led 边界 + Tool Turn 分池（40+3） | 断线可恢复、长任务不被误杀、职责解耦 |
| **Transcript**<br>2026-08 / 12 | 从 Message 正文拼历史；异常终态直接丢弃 draft | DeepSeek 缺 `reasoning_content` 400；停止后追问失忆 | `ModelTranscriptItem` 选择性回放；`cancelled`/有进展 `failed` 闭合保留部分正文 | 工具链协议稳定、中断后可无缝延续对话 |
| **数据分层**<br>2026-10 | `blocks/executions/sources` 全量写入 `Message.metadata` | 长会话单条 metadata 达 1.38MB（总 71MB），首屏加载极慢 | 拆出 `AgentRunDetail` + `AgentRunToolOutput` + COS（[42](./42-agent-data-persistence-and-cutover.md)） | 会话详情瘦身，大输出按需签名读取 |
| **CE 与曝光**<br>2026-10 ~ 12 | 40k/100k 压缩、每轮折叠、MCP 全量 `full` 暴露 | 首轮 `tools[]` 占 21k+ token、前缀缓存命中仅 24% | `deferred_search` + 原生 `tool_search` + 128k 步进折叠 + 160k `O(N)` 压缩 | 首轮 token 降 71%、缓存命中升至 92% |
| **Web Fetch**<br>2026-11 ~ 12 | Crawlee `HttpCrawler` + 20s 超时 + 仅 HTML | `got-scraping` 阻塞事件循环、PDF 不可读、跨语种被误杀 | Node 原生 `fetch` + 10s + PDF/JSON + 3 片段降级 | 消除主线程卡顿，覆盖在线 PDF/JSON |
| **Workbench**<br>2026-09 ~ 12 | 四 Tab → 三 Tab（含 `调试上下文`）+ 无 `allow-scripts` | 调试 Tab 干扰终端用户；单页 HTML 无法执行内联动效 | 收敛双 Tab（`tool_results`/`deliverables`）+ `unsafe-inline` + 公开分享剥离 `allow-same-origin` | 交互聚焦，兼顾单页动效与匿名分享隔离 |
| **Memory/PPT**<br>2026-11 ~ 12 | Memory 读写分离开关；PPT 仅 `deck-plan.json` | 关写仍注入误导用户；6 种模板难以承载复杂 16:9 排版 | `allowAgentWrite` 统一控制读写；AI PPT v2 `deckPlan` + `htmlFileId` 双路径 | 心智一致，PPT 版式与视觉质量显著提升 |

## 3. 当前已知限制与工程化 Backlog

产品优先级见[核心路线图](./00-agent-core-roadmap.md)，验收进度见[待办清单](./56-agent-gap-todolist.md)。项目下一阶段仅做原生端支持。[外部数据源与浏览器接管](./63-external-sources-browser-handoff.md)已合并为一个 P0，完成匿名复测和容器内模拟交接，真实授权与工作台接管待实施。聊天分支归入通用会话 P2。多人协作与项目分享不做。

| 优先级 | 待推进项 | 现状与影响 |
| --- | --- | --- |
| **P0** | 重解析/抓取 Worker 隔离 + 服务探活自愈 + DB 自动备份 | `JSDOM`/`pdf-parse`/`officeparser` 仍在主进程；缺多实例 Redis/BullMQ 队列 |
| **P1** | `42` Stage 4 彻底收口（移除 `run.repository.ts` metadata 回填） | 仍保留 `mergeRunDetailProjection` 兼容 fallback |
| **P1** | 集中日志（CLS/Loki）+ Sentry + `bundled-skills` 扩展 | OTel + Phoenix 已上线；Skills 仅加载 `bundled/system` |
| **P1** | 离线 Evals 与任务验收 | 首批计划覆盖 6 类 30 个样本 |
| **P2** | Harmony `ohosArm64` | Harmony 当前独立运行 ArkTS 引擎 |

## 4. 文档导航索引

- **改进建议**：[Agent 对标分析与待办清单](./56-agent-gap-todolist.md)
- **总纲与结构**：[00-agent-core-roadmap.md](./00-agent-core-roadmap.md)、[00-desktop-client-roadmap.md](./00-desktop-client-roadmap.md)、[18-project-structure.md](./18-project-structure.md)、[agent-design-issues.md](./agent-design-issues.md)、[interview-knowledge.md](./interview-knowledge.md)
- **内核与协议**：[03](./03-context-engineering.md)、[05](./05-tooling-execution.md)、[11](./11-api-protocol.md)、[23](./23-web-fetch-tool.md)、[26](./26-connection-durable-agent-loop.md)、[27](./27-reasoning-context-transcript.md)、[28](./28-release-control-and-hardening.md)、[29](./29-agent-task-semantics.md)、[42](./42-agent-data-persistence-and-cutover.md)
- **能力与端侧**：[19](./19-agent-frontend.md)、[30](./30-c1-file-multimodal-foundation.md)、[31](./31-c2-artifact-and-report-generation.md)、[33](./33-c3-agent-sandbox-cloud-execution.md)、[35](./35-c4-mcp-client.md)、[40](./40-c6-skills.md)、[41](./41-c7-user-memory.md)、[43](./43-native-mobile-clients-architecture.md)、[49](./49-android-internal-release.md)、[50](./50-otel-phoenix-trajectory.md)、[51](./51-image-search-and-media-cache.md)、[52](./52-token-usage-ledger.md)、[53](./53-ai-ppt-v2-architecture.md)、[54](./54-auth-and-admin.md)、[59](./59-project-workspace.md)
- **历史归档**：[archive/README.md](./archive/README.md)
