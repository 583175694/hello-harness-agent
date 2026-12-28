// Layout budgets are deliberately smaller than the canvas. Leave room for font substitution.
const sequences: Record<string, string> = {
  'quarterly-review': `十页经营复盘的推荐次序
1 cover，2 agenda（三个议题），3 three-col/lead（首个 columnTitles 是短数字，第二项解读），4 table（同口径前后比较），5 three-col/bars（同一单位，数字不带单位），6 section（number 用 01 或 02），7 table（分组定位），8 three-col/columns（并列三项），9 three-col/rows（两三项复核标准），10 conclusion（一个请求和执行安排）。
每页只做一件事。lead 左侧数字不超过6字符。三栏标签不超过9字，每栏正文≤40字。结尾 points 只放一个≤35字的决策问题，actions 两三项，每项≤26字。表格限5行5列，数字右对齐，单位放表头。注意区分金额和比率，只对分母和单位明确的指标计算，不用金额乘以分母未知的比率，不把同时出现的变动当成因果。`,
  'field-study': `十页研究建议的推荐次序
1 cover，2 three-col/figure（一个核心比例，分母写入 subtitle，右侧两条解释），3 three-col 配图说明观察范围，4 table（同口径比较），5 three-col/reverse 配图呈现场景，6 table（拆解关键证据），7 three-col（无图，逐行讨论替代解释），8 section（number 用短编号或周期），9 table（验证方案），10 conclusion 配图给出行动。
与主题相关的照片优先用于1、3、5、10页。figure 仅一个≤6字符的数字，最多两条说明。无图列表最多三项，每项标题≤9字、正文≤38字。表格≤5行5列，单格≤12字。rates 仅限四列、末列全是同分母百分比。区别抽样、均值和总体，不推断未记录的动机，观察数量不是可释放数量，验收指标标明是建议或待测，不得编造基线。conclusion 的 points 一项≤52字，actions 一项≤24字。`,
  'object-launch': `十页产品发布的推荐节奏
1 cover（极短产品名，subtitle 是品类，meta 标明概念），2 three-col/reverse 操作特写，3 three-col 材质细节，4 three-col/reverse 使用场景，5 section（number 只放一个带单位短规格，如 18 cm，title 写用途，subtitle 一句话），6、7 three-col 左右交替呈现两个不同细节，8 table/specs（仅两列，五行内，合并关联规格），9 three-col/scene（仅在上方留白暗图配 tone=dark 时使用白字，否则普通分栏），10 conclusion（夜景左侧暗留白，points 只写一句使用情境，无 actions）。
预留结束图，不要把它在中间用掉。不要描述画面背景、视觉重心或构图，用第二人称或动作写产品如何使用。讲给使用者听，写可以看到或操作的细节，避免重复参数、设计总结、三句话、待补信息、草案未提供、本页说明、对外发布前等编辑痕迹。未给出的参数直接省略。规格页 caption 标明拟定规格即可。`,
};

export function premiumGuidance(id: string): string | undefined {
  const recipe = sequences[id];
  if (!Object.hasOwn(sequences, id) || !recipe) return;
  return `## 结构化模板排版要求
以下针对 deckPlan，优先于自由 HTML 说明。不要生成 HTML。避免在 JSON 中重复长句，claim 可与短 title 相同，表格页要完整闭合 table、content 和 slide 三层对象。按用户指定页数增减，保持信息顺序，内容不足时合并，不能编造。禁止补写材料里没有的年份、机构、署名、测试结果、审批期限和承诺。未提供年份时只写季度。缺少的信息省略。每页 content.title 填简短自然的可见标题，claim 可写完整判断。标题不加冒号或多层解释。正文不写汇报提纲、提示词或素材制作过程。
${recipe}
版式写法 three-col/reverse 表示 layoutId="three-col"，content.variant="reverse"。带 image 的 three-col 页用 columns 数组放一句≤38字的正文，不设 columnTitles，标题≤9字。其余页标题≤18字。图片只能来自提供的素材或 image_search，按描述匹配，不重复。缺图则用无图文字版，绝不编地址。使用真实来源或简短的模拟口径，避免冗长页脚。section 的 number ≤7字符，无目录时从 01 起连续编号，用户指定编号或规格转场除外。平均数若取整要写约。导出后核对 report.checks 中的 section_sequence、rounded_mean 和 editorial_copy，按原材料判断，不能盲目改数。写好后检查每个数字、单位、表格列数和结尾字数。若工具返回逐页问题，保留合格页和数据，只修正所列页后重交完整计划。`;
}
