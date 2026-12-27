export type SkillCatalogItem = {
  name: string;
  description: string;
};

export type SkillCatalogStatus = 'idle' | 'loading' | 'ready' | 'error';

export function skillCatalogEmptyMessage(
  status: SkillCatalogStatus,
  query?: string,
): { title: string; detail?: string } {
  if (status === 'loading') {
    return { title: '正在加载技能…' };
  }
  if (status === 'error') {
    return {
      title: '无法加载技能目录',
      detail: '请确认已登录，或稍后再试。',
    };
  }
  const trimmed = query?.trim() ?? '';
  if (trimmed) {
    return { title: '没有匹配的技能', detail: '试试其他关键词' };
  }
  return { title: '暂无技能' };
}
