# Harness Agent Core Roadmap（核心总纲）

> **定位**：定义项目产品边界、领域层级与核心架构不变量；实际交付状态见 [implementation-status.md](./implementation-status.md)。

## 1. 产品定义与核心边界

Harness Agent 是面向多端（Web + Native Mobile）的通用任务工作台。系统优先保障**通用 Agent 端到端任务闭环**（联网检索、文件解析、沙箱代码执行与浏览器、MCP 生态、产物交付与 AI PPT v2、多用户 Auth、Token 用量账本与 OTel 可观测性），同时保持模型主导决策与 Thin Runtime 边界。

- **当前明确不做**：Delegation / Multi-Worker 并行调度；正式逐句 Evidence / `[Sx]` Citation Validator / 报告多阶段复核流水线；通用 Plugin / Skill / MCP 商店（C9/C10）。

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
