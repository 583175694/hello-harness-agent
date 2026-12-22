# 通用 Agent 垂直领域扩展与前端插槽架构

> 本文档沉淀通用 Agent 的垂直领域扩展架构（以股票行情能力 `@harness/market` 为首个完整实现），明确后端解耦边界、通用扩展契约、前端 `[[slot:<id>]]` 渲染机制与新领域接入规范。相关历史背景见 [55-market-bi-chart.md](55-market-bi-chart.md)。

---

## 一、架构定位与标准术语

这套设计本质上是一套**微内核 + 领域扩展架构（Microkernel / Pluggable Domain Extension Architecture）**，在 Agent 工程语境下可拆解为以下业界通用概念：

| 层面 | 业界标准称呼 | 在本项目中的体现 |
|---|---|---|
| **整体架构** | **微内核架构（Microkernel / Plugin Architecture）** | `apps/api` 与 `packages/agent-*` 构成纯净内核，垂直领域作为独立 workspace package 按需装配 |
| **后端边界** | **依赖倒置 / 服务提供者接口（SPI）** | `@harness/agent-extension` 定义纯 TypeScript 契约，主后端只依赖契约，不依赖具体领域实现 |
| **工具协议层** | **中间件管道（MCP Middleware）** | 在工具调用前后做参数规范化与结果格式抹平，不侵入主执行器 |
| **数据处理层** | **只读结果投影（Read-Only Result Projection / 多视图投影）** | 一次工具结果输入后输出三种视图：`model`（给 LLM）、`preview`（给 Workbench）、`widgets`（给前端） |
| **前端富文本** | **受约束的引用式生成式 UI（Reference-Based Generative UI）+ 声明式插槽（Declarative Slot）** | 模型只输出 `[[slot:<id>]]` 决定位置；组件样式与结构化数据完全由后端计算与前端注册表控制 |

### 四层能力分工

为了避免垂直领域逻辑混杂在一起，系统将扩展能力划分为四个正交层次，可按需组合使用：

| 层次 | 解决的核心问题 | 股票场景示例 |
|---|---|---|
| **Skill** | Agent 应该按什么方法论/流程工作 | 分析思路、报告结构、复盘维度（`packages/bundled-skills`） |
| **Middleware** | 如何把外部工具调用对、把返回格式抹平 | Tushare `trade_date` / `fields` 参数适配与返回值兼容 |
| **Extension** | 拿到工具数据后如何清洗、计算、压缩与投影 | 金额单位换算、涨跌停核验、上下文懒压缩、图表数据生成、跨轮受控复用 |
| **Widget + Slot** | 结构化结果如何在对话正文中安全渲染与交互 | `[[slot:<id>]]` 声明式插槽、`SlotRegistry` 懒加载与降级渲染 |

---

## 二、包边界与依赖关系

```mermaid
flowchart TB
    subgraph API["apps/api (通用 Agent 主后端)"]
        EM["ExtensionsModule<br/>唯一显式装配入口"]
        RT["AgentRuntimeService"]
        MCP["McpToolExecutor"]
        CHAT["ChatService / RunExecutor"]
        STORE["RunRepository / RunProjectionArchiver"]
    end

    subgraph EXT["packages/agent-extension (通用扩展契约 / SPI)"]
        C1["AgentExtension / ExtensionRun"]
        C2["McpToolMiddleware"]
        C3["ToolResultProjection / ExtensionRegistry"]
    end

    subgraph PROTO["通用协议与消息解析"]
        P1["packages/agent-protocol<br/>MessageWidget"]
        P2["packages/agent-conversation<br/>answer-slots [[slot:id]]"]
    end

    subgraph DOMAIN["packages/market (独立股票垂直领域包)"]
        M1["adapters/tushare<br/>endpoints + middleware"]
        M2["analytics<br/>amounts / rankings / series"]
        M3["projections<br/>model / chart / security-chart / processor"]
        M4["prompts/market-recap"]
        M5["contracts (子路径导出)<br/>schemas / types / legacy"]
        M6["extension.ts<br/>createMarketExtension()"]
    end

    subgraph WEB["apps/web (通用前端 + 懒加载插槽)"]
        CONV["Conversation → RichMessageResponse"]
        REG["SlotRegistry (Schema 校验 + ErrorBoundary)"]
        SLOT_M["slots/market/* (React.lazy 懒加载)"]
        SLOT_BI["slots/bi/bar-chart (通用 BI 示例)"]
    end

    EM -->|"显式注册 (支持环境变量关闭)"| M6
    EM --> C3
    RT --> C3
    MCP --> C2
    CHAT --> P1
    STORE --> P1

    M6 --> C1
    M6 --> M1
    M6 --> M3
    M6 --> M4
    M3 --> M2
    M3 --> M5
    M5 --> P1
    C1 --> P1

    CONV --> P2
    CONV --> REG
    REG --> SLOT_M
    REG --> SLOT_BI
    SLOT_M -.->|"仅引入类型与 Schema"| M5
```

### 核心隔离约束

1. **主后端零领域逻辑**：`apps/api/src` 仅在装配入口 [extensions.module.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/apps/api/src/extensions/extensions.module.ts) 引入 `@harness/market` 并支持通过 `DISABLE_MARKET_EXTENSION=true` 关闭；`AgentRuntimeService`、`McpToolExecutor`、`ChatService`、`RunExecutor`、`RunRepository`、`ConversationBlockCollector`、`RunProjectionArchiver` 均不感知任何垂直领域。
2. **契约包纯 TS 化**：`packages/agent-extension` 不依赖 NestJS、Prisma、React 或任何具体业务包。
3. **前后端子路径隔离**：领域包通过子路径导出（如 `@harness/market/contracts`）向前端提供纯类型与 Zod Schema，避免前端打包后端计算代码。
4. **前端核心零静态耦合**：`conversation.tsx` 与 `workbench-views.tsx` 不静态引入股票图表组件，所有垂直领域渲染器与详情面板均通过 `React.lazy` 按需加载。

---

## 三、后端扩展机制（`@harness/agent-extension`）

### 3.1 核心接口

契约定义位于 [packages/agent-extension/src](file:///Users/sz-0203017616/code/other/hello-harness-agent/packages/agent-extension/src/contracts.ts)：

- **`AgentExtension`**：领域扩展入口，提供静态的 `middlewares` 和按次创建的 `createRun(ctx)`。
- **`McpToolMiddleware`**：负责工具调用前参数规范化（`beforeCall`）与调用后原始结果适配（`afterCall`）。每个工具最多命中一个主适配器，防止多重改写。
- **`ExtensionRun`**：按单次 `AgentRun` 隔离生命周期，运行结束后 `dispose()`，防止跨会话状态污染。主要扩展点包括：
  - `getInitialHints()`：注入领域提示词；
  - `getToolPolicy(tool)`：声明工具级缓存策略（如 `inflight-only`）与 Tracing 脱敏策略（`traceContent: false`）；
  - `projectResults(batch, ctx)`：接收**只读**工具批次结果，返回 `ToolResultProjection[]`（包含 `model`、`preview`、`widgets`）；
  - `getPostBatchHints()` / `getCompletionAdvice()` / `getFinalAnswerInstruction()`：向 Runtime 提供阶段建议（最终控制权仍由 Runtime 持有）；
  - `resolveReusableWidgets(finalText, alreadyEmitted)`：跨轮受控复用入口。

### 3.2 工具激活与 Prompt 激活解耦

扩展运行时把**“数据处理/策略激活”**与**“领域分析 Prompt 注入”**分开：

- 只要本轮可用工具列表中存在匹配的领域工具（如 Tushare），即使当前用户问题没有触发领域分析 Prompt，结果投影与上下文裁剪依然生效，避免大体积原始 JSON 冲垮上下文窗口。
- 反之，普通对话没有调用相关工具时，不注入无关领域指令。

### 3.3 只读投影与懒压缩

扩展不直接修改 Runtime 内部的 `PendingToolResult`，而是返回 `ToolResultProjection`：

- **`model.content` + `model.smallerViews`**：`smallerViews` 保持 `Iterable<string>` 惰性生成器接口，Context Engineering 仅在超出上下文预算时按需消费下一级精简视图，避免一次性展开全部降级文本。
- **`preview`**：供 Workbench 工具详情与历史归档使用。
- **`widgets`**：标准化 `MessageWidget[]`，挂载到 `tool_activity` 内容块中。

### 3.4 异常与超大返回兜底

对于已命中领域扩展的工具调用，即使返回体超过解析阈值（如 >3MB）、JSON 非法或记录数超出标准化上限（如 >20,000 行），也由领域处理器（如 `TushareResultProcessor`）统一返回**受限预览与警告提示**，不会静默 `continue` 回退到通用链路把原始大数据直接交给模型。

### 3.5 受控的跨轮 Widget 复用

多轮对话中，用户常要求“不重查工具，直接复用上一轮数据并保留图表”。若由前端直接跨消息翻找历史图表，容易把上一轮标的（如贵州茅台）误贴到本轮标的（如宁德时代）。因此采用**后端受控复用**：

1. **历史读取**：`RunExecutor` 在启动前调用 `RunRepository.loadSessionWidgets(sessionId)`，从 `AgentRunDetail.researchProjection.blocks`（兼容历史 `Message.metadata.blocks`）收集本会话历史 `widgets`。
2. **领域校验**：`Market` 扩展在 `createRun` 时对历史 Widget 做严格过滤——校验数据源、日期/月份兼容、股票代码一致、图表类型意图匹配（如“只要资金流”不复用日线图），并将复用实例的 `fallback.placement` 强制设为 `'none'`（仅当模型显式输出 `[[slot:<id>]]` 时才挂载）。
3. **挂载与持久化保留**：无工具调用轮次结束时，`AgentRuntimeService` 调用 `extensionRun.resolveReusableWidgets(finalContent, emittedWidgetIds)`，经 `ChatService` 调用 `ConversationBlockCollector.attachWidgets()` 写入 `reused-<messageId>` 合成块；[run-projection.archiver.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/apps/api/src/run-storage/run-projection.archiver.ts) 在折叠计数时显式保留携带 `widgets` 的 `reused-*` 块，保证刷新页面后依然完整回放。

---

## 四、前端通用插槽机制（`[[slot:<id>]]` + `SlotRegistry`）

### 4.1 设计原则：模型决定位置，代码决定表现

模型仅获知本轮可用组件清单（`id` 与 `title`），在正文相关段落下单独起行输出 `[[slot:<id>]]`。模型不感知 React 组件名、Props、图表库或原始数据细节，既节省输出 Token，也杜绝模型篡改或编造可视化数值。

### 4.2 通用 Widget 协议

定义于 [packages/agent-protocol/src/widgets/contracts.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/packages/agent-protocol/src/widgets/contracts.ts)：

- `id`：当前回答内唯一实例 ID（支持多标的同轮对比，如 `stock-600519.SH`、`stock-300750.SZ`）；
- `type`：命名空间化的组件类型（如 `market.stock`、`market.flow`、`market.rankings`、`bi.bar`）；
- `version`：协议版本号，保障长期历史会话兼容演进；
- `title`：标题与降级摘要；
- `data`：由各垂直领域自行定义与校验的结构化负载；
- `fallback`：降级文本与默认兜底放置策略（`append` / `none`）；
- `sources`：关联的 `toolCallId`，用于 Workbench 溯源。

### 4.3 流式分段解析与稳定渲染

在 `packages/agent-conversation/src/answer-slots.ts` 与前端 [rich-message-response.tsx](file:///Users/sz-0203017616/code/other/hello-harness-agent/apps/web/src/features/agent/slots/rich-message-response.tsx) 中实现外层分段：

1. **外层切分，保留现有 Markdown 引擎**：将回复文本切分为 `markdown` 片段与 `slot` 片段；`markdown` 片段继续交给现有 `MessageResponse`（Streamdown）渲染，不重写 Markdown 解析器。
2. **代码围栏与半截标记保护**：代码块内的 `[[slot:...]]` 原样保留；流式输出到一半的不完整行（如 `[[sl`）暂存缓冲，避免界面闪烁原始标记。
3. **稳定 Key 防闪烁**：每个 Slot 使用稳定 `id` 作为 React Key，后续流式文字追加时不会导致已挂载图表重建或交互状态（如切换的 Tab）重置。
4. **校验与边界降级**：[slot-registry.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/apps/web/src/features/agent/slots/slot-registry.ts) 在渲染前执行注册时声明的 Schema 校验，并由 `SlotErrorBoundary` 包裹；未注册类型、校验失败或渲染异常时自动降级展示 `fallback.text` / `title`，不影响正文阅读。

---

## 五、运行时端到端数据流

```mermaid
flowchart LR
    U["用户提问"] --> RE["RunExecutor<br/>loadSessionWidgets()"]
    RE --> RT["AgentRuntimeService<br/>registry.createRun(tools, query, historicalWidgets)"]

    subgraph TOOL_LOOP["工具执行与只读投影"]
        RT -->|"1. 调用前/后适配"| MW["McpToolMiddleware<br/>beforeCall / afterCall"]
        MW -->|"2. 只读批量输入"| PR["ExtensionRun.projectResults()"]
        PR -->|"Model View (懒压缩)"| CTX["Context Budget → LLM"]
        PR -->|"Preview"| WB["Workbench 明细"]
        PR -->|"MessageWidget[]"| COL["ConversationBlockCollector"]
    end

    subgraph FINAL["回答生成与落库"]
        CTX -->|"输出 Markdown + [[slot:id]]"| RES["resolveReusableWidgets()<br/>跨轮受控校验与复用"]
        RES -->|"attachWidgets (reused-*)"| COL
        COL --> ARCH["RunProjectionArchiver<br/>trimAndPersist (保留 reused-* 块)"]
        ARCH --> DB[("PostgreSQL<br/>AgentRunDetail.researchProjection")]
    end

    subgraph RENDER["前端插槽渲染"]
        DB -->|"SSE / 历史回放"| PARSE["answer-slots.ts<br/>切分 Markdown 与 [[slot:id]]"]
        PARSE -->|"文本段"| MD["MessageResponse (Streamdown)"]
        PARSE -->|"插槽段"| SREG["SlotRegistry<br/>Schema 校验 + ErrorBoundary + React.lazy"]
        SREG -->|"market.*"| MC["Stock / Flow / Financials / Rankings / Breadth"]
        SREG -->|"bi.*"| BI["通用 BI 组件"]
    end
```

---

## 六、新垂直领域接入指南

后续新增垂直领域（如电商分析、财务分析、3D 模型、通用 BI 等）无需修改 `AgentRuntimeService`、`McpToolExecutor` 或 `conversation.tsx`：

1. **后端领域包**：
   - 在 `packages/<domain>` 中实现 `AgentExtension`（按需提供 `middlewares`、`projectResults`、`resolveReusableWidgets`），并通过 `@harness/<domain>/contracts` 导出前端所需的类型与 Schema。
   - 在 [extensions.module.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/apps/api/src/extensions/extensions.module.ts) 的扩展列表中注册该扩展。
2. **前端插槽组件**：
   - 在 `apps/web/src/features/agent/slots/<domain>/` 下实现懒加载渲染组件，并通过 `SlotActions` 接入宿主交互（如打开 Workbench 详情）。
   - 在 [register-default-slots.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/apps/web/src/features/agent/slots/register-default-slots.ts) 注册 `type`、`version`、`schema` 与 `React.lazy` 组件。
3. **领域分析方法（可选）**：
   - 将偏业务方法论与工作流指令沉淀到 `packages/bundled-skills`，与程序级数据正确性约束分离。

---

## 七、架构验收标准与落地状态

- **可拔除验证**：设置 `DISABLE_MARKET_EXTENSION=true` 移除股票扩展注册后，通用 Agent 对话、搜索、普通 MCP、Sandbox 与历史会话回放均正常运行。
- **通用插槽验证**：已通过非股票组件 `bi.bar` 验证——未改动 Agent 核心循环与 `conversation.tsx`，仅通过注册即可渲染 `[[slot:<id>]]`。
- **端到端验证**：已通过真实 Tushare MCP 与浏览器回放验证：通用对话隔离、整数日期参数适配、同股不同月份/类型隔离、多股对比实例 ID（`stock-600519.SH` / `stock-300750.SZ`）、以及零工具跨轮复用与页面刷新持久化。
- **历史兼容备注**：`packages/agent-protocol` 中的 2 处 `market: z.unknown().optional()` 透传字段与前端 `legacyMarketSlicesToWidgets` 仅用于兼容重构前老会话的回放读取，待历史数据归档完成后可随时移除。
