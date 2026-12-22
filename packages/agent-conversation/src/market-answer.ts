export type MarketChartId = string;

const DEFAULT_CHART_TITLES: Record<string, string> = {
  flow: '资金流向',
  financials: '财务指标',
  rankings: '个股排名',
  stock: '日线行情',
  overview: '指数走势',
  '000001.SH': '上证指数走势',
  '399001.SZ': '深证成指走势',
  '399006.SZ': '创业板指走势',
  boards: '板块成交结构',
  breadth: '沪深 A 股涨跌分布',
  industries: '申万一级行业样本等权涨跌幅',
};

type Part = { kind: 'text'; content: string } | { kind: 'chart'; id: MarketChartId };
const prefix = '[[chart:';

// Markers are standalone lines. A trailing partial line cannot be mounted until
// newline or end of stream. Never reinterpret a fenced example as a chart.
export function marketAnswerParts(
  text: string,
  allowed: ReadonlySet<MarketChartId>,
  phase: 'pending' | 'streaming' | 'complete' | 'stopped' | 'process',
): Part[] {
  const parts: Part[] = [];
  const seen = new Set<MarketChartId>();
  const lines = text.split(/\r?\n/);
  let buffer: string[] = [];
  let fence = '';
  function flush() {
    const content = buffer.join('\n').trimEnd();
    if (content.trim()) parts.push({ kind: 'text', content });
    buffer = [];
  }
  for (const [i, line] of lines.entries()) {
    const delimiter = /^ {0,3}([`]{3,}|~{3,})(.*)$/.exec(line);
    if (fence || delimiter) {
      if (delimiter) {
        const token = delimiter[1]!;
        if (!fence) fence = token;
        else if (token.startsWith(fence) && !delimiter[2]?.trim()) fence = '';
      }
      buffer.push(line);
      continue;
    }
    if (/^(?: {4}|\t)/.test(line)) {
      buffer.push(line);
      continue;
    }
    const trimmed = line.trim();
    const tail = i === lines.length - 1;
    if (trimmed.startsWith(prefix)) {
      // 工具轮次尚未定性时只隐藏图表标记，后续正文仍要持续显示。
      if (phase === 'pending') {
        buffer.push('');
        continue;
      }
      if (tail && phase === 'streaming') break;
      const id = /^\[\[chart:([\w.-]+)\]\]$/.exec(trimmed)?.[1] as MarketChartId | undefined;
      if (!id && trimmed.includes(']]')) buffer.push(line.replace(/\[\[chart:[^\]]*\]\]/g, ''));
      if (id && phase !== 'process' && allowed.has(id) && !seen.has(id)) {
        flush();
        parts.push({ kind: 'chart', id });
        seen.add(id);
      }
      continue;
    }
    if (
      tail &&
      trimmed &&
      prefix.startsWith(trimmed) &&
      (phase !== 'complete' || trimmed.startsWith('[['))
    )
      break;
    // Misplaced inline references have no block boundary. Strip just the token,
    // leaving prose and literal code examples intact.
    if (line.includes('[[') && !line.includes('`')) {
      const clean = line.replace(/\[\[chart:[^\]]*\]\]/g, '');
      buffer.push(clean.replace(/\[\[chart:[^\]]*\]?$/, ''));
    } else buffer.push(line);
  }
  flush();
  if (phase === 'complete' && text.trim()) {
    // A ranking query also yields breadth. Prefer the requested chart over its supporting data.
    for (const id of ['flow', 'financials', 'rankings', 'stock'] as const)
      if (allowed.has(id) && !seen.has(id)) parts.push({ kind: 'chart', id });
    if (!seen.size && !parts.some((p) => p.kind === 'chart')) {
      const id = (['overview', 'breadth', 'boards'] as const).find((k) => allowed.has(k));
      if (id) parts.push({ kind: 'chart', id });
    }
  }
  return parts;
}

export function marketPlainText(text: string, allowed: ReadonlySet<MarketChartId>) {
  if (!text.includes('[[')) return text;
  return marketAnswerParts(text, allowed, 'stopped')
    .map((part) =>
      part.kind === 'text'
        ? part.content
        : '【' + (DEFAULT_CHART_TITLES[part.id] ?? part.id) + '】',
    )
    .join('\n');
}
