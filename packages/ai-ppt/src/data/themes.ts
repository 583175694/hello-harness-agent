import { premiumGuidance } from './premium-guidance.js';
import {
  FONT_FAMILY,
  pptThemePresetSchema,
  type PptThemeId,
  type PptThemePreset,
  type StyleSpec,
} from '../types.js';
import { defaultStyleSpec } from './load-data.js';

const EDITORIAL_GUIDE =
  '优先使用 ppt_export(deckPlan)，meta.styleId 原样传递。cover 可填 title、subtitle、meta、kicker；three-col 的 columns 填短段落，columnTitles 可填同长度的小标题。' +
  '给 cover、three-col 或 conclusion 的 content.image 传入 image_search 返回的 /api/media/images/ 本地图片地址，alt 填图片描述。只选与内容一致的图片，没有合适素材时省略 image，绝不编造。' +
  '图文页限一个短标题和一至两段正文，variant=reverse 图片居左。table 使用 table.headers、table.rows，variant=specs 为文字对照表。source 放资料出处。conclusion 填 points 和可选 actions。';

const RAW_THEMES: Record<PptThemeId, PptThemePreset> = {
  'field-study': {
    id: 'field-study',
    name: '松墨咨询研究',
    englishName: 'Field Study',
    tag: '调研',
    description: '用现场、样本和验证条件回答具体的经营问题。',
    recommendedFor: ['咨询建议', '行业研究', '运营诊断'],
    style: {
      id: 'field-study',
      fontFamily: FONT_FAMILY,
      coverVariant: 'research',
      colors: {
        primary: '#123E37',
        secondary: '#356B60',
        background: '#FAF8F0',
        surface: '#FFFFFF',
        border: '#B7C6BA',
        text: '#133D36',
        muted: '#546960',
        accent: '#A34425',
        tableHeader: '#E0E9DE',
        chartPalette: ['#123E37', '#A34425', '#789E8C', '#D5AB57'],
      },
      typography: {
        coverTitle: 60,
        slideTitle: 44,
        sectionNumber: 120,
        body: 24,
        caption: 17,
        table: 22,
      },
    },
    promptGuidance: {
      visualGrammar:
        EDITORIAL_GUIDE +
        '深松绿对开封面，标题不超过 8 个汉字一行。先回答委托问题，再呈现同口径数据、替代解释和试点条件。每个比较都给出分母与时间。three-col 在无图时可设置 variant=figure、figure 为短数字、subtitle 为口径，右边最多两段说明。数表建议 3 至 5 行。四列表格末列均为同口径百分比时可用 variant=rates 横条对比，不放合计行。不要把示意图当作实地证据。',
      coverSnippet:
        '<section class="slide" style="background:#123E37;color:#FAF8F0;padding:72px"><h1>研究问题</h1></section>',
      contentSnippet: '<h2 style="color:#133D36;font-size:44px">可验证的判断</h2>',
    },
  },
  'object-launch': {
    id: 'object-launch',
    name: '原物产品发布',
    englishName: 'Object Launch',
    tag: '发布',
    description: '整幅产品照片、材质特写和简洁的演示文案。',
    recommendedFor: ['新品发布', '产品演示', '设计提案'],
    style: {
      id: 'object-launch',
      fontFamily: FONT_FAMILY,
      coverVariant: 'editorial',
      colors: {
        primary: '#B33912',
        secondary: '#6B5041',
        background: '#F7F4EC',
        surface: '#FFFFFF',
        border: '#D6CAC0',
        text: '#241F19',
        muted: '#645749',
        accent: '#BD3813',
        tableHeader: '#EEE5D8',
        chartPalette: ['#B33912', '#241F19', '#C48053', '#726252'],
      },
      typography: {
        coverTitle: 82,
        slideTitle: 44,
        sectionNumber: 160,
        body: 24,
        caption: 17,
        table: 22,
      },
    },
    promptGuidance: {
      visualGrammar:
        EDITORIAL_GUIDE +
        '封面只写简短产品名与品类。全幅封面图要左浅右物，结束页左暗右物。普通图文页标题约 8 字，正文讲一个具体动作或细节。three-col 的 variant=scene 仅用于左上留白的浅色横图，tone=dark 则在上方居中留白的暗图上使用白字。section 的 number 可放一个关键规格、title 讲用途。用同一产品的实拍图，不用相似产品冒充。没有可靠产品图时用文字和规格，不能虚构定价、性能或上市时间。',
      coverSnippet:
        '<section class="slide" style="background:#201F1D;color:#FAF7F1;padding:72px"><h1>产品名</h1></section>',
      contentSnippet: '<h2 style="font-size:52px;color:#241F19">使用场景</h2>',
    },
  },
  'quarterly-review': {
    id: 'quarterly-review',
    name: '蓝印经营季报',
    englishName: 'Quarterly Review',
    tag: '汇报',
    description: '深墨蓝扉页与白底内页，适合经营复盘、财务分析与决策会议。',
    recommendedFor: ['季度经营分析', '管理层例会', '预算复盘'],
    style: {
      id: 'quarterly-review',
      fontFamily: FONT_FAMILY,
      coverVariant: 'ledger',
      colors: {
        primary: '#2857B5',
        secondary: '#163871',
        background: '#FFFFFF',
        text: '#102344',
        muted: '#566783',
        accent: '#4377DA',
        tableHeader: '#E8F0FE',
        border: '#CAD5E5',
        chartPalette: ['#2857B5', '#78A0E8', '#102344', '#B15C32', '#566783'],
      },
      typography: {
        coverTitle: 62,
        slideTitle: 40,
        sectionNumber: 218,
        body: 23,
        caption: 16,
        table: 21,
      },
    },
    promptGuidance: {
      visualGrammar:
        '优先使用 ppt_export(deckPlan)，meta.styleId 写 quarterly-review。可直接按专属模板排版，避免自行复刻封面。' +
        'cover 填 title、subtitle、meta，agenda 填 items，section 填 number、title、subtitle。' +
        'three-col 使用等长的 columnTitles 与 columns，最多三项。content.variant 可选 lead（首标题为短数字，右侧解释）、rows（逐行对照）、columns（三栏）。' +
        '比较同单位非负数字可用 three-col 配 content.variant=bars，columnTitles 填类别，columns 填纯数字字符串，caption 写单位。' +
        'table 填 table.headers、table.rows 和 caption，最多六行，首列标签、后列数字。conclusion 填 points、actions。' +
        '各页 content 可加 kicker、period 和 source。所有字段使用原始资料，标题控制在 22 汉字内。需要复杂图形时才改用 HTML。',
      coverSnippet:
        '<section class="slide" style="padding:72px;background:#102344;color:white"><h1 style="font-size:62px">报告标题</h1></section>',
      contentSnippet:
        '<div style="border-top:2px solid #2857B5;padding:22px 0;font-size:23px">核心证据</div>',
    },
  },
};

export const PPT_THEME_LIST = Object.values(RAW_THEMES).map((theme) =>
  pptThemePresetSchema.parse(theme),
);
export const PPT_THEMES = Object.fromEntries(
  PPT_THEME_LIST.map((theme) => [theme.id, theme]),
) as Record<PptThemeId, PptThemePreset>;

export function getPptTheme(styleId?: string): PptThemePreset | undefined {
  if (!styleId || !Object.hasOwn(PPT_THEMES, styleId)) return undefined;
  return (PPT_THEMES as Record<string, PptThemePreset | undefined>)[styleId];
}

export function resolveStyleSpec(styleId?: string): StyleSpec {
  if (
    !styleId ||
    styleId === 'default' ||
    styleId === 'freestyle' ||
    styleId === 'harness-default-zh'
  ) {
    return defaultStyleSpec;
  }
  return getPptTheme(styleId)?.style ?? defaultStyleSpec;
}

export function formatThemePromptGuidance(styleId?: string): string | undefined {
  const theme = getPptTheme(styleId);
  if (!theme) return undefined;
  const c = theme.style.colors;
  const recipe = premiumGuidance(theme.id);
  return [
    `## 本次选定的 PPT 视觉模板：${theme.name}（\`${theme.id}\` / ${theme.englishName}）`,
    `- **适用场景**：${theme.recommendedFor.join('、')}`,
    `- **Design Tokens**：`,
    `  - 背景 \`${c.background}\` / 卡片表面 \`${c.surface ?? c.background}\` / 边框 \`${c.border ?? c.tableHeader}\``,
    `  - 主色 \`${c.primary}\` / 辅色 \`${c.secondary}\` / 强调色 \`${c.accent}\``,
    `  - 正文 \`${c.text}\` / 次要文字 \`${c.muted}\` / 表头底色 \`${c.tableHeader}\``,
    `- **视觉语法**：${theme.promptGuidance.visualGrammar}`,
    ...(recipe
      ? [recipe]
      : [
          `- **封面参考骨架（需遵守 1280×720 与字体/CSS 硬契约）**：`,
          '```html',
          theme.promptGuidance.coverSnippet,
          '```',
          `- **局部样式参考（按需选用，不要铺满卡片）**：`,
          '```html',
          theme.promptGuidance.contentSnippet,
          '```',
        ]),
  ].join('\n');
}
