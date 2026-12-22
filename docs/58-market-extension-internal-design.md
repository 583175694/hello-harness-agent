# `@harness/market` 股票垂直领域包内部设计

> 本文档是 [57-domain-extension-and-slot-architecture.md](57-domain-extension-and-slot-architecture.md) 的姊妹篇，聚焦独立股票垂直领域包 [packages/market](file:///Users/sz-0203017616/code/other/hello-harness-agent/packages/market/src/index.ts) 的内部模块划分、数据标准化与确定性计算管道、多视图投影、Widget 实例建模及跨轮受控复用机制。

---

## 一、定位与目录总览

`@harness/market` 是通用 Agent 扩展契约（`@harness/agent-extension`）的首个完整垂直领域实现。它在工程上采用**双入口导出**：

- **后端主入口 `@harness/market`**：导出 `createMarketExtension()` 等扩展实现，仅由主后端在装配层引入。
- **前端契约子路径 `@harness/market/contracts`**：仅导出纯 TypeScript 类型、Zod Schema、`MARKET_WIDGET_TYPES` 及历史兼容转换函数，确保前端不打包后端计算逻辑。

```text
packages/market/src/
├── adapters/
│   └── tushare/
│       ├── endpoints.ts               # 服务器识别、支持接口白名单、参数规范化
│       └── middleware.ts              # MCP Middleware（参数适配 + structuredContent 兼容）
├── analytics/
│   ├── amounts.ts                     # 金额单位统一换算（千元/万元/元 -> 亿元）
│   ├── analytics.ts                   # Run 内跨工具状态聚合、涨跌停核验、财报合并、覆盖率统计
│   ├── dataset.ts                     # normalize() 表结构标准化、日期窗口裁剪、数据告警
│   ├── rankings.ts                    # 全市场成交额/涨幅/跌幅 TOP 榜单计算
│   └── series.ts                      # 指数/个股时序整理
├── projections/
│   ├── tushare-result-processor.ts    # 结果处理总控、三路投影与超大/异常数据兜底
│   ├── model.ts                       # 模型视图投影 + smallerMarketViews() 懒压缩生成器
│   ├── chart.ts                       # 市场与榜单类 MarketSlice 投影
│   └── security-chart.ts              # 个股 K 线、资金流、财报三表 MarketSlice 投影
├── contracts/
│   ├── market-schema.ts               # MarketSlice Zod Schema 与 collectMarket() 聚合逻辑
│   └── index.ts                       # MARKET_WIDGET_TYPES、实例 ID 命名、legacy 桥接
├── prompts/
│   └── market-recap.ts                # 领域 Prompt、动态图表目录与提前收口判断
├── extension.ts                       # createMarketExtension() 与跨轮受控复用
└── index.ts                           # 后端公共导出
```

---

## 二、内部数据流架构

```mermaid
flowchart TB
    CALL["MCP 工具调用 (Tushare)"] --> MW["createTushareMcpMiddleware()<br/>beforeCall: 参数转换 / afterCall: structuredContent 兼容"]
    MW --> PROC["TushareResultProcessor.project()"]

    PROC -->|">3MB / 非法 JSON / 超限"| FB["boundedFallbackProjection()<br/>受限预览 + 警告"]
    PROC -->|"正常 JSON"| NORM["normalize()<br/>统一表格结构 + dateView() 裁剪"]

    NORM --> ANA["MarketAnalytics (按 serverName 隔离)<br/>涨跌停逐只核验 · 财报三表合并 · 排名与行业关联"]

    ANA -->|"1. 模型视图"| MOD["projectModel() + smallerMarketViews()<br/>精简摘要 + 惰性压缩 Iterable"]
    ANA -->|"2. 明细视图"| PRE["preview<br/>供 Workbench 与历史归档"]
    ANA -->|"3. 图表视图"| CHT["projectChart() -> MarketSlice<br/>marketSliceToWidgets() -> MessageWidget[]"]

    CHT --> RECAP["MarketRecap<br/>更新可用图表目录 [[slot:id]]"]
    HIST["RunRepository 历史 Widgets"] --> REUSE["selectReusableWidgets()<br/>按标的/日期/月份/意图过滤"]
    REUSE -->|"无新数据时受控挂载"| EXT["resolveReusableWidgets()"]
```

---

## 三、数据源适配层（`adapters/tushare/`）

### 3.1 服务器与接口白名单识别

- **识别优先级**（[endpoints.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/packages/market/src/adapters/tushare/endpoints.ts)）：
  1. `entry.adapter === 'market.tushare'`（推荐配置声明）；
  2. 存量兼容：`isTushareHost(entry.serverHost)`（`api.tushare.pro`、`t.xiaodefa.top`）或 `entry.tushare === true`。
- **显式接口白名单**：仅对白名单内已知表格型接口（`daily`、`stk_limit`、`stock_basic`、`moneyflow`、`income`、`balancesheet`、`cashflow`、`trade_cal`、`index_daily` 等 30+ 个接口）启用领域处理。
- **不按返回字段猜测**：禁止依据 `close`、`amount`、`trade_date` 等字段名启发式识别，避免误处理普通 MCP 工具。未列入白名单的 Tushare 接口或非 Tushare MCP 工具直接走通用工具链路。

### 3.2 MCP Middleware（`middleware.ts`）

`createTushareMcpMiddleware()` 在不侵入主执行器的前提下处理协议差异：
- **`beforeCall`（`tushareArguments`）**：当接口 Schema 声明 `symbol` 而非 `ts_code` 且模型传入 `ts_code` 时自动映射；针对 `daily` / `index_member_all` / `stk_limit` 将 `fields` 中的 `symbol` 替换为 `ts_code` 避免返回空列。
- **`afterCall`**：部分代理把表格数据放在 `rawResult.structuredContent` 而文本为空（`(empty)`），中间件自动序列化为标准 JSON 文本供后续 `normalize()` 消费。
- **数字日期兼容**：在 `TushareResultProcessor` 中自动把请求参数 `trade_date: 20261221` 转为字符串口径参与日期计算与校验。

> 后续接入 iFinD、东方财富等新数据源时，只需在 `adapters/` 下新增对应适配器与 `McpToolMiddleware`，输出统一标准化行数据即可复用下游全部 `analytics/` 与 `projections/`。

---

## 四、标准化与确定性统计引擎（`analytics/`）

设计核心是**“确定性计算由代码完成，分析推理交给模型”**，杜绝模型在上下文中自行汇总数千行数据时出现算术幻觉。

### 4.1 `dataset.ts`：数据标准化与区间视图

- **`normalize()`**：将 Tushare 多种常见响应格式（`fields + items` 二维数组、对象数组、嵌套 `data` / `structuredContent`）统一归一化为标准化对象行数组；对异常大结构或超出行数上限的报文返回 `undefined` 交由兜底逻辑截断。
- **`requestedRange()` + `dateView()`**：当模型未显式传入 `trade_date` 而是拉取一段日线/资金流数据时，从用户问题中提取目标区间做显示窗口裁剪，同时保留完整原始源行数提示。
- **`dataWarnings()`**：检测字段缺失、空数据集或样本异常并附带明确警告。

### 4.2 `amounts.ts`：金额单位统一

Tushare 不同接口金额单位不统一（例如 `daily` 的 `amount` 为千元，`moneyflow` 为万元，`income`/`cashflow` 为元）。`amounts.ts` 在计算与投影前统一换算为**亿元**并在输出中标明单位，避免模型混淆量级。

### 4.3 `analytics.ts` & `rankings.ts` & `series.ts`：跨工具状态计算

由于股票分析通常横跨多个工具调用（例如先查 `daily`，再查 `stk_limit` 和 `stock_basic`），`TushareResultProcessor` 在单次 Run 内为每个 `serverName` 维护独立的 `MarketAnalytics` 实例：

1. **逐只收盘价涨跌停核验**：将 `daily`（收盘价）与 `stk_limit`（涨停价/跌停价）按 `ts_code + trade_date` 关联逐只核验，区分**真实收盘涨停/跌停**，禁止仅靠涨跌幅阈值近似推断。
2. **双市场口径统计**：同时计算沪深两市（`breadth`）与沪深北全市场（`fullBreadth`，含北交所 `*.BJ`）的上涨、平盘、下跌、中位数与涨跌停家数。
3. **跨表聚合与关联**：
   - 将 `stock_basic` 的股票简称、行业映射补全到榜单与统计结果；
   - 合并 `income`、`balancesheet`、`cashflow` 财报三表生成统一财务指标序列；
   - 计算样本覆盖率（`coverage.matched / total`）与 `incompleteJoin`，覆盖不全时主动附加警告禁止模型做全市场排名结论。

---

## 五、三路投影与预算防御（`projections/`）

### 5.1 异常与超大返回兜底（`tushare-result-processor.ts`）

针对已匹配 `supportsTushare` 的工具，处理器覆盖了全部异常出口，防止原始大报文绕过领域过滤直接进入模型上下文：

| 场景 | 处理策略 |
|---|---|
| 输出超过 `3,000,000` 字符 | `boundedFallbackProjection` 返回 500 字预览 + `truncated: true` 警告，提示缩小范围 |
| 输出超过 `4,000` 字符且 JSON 解析失败 | `boundedFallbackProjection` 返回 500 字预览 + `parseError: true` 警告 |
| 输出超过 `4,000` 字符且 `normalize()` 拒绝（如超行数上限） | `boundedFallbackProjection` 返回 500 字预览 + `normalizedRejected: true` 警告 |
| 统计计算抛出异常 | 捕获异常并附加 `统计计算失败` 警告，保留可用的标准化模型投影 |

### 5.2 模型摘要与惰性压缩（`model.ts`）

- **`projectModel()`**：只向模型暴露结构化统计摘要、排名 TOP N、关键警告与字段单位说明，隐藏数千行原始明细。
- **`smallerMarketViews()`**：实现为返回 `Iterable<string>` 的惰性生成器（Generator），按优先级逐级裁剪非核心字段。主 Agent 的 Context Engineering 仅在上下文超预算时逐级 `next()` 消费，满足预算即停止，避免一次性生成全部降级字符串。

### 5.3 图表数据投影（`chart.ts` & `security-chart.ts`）

- `chart.ts`：负责全市场/指数级投影，包含大盘概览（`overview`）、指数分图、两市成交额（`turnover`）、板块分布（`boards`）、涨跌分布（`breadth` / `fullBreadth`）、个股榜单（`rankings`）、行业分布（`industries`）以及交易日历（`calendar`）。
- `security-chart.ts`：负责单标的投影，包含个股日线 K 线（`stock`）、资金流向（`flow`）与财报三表（`financials`）。

---

## 六、协议契约与 Widget 建模（`contracts/`）

### 6.1 `MarketSlice` 与 `collectMarket()`（`market-schema.ts`）

`market-schema.ts` 维护领域内完整的 `MarketSlice` Zod Schema 与前端展示前的聚合函数 `collectMarket()`：
- 合并多工具产生的多个 `MarketSlice`（例如 `daily` + `stk_limit` + `stock_basic` 合并出完整的带名称榜单与涨跌分布；`income` + `balancesheet` + `cashflow` 合并出完整财报视图）；
- **交易日历连续性校验**：利用 `trade_cal` 返回的 `calendar` 核验指数序列是否存在交易日缺失，避免前端把不连续的数据错误连成连续折线。

### 6.2 Widget 类型与多实例 ID（`contracts/index.ts`）

`marketSliceToWidgets()` 将单个 `MarketSlice` 拆分为通用的 `MessageWidget[]`，涵盖 **12 种类型**（`MARKET_WIDGET_TYPES`）：

| 类型 | 用途 | 实例 ID 规则 | 兜底放置（`placement`） |
|---|---|---|---|
| `market.stock` | 个股日线 K 线 | `stock-<ts_code>` | `append`（priority: 40） |
| `market.flow` | 个股资金流 | `flow-<ts_code>` | `append`（priority: 10） |
| `market.financials` | 个股财报 | `financials-<ts_code>` | `append`（priority: 20） |
| `market.rankings` | 个股 TOP 榜单 | `rankings` | `append`（priority: 30） |
| `market.overview` | 市场指数概览 | `overview` | `append-if-empty`（50） |
| `market.breadth` | 涨跌分布 | `breadth` | `append-if-empty`（60） |
| `market.boards` | 板块分布 | `boards` | `append-if-empty`（70） |
| `market.industries` / `market.index` | 行业 / 单指数 | `industries` / 指数代码 | `none` |
| `market.names` / `market.turnover` / `market.calendar` | 辅助聚合数据（无独立图表） | 同类型固定 ID | `none` |

- **多股同轮对比**：个股类 Widget 使用 `stock-600519.SH`、`stock-300750.SZ` 等带标的代码的实例 ID，使同一轮回答可以并排插入多只股票的图表互不覆盖。
- **历史兼容桥接**：`legacyMarketSlicesToWidgets()` 负责将旧会话中的 `MarketSlice` 按需转换为当前 `MessageWidget[]`。

---

## 七、提示词控制与跨轮受控复用（`prompts/` & `extension.ts`）

### 7.1 `MarketRecap` 提示词与流式保护

- 当用户问题命中股票分析/复盘意图时，`MarketRecap.create()` 激活领域指导，约束模型遵守统计口径（如无前一日数据禁止断言“放量”、涨跌停必须引用核验字段等）。
- 每当工具批次生成新 Widget 时，动态刷新**当前可用图表目录**，告知模型可使用 `[[slot:<id>]]` 引用。
- 开启 `deferUnphasedTextDuringToolRounds: true`，避免模型在工具轮次流式吐出半截插槽标记时前端闪烁；在满足收口条件时通过 `getCompletionAdvice()` 建议 Runtime 进入最终回答阶段。

### 7.2 跨轮受控复用（`selectReusableWidgets` & `resolveReusableWidgets`）

为支持“上一轮查完行情，下一轮只做总结或补查名称并保留图表”的多轮体验，同时防止跨标、跨日期误贴图表，[extension.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/packages/market/src/extension.ts) 实施严格筛选：

1. **排除辅助类型**：跳过 `market.names`、`market.turnover`、`market.calendar`。
2. **个股类精确匹配**：必须同时满足 **股票代码匹配** + **图表类型意图匹配**（如用户明确“只要资金流”则拒绝复用日线图）+ **月份兼容**（如第 1 轮查 12 月 K 线、第 2 轮查 11 月资金流时不会把 12 月 K 线带入第 2 轮）。
3. **市场类按日期/追问语义匹配**：查询日期匹配或明确延续上一轮语义时才允许复用。
4. **强制 `placement: 'none'`**：所有复用候选 Widget 均被重写为 `fallback.placement = 'none'`，只有当模型在最终正文中显式输出 `[[slot:<id>]]` 时才会被 `resolveReusableWidgets()` 挂载到本轮回答。

### 7.3 工具策略

- `cache: 'inflight-only'`：行情工具不做跨会话持久化缓存，保证实时性。
- `traceContent: false`：关闭大体积行情报文的正文 Tracing 采集，降低可观测性存储压力。

---

## 八、测试覆盖

当前包内单元测试位于 `packages/market/test/`（并通过主仓库与 API/Web 联调验证）：
- [tushare-middleware.spec.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/packages/market/test/tushare-middleware.spec.ts)：覆盖参数映射、异常/超限兜底、交易日历连续性、多股对比实例 ID 与跨轮受控复用边界。
- [market-recap.spec.ts](file:///Users/sz-0203017616/code/other/hello-harness-agent/packages/market/test/market-recap.spec.ts)：覆盖行情提示词激活、金额换算、涨跌停核验、图表目录生成与提前收口判断。
