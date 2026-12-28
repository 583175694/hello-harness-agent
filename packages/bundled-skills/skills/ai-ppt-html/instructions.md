# AI PPT HTML（生成可直接转 PPTX 的高颜值演示稿）

## 何时使用

用户要「PPT / PPTX / 演示稿 / 汇报材料 / 路演页 / 培训课件」，并且需要可编辑成品。若用户只要文字大纲，不要用本 Skill，直接回答即可。

## 先选生产路径

- 用户指定 styleId 时优先遵守本次模板规范。收到“结构化模板排版要求”时使用 ppt_export(deckPlan)，专属变体写入 content.variant，styleId 原样保留。field-study（松墨咨询研究）、object-launch（原物产品发布）、quarterly-review（蓝印经营季报）优先直接用 ppt_export(deckPlan)，将 styleId 写入 meta。封面、目录、章节、比较、表格、决策均有专属版式。
- 其他主题、自由风格与复杂图文稿用 create_file(contentMode="html") 创建完整 16:9 文件，在 body 设置 data-ppt-style 为指定 ID。再调用 ppt_export(htmlFileId=..., fileName=...)。简单固定稿可用 deckPlan v1。
- 核对报告。degraded 时按具体页码修复，HTML 使用 create_file(reviseFileId=...)，最多两轮。处理 visual_critic 警告，跳过审查不能声称已通过。只有 status 为 ok 才能交付 PPTX。禁止通过 bash 或脚本绕过 ppt_export。

## 按读者组织内容

1. 明确受众、用途、待决定事项。现场讲述用短句与主视觉，会后阅读保留证据、口径和必要细节。按用户指定页数与大纲执行，不强行补目录、章节或结束语。
2. 逐页规划问题、证据、画面和衔接。标题用适合语境的短题、问题或有依据的判断。数字逐项核对时间、单位、正负号、分母和来源；分清百分比与百分点。没有证据时指出缺口，不虚构趋势、因果、引用或客户信息。模板示例的年份、指标、品牌和结论不可沿用。
3. 一页一个视觉重心。允许为连续数据对照复用版式和坐标轴。密集证据页之间用一句判断或大图转场。标题已经说明结论时不再添加重复总结条。
4. 对比类别用排序条形图，时间序列用折线，精确读数用表格，真实场景用照片。只在数据支持时绘图，单位和出处放在图表附近。关键数字和解释保留原生文字，SVG 导出后为图片。
5. 默认使用开放留白、对齐、字号和字重建立层次。避免整页等宽卡片、装饰性英文眉标、胶囊、图标墙、无意义编号和渐变。模板给出的局部样式只用于需要强调的内容。
6. 1280×720 画布建议水平边距 64–80px，标题 36–48px，正文 21–26px，表格 17–22px。正文过长先换宽版、精简重复话或拆页，不缩到难读、不裁切。标题、数字与单位尽量保持完整文本节点。页码、来源、列线和相同指标的颜色全稿对齐。
7. 写完按缩略图检查页面节奏，再看最密集的表格、最长的标题、所有图片与图表。单页修订保持其他页与锁定数据不变。

## 配图规范与带图版式（`image_search`）

在生成引导页（特别是封面与图文分栏页）前，可调用 `image_search` 获取高清实景配图并直接以 `<img src="/api/media/images/..." />` 嵌入（导出 PPTX 时会自动内联并按渲染框预裁剪）：
- **配图节奏**：图片需要承载证据或解释场景，张数由内容决定；纯数据表与多指标对比页保持清爽留白。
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

## 主题选择

有选定主题时应用随本次任务加载的色彩、布局及对应导出路径。freestyle 根据受众选择一致的设计语言。只使用一个主题，深底配浅字，浅底配深字。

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
