# Tooling / Execution（工具执行契约与 Model-led 边界）

> **定位**：确立「模型是唯一语义规划者、Runtime 只守确定性执行边界」的分工原则，以及 `AgentTool` 注册、标准化信封、`AGENT_ERROR_CODES` 与 `investigation / delivery / final_only` Tool Turn 分池预算。

## 1. 现网 Toolset（`AGENT_TOOL_NAMES`）

| 类别 | 工具名（`packages/agent-protocol/src/common/constants.ts`） |
| --- | --- |
| **联网与媒体** | `web_search`（单 `query`，Bocha/Serper 择一）、`web_fetch`、`image_search` |
| **文件与交付** | `read_file`、`search_file`、`create_file`、`create_report`、`ppt_export`（`read_file_lines` 仅别名兼容） |
| **沙箱与任务** | `bash`、`job_output`、`job_list`、`job_kill`（`execute_command` 仅历史别名） |
| **MCP 与暴露** | `tool_search`、`mcp_add_server`、`list_mcp_resources`、`list_mcp_resource_templates`、`read_mcp_resource`、`mcp__*` |
| **Skills / 记忆 / 控制** | `skills.list`、`skills.read`、`memory_write`、`update_plan`、`get_current_time`、`approval_test` |

## 2. 关键契约与硬参数

### 2.1 Model-led Tool Turn 分池（`tool-turn-budget.ts`）

| Phase | 暴露工具集 | Turn 上限（默认） | 触顶动作 |
| --- | --- | --- | --- |
| **`investigation`** | 全部已注册业务工具 | **`40`**（`agentInvestigationToolTurnMax`） | 切入 `delivery` + 注入 system 说明 |
| **`delivery`** | **`create_file`**、**`create_report`**、**`ppt_export`** | **`3`**（`agentDeliveryToolTurnMax`） | `enterFinalAnswer` → `final_only` |
| **`final_only`** | **无**（清空工具定义） | — | 仅允许最终自然语言回答（缓冲校验） |

- **计数规则**：每次 Model Round 含 `>=1` 个业务调用仅计 **1 turn**（同轮 6× `read_file` = 1 turn）；**`update_plan` 与 `tool_search` 不计入 turn**；`delivery` 阶段调用调查类工具返回 **`TOOL_PHASE_RESTRICTED`**。

### 2.2 执行上下文、信封与错误码

- **执行上下文（`ToolExecutionContext`）**：`{ userId?, sessionId?, runId?, messageId?, toolCallId, signal? }`；Runtime 通过 `ToolBatchScheduler` 支持同批只读工具 4 并发与同 Run 幂等去重。
- **统一返回信封**：成功 `{ status: 'succeeded', output, logFields? }` → 序列化 `{ ok: true, untrustedToolData: true, output }`；失败返回 `{ ok: false, error }`（`cause`/`logFields` 仅进脱敏日志）。
- **错误码（`AGENT_ERROR_CODES`）**：`INVALID_TOOL_ARGUMENTS`、`UNKNOWN_TOOL`、`TOOL_UNAVAILABLE`、`TOOL_TIMEOUT`、`TOOL_CANCELLED`、`TOOL_CALL_LIMIT_EXCEEDED`、`TOOL_PHASE_RESTRICTED`、`MCP_TOOL_NOT_ACTIVATED`、`SEARCH_*`、`IMAGE_SEARCH_*`、`FETCH_*`。
- **存储与裁剪**：由 `ContextEngineeringService` 裁剪/折叠（[03](./03-context-engineering.md)），大输出写 `AgentRunToolOutput` + COS，详情写 `AgentRunDetail`（[42](./42-agent-data-persistence-and-cutover.md)）。

## 3. 演进链路（来时路，简述）

| 阶段 | 之前做法 → 遇到问题 | 现网改法 → 效果 |
| --- | --- | --- |
| **Model-led 与分池** | `WebResearchRunState` 管 25 URL/60k 并设总墙上时钟 → Tool 反向劫持 Runtime；随后 40 次 call 硬顶导致多读耗尽额度 | 删除领域 state 与总时钟，改为 **40 investigation + 3 delivery** Turn 分池（含 `ppt_export`），`update_plan`/`tool_search` 免计 |
| **生态扩展** | 仅 2 工具、全串行执行 | 扩展至 20+ 工具 + 只读 4 并发 + `AgentRunDetail`/COS 分层 |

## 4. 测试入口

- `apps/api/test/unit/tools/*.spec.ts`、`apps/api/test/unit/agent-runtime/{tool-turn-budget,agent-runtime.service}.spec.ts`。
