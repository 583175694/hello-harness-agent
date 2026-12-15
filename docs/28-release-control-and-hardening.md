# K3 Control & HITL（生命周期、中断审批、Steer 与 Follow-up）

> **定位**：统一规范运行中 Agent Run 的进程内生命周期控制（K3.1 Pause/Resume/Cancel）、人机协同中断（K3.2 Clarification & Tool Approval）与用户输入收件箱（K3.3 Steer & Follow-up Queue）；不承担跨进程持久化恢复或 Worker 接管。

## 1. 架构与核心链路

```text
Client ──POST /runs/:runId/commands──> RunCommandService.control()
         (cancel/pause/resume/respond/approve/reject)
                                              │
                                              ▼
Client ──POST /pending-inputs/*──────> PendingUserInputService (PG 持久化)
         (steer / follow-up)                  │
                                              ▼
                                      RuntimeLifecycle (进程内强类型边界)
                                        ├─ before_model_request  ← 消费 Steer / Pause
                                        ├─ model_round_classified
                                        ├─ tool_dispatch_ready   ← 挂起 Tool Approval / Clarification
                                        ├─ tool_batch_committed  ← 挂起 Pause / Cancel
                                        └─ final_answer / terminal ← 触发 Follow-up 队列
```

- **核心模块**：`apps/api/src/agent-runtime/runtime-lifecycle.ts`、`apps/api/src/runs/{run-command.service,pending-user-input.service,run.executor}.ts`、`packages/agent-run-state/`。

## 2. 关键契约与硬参数

### 2.1 状态模型

- **数据库态（`AgentRunStatus`）**：`queued` \| `running` \| `cancel_requested` \| `completed` \| `failed` \| `cancelled`（6 态，不持久化 `paused`/`waiting_for_user`）。
- **进程内态（`RuntimeControlState`）**：`running` \| `pause_requested` \| `paused` \| `resuming` \| `waiting_for_user` \| `completed` \| `cancel_requested` \| `cancelled` \| `failed`。
- **Runtime 阶段（`RuntimePhase`）**：`tool_loop` \| `final_answer` \| `terminal`。

### 2.2 控制面与 Pending Input 路由

| 接口 | 命令 / 语义 | 约束与行为 |
| --- | --- | --- |
| `POST /api/agent/runs/:runId/commands` | `cancel` \| `pause` \| `resume` \| `respond` \| `approve` \| `reject` | `respond`/`approve`/`reject` 校验 `interruptId` 与当前 `activeInterrupt` 一致 |
| `POST /api/agent/sessions/:sessionId/pending-inputs` | 创建待处理输入（`steer` \| `follow_up`） | 落库 `PendingUserInput` 表，按 session 隔离 |
| `POST /api/agent/pending-inputs/:inputId/{send\|steer\|cancel\|follow-up}` | 提升为 Steer、降级 Follow-up 或取消 | `final_answer` 阶段提交的 Steer 自动降级为 Follow-up |
| `POST /api/agent/sessions/:sessionId/pending-inputs/resume` | 恢复暂停的 Follow-up 队列 | 当前无 active Run 时按 FIFO 消费下一条 |

### 2.3 K3.2 中断（HITL）两条路径

1. **Clarification（`clarification`）**：模型请求澄清 → 挂起至 `waiting_for_user` → 用户 `respond(interruptId, answer)` → 写入 transcript 并唤醒下一轮 Model Round。
2. **Tool Approval（`tool_approval`）**：高危工具（如 Sandbox `install`、受限 MCP 工具）在 `tool_dispatch_ready` 挂起 → 用户 `approve` / `reject`（按 `decisions[]` 逐条绑定 `toolCallId`）→ 批准则执行，拒绝则返回结构化拒绝结果给模型继续决策。

## 3. 关键工程取舍与边界坑点

1. **为什么 Pause / Interrupt 只放进程内而非全持久化**：进程重启后不自动续跑，遗留 active Run 统一收敛为 `failed + RUN_INTERRUPTED`；Pause Hook 只在 `before_model_request` 或 `tool_batch_committed` 等安全边界挂起，避免撕裂 `assistant(toolCalls) -> tool(result)` 配对。
2. **Cancel 唤醒机制**：`cancel` 沿用 `AbortController` 并同步唤醒处于 `paused` 或 `waiting_for_user` 的 Promise，防止挂起 Run 永久泄漏。
3. **Steer 降级与队列隔离**：Runtime 进入 `final_answer` 后不再允许 Steer 打断最终回答，提交时和终态前均自动降级为 Follow-up；前端按 `sessionId` 严格隔离 pending inputs 状态，切会话不串队列。

## 4. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题（证据） | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **K3.1**<br>2026-08 | `pause`/`cancel` 散落在 SSE 与服务内存，易与 Tool Loop 竞态 | 暂停可能卡在半批 Tool 调用中间破坏协议 | 收敛至 `RuntimeLifecycle` 6 个强类型边界 | 保证 Pause/Cancel 不撕裂工具批与 transcript |
| **K3.2**<br>2026-08 | 无标准审批与澄清挂起通道 | Sandbox `install` 与危险 MCP 无法人机确认 | 复用 `waiting_for_user` + `activeInterrupt` + `/commands` | 统一 Clarification 与 Tool Approval 协议 |
| **K3.3**<br>2026-08 ~ 12 | `final_answer` 期 Steer 无效；停止后 Follow-up 按钮丢失；中断丢上下文 | `RC-18` 竞态；刷新不恢复 `pendingUserInputs`；停止后追问失忆 | Steer 自动降级；Session detail 带 `pendingUserInputs` + per-session 隔离；中断保留 partial text | 修复控制面竞态与队列恢复一致性，中断后可继续对话 |

## 5. 配置与测试入口

- **单测与集成**：`apps/api/test/unit/runs/`、`apps/api/test/unit/agent-runtime/`（`runtime-lifecycle`、`pending-user-input`、`run-command`）。
