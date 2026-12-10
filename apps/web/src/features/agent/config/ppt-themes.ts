export type PptStyleId =
  | 'freestyle'
  | 'honey-orange-memo'
  | 'pine-green-strategy'
  | 'black-gold-ledger'
  | 'rice-paper-annual'
  | 'wine-red-data'
  | 'marine-blue-research'
  | 'ebony-ledger'
  | 'cobalt-brand'
  | 'teal-academic'
  | 'warm-clay-impact'
  | 'indigo-diligence'
  | 'moss-transform';

export type PptThemeCardItem = {
  id: PptStyleId;
  name: string;
  englishName: string;
  tag: string;
  description: string;
  previewUrl?: string;
};

export const PPT_THEME_CATEGORIES = [
  '全部',
  '汇报',
  '战略',
  '金融科技',
  '年报',
  '数据',
  '调研',
] as const;

export type PptThemeCategory = (typeof PPT_THEME_CATEGORIES)[number];

export const PPT_THEME_CARDS: readonly PptThemeCardItem[] = [
  {
    id: 'freestyle',
    name: '自由风格',
    englishName: 'Freestyle',
    tag: '通用',
    description: '不限风格，自由排版',
  },
  {
    id: 'honey-orange-memo',
    name: '琥珀橙备忘录',
    englishName: 'Honey Orange Memo',
    tag: '汇报',
    description: '暖白纸感 + 焦糖橙指标卡，适合管理层汇报与尽调',
    previewUrl: '/ppt-themes/honey-orange-memo.png',
  },
  {
    id: 'pine-green-strategy',
    name: '松绿战略',
    englishName: 'Pine Green Strategy',
    tag: '战略',
    description: '极简白底 + 横向里程碑节点，适合战略规划与路线图',
    previewUrl: '/ppt-themes/pine-green-strategy.png',
  },
  {
    id: 'black-gold-ledger',
    name: '黑金账本',
    englishName: 'Black Gold Ledger',
    tag: '金融科技',
    description: '深炭黑底 + 香槟金线条，适合金融监测与高管专报',
    previewUrl: '/ppt-themes/black-gold-ledger.png',
  },
  {
    id: 'rice-paper-annual',
    name: '宣纸年报',
    englishName: 'Rice Paper Annual',
    tag: '年报',
    description: '温润米纸 + 底部目录编号，适合年度总结与白皮书',
    previewUrl: '/ppt-themes/rice-paper-annual.png',
  },
  {
    id: 'wine-red-data',
    name: '酒红数据',
    englishName: 'Wine Red Data',
    tag: '数据',
    description: '冷米灰 + 酒红同心圆指标，适合季度数据与行业分析',
    previewUrl: '/ppt-themes/wine-red-data.png',
  },
  {
    id: 'marine-blue-research',
    name: '海蓝研究',
    englishName: 'Marine Blue Research',
    tag: '调研',
    description: '深海蓝 + 青色高亮撞色，适合市场调研与产品方案',
    previewUrl: '/ppt-themes/marine-blue-research.png',
  },
  {
    id: 'ebony-ledger',
    name: '黑曜账本',
    englishName: 'Ebony Ledger',
    tag: '战略',
    description: '深曜石碳黑底 + 冰蓝线条，适合年度战略与资本配置',
    previewUrl: '/ppt-themes/ebony-ledger.png',
  },
  {
    id: 'cobalt-brand',
    name: '深蓝锋芒',
    englishName: 'Cobalt Brand',
    tag: '金融科技',
    description: '深夜钴蓝底 + 电光青高亮，适合金融科技与 AI 平台发布',
    previewUrl: '/ppt-themes/cobalt-brand.png',
  },
  {
    id: 'teal-academic',
    name: '青黛学术',
    englishName: 'Teal Academic',
    tag: '调研',
    description: '清透青白底 + 深青黛主色，适合学术答辩与行业白皮书',
    previewUrl: '/ppt-themes/teal-academic.png',
  },
  {
    id: 'warm-clay-impact',
    name: '陶土年报',
    englishName: 'Warm Clay Impact',
    tag: '年报',
    description: '温润陶白底 + 赤陶橙与苔绿，适合年度影响力与 ESG 报告',
    previewUrl: '/ppt-themes/warm-clay-impact.png',
  },
  {
    id: 'indigo-diligence',
    name: '靛蓝尽调',
    englishName: 'Indigo Diligence',
    tag: '汇报',
    description: '冷白投行备忘录纸感 + 深靛蓝，适合并购尽调与投委汇报',
    previewUrl: '/ppt-themes/indigo-diligence.png',
  },
  {
    id: 'moss-transform',
    name: '苔绿转型',
    englishName: 'Moss Transformation',
    tag: '数据',
    description: '浅雾灰绿底 + 苔藓绿与大地金，适合经营数据与转型评估',
    previewUrl: '/ppt-themes/moss-transform.png',
  },
];

export function getPptThemeCard(styleId: PptStyleId): PptThemeCardItem {
  return PPT_THEME_CARDS.find((item) => item.id === styleId) ?? PPT_THEME_CARDS[0]!;
}

export function buildPptPrompt(topic: string, styleId: PptStyleId): string {
  const trimmed = topic.trim();
  if (!trimmed) return trimmed;
  if (/styleId\s*:/i.test(trimmed)) return trimmed;
  if (styleId === 'freestyle') {
    return `请制作一份演示文稿（PPT），使用自由风格（styleId: freestyle）。主题：${trimmed}`;
  }
  const theme = getPptThemeCard(styleId);
  return `请制作一份演示文稿（PPT），使用模板「${theme.name}」（styleId: ${theme.id}）。主题：${trimmed}`;
}
