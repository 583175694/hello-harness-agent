# Model-led Tool Boundary（模型主导边界与 Tool Turn 预算）

> **定位**：确立「模型是唯一语义规划者、Runtime 只管确定性执行边界」的分工原则，以及 `investigation / delivery / final_only` Tool Turn 分池预算。

## 1. 核心架构与边界

```text
Model (唯一语义决策者：决定查什么、何时停、何时交付)
  ↕ canonical output / structured error ({ ok, untrustedToolData, output } | { ok: false, error })
AgentRuntimeService (Thin Runtime：Tool Turn 分池、单操作超时、取消传播、protocol 校验)
  └─> Projection (派生 URL provenance: user_provided > search_clue > model_proposed > unknown)
```

- **核心模块**：`apps/api/src/agent-runtime/{tool-turn-budget,runtime-policy,agent-runtime.service}.ts`、`apps/api/src/projection/research-projection.collector.ts`。

## 2. 关键契约与硬参数（`tool-turn-budget.ts`）

### 2.1 三阶段 Tool Turn 分池

| Phase | 暴露工具集 | Turn 上限（默认） | 触顶动作 |
| --- | --- | --- | --- |
| **`investigation`** | 全部已注册业务工具 | **`40`**（`agentInvestigationToolTurnMax`） | 切入 `delivery` + 注入 system 说明 |
| **`delivery`** | **`create_file`**、**`create_report`**、**`ppt_export`** | **`3`**（`agentDeliveryToolTurnMax`） | `enterFinalAnswer` → `final_only` |
| **`final_only`** | **无**（清空工具定义） | — | 仅允许最终自然语言回答（缓冲校验） |

- **计数规则**：一次 Model Round 含 `>=1` 个业务 tool call 仅计 **1 turn**（同轮 6× `read_file` = 1 turn）；纯文本轮不计 turn；**`update_plan` 与 `tool_search` 不计入 turn**。
- **阶段拦截**：`delivery` 阶段调用调查类工具（如 `read_file` / `web_search`）返回 **`TOOL_PHASE_RESTRICTED`**。

### 2.2 明确边界（已删除的领域反向控制）

- **已删除**：`ToolRunState`、`WebResearchRunState`、跨调用 25 URL / 60k 字符上限、`forceFinalAnswer`、`disableTools`、`modelContent`。
- **上下文管理**：Tool 层不设跨调用字符预算，统一交由 [03-context-engineering.md](../03-context-engineering.md) 处理。

## 3. 演进链路（来时路）

| 阶段 / 时间 | 之前怎么做 | 遇到什么问题 | 后来改成什么 | 解决了什么 |
| --- | --- | --- | --- | --- |
| **Model-led 重构**<br>2026-08 | `WebResearchRunState` 跨调用计数 25 URL/60k 并强停；Run 设总墙上时钟 | Tool 反向劫持 Runtime；正常长任务被总时钟误杀 | 删除领域 state 与总时钟，改为单操作超时 + 40 次 call 上限 | 职责解耦，长任务稳定完成 |
| **Turn 分池**<br>2026-09 ~ 12 | 按单次 call 计数（40 次 hard cap），同轮多读浪费额度 | 大文档多段 `read_file` 很快耗尽 40 次且没留交付余地 | 升级为 **40 investigation + 3 delivery**（含 `ppt_export`），`update_plan`/`tool_search` 免计 | 鼓励同轮并发/多读，保障最终交付 |

## 4. 配置与测试入口

- **单测**：`apps/api/test/unit/agent-runtime/{tool-turn-budget,agent-runtime.service}.spec.ts`。
