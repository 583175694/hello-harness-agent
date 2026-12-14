# AI PPT HTML（生成可直接转 PPTX 的高颜值演示稿）

## 何时使用

用户要「PPT / PPTX / 演示稿 / 汇报材料 / 路演页 / 培训课件」，并且需要可编辑成品。若用户只要文字大纲，不要用本 Skill，直接回答即可。

## 默认主路径：Guided Freestyle HTML + 视觉自检闭环

1. **高质量默认路径（推荐）**：
   - 先做事实收集与 **Storyboard 视觉剧本规划**（见下文），再调用 `create_file`（`contentMode: "html"`，文件名以 `.html` 结尾）生成完整 16:9 HTML；在 `<body>` 标注 `data-ppt-style="<styleId>"` 让图表与微组件自动匹配所选模板配色。
   - 调用 `ppt_export(htmlFileId=..., fileName=...)` 转换为 PPTX。`ppt_export` 会自动执行 DOM 几何审计（溢出/越界/重叠）与视觉复核；若返回 `status: "degraded"` 且指出具体页码缺陷（如 `visual_layout_defect`），请用 `create_file(reviseFileId=...)` **原地修版**（最多 2 轮），再重新 `ppt_export`。
2. **极速兜底路径（仅用于极简 6 版式标准稿）**：也可直接调用 `ppt_export` 传 `deckPlan`（`version: 1`、`meta`、`slides[]`）。

不要伪造 PPTX，也**严禁使用 `bash` 运行 `python-pptx` / `pptxgenjs` 等脚本生成 PPTX**：只有 `ppt_export` 返回 `status: "ok"` 才能对用户说“已生成 PPTX”。

## Storyboard 视觉剧本与反重复纪律（写 HTML 前必做）

动笔写 HTML 前，先在思考中规划每一页的 **「结论型标题 + 视觉原型 + 数据/图表 + 字数预算」**：
- **一页一结论**：标题写观点（如“Agent 交付周期缩短 38%，成为增长主引擎”），不写“市场分析”这类空泛分类名。
- **反重复纪律**：**相邻两页禁止复用同一种视觉原型**；一份 8–12 页的汇报至少覆盖 **5 种不同视觉原型**。
- **数据优先可视化**：有数值对比、趋势、结构占比、转化漏斗、项目排期时，**优先使用 `data-chart` / KPI 指标卡 / 表格微可视化**，不要用纯文字段落硬凑。
- **每页叙事完整**：
  - **Takeaway 核心结论条**：数据/分析页在页眉下方或内容区底部放一条醒目色带，一句话点明 So What。
  - **Source Footer 来源脚注**：数据与图表页统一在页脚上方标注数据来源与统计口径。

## 12 种高表现力视觉原型

1. **Cover（封面）**：遵循选定模板专属封面构图（眉标 + 主副标题 + 指标锚点/年份）。
2. **Agenda / TOC（议程目录）**：`div` 行排版（`01` 编号 + 标题 + 细底线），**严禁**用 `<ul>/<ol>`。
3. **Section Divider（章节过渡）**：大号章节编号 + 章节主副标题，居中留白。
4. **KPI Grid（大数指标墙）**：3–4 张大号 KPI 卡，配 `data-icon` 图标 + `data-delta` 涨跌胶囊 + 一句话解读。
5. **Chart + Insights（左图右洞察）**：左侧 `data-chart` / `data-diagram`，右侧 2–3 条结构化要点与 Takeaway。
6. **Horizontal Timeline / Roadmap（横向路线图）**：3–5 个阶段节点，或直接用 `gantt` 甘特图。
7. **Two-Column Comparison（双栏对比）**：现状 vs 目标、方案 A vs 方案 B，带对比色表头。
8. **Process / Funnel（流程与漏斗）**：4–5 步横向箭头流，或使用 `funnel` 转化漏斗图。
9. **2×2 Matrix / Quadrant（四象限矩阵）**：SWOT、优先级或竞争格局 2×2 网格。
10. **Bento Grid（非对称网格）**：1 大卡 + 2–3 小卡组合，突出重点信息。
11. **Native Data Table（投行级对比表）**：原生 `<table>`，配合 `data-delta`、`data-status`（竞品支持度）、`data-bar`（进度条）。
12. **Quote / Action Closing（金句与行动页）**：核心判断收束 + 负责人/时间节点明确的下一步行动。

## 配图规范与带图版式（`image_search`）

在生成引导页（特别是封面与图文分栏页）前，可调用 `image_search` 获取高清实景配图并直接以 `<img src="/api/media/images/..." />` 嵌入（导出 PPTX 时会自动内联并按渲染框预裁剪）：
- **配图节奏**：8–12 页汇报建议配 **2–4 张图**（封面 1 张 + 可选 1 个章节过渡页 + 1–2 个图文分栏内容页）；纯数据表与多指标对比页保持清爽留白。
- **关键词与方向**：商务、科技与抽象氛围封面优先用简洁英文视觉词（命中免版权 Pexels/Pixabay）；国内地标、城市、美食或本土实景可用中文词（命中 Bocha）。全屏横幅传 `orientation: "landscape"`，半屏竖栏传 `orientation: "portrait"`。
- **严禁事项**：严禁编造图片 URL；严禁使用 CSS `background-image`、`filter`、`backdrop-filter` 或 `clip-path`。

推荐 3 种安全带图结构：
1. **左文右图封面（`cover-split`，最稳推荐）**：左侧 55% 留白排眉标与主副标题，右侧 45% 放满高 `<img>`（`style="width:100%;height:100%;object-fit:cover;display:block;"`）。
2. **全屏大图 + 渐变遮罩封面（`cover-fullbleed`）**：底层 `<img data-ppt-bg="true" style="position:absolute;inset:0;width:100%;height:100%;object-fit:cover;z-index:0;" />` + 中层 `<div data-ppt-bg="true" style="position:absolute;inset:0;background:linear-gradient(90deg,rgba(15,23,42,0.88) 0%,rgba(15,23,42,0.58) 55%,rgba(15,23,42,0.22) 100%);z-index:1;"></div>` + 顶层文字容器 `style="position:relative;z-index:2;"`。
3. **图文分栏内容页（`split-image`）**：固定像素宽高容器内放 `<img style="width:100%;height:100%;object-fit:cover;border-radius:8px;display:block;" />`，另一侧放核心观点与数据卡。

## 声明式可视化组件（服务端自动编译为主题配色高清 SVG）

保存 HTML（`create_file`）和导出 PPTX 时会自动展开以下声明式标签，**无需手写复杂 SVG 坐标**：

### 1. 9 类自适应 SVG 图表（`<div class="ppt-chart" data-chart='...'></div>`）
在 `<body>` 上设置 `data-ppt-style="<styleId>"` 后，图表会自动使用该模板的 `chartPalette` 与深浅文字对比度。支持 `type`：
- `bar`（单/分组柱状图）、`horizontal-bar`（横向排名条）、`stacked-bar`（堆叠柱状图）
- `line`（单/多系列折线趋势图）、`donut`（环形占比图，支持 `centerLabel`）
- `waterfall`（瀑布/桥图：首项为基准、末项为总计、中间为正负增减）
- `gantt`（甘特图：用 `labels` 放时间刻度、`tasks: [{ label, start, end, milestone? }]`）
- `funnel`（转化漏斗）、`radar`（多维雷达图）

示例：
```html
<div class="ppt-chart" data-chart='{"type":"bar","title":"季度营收增长（亿元）","unit":"亿","labels":["Q1","Q2","Q3","Q4"],"series":[{"name":"实际","values":[12.4,15.8,19.2,24.6]}]}'></div>
```

### 2. 2 类结构化图示（`<div class="ppt-diagram" data-diagram='...'></div>`）
- **分层架构图 `architecture`**：`{"type":"architecture","title":"平台架构","layers":[{"label":"应用层","items":["智能问答","PPT生成","数据分析"],"accent":true},{"label":"底座层","items":["模型网关","沙箱执行","对象存储"]}]}`
- **商业飞轮图 `flywheel`**：`{"type":"flywheel","title":"增长飞轮","centerTitle":"生态闭环","nodes":[{"title":"优质内容","subtitle":"提升留存"},{"title":"用户增长","subtitle":"扩大规模"},{"title":"数据反哺","subtitle":"优化体验"}]}`

### 3. 24 个商业矢量图标（`<span class="ppt-icon" data-icon="..." data-size="20"></span>`）
可选名称：`trend-up`、`trend-down`、`target`、`users`、`shield`、`rocket`、`clock`、`chart`、`layers`、`check`、`alert`、`globe`、`cpu`、`coins`、`building`、`lightbulb`、`award`、`arrow-right`、`spark`、`database`、`compass`、`briefcase`、`calendar`、`zap`。

### 4. 表格微可视化（直接写在 `<td>` 内）
- 涨跌胶囊：`<span data-delta="+18.4%"></span>` 或 `<span data-delta="-3.2%"></span>`
- 竞品支持度：`<span data-status="full"></span>`（✓）、`<span data-status="partial"></span>`（◐）、`<span data-status="none"></span>`（✕）
- 迷你进度条：`<div data-bar="76" data-bar-label="76%"></div>`

## 内置视觉模板（styleId）

当用户指定模板（如 `styleId: black-gold-ledger`）时：
- **Guided Freestyle 路径**：在 `<body>` 写 `data-ppt-style="<styleId>"`，并严格遵循该模板的 Design Tokens、深浅对比度与视觉语法。
- **`deckPlan` 路径**：将 `deckPlan.meta.styleId` 原样传为对应 `styleId`。

可用 `styleId`：
1. `freestyle`（默认）：不锁定模板，按主题自由发挥。
2. `honey-orange-memo`（琥珀橙备忘录 · 汇报/尽调）：bg `#FAF7F2` / surface `#FFFFFF` / border `#E8DFD3` / primary `#C85A17` / secondary `#8C3B0C` / accent `#D97706` / text `#1F2328` / muted `#6B6258` / tableHeader `#F4E9DC`。顶部细眉标 + 右侧 KPI 指标卡。
3. `pine-green-strategy`（松绿战略 · 战略/路线图）：bg `#FFFFFF` / surface `#F2F6F4` / border `#D4E2DC` / primary `#14533C` / secondary `#1F7A58` / accent `#D97706` / text `#14221C` / muted `#5A6E65` / tableHeader `#E3EFEA`。横向节点线 + 底部深绿收口条。
4. `black-gold-ledger`（黑金账本 · 金融/科技深色）：bg `#111317` / surface `#1B1F26` / border `#2E3440` / primary `#D4AF37` / secondary `#E8C96D` / accent `#F59E0B` / text `#F3F4F6` / muted `#9CA3AF` / tableHeader `#252A34`。深炭黑底 + 香槟金细线 + 高对比浅灰白正文（禁止光晕/径向渐变）。
5. `rice-paper-annual`（宣纸年报 · 年报/白皮书）：bg `#F5F2EB` / surface `#FDFBF7` / border `#DDD6C7` / primary `#1C1917` / secondary `#44403C` / accent `#B45309` / text `#1C1917` / muted `#6E665C` / tableHeader `#EAE4D7`。双线眉标 + 底部 `01–04` 编号栏。
6. `wine-red-data`（酒红数据 · 季度数据/行业分析）：bg `#F4F3EF` / surface `#FFFFFF` / border `#DEDBD2` / primary `#8B1E3F` / secondary `#A83254` / accent `#C2410C` / text `#1F2429` / muted `#636970` / tableHeader `#F3E4E8`。左侧极简几何线 + 右侧大号季度指标块。
7. `marine-blue-research`（海蓝研究 · 调研/方案）：bg `#FFFFFF` / surface `#F3F8FC` / border `#CFE0EE` / primary `#0F4C81` / secondary `#0EA5A4` / accent `#0284C7` / text `#102438` / muted `#586C80` / tableHeader `#E3EFF9`。深海蓝 + 青色高亮块 + 高可读性原生表格。

## 硬契约（违反会导致导出失败或被降级）

### 画布与结构
- 一页一个根节点：`<section class="slide">`，子元素**不要**再带 `slide` class。
- `.slide` 必须显式声明 `width: 1280px; height: 720px; overflow: hidden; position: relative;`。
- 禁止 `position: fixed`，禁止 `vw` / `vh` 等视口单位。

### 字体
- `font-family` 第一条用 `"Noto Sans CJK SC", "Noto Sans SC", "Microsoft YaHei", sans-serif`。
- 禁止 `-apple-system`、`system-ui`、`BlinkMacSystemFont`、`PingFang SC`。
- 字号：封面主标题 44–60px，页面标题 26–36px，小节标题 18–22px，正文 14–17px，表格 12–14px，脚注 ≥ 11px。行高 1.4–1.65，文本容器留 10% 余量。

### 表格与列表
- 表格必须用原生 `<table>` / `<thead>` / `<tbody>` / `<tr>` / `<th>` / `<td>`，表头纯色背景。
- **禁止用 `<ul>` / `<ol>` / `<li>` 排版**议程、目录、步骤、时间轴（用 `<div>` 行替代）。

### 特效与讲稿
- 禁止 `clip-path`、`mask`、`filter`、`backdrop-filter`、`mix-blend-mode`、`radial-gradient` / `conic-gradient`。
- 数字与单位在同一文本节点（`<span>816 万</span>`）。
- 讲稿/口播备注禁止放在 `.slide` 外（如 `<div class="notes">`），需用 `create_file` 单独交付 `.txt` / `.md`。
