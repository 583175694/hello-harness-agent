# `docs/archive/` 历史归档与远期探索草案索引

> 本目录完整保留项目演进过程中的早期实施计划、已完结阶段任务书、旧版调研笔记及尚未进入主线的远期探索草案，**原文一字不删**，供复盘决策背景与历史脉络。现网架构与实现细节请直接阅读 `docs/` 根目录的活文档。

## 一、已完结的历史过程稿 / 旧调研稿（12 份）

| 文档 | 记录的历史阶段 / 内容 | 现网权威替代文档 |
| --- | --- | --- |
| [17-implementation-plan.md](./17-implementation-plan.md) | 2026-08 P0–P8 纵向切片实施计划 | [../implementation-status.md](../implementation-status.md) |
| [20-agent-workbench.md](./20-agent-workbench.md) | 早期四 Tab (`Activity/Sources/Report/Debug`) Workbench 设计 | [../19-agent-frontend.md](../19-agent-frontend.md) |
| [21-chat-tool-protocol.md](./21-chat-tool-protocol.md) | 早期阶段一/阶段二 Chat & Function Calling 协议（`0.5.0` 起） | [../11-api-protocol.md](../11-api-protocol.md)、[../26-connection-durable-agent-loop.md](../26-connection-durable-agent-loop.md) |
| [22-code-refactor-plan.md](./22-code-refactor-plan.md) | 2026-08-06 Node 项目模块拆分重构快照 | [../18-project-structure.md](../18-project-structure.md) |
| [44-native-mobile-phase-a-static-ui.md](./44-native-mobile-phase-a-static-ui.md) | Native Mobile Phase A（Gate A 静态 UI 全量实施任务书） | [../43-native-mobile-clients-architecture.md](../43-native-mobile-clients-architecture.md) |
| [45-native-mobile-phase-b-integration.md](./45-native-mobile-phase-b-integration.md) | Native Mobile Phase B 联调规划与 S1–S3 对齐方案 | [../43-native-mobile-clients-architecture.md](../43-native-mobile-clients-architecture.md) |
| [48-ai-ppt-industry-research.md](./48-ai-ppt-industry-research.md) | 2026-11 AI PPT 业界调研（Kimi / PPTAgent / dom-to-pptx）与初版单路径方案 | [../53-ai-ppt-v2-architecture.md](../53-ai-ppt-v2-architecture.md) |
| [59-ai-ppt-v3-research-and-plan.md](./59-ai-ppt-v3-research-and-plan.md) | PPT 生成产品调研与阶段方案 | [../53-ai-ppt-v2-architecture.md](../53-ai-ppt-v2-architecture.md) |
| [60-ai-ppt-v3-fidelity.md](./60-ai-ppt-v3-fidelity.md) | HTML 与 PPTX 还原度验收记录 | [../53-ai-ppt-v2-architecture.md](../53-ai-ppt-v2-architecture.md) |
| [61-ppt-live-evaluation.md](./61-ppt-live-evaluation.md) | 三套精品模板的真实模型复测 | [../53-ai-ppt-v2-architecture.md](../53-ai-ppt-v2-architecture.md) |
| [62-ppt-collection.md](./62-ppt-collection.md) | 九套专题模板实验（已下线） | [../53-ai-ppt-v2-architecture.md](../53-ai-ppt-v2-architecture.md) |
| [63-ppt-template-preview-live.md](./63-ppt-template-preview-live.md) | 模板弹框与九套专题模板换题实测 | [../53-ai-ppt-v2-architecture.md](../53-ai-ppt-v2-architecture.md) |

## 二、未落地的远期探索草案（10 份）

| 文档 | 探索主题 | 现网对应参考 |
| --- | --- | --- |
| [01-delegation-policy.md](./01-delegation-policy.md) | 多 Worker 委派策略（未立项） | [../00-agent-core-roadmap.md](../00-agent-core-roadmap.md) |
| [02-lead-harness-runtime.md](./02-lead-harness-runtime.md) | 远期 Lead Runtime 生命周期草案 | [../05-tooling-execution.md](../05-tooling-execution.md) |
| [04-agent-loop.md](./04-agent-loop.md) | 远期 durable Agent Loop 草案 | [../05-tooling-execution.md](../05-tooling-execution.md) |
| [07-delegation-executor.md](./07-delegation-executor.md) | 多 Worker 委派执行器（未立项） | — |
| [08-worker-harness-runtime.md](./08-worker-harness-runtime.md) | 独立 Worker Runtime 实例（未立项） | — |
| [09-state-layer.md](./09-state-layer.md) | 远期通用 `StateRecord / StateRef` 草案 | [../42-agent-data-persistence-and-cutover.md](../42-agent-data-persistence-and-cutover.md) |
| [10-stream-observe.md](./10-stream-observe.md) | 远期持久化 Event Log 目标契约 | [../26-connection-durable-agent-loop.md](../26-connection-durable-agent-loop.md)、[../50-otel-phoenix-trajectory.md](../50-otel-phoenix-trajectory.md) |
| [12-storage-schema.md](./12-storage-schema.md) | 早期数据库草案（与现网 Prisma Schema 相差 20+ 表） | `apps/api/prisma/schema.prisma`、[../42-agent-data-persistence-and-cutover.md](../42-agent-data-persistence-and-cutover.md) |
| [13-research-workflow.md](./13-research-workflow.md) | 远期 Deep Research 严谨证据/引用流水线草案 | [../00-agent-core-roadmap.md](../00-agent-core-roadmap.md) |
| [14-runtime-state-machine.md](./14-runtime-state-machine.md) | 远期完整持久化状态机草案 | [../26-connection-durable-agent-loop.md](../26-connection-durable-agent-loop.md)、[../28-release-control-and-hardening.md](../28-release-control-and-hardening.md) |

## 三、已合并至外层唯一文档的子切片 / 同功能旧版（8 份）

| 文档 | 原内容 | 现已合并入（外层唯一权威文档） |
| --- | --- | --- |
| [05 / 25](./25-model-led-tool-boundary.md) | Model-led 边界与 Tool Turn 预算 | [../05-tooling-execution.md](../05-tooling-execution.md) |
| [39-k5-context-engineering.md](./39-k5-context-engineering.md) | K5 多来源注入与 `deferred_search` | [../03-context-engineering.md](../03-context-engineering.md) |
| [38-c1-file-read-and-search-tools.md](./38-c1-file-read-and-search-tools.md) | C1 按需读取 `read_file` / `search_file` | [../30-c1-file-multimodal-foundation.md](../30-c1-file-multimodal-foundation.md) |
| [34-c3-d-session-browser-agent.md](./34-c3-d-session-browser-agent.md) | C3-D 沙箱内 `agent-browser` | [../33-c3-agent-sandbox-cloud-execution.md](../33-c3-agent-sandbox-cloud-execution.md) |
| [37-c5-workbench-ui-and-preview.md](./37-c5-workbench-ui-and-preview.md) | C5 Workbench 双 Tab 与 HTML 安全预览 | [../19-agent-frontend.md](../19-agent-frontend.md) |
| [36-mobile-agent-frontend.md](./36-mobile-agent-frontend.md) | Native Mobile 产品 Parity 矩阵 | [../43-native-mobile-clients-architecture.md](../43-native-mobile-clients-architecture.md) |
| [46-native-mobile-markdown-strategy.md](./46-native-mobile-markdown-strategy.md) | 原生端 Markdown 渲染策略 | [../43-native-mobile-clients-architecture.md](../43-native-mobile-clients-architecture.md) |
| [47-harmony-markdown-m3-poc.md](./47-harmony-markdown-m3-poc.md) | HarmonyOS Markdown M3 冻结与 POC | [../43-native-mobile-clients-architecture.md](../43-native-mobile-clients-architecture.md) |
