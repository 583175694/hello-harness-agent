import type { SourceView } from './types';

export type MessageSourceItem = {
  id: string;
  title: string;
  url: string;
  domain: string;
  kind: 'clue' | 'fetched';
  used?: boolean;
  excerpt?: string;
};

const TRAILING_SOURCE_SECTION_RE =
  /(?:\r?\n){2,}###\s+(?:搜索来源|搜索线索)[ \t]*\r?\n+((?:[ \t]*-[ \t]+\[(?:\\.|[^\]\\])+\]\(https?:\/\/[^\s)]+\)[ \t]*(?:\r?\n|$))+)\s*$/;

const SOURCE_BULLET_RE =
  /^[ \t]*-[ \t]+\[((?:\\.|[^\]\\])+)\]\((https?:\/\/[^\s)]+)\)[ \t]*$/;

function deriveDomain(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./i, '');
  } catch {
    return '';
  }
}

function unescapeMarkdownTitle(raw: string): string {
  return raw.replaceAll('\\[', '[').replaceAll('\\]', ']').trim();
}

function canonicalSourceUrl(url: string): string {
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase().replace(/^www\./, '');
    const port =
      (parsed.protocol === 'http:' && parsed.port === '80') ||
      (parsed.protocol === 'https:' && parsed.port === '443')
        ? ''
        : parsed.port
          ? `:${parsed.port}`
          : '';
    const pathname = parsed.pathname.replace(/\/+$/, '') || '/';
    return `${host}${port}${pathname}${parsed.search}`;
  } catch {
    return url.trim().toLowerCase();
  }
}

function normalizeTitleKey(title: string, domain: string): string {
  return `${domain.toLowerCase().replace(/^www\./, '')}::${title.trim().replace(/\s+/g, ' ').toLowerCase()}`;
}

function sourceRank(source: MessageSourceItem): number {
  if (source.kind === 'fetched' && source.used) return 0;
  if (source.kind === 'fetched') return 1;
  if (source.used) return 2;
  return 3;
}

function preferSource(existing: MessageSourceItem, candidate: MessageSourceItem): MessageSourceItem {
  const existingKindScore = existing.kind === 'fetched' ? 1 : 0;
  const candidateKindScore = candidate.kind === 'fetched' ? 1 : 0;
  const existingUsedScore = existing.used ? 1 : 0;
  const candidateUsedScore = candidate.used ? 1 : 0;
  const existingExcerptScore = existing.excerpt?.trim() ? 1 : 0;
  const candidateExcerptScore = candidate.excerpt?.trim() ? 1 : 0;

  if (candidateKindScore !== existingKindScore) {
    return candidateKindScore > existingKindScore
      ? { ...candidate, used: Boolean(existing.used || candidate.used) }
      : { ...existing, used: Boolean(existing.used || candidate.used) };
  }
  if (candidateUsedScore !== existingUsedScore) {
    return candidateUsedScore > existingUsedScore
      ? {
          ...candidate,
          excerpt: candidate.excerpt?.trim() ? candidate.excerpt : existing.excerpt,
        }
      : {
          ...existing,
          excerpt: existing.excerpt?.trim() ? existing.excerpt : candidate.excerpt,
        };
  }
  if (candidateExcerptScore > existingExcerptScore) {
    return candidate;
  }
  return existing;
}

/**
 * 从历史 assistant 正文末尾剥离服务端自动追加的 `### 搜索来源` / `### 搜索线索` 纯链接列表。
 * 仅在文末严格匹配“标题 + 全为链接项”时触发，避免误伤正文中正常的章节。
 */
export function extractTrailingAutoSourceSection(markdown: string): {
  content: string;
  extractedSources: MessageSourceItem[];
} {
  if (!markdown || (!markdown.includes('### 搜索来源') && !markdown.includes('### 搜索线索'))) {
    return { content: markdown, extractedSources: [] };
  }
  const match = TRAILING_SOURCE_SECTION_RE.exec(markdown);
  if (!match) {
    return { content: markdown, extractedSources: [] };
  }
  const headingIsFetched = /###\s+搜索来源/.test(match[0]);
  const bulletLines = match[1]!
    .split(/\r?\n/)
    .map((line) => line.trim())
    .filter(Boolean);
  const extractedSources: MessageSourceItem[] = [];
  for (let i = 0; i < bulletLines.length; i += 1) {
    const bulletMatch = SOURCE_BULLET_RE.exec(bulletLines[i]!);
    if (!bulletMatch) {
      return { content: markdown, extractedSources: [] };
    }
    const title = unescapeMarkdownTitle(bulletMatch[1]!);
    const url = bulletMatch[2]!.trim();
    const domain = deriveDomain(url);
    if (!title || !domain) continue;
    extractedSources.push({
      id: `E${i + 1}`,
      title,
      url,
      domain,
      kind: headingIsFetched ? 'fetched' : 'clue',
      used: false,
    });
  }
  if (!extractedSources.length) {
    return { content: markdown, extractedSources: [] };
  }
  return {
    content: markdown.slice(0, match.index).trimEnd(),
    extractedSources,
  };
}

/**
 * 合并工作台来源与历史正文提取的来源，按规范化 URL 与 (标题, 域名) 去重并稳定排序。
 */
export function resolveMessageSources(
  workbenchSources?: SourceView[],
  fallbackSources?: MessageSourceItem[],
): MessageSourceItem[] {
  const candidates: MessageSourceItem[] = [];
  if (workbenchSources?.length) {
    for (const source of workbenchSources) {
      const domain = source.domain?.trim() || deriveDomain(source.url);
      if (!source.title?.trim() || !source.url?.trim() || !domain) continue;
      candidates.push({
        id: source.id,
        title: source.title.trim(),
        url: source.url.trim(),
        domain,
        kind: source.kind === 'fetched' ? 'fetched' : 'clue',
        used: Boolean(source.used),
        ...(source.excerpt?.trim() ? { excerpt: source.excerpt.trim() } : {}),
      });
    }
  }
  if (fallbackSources?.length) {
    for (const source of fallbackSources) {
      const domain = source.domain?.trim() || deriveDomain(source.url);
      if (!source.title?.trim() || !source.url?.trim() || !domain) continue;
      candidates.push({
        ...source,
        title: source.title.trim(),
        url: source.url.trim(),
        domain,
      });
    }
  }
  if (!candidates.length) return [];

  const deduped: MessageSourceItem[] = [];
  const urlIndex = new Map<string, number>();
  const titleIndex = new Map<string, number>();

  for (const candidate of candidates) {
    const urlKey = canonicalSourceUrl(candidate.url);
    const titleKey = normalizeTitleKey(candidate.title, candidate.domain);
    const existingIdx = urlIndex.get(urlKey) ?? titleIndex.get(titleKey);
    if (existingIdx !== undefined) {
      const merged = preferSource(deduped[existingIdx]!, candidate);
      deduped[existingIdx] = merged;
      urlIndex.set(canonicalSourceUrl(merged.url), existingIdx);
      titleIndex.set(normalizeTitleKey(merged.title, merged.domain), existingIdx);
      continue;
    }
    const idx = deduped.length;
    deduped.push(candidate);
    urlIndex.set(urlKey, idx);
    titleIndex.set(titleKey, idx);
  }

  return deduped
    .map((item, index) => ({ item, index }))
    .sort((a, b) => {
      const diff = sourceRank(a.item) - sourceRank(b.item);
      return diff !== 0 ? diff : a.index - b.index;
    })
    .map((entry) => entry.item);
}

/**
 * 选出最多 limit 条来自不同域名的来源，供重叠 favicon 堆叠展示。
 */
export function pickPreviewDomains(
  sources: MessageSourceItem[],
  limit = 3,
): MessageSourceItem[] {
  const seen = new Set<string>();
  const picked: MessageSourceItem[] = [];
  for (const source of sources) {
    const key = source.domain.toLowerCase().replace(/^www\./, '');
    if (seen.has(key)) continue;
    seen.add(key);
    picked.push(source);
    if (picked.length >= limit) break;
  }
  return picked;
}

/**
 * 直连目标站点的 `/favicon.ico`，避免依赖国内不可达的第三方 favicon 代理。
 */
export function sourceFaviconUrl(url: string): string | undefined {
  try {
    const parsed = new URL(url);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return undefined;
    return `${parsed.origin}/favicon.ico`;
  } catch {
    return undefined;
  }
}

/**
 * 当网站图标不可用时，生成确定性单字徽章与色盘索引（0..5）。
 */
export function sourceMonogram(
  domain: string,
  title: string,
): { letter: string; toneIndex: number } {
  const cleanedDomain = domain.trim().replace(/^www\./i, '');
  const seed = cleanedDomain || title.trim() || '?';
  const match = /[\p{L}\p{N}]/u.exec(seed) ?? /[\p{L}\p{N}]/u.exec(title.trim());
  const letter = (match?.[0] ?? '?').toUpperCase();
  let hash = 0;
  for (let i = 0; i < seed.length; i += 1) {
    hash = (hash * 31 + seed.charCodeAt(i)) >>> 0;
  }
  return { letter, toneIndex: hash % 6 };
}
