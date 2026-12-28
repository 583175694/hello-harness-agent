export type PptStyleId = 'freestyle' | 'field-study' | 'object-launch' | 'quarterly-review';

export type PptThemeCardItem = {
  id: PptStyleId;
  name: string;
  englishName: string;
  tag: string;
  description: string;
  previewUrl?: string;
};

export function pptSlideUrl(id: Exclude<PptStyleId, 'freestyle'>, page = 1) {
  return `/ppt-themes/slides/${id}/${page}.webp`;
}

export const PPT_THEME_CARDS: readonly PptThemeCardItem[] = [
  {
    id: 'freestyle',
    name: '自由风格',
    englishName: 'Freestyle',
    tag: '通用',
    description: '不限风格，自由排版',
  },
  {
    id: 'field-study',
    name: '松墨咨询研究',
    englishName: 'Field Study',
    tag: '调研',
    description: '咨询建议、行业研究与运营诊断',
    previewUrl: pptSlideUrl('field-study'),
  },
  {
    id: 'object-launch',
    name: '原物产品发布',
    englishName: 'Object Launch',
    tag: '发布',
    description: '产品演示、设计提案与新品发布',
    previewUrl: pptSlideUrl('object-launch'),
  },
  {
    id: 'quarterly-review',
    name: '蓝印经营季报',
    englishName: 'Quarterly Review',
    tag: '汇报',
    description: '经营复盘、财务分析与决策会议',
    previewUrl: pptSlideUrl('quarterly-review'),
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
