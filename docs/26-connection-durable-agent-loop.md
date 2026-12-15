# Connection-Durable Agent Loop（断线可恢复与后台执行架构）

> **定位**：将 Agent 执行生命周期从 HTTP/SSE 请求彻底解耦，保证刷新、切会话或网络断开不取消后台 Run，并基于 `roundId/roundSequence/blockSequence` 与 Snapshot + Tail 重连实现严格有序投影。**不支持**服务端重启后自动续跑（重启遗留 Run 收敛为 `failed + RUN_INTERRUPTED`）。

## 1. 架构与核心链路

```text
POST /sessions/:sessionId/runs (idempotencyKey + frozen model/reasoningEffort)
  └─> DB 事务写入：user Message + assistant draft + queued AgentRun
        └─> RunExecutor (后台异步驱动 AgentRuntimeService)
              ├─> ActiveRunRegistry + RunEventHub (内存 Live Snapshot + Event Tail)
              │     └─> GET /runs/:runId/events (SSE 观察通道：先发 Snapshot/Replay，再推 Tail)
              └─> RunRepository.flush() / terminal()
                    ├─ Message (轻量正文 + detailRef)
                    ├─ AgentRunDetail (researchProjection JSON, 见 42)
                    └─ ModelTranscriptItem (completed / cancelled / 有进展 failed 闭合提交)
```

- **核心模块**：`apps/api/src/runs/{runs.controller,run.executor,run.repository,run-command.service,active-run.registry,run-event.hub}.ts`、`packages/{agent-run-state,agent-conversation,agent-client}/`。

## 2. 关键契约与硬参数

### 2.1 核心不变量与排序坐标

- **传输序 vs 业务序**：`seq` 为传输层单调递增序号（用于断线 replay cursor）；内容块业务展示顺序由 `roundId` + `roundSequence` + `blockSequence` 决定，Adapter 为 Text 与 Tool Call 统一分配 `blockSequence`，防止混合输出错位。
- **幂等性（`idempotencyKey`）**：Create Run 覆盖 `content + reasoningEffort + run profile` 规范化 hash；同 key 同 payload 返回原 Run，同 key 不同 payload 返回 `409 Conflict`。
- **Snapshot 与 Tail 协同**：`ActiveRun` 存在时 `GET /runs/:runId` 返回 Latest Live Snapshot；否则读 PostgreSQL Durable Snapshot。SSE 重连先校验 `lastSeq` 是否仍在 Event Tail 窗口内，断档则回退完整 Snapshot。

### 2.2 异常终态与重启策略

| 终态 | UI Draft (`Message` / `AgentRunDetail`) | 长期 `ModelTranscriptItem`（下轮上下文） |
| --- | --- | --- |
| `completed` | 保留完整正文与投影 | 完整协议闭合提交（并更新 `ContextCompactionState`） |
| `cancelled` | 保留已发生 Activity 与部分正文 | `closeOrRollbackActiveTranscript`：保留已完成工具链与部分正文，为未闭合 `tool_call` 补合成 `tool_result` 后提交 |
| `failed`（有进展） | 保留已发生 Activity、部分正文与错误 | 同上按协议闭合后提交（不更新 `ContextCompactionState`） |
| `failed`（零进展 / 重启 `RUN_INTERRUPTED`） | 标记失败原因 | 清理 active transcript（注：`interruptRuns` 重启路径未传 `partialAssistantText`） |

### 2.3 核心接口族

- `POST /api/agent/sessions/:sessionId/runs`、`GET /api/agent/runs/:runId`、`GET /api/agent/runs/:runId/events`（SSE）
- `GET /api/agent/runs/:runId/detail`、`GET /api/agent/runs/:runId/tools/:toolCallId/{output-url,content}`
- `POST /api/agent/runs/:runId/{cancel,commands}`、`POST/GET /api/agent/sessions/:sessionId/pending-inputs`、`POST /api/agent/pending-inputs/:inputId/{send,steer,cancel,follow-up}`

## 3. 关键工程取舍与边界坑点

1. **批量 Checkpoint 节流**：`message.delta` 与 `reasoning.delta` 按 **≥1s 或累计 ≥1KB** 批量 flush 到数据库，语义边界（`tool.started`、终态等）立即落库，避免每个 token 触发一次 Postgres 写入。
2. **数据分层防膨胀**：`blocks`、`executions`、`sources`、`plan` 不再全量写回 `Message.metadata`，改为分层写入 `AgentRunDetail` 与 COS `AgentRunToolOutput`（见 [42](./42-agent-data-persistence-and-cutover.md)）。
3. **前端状态抽离**：Reducer 与块归约逻辑已抽离至 `packages/agent-run-state`、`packages/agent-conversation`、`packages/agent-client`，Web 与 TS 测试共享同一状态机。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **P8**<br>2026-08 | SSE 请求内同步驱动 Tool Loop | 刷新/断网直接中止后台 Run，切会话串流 | Run 与 SSE 解耦 + `ActiveRunRegistry` + `roundSequence/blockSequence` | 后台持续执行、断线重连与严格块排序 |
| **数据分层**<br>2026-10 | 完整 `blocks/executions/sources` 写 `Message.metadata` | 174 条消息会话 metadata 达 71MB，首屏极慢 | 迁移至 `AgentRunDetail` + COS `AgentRunToolOutput` | 会话列表与首屏加载大幅提速 |
| **中断续传**<br>2026-12 | `cancelled`/`failed` 一律丢弃 active transcript | 用户点停止后追问“继续”丢失前序研究上下文 | `closeOrRollbackActiveTranscript` 补齐合成闭合项并保留部分正文 | 中断后追问可无缝衔接前序进度（`4f4ee9b`） |

## 5. 配置与测试入口

- **单测**：`apps/api/test/unit/runs/{run.repository,run.executor,run-event.hub}.spec.ts`、`packages/agent-run-state` 单测。
