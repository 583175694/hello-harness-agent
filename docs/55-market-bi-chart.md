# 55. 股票行情 BI 图表（Market BI Chart）

> **定位**：在不新增后端 Tool 的前提下，复用已授权 Tushare MCP 工具，通过“后端旁路清洗投影 + 模型文本占位排版 + 前端纯 SVG 渲染与 Workbench 明细溯源”实现 A 股行情、资金流、财报、榜单及大盘复盘的图文混排。

## 1. 架构与核心链路

```text
已授权 Tushare MCP → TushareResultProcessor（按 Run、serverName 分开处理）
  └─> normalize → Dataset → MarketAnalytics
        ├─> projectModel → candidate.content → 现有上下文预算管理
        ├─> event.output → 首行预览、字段、行数、覆盖率及警告
        └─> projectChart → event.market → SSE 与持久化块
              ├─> MarketRecap → 图表目录、复盘提示和提前收口
              └─> 模型流式输出正文 + 占位符
                    └─> 前端 marketAnswerParts() 按行拆分文本与图表
                          └─> <MarketAnswer /> -> <MarketChart /> (纯 SVG)
                                └─> 点击交易日 -> Workbench <MarketPoint /> 溯源明细
```

- **核心模块**：
  - 协议与汇聚：`packages/agent-protocol/src/tools/market.ts`、`packages/agent-protocol/src/tools/external-tool.contracts.ts`
  - 流式解析：`packages/agent-conversation/src/market-answer.ts`、`conversation-blocks.ts`、`assistant-message-adapter.ts`
  - 后端运行期：`apps/api/src/agent-runtime/market-recap.ts`、`agent-runtime.service.ts`、`apps/api/src/mcp/mcp-connection.manager.ts`
  - 前端图表与联动：`apps/web/src/features/agent/components/market-chart.{tsx,css}`、`conversation.tsx`、`workbench-views.tsx`

## 2. 关键契约与能力

### 2.1 数据协议（`MarketSlice`）

扩展在 `externalToolResultSchema` 与 `assistantToolActivityBlockSchema` 上，每个工具执行只携带自身产出的轻量切片：

- `series`：仅三大指数（`000001.SH` / `399001.SZ` / `399006.SZ`）6–21 个交易日行情点。个股有独立的数据结构。
- `stock`：单只股票未复权日 K，最近 250 条，含开高低收、MA5、MA20、成交量（手）及成交额（亿元）。均线在裁剪前计算。
- `flow`：净流入与从返回首日开始的累计值，单位亿元，展示最近 250 条。
- `financials`：收入、归母净利润、资产负债率、经营现金流净额，每项最多 40 期。按合并报表、公告日和更新标记选版本。金额按上年同一报告期计算同比，基数非正或缺失时留空。
- `rankings` 和 `names`：榜单与模型复用同一份后端计算结果。按代码关联当轮小批量 `stock_basic` 的名称，缺失时显示代码。
- `calendar`：上交所交易日历（用于核验日期连续性）。
- `turnover`：沪深两市每日成交额（`SH_MARKET` + `SZ_MARKET`，单位亿元）。
- `breadth` 和 `fullBreadth` 分别表示沪深、沪深北 A 股。每套统计独立计算上涨、平盘、下跌、中位数和分布，`verified` 只在当日逐股匹配完成后提供收盘涨跌停家数。
- `industries`：申万一级行业样本等权涨跌幅。

前端通过协议层 `collectMarket()` 将同轮多个工具的 `MarketSlice` 大盘复盘以各指数末日中的最新日期为准，排除末日不同的指数后汇聚，没有指数时可用最近的涨跌分布日期，个股、资金流、财报和榜单独立汇聚，得出合法可渲染图表白名单 `charts`；区间收益统一由 `marketWindow()` 按 `N + 1` 个收盘价计算。

### 2.2 占位符协议（`[[chart:<id>]]`）

- 仅独立成行且命中当前 `charts` 白名单的标记会挂载图表，每张图最多渲染一次。
- **流式防闪烁**：末尾出现未闭合半截标记（如 `[[cha`）时暂缓输出，待换行或流结束再判定。
- **防误伤与降级**：自动跳过代码块与缩进代码；回答完成后按 `flow`、`financials`、`rankings`、`stock` 补齐漏插的卡片，仍无图时依次尝试指数、涨跌分布或板块图；复制文本或拼接下轮上下文时通过 `marketPlainText()` 降级为 `【图表标题】`。

### 2.3 前端 BI 图表与下钻

- **指数走势卡（`PriceCard` + `Plot`）**：纯 SVG，支持三大指数 Tab 切换、近 5 日 / 近 20 日切换、成交额柱状图开关、鼠标悬停与键盘方向键选日提示、`<dialog>` 放大查看（保留原卡片占位，支持点击遮罩关闭）。
- **涨跌分布（`Breadth`）**：展示样本总数及涨/平/跌家数与比例条。
- **行业强弱（`Industries`）**：展示申万一级行业样本等权涨跌幅，默认折叠展示领涨/领跌，支持展开全部。
- **Workbench 溯源（`MarketPoint`）**：点击走势图任意交易日或“查看行情明细”，携带 `{ code, date }` 聚焦右侧 Workbench 对应 MCP 工具结果页并高亮当日开/高/低/收/昨收/涨跌幅。

## 3. 关键工程取舍与边界约束

1. **工具分流**。运行时通过锁定的 MCP 快照确认服务身份和接口名。当前识别 `api.tushare.pro` 与 `t.xiaodefa.top`，接口清单见 [tushare-endpoints.ts](../apps/api/src/mcp/tushare-endpoints.ts)。已适配的表格接口均可进入模型投影，无需命中复盘关键词或挂载 `index_daily`。普通工具、未知接口及无法解析的结果沿用原链路。
2. **标准化与生命周期**。[dataset.ts](../apps/api/src/agent-runtime/market/dataset.ts) 支持对象数组和原生 `data.fields/items`，按列访问。当前处理上限为 300 万字符、2 万行、256 列，超限回退普通链路。成功投影后工具事件仅保存预览及诊断信息，不另建全量归档。已适配的接口只合并并发中的重复请求，完成后移除去重缓存引用。跨工具关联仅在本次 Run 内保存样本涨跌幅和成分关联列。模型消息仍可能含完整的小表，追问未保留的明细需要重新调用工具。
3. **模型分析**。[model.ts](../apps/api/src/agent-runtime/market/model.ts) 输出紧凑表格。[amounts.ts](../apps/api/src/agent-runtime/market/amounts.ts) 将日线成交额、资金流金额和三张财报白名单内的金额换算为亿元，字段带 `_yi` 后缀。每股价格、比率和未知字段保留原单位。明细超过 16000 字符时，时间序列与财报先保留核心列和问题相关列，仍超限时选取排名或样本，标记省略的行列数。单只股票的资金流先用全部有效记录计算累计净流入与区间值。日线可计算 5、20、60、120、250 个记录间隔的收盘价变化，未校验停牌、交易日历或复权。板块、涨跌分布及行业口径见 [analytics.ts](../apps/api/src/agent-runtime/market/analytics.ts)。行业缺失时模型可见匹配数与总样本数，完整覆盖才允许行业图。涨跌幅阈值 ±9.5% 不能作为真实涨跌停统计。
4. **图表边界**。[chart.ts](../apps/api/src/agent-runtime/market/chart.ts) 单独校验图表。[security-chart.ts](../apps/api/src/agent-runtime/market/security-chart.ts) 生成个股与财报切片，无需挂载指数接口。纯文字请求跳过图表。图表校验失败不会取消模型投影。提前结束工具循环仅用于数据齐备的简单复盘。

### 3.1 接口兼容和模型预算

- [tushare-endpoints.ts](../apps/api/src/mcp/tushare-endpoints.ts) 区分查询参数与返回字段。接口只声明 `symbol` 入参时映射 `ts_code`，而 `daily` 和 `index_member_all` 显式选列时使用 `ts_code`。返回缺码时向模型和 Workbench 报告缺失行数。科创板 `SH_STAR` 统一映射到已有的 `SH_KCB`。
- 模型和预览保留 `has_more`。任一关联表有后续页时，模型收到覆盖范围警告，前端跳过不完整的行业图。当前晓得法行业成分工具未提供 offset 入参，系统不自动补页。
- [上下文预算](../apps/api/src/context-engineering/context-engineering.service.ts) 依照实际 Token 计数给整批可结构化压缩的工具按需分配额度，混合批次沿用通用分配方式。超额的行情工具依次尝试精简列和统计摘要，始终输出完整 JSON。普通工具保留已有预览、归档及裁剪策略。

## 4. 测试入口

- 协议与流式解析：`packages/agent-conversation/test/market-answer.test.ts`
- 后端投影与收口：`apps/api/test/unit/agent-runtime/market-recap.spec.ts`、`apps/api/test/unit/agent-runtime/agent-runtime.service.spec.ts`
- 前端图表与交互：`apps/web/src/features/agent/components/market-chart.test.tsx`

### 4.1 2026-12-21 晓得法 MCP 回归

使用 19 次真实 MCP 返回，与改造前同参数响应逐字一致。将响应按 12 组调用计划回放至本分支运行时，检查 `deepseek-flash` 配额下最后一轮 `ModelAdapter.streamRound` 的工具消息。数据库、文件服务和模型回复使用替身。逐行校验保留列的值，未测试外部模型的最终回答。

| 场景 | 改造前 | 改造后 |
|---|---|---|
| 贵州茅台日线，2026-07-01 至 12-18 | 117 行 × 11 列 | 117 行 × 11 列 |
| 同区间资金流 | 52 行 × 20 列，缺累计值 | 117 行 × 4 列，净流入合计 2,821,711.27（原字段单位） |
| 利润表、资产负债表、现金流量表同轮，公告日 2022-01-01 至 2026-12-18 | 15、8、11 条完整记录，分别覆盖 12、7、8 期 | 26、25、29 条，分别保留 14、12、11 列，各覆盖 20 期，含更新版本 |
| 三表同轮 Token | 15,198 | 5,501 |
| 2026-12-18 复盘，七个工具调用同轮返回 | 三只指数各 30、29、29 条完整记录 | 各 37 条，合计 10,211 Token（含其他四次调用） |
| 科创板成交额 | 缺失 | 2,025 亿元，模型和图表均可见 |
| 申万行业成分 | 缺少分页标记 | 保留 `has_more=true`，匹配 1,800/5,218，只作局部分析 |

额外将个股、资金流、三张财报、三只指数、日历和市场成交共十次调用放在同一轮。投影共 23,579 Token，模型输入为 15,678 Token，在 16,000 的单轮工具预算内。该样本中上述日线、资金流与财报均保留全部行，部分列被省略。更长的查询仍可能需要按区间或指标分批获取。

### 4.2 单日榜单与金额回归

[rankings.ts](../apps/api/src/agent-runtime/market/rankings.ts) 在过滤股票范围后计算单日成交额、涨幅、跌幅榜，默认取前 10 名，最多 50 名。同值按股票代码排序。成交额先由千元转成整数分，合计和占比都在展示舍入前计算。分页、疑似截断、金额缺失或分母为零时不输出占比。重复代码或日期混杂时返回警告。

用五轮真实会话的工具记录回放到模型输入，缺失的全量日线和市场汇总按原参数从 MCP 补查。2026-12-18 的 `daily` 共 5,578 只，含北交所 360 只，成交额合计 13,563.78 亿元。OpenSandbox 内使用 Python Decimal 独立复算，结果一致。

| 前 10 名 | 合计（亿元） | 占同一批股票成交额 |
|---|---:|---:|
| 成交额 | 878.49 | 6.4767% |
| 涨幅 | 39.56 | 0.2916% |
| 跌幅 | 35.54 | 0.2620% |

同日 `daily_info` 沪深含 B 股的成交额为 13,481.71 亿元，用于市场成交图和板块占比。榜单使用自身样本计算分母。回放验证到模型输入，未请求外部模型生成回答。

### 4.3 五轮图表回放

复用会话保存的工具明细和第四轮的历史图表切片。第五轮按同参数补查的 5,578 行覆盖留存的全部 39 行，关联 30 个股票名称。通过实际 `MarketAnswer` 组件在 828 px 和 375 px 视口验证，未回写历史消息。

| 场景 | 展示结果 |
|---|---|
| 超颖电子 | 117 日 K 线，切换 20 日、60 日及全段，切换量、额 |
| 贵州茅台资金流 | 117 日净流入柱及累计曲线，末值 282.17 亿元，附同轮日 K |
| 贵州茅台财报 | 四项指标各 20 期，年度、前三季、半年、一季度分别比较 |
| 大盘复盘 | 保留原回答的指数、涨跌分布、板块、行业四个标记 |
| 个股榜单 | 切换成交额、涨幅、跌幅，显示同口径合计与占比 |

当前每类个股图按同轮最后一份有效结果展示。多标的对比仍待扩展。

### 4.4 德尔股份与全市场统计回放

- 单一明确起止日期的日线和资金流查询按用户日期裁剪模型明细和图表，额外历史日线可参与均线计算。德尔股份 2026-07-01 至 12-18 从 128 条取 117 条，首日 MA5 仍有值。多个区间或相对日期沿用工具返回范围。
- 同轮同一服务的 `daily` 与 `stk_limit` 可按任意顺序返回。以交易日和股票代码匹配，收盘价等于当日上限或下限才计入。缺价、缺码、分页或日期不一致时不提供未核验范围的家数。历史切片中的 ±9.5% 仍只表示涨跌幅阈值。
- 2026-12-21 补查 5,575 条行情及 5,660 条限价。沪深北上涨 4,714、平盘 84、下跌 777，收盘涨停 92、跌停 19。沪深上涨 4,389、平盘 81、下跌 745，收盘涨停 92、跌停 18。行业成分匹配仍使用沪深样本。
- 原资金流 Bash 工具调用经过 AgentRuntime、工具注册表、BashTool 和真实 OpenSandbox 容器，退出码 0。模型端回放既有调用，未请求外部模型重新生成回答。117 条净流入累计 -4.890586 亿元，净流入 43 天、净流出 74 天。

### 4.5 真实 Agent 端到端验收

在新会话中提交相同问题，使用 deepseek-flash 生成工具调用，经过 Tushare MCP、Agent 和 Web 展示。复查时同时对照工具结果、模型正文和浏览器中的图表。

- 德尔股份日线与资金流均展示 117 个交易日。另起会话要求模型调用 Bash，在 OpenSandbox 中用 Python Decimal 逐行累加净流入，结果与后端相差 0 亿元。检查脚本实际退出码及参与计算的日期数，避免只复述摘要。
- 财报按公告日期查询三张报表，共返回 88 行。按报告期合并并处理重复披露后检查 20 个报告期，最新一期为 2026 年三季报，利润和现金流按年初至报告期末累计展示。
- 切换沪深北、沪深和三张榜单，核对 4.4 的样本范围和涨跌停家数。成交额前十合计 695.84 亿元，5 涨 5 跌。涨幅前十中 9 只收盘涨停，国子软件未涨停。检查窄屏仍能读到收盘价、成交额和涨跌幅。
- 榜单名称和行业可通过 `stock_basic` 的 `ts_code` 参数一次传入逗号分隔的代码。调用次数和文字解读会随模型生成而变化，成交额排名只能说明交易活跃程度。

## 5. TODO

### P0 · 现有复盘补齐

1. 成交额柱目前允许缺失一天，后续支持更多缺失日并逐日标注。
2. 行业图折叠态标明领涨和领跌。

### P1 · 数据源解耦

- MCP 配置声明 `adapter`（如 `tushare`、`ifind`），不再绑死域名。
- 字段映射拆成 `MarketDataAdapter`，各数据源映射到同一 `MarketSlice`。
- 普通工具不得仅凭字段相似进入行情链路。

### P2 · 规范内扩展 Tushare 能力

专用组件继续保零幻觉和交互；长尾查询不锁死在三大指数日线。

- 扩展 ETF、行业指数、多标的对比和估值分位。
- **通用 BI Slot 兜底**：折线、柱状、堆叠、排行榜承接财报、宏观等长尾查询。
- **Slot 插槽**：协议改为 `slots`，占位符统一 `[[slot:<id>]]`；后端 `SlotProjector` 插件化，前端按 `type` 注册表渲染。见 `docs/agent-design-issues.md` `#15`。
