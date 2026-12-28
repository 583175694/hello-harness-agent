# AI PPT 设计与还原度验收

## 使用入口

在 Web 的 PPT 模板库选择「蓝印经营季报」。悬停、键盘聚焦或选中可看真实内页。模型接收所选主题的设计约束。蓝印经营季报优先走 deckPlan，其他 12 套沿用原有主题并按选择注入样式说明。自由风格不加载具体模板。模型仍可按复杂内容选择 HTML。

[经营稿示例](../../packages/ai-ppt/fixtures/quarterly-review/deck-plan.json)含模拟数据。使用 quarterly-review 时，three-col 的 content.variant 可用 columns、lead、rows 和 bars。bars 接收同一单位的非负数字或百分数字符串，依照最大值绘制等比例条形。标签和条形是分开的文字与形状，不支持像 Office 图表那样编辑工作簿自动重绘。其他页面沿用原有六类字段。可选 source、kicker、period 分别控制页脚来源、页眉与报告时间。标题过长、超出容量时应按预检反馈改版或拆页。

## 导出检查范围

- 线上导出保留 deck.html，DOM 改写只作用于 conversion.html，重试从原稿重新复制。展开图表时在 HTML 的 data-ppt-series 保存已校验的图表规格。错误图表或图解不放行，未知装饰图标只产生警告。
- 每页额外检查数字、正负号、百分比与中文字符数量。page_content 警告提供页码和部分待核对内容。数字可能因跨文本框拆分或局部转图触发提示。此检查不能证明同页内数字放置正确，也不核实事实来源。SVG 文字不计入原生文字覆盖率。
- 可选的模型审查未执行时会在有审查回调且返回跳过或报错时记录 visual_critic_skipped。源 HTML 通过检查不能证明最终 PPTX 视觉一致。
- 离线对比工具用独立 LibreOffice 配置目录生成 PDF，再由 Poppler 渲染为图片。避免将这个较慢的检查加入线上导出请求。PPT_PRESERVE_FONTS=1 保留原本要映射为微软雅黑的 Noto 字体，只适用于接收方也安装了相应字体的场景。该开关不嵌入字体。

## 复现

从仓库根目录运行。使用 Node 22、已安装的工作区依赖、Chrome、带中文字体的 LibreOffice、Poppler 的 pdftoppm、pdftotext、pdffonts，以及安装 Pillow、NumPy 的 Python 3。只处理可信、自包含的本地 1280×720 样稿。每次指定一个尚不存在的输出目录。不同环境应记录相同版本、字重和字体配置。

```sh
pnpm --filter @harness/agent-protocol build
pnpm --filter @harness/ai-ppt build
# macOS 示例。按本机路径调整。可用 PYTHON 指向已安装依赖的解释器。
export CHROME_PATH="/Applications/Google Chrome.app/Contents/MacOS/Google Chrome"
export PPT_QA_FONTS="$HOME/Library/Fonts/NotoSansCJK-Regular.ttc:$HOME/Library/Fonts/NotoSansCJK-Bold.ttc"
# 测试旧版样稿并检查文件结构
pnpm --filter @harness/api exec tsx ../../scripts/ai-ppt-e2e.mts
# 30 页自由 HTML 压力样本
node scripts/ppt-pressure.mjs > qa/pressure.html
node scripts/ppt-fidelity.mjs qa/pressure.html qa/pressure-run
# 新模板，演示接收端已安装相同字体的情况
PPT_PRESERVE_FONTS=1 node scripts/ppt-fidelity.mjs packages/ai-ppt/fixtures/quarterly-review/deck-plan.json qa/quarterly-run
```

先查看输出目录的 index.html，点击图片看原图。A 是用户预览，B 是导出前字体与资源处理结果，C 是转换副本，D 是交付文件经 LibreOffice 渲染的画面。fidelity.json 给出各阶段平均绝对像素误差、文字区域误差、变化像素占比、缺失标记与疑似缺字区域。低墨量检查定位文字区域中显著变淡或消失的部分，也会对位置变化报警。它不是 OCR。渲染器失败、文件打不开、页数或尺寸不一致会终止脚本，内容和视觉告警需要人工复核。保留原始文件后可只重跑 Python 比对步骤。

## 首轮记录

使用 Chrome 159、LibreOfficeDev 26.8 alpha 和相同的 Noto CJK 常规、粗体文件。在同一台机器分别执行排版补丁前与补丁后的自由 HTML 导出。使用默认字体映射。6 类场景各测 18、21、24、27、30 px，合计 30 页。数字为越低越好的误差，不能换算成还原率。

| 指标 | 排版修复前 | 排版修复后 |
|---|---:|---:|
| A 到 D 全页 MAE，0–255 | 2.459 | 2.220 |
| 文字区域 MAE，各页等权 | 37.086 | 34.480 |
| 疑似低墨量页数 | 3 | 0 |
| 第 26 页中文换行 MAE | 4.134 | 2.492 |
| 第 30 页大小字号混排 MAE | 3.794 | 3.014 |

首轮未给渲染器加载中文字体时，旧稿的 PDF 文本提取仍然完整，实际图片存在缺字。低墨量检测标记了全部 10 页。说明文件内容、视觉输出和接收端字体应分别检查。

新经营稿 10 页、两张原生表格，结构检查中文覆盖率 100%，预检溢出数 0。该稿使用保留字体模式，不能和不同内容的压力样本比较 MAE。尚未做真实 PowerPoint、WPS 验证、线上模型同题生成或多人设计盲评。

## 咨询研究与产品发布样稿

沿用上面的环境，在仓库根目录运行。每份计划的同级 images 目录模拟线上图片缓存。样稿使用虚构案例和生成图片，线上渲染只取计划指定的缓存图片。没有匹配素材时省略 image。指定图片缺失会返回 missing_media_image，避免交付缺图文件。

```sh
PPT_PRESERVE_FONTS=1 node scripts/ppt-fidelity.mjs packages/ai-ppt/fixtures/field-study/deck-plan.json artifacts/ppt-v3/study-check
PPT_PRESERVE_FONTS=1 node scripts/ppt-fidelity.mjs packages/ai-ppt/fixtures/object-launch/deck-plan.json artifacts/ppt-v3/launch-check
```

| 模板 | 页数 | 原生表格 | 溢出 | A 到 D 全页 MAE | 文字告警页 |
|---|---:|---:|---:|---:|---:|
| 松墨咨询研究 | 10 | 3 | 0 | 3.641 | 0 |
| 原物产品发布 | 10 | 1 | 0 | 2.231 | 0 |

咨询稿第 4 页用同一份表格数据生成右侧比例条，最大值占满基准宽度。百分比缺失、越界或列数不符时仅保留原表。导出后横条与表格独立，手改数值需同步调整横条。发布稿封面使用左侧浅色留白图，收尾使用左侧暗色留白图。替换图片时需检查标题对比度和裁切。这两份固定计划验证版式与导出，未评估模型自动选图效果。
