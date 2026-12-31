# Harness Agent Core Roadmap（核心总纲）

> **定位**：定义项目产品边界、领域层级与核心架构不变量；实际交付状态见 [implementation-status.md](./implementation-status.md)。

## 1. 产品定义与核心边界

Harness Agent 是面向多端（Web + Native Mobile）的通用任务工作台。系统优先保障**通用 Agent 端到端任务闭环**（联网检索、文件解析、沙箱代码执行与浏览器、MCP 生态、产物交付与 AI PPT v2、多用户 Auth、Token 用量账本与 OTel 可观测性），同时保持模型主导决策与 Thin Runtime 边界。

- **当前明确不做**：Delegation / Multi-Worker 并行调度；正式逐句 Evidence / `[Sx]` Citation Validator / 报告多阶段复核流水线；通用 Plugin / Skill / MCP 商店（C9/C10）。

### 产品路线与优先级（2026-12-31）

[实施状态](./implementation-status.md)记录交付范围，[待办清单](./56-agent-gap-todolist.md)跟踪验收。工程稳定性工作与产品专项并行推进。

| 优先级 | 专项 |
| --- | --- |
| P0 | 定时与周期任务、主动通知；[外部数据源与浏览器接管](./63-external-sources-browser-handoff.md) |
| P1 | 断点续跑、任务评测与自动验收、原生端项目支持、历史检索与记忆增强、[Desktop 与 Computer Use](./00-desktop-client-roadmap.md)、深度研究与交付质量 |
| P2 | 通用聊天分支。多 Agent 调研和模型路由仅作评估，尚未立项 |

- **个人项目**。[Project Workspace](./59-project-workspace.md) 已上线 Web 和 API，Phase 4 聚焦原生移动端。明确不做多人协作和项目分享，保留指定版本的产物分享。
- **外部数据源与浏览器接管**。合并为一个 P0 专项，独立于项目。首批覆盖小红书、抖音、微信公众号、B 站，已完成首轮匿名与模拟接管验证。设计稿建议先用 B 站验证读取、用户授权和任务接续。后续扩展钉钉等办公平台、订阅与增量同步，普通会话、项目和周期任务按权限复用。
- **聊天分支**。普通会话和项目会话都可从指定消息创建独立会话，继承截至该消息的可见历史。分支与原会话各自追加消息，无需打开子窗口。

## 2. 领域层级与架构不变量

```text
User (Auth / UserLoginSession / VerificationCode)
  ├── Session
  │     ├── Message (轻量正文与恢复索引)
  │     ├── AgentRun / AgentRunStep / ModelTranscriptItem / PendingUserInput
  │     ├── AgentRunDetail (researchProjection) / AgentRunToolOutput (COS)
  │     ├── File / ArtifactSeries / Artifact / ArtifactShare / Report
  │     └── SandboxInstance / ContextCompactionState
  ├── MemoryRecord / UserMemorySettings (C7)
  ├── McpServerConfig / McpServerSecret (C4)
  └── TokenUsageRecord (Usage)
```

1. **Canonical Protocol 唯一源**：`packages/agent-protocol`（`v0.19.0`）是前后端与多端共享 schema 的唯一来源。
2. **Thin Runtime**：Runtime 只负责生命周期、Tool Turn 分池（40+3）、调度、控制面（HITL/Steer/Cancel）与终态事务，不理解业务工具语义。
3. **外部内容不可信**：Web Search/Fetch、文件正文与 MCP 返回一律作为 untrusted data，不得改变系统指令或执行边界。

## 3. 演进链路（来时路）

| 阶段 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **R1 → 通用 Agent**<br>2026-08 ~ 10 | 本地单用户、`web_search`/`web_fetch` 双工具、无 Auth/COS | 能力单一、无法多用户隔离与持久化大文件 | 上线 Auth、COS 对象存储、C1–C7 能力矩阵与双 Tab Workbench | 具备完整多用户生产级通用 Agent 能力 |
| **工程化与端侧**<br>2026-11 ~ 12 | 单路径 PPT、纯文本摘要、无统一轨迹与用量 | PPT 排版受限、长会话卡顿、排查链路困难 | AI PPT v2 双路径、CE 160k/128k + 原生 `tool_search`、OTel Phoenix、Usage 账本、Native 三端 | 性能、可观测性与多端交付全面落地 |

## 4. 核心权威文档导航

- **协议与循环**：[11-api-protocol.md](./11-api-protocol.md)、[25-model-led-tool-boundary.md](./05-tooling-execution.md)、[26-connection-durable-agent-loop.md](./26-connection-durable-agent-loop.md)、[27-reasoning-context-transcript.md](./27-reasoning-context-transcript.md)
- **上下文与数据**：[03-context-engineering.md](./03-context-engineering.md)、[39-k5-context-engineering.md](./03-context-engineering.md)、[42-agent-data-persistence-and-cutover.md](./42-agent-data-persistence-and-cutover.md)
