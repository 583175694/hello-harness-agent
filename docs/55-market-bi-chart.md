# 55. 股票行情 BI 图表（Market BI Chart）

> **定位**：在不新增后端 Tool 的前提下，复用已授权 Tushare MCP 工具，通过“后端旁路清洗投影 + 模型文本占位排版 + 前端纯 SVG 渲染与 Workbench 明细溯源”实现 A 股大盘复盘图文混排 BI 图表。

## 1. 架构与核心链路

```text
Tushare MCP (index_daily / trade_cal / daily_info / daily / index_member_all)
  └─> AgentRuntimeService -> MarketRecap.project()   [旁路清洗校验，不新增 Tool]
        ├─> 透传前端: tool.completed.market (MarketSlice) -> SSE & 持久化块
        ├─> 压缩喂模型: modelFacts (区间收益/成交额/涨跌分布/行业均值)
        └─> 动态下发目录: [[chart:overview | 000001.SH | breadth | industries]]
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

- `series`：三大指数（`000001.SH` / `399001.SZ` / `399006.SZ`）6–21 个交易日行情点。
- `calendar`：上交所交易日历（用于核验日期连续性）。
- `turnover`：沪深两市每日成交额（`SH_MARKET` + `SZ_MARKET`，单位亿元）。
- `breadth`：当日沪深 A 股上涨 / 平盘 / 下跌家数。
- `industries`：申万一级行业样本等权涨跌幅。

前端通过协议层 `collectMarket()` 将同轮多个工具的 `MarketSlice` 按最新共同收盘日对齐汇聚，得出合法可渲染图表白名单 `charts`；区间收益统一由 `marketWindow()` 按 `N + 1` 个收盘价计算。

### 2.2 占位符协议（`[[chart:<id>]]`）

- 仅独立成行且命中当前 `charts` 白名单的标记会挂载图表，每张图最多渲染一次。
- **流式防闪烁**：末尾出现未闭合半截标记（如 `[[cha`）时暂缓输出，待换行或流结束再判定。
- **防误伤与降级**：自动跳过代码块与缩进代码；回答结束漏插图且存在 `overview` 时文末兜底补图；复制文本或拼接下轮上下文时通过 `marketPlainText()` 降级为 `【图表标题】`。

### 2.3 前端 BI 图表与下钻

- **指数走势卡（`PriceCard` + `Plot`）**：纯 SVG，支持三大指数 Tab 切换、近 5 日 / 近 20 日切换、成交额柱状图开关、鼠标悬停与键盘方向键选日提示、`<dialog>` 放大查看（保留原卡片占位，支持点击遮罩关闭）。
- **涨跌分布（`Breadth`）**：展示样本总数及涨/平/跌家数与比例条。
- **行业强弱（`Industries`）**：展示申万一级行业样本等权涨跌幅，默认折叠展示领涨/领跌，支持展开全部。
- **Workbench 溯源（`MarketPoint`）**：点击走势图任意交易日或“查看行情明细”，携带 `{ code, date }` 聚焦右侧 Workbench 对应 MCP 工具结果页并高亮当日开/高/低/收/昨收/涨跌幅。

## 3. 关键工程取舍与边界约束

1. **旁路增强、零侵入降级**：仅当挂载 `https://api.tushare.pro` MCP 且问题涉及 A 股/指数且未要求纯文字时激活；解析异常直接忽略，绝不阻断 MCP 主流程。
2. **上下文压缩与提前收口**：常规复盘将数千行原始行情压缩为 `modelFacts` 回传模型，降低 Token 消耗并消除模型计算幻觉；纯复盘请求在数据齐备后通过 `canFinish()` 主动结束工具循环。
3. **当前边界**：`market` 字段与 `MarketRecap` 目前耦合在股票垂直场景，后续扩展其他内联可视化组件时应抽象为通用 Slot 插槽机制（见 `docs/agent-design-issues.md` `#15`）。

## 4. 测试入口

- 协议与流式解析：`packages/agent-conversation/test/market-answer.test.ts`
- 后端投影与收口：`apps/api/test/unit/agent-runtime/market-recap.spec.ts`、`apps/api/test/unit/agent-runtime/agent-runtime.service.spec.ts`
- 前端图表与交互：`apps/web/src/features/agent/components/market-chart.test.tsx`
