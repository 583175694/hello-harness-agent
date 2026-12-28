# 九套专题演示模板

选择器和渲染器共用 packages/agent-protocol/src/presentation/collection.ts 中的模板 ID 与名称。packages/ai-ppt/src/data/collection.ts 注册色板与生成规则。模板沿用 deckPlan v1，模型把 ID 写入 meta.styleId，专属布局写入 content.variant。所有模板仍支持 cover、agenda、section、three-col、table、conclusion。three-col 在这些模板中表示内容页，columns 数组长度取决于具体变体。

| 模板 ID | 主要变体 | 内容约定 |
| --- | --- | --- |
| mono-brief | statement、compare | 结论配一句依据，或并排两种选项 |
| lesson-board | steps、statement | 操作写入 columnTitles，等式逐行写入 columns，答案单页 |
| project-week | progress | 1 至 5 个同名进度项，值为 0 到 100 的整数或百分数字符串 |
| spatial-folio | plate、reverse | 全幅图版或左图，caption 记录角度和图号 |
| user-notes | quote、compare | 引文须有授权，source 标明来源，无原话时用 statement |
| system-map | architecture、code | 2 至 4 个组件顺序相连，代码每行一个字符串，建议不超过 8 行 |
| investment-case | waterfall、matrix | 初值与带符号变动项同单位，期末自动计算。矩阵用 table，奇数行列数据区高亮正中值 |
| process-lanes | lanes、steps | 2 至 5 步，columnTitles 按顺序填写角色，重复角色归并，最多 4 条泳道 |
| brand-campaign | plate、reverse | 封面与结尾使用左暗右物的横照，避免文字压住主体 |

图文页只接受本地缓存图片字符串与描述。没有图片时用无图排版。瀑布图接受最多四位小数、九位整数，累计不得为负。图形条件不满足时使用文本布局。流程图表示依次交接，暂不自动布局分支和回路。瀑布与进度条由渲染时计算，导出后没有绑定 Excel 工作簿，手工修改数值需要同步更新图形或重新导出。

## 回归

各模板在 packages/ai-ppt/fixtures 下有同名文件夹，包含 6 页固定样稿及必要图片。每个示例使用虚构资料或教学场景，照片为生成的概念图。以下命令在仓库根目录运行，参考 docs/60-ai-ppt-v3-fidelity.md 配置 Chrome、字体和 LibreOffice。输出目录需要尚未存在。

```sh
pnpm --filter @harness/agent-protocol build
pnpm --filter @harness/ai-ppt build
pnpm --filter @harness/ai-ppt test
PPT_PRESERVE_FONTS=1 node scripts/ppt-fidelity.mjs packages/ai-ppt/fixtures/process-lanes/deck-plan.json artifacts/lanes-check
```

九份样稿合计 54 页，检查了溢出、中文覆盖、PPTX 文件完整性和 LibreOffice 回渲。模板库封面使用回渲第 1 页，内页预览使用第 2 至 5 页。保留字体模式不嵌入字体。尚未验证每套模板在实际生产模型自由选材、极长文本、Windows PowerPoint 和 WPS 下的效果。
