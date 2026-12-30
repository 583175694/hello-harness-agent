type Row = Record<string, Object>;

export interface ChartPoint {
  label: string;
  value: number;
  open: number;
  high: number;
  low: number;
  detail: string;
}

export interface RichPart {
  title: string;
  text: string;
  tool: string;
  detail: string;
  points: ChartPoint[];
  bars: boolean;
}

interface WidgetEntry {
  id: string;
  placement: string;
  priority: number;
  cards: RichPart[];
}

function rows(value: Object | undefined): Row[] {
  return Array.isArray(value) ? (value as Row[]).slice(0, 250).filter((row) => !!row && typeof row === 'object') : [];
}

function finite(value: Object | undefined): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) ? value as number : undefined;
}

function series(items: Object | undefined, metric: string, key: string = 'date'): ChartPoint[] {
  const points: ChartPoint[] = [];
  rows(items).forEach((item) => {
    const label = `${item[key] ?? item['trade_date'] ?? ''}`;
    const value = finite(item[metric]);
    if (value === undefined || !label) return;
    const open = finite(item['open']) ?? value;
    const high = finite(item['high']) ?? value;
    const low = finite(item['low']) ?? value;
    const candle = metric === 'close' && high >= Math.max(open, value) && low <= Math.min(open, value);
    points.push({ label, value, open: candle ? open : value, high: candle ? high : value,
      low: candle ? low : value, detail: JSON.stringify(item).substring(0, 360) });
  });
  return points;
}

function charts(data: Row, tool: string, title: string): Map<string, RichPart[]> {
  const result = new Map<string, RichPart[]>();
  const add = (id: string, name: string, points: ChartPoint[], bars: boolean = false): void => {
    if (!points.length) return;
    const parts = result.get(id) ?? [];
    parts.push({ title: title && name !== title ? `${title} · ${name}` : name, text: '', tool, detail: '', points, bars });
    result.set(id, parts);
  };
  const stock = data['stock'] as Row;
  if (stock) {
    add('stock', `${stock['code'] ?? ''} 日 K`, series(stock['points'], 'close'));
    add('stock', '成交量', series(stock['points'], 'vol'), true);
  }
  const flow = data['flow'] as Row;
  if (flow) {
    add('flow', '净流入（亿元）', series(flow['points'], 'netYi'), true);
    add('flow', '累计净流入（亿元）', series(flow['points'], 'sumYi'));
  }
  const metrics: Record<string, string> = { revenue: '营收', profit: '利润', cash: '现金流', debt: '负债' };
  rows(data['financials']).forEach((row) => {
    const label = metrics[`${row['metric']}`] ?? '财务指标';
    add('financials', label, series(row['points'], 'value'), true);
    add('financials', `${label} 同比（%）`, series(row['points'], 'yoy'));
  });
  rows(data['series']).forEach((row) => {
    const code = `${row['code'] ?? '指数'}`;
    add(code, code, series(row['points'], 'close'));
  });
  add('turnover', '成交额（亿元）', series(data['turnover'], 'totalYi'), true);
  add('boards', '板块成交额', series((data['boards'] as Row)?.['items'], 'amount', 'name'), true);
  add('industries', '行业涨跌幅（%）', series((data['industries'] as Row)?.['groups'], 'change', 'name'), true);
  const breadth = (data['fullBreadth'] ?? data['breadth']) as Row;
  if (breadth) {
    const buckets = series(breadth['buckets'], 'count', 'label');
    if (buckets.length === 0) {
      const labels = ['涨', '平', '跌'];
      ['up', 'flat', 'down'].forEach((key: string, index: number) => {
        const value = finite(breadth[key]);
        if (value !== undefined) buckets.push({ label: labels[index], value, open: value, high: value, low: value, detail: '' });
      });
    }
    add('breadth', '涨跌分布（家）', buckets, true);
  }
  const rankings = data['rankings'] as Row;
  if (rankings) {
    const titles = ['成交榜', '涨幅榜', '跌幅榜'];
    ['turnover', 'gainers', 'losers'].forEach((name: string, i: number) => {
      const points: ChartPoint[] = [];
      const table = (rankings[name] as Row)?.['rows'];
      if (!Array.isArray(table)) return;
      (table as Object[][]).slice(0, 50).forEach((row) => {
        if (!Array.isArray(row)) return;
        const value = finite(row[name === 'turnover' ? 4 : 3]);
        if (value !== undefined) points.push({ label: `${row[1]}`, value, open: value, high: value, low: value,
          detail: ['名次', '代码', '收盘', '涨跌幅(%)', '成交额(亿元)', '占比(%)']
            .map((label: string, column: number) => `${label} ${row[column] ?? '—'}`).join('  ') });
      });
      add('rankings', titles[i] + (name === 'turnover' ? '（亿元）' : '（%）'), points, true);
    });
  }
  return result;
}

function businessBars(data: Row, title: string, tool: string): RichPart[] {
  const labels = data['categories'] as string[];
  const values = data['values'] as number[];
  if (!Array.isArray(labels) || !Array.isArray(values) || labels.length !== values.length ||
      labels.length > 250 || !labels.length) return [];
  const points: ChartPoint[] = [];
  for (let i = 0; i < labels.length; i++) {
    const value = values[i];
    if (typeof labels[i] !== 'string' || !labels[i].trim() || !Number.isFinite(value)) return [];
    points.push({ label: labels[i], value, low: value, high: value, open: value, detail: '' });
  }
  const unit = data['unit'];
  return [{ title: unit ? `${title}（${unit}）` : title, tool, text: '', detail: '', bars: true, points }];
}

export function richParts(text: string, blocks: Row[] | undefined, streaming: boolean): RichPart[] {
  const widgets = new Map<string, WidgetEntry>();
  rows(blocks).forEach((block) => {
    if (block['type'] !== 'tool_activity' || block['status'] !== 'completed') return;
    const tool = `${block['toolCallId'] ?? ''}`;
    const entries = rows(block['widgets']).slice(0, 20);
    if (!entries.length && block['market']) {
      charts(block['market'] as Row, tool, '').forEach((cards, id) => {
        widgets.set(id, { id, cards, placement: 'append', priority: 100 });
      });
    }
    entries.forEach((entry) => {
      const id = `${entry['id'] ?? ''}`;
      if (!id || widgets.has(id)) return;
      const fallback = entry['fallback'] as Row;
      const title = `${entry['title'] ?? entry['type'] ?? '工具结果'}`;
      const source = `${rows(entry['sources'])[0]?.['toolCallId'] ?? tool}`;
      const data = entry['data'] as Row;
      const cards: RichPart[] = [];
      const supported = /^market\.(stock|flow|financials|rankings|overview|index|boards|breadth|industries|turnover)$/;
      if (entry['version'] === 1 && supported.test(`${entry['type']}`) && data) {
        charts(data, source, title).forEach((parts) => cards.push(...parts));
      } else if (entry['version'] === 1 && entry['type'] === 'bi.bar' && data) {
        cards.push(...businessBars(data, title, source));
      }
      if (!cards.length) cards.push({ title, text: `${fallback?.['text'] ?? '查看结果详情'}`, tool: source,
        detail: JSON.stringify(data ?? {}).substring(0, 12000), points: [], bars: false });
      widgets.set(id, { id, cards, placement: `${fallback?.['placement'] ?? ''}`, priority: finite(fallback?.['priority']) ?? 100 });
    });
  });
  if (!widgets.size && !text.includes('[[')) return [];
  const parts: RichPart[] = [];
  const used = new Set<string>();
  const buffer: string[] = [];
  const flush = (): void => {
    const body = buffer.join('\n').trimEnd();
    if (body.trim()) parts.push({ text: body, title: '', tool: '', detail: '', points: [], bars: false });
    buffer.length = 0;
  };
  let fence = '';
  const lines = text.split(/\r?\n/);
  lines.forEach((line, index) => {
    const mark = /^ {0,3}(`{3,}|~{3,})(.*)$/.exec(line);
    if (mark || fence || /^(    |\t)/.test(line)) {
      if (mark) {
        if (!fence) fence = mark[1];
        else if (mark[1].startsWith(fence) && !mark[2].trim()) fence = '';
      }
      buffer.push(line);
      return;
    }
    const trimmed = line.trim();
    const tail = streaming && index === lines.length - 1;
    if (tail && trimmed && ('[[slot:'.startsWith(trimmed) || '[[chart:'.startsWith(trimmed))) return;
    const match = /^\[\[(?:slot|chart):([^\]]+)\]\]$/.exec(trimmed);
    if (match) {
      const widget = widgets.get(match[1]);
      if (widget && !tail && !used.has(match[1])) {
        flush();
        used.add(match[1]);
        parts.push(...widget.cards);
      }
    } else buffer.push(line.includes('`') ? line : line.replace(/\[\[(?:slot|chart):[^\]]*\]\]/g, '').replace(/\[\[(?:slot|chart):[^\]]*\]?$/, ''));
  });
  flush();
  if (!streaming) {
    const unused: WidgetEntry[] = [];
    widgets.forEach((entry) => { if (!used.has(entry.id) && entry.placement !== 'none') unused.push(entry); });
    unused.sort((a, b) => a.priority - b.priority);
    const primary = unused.filter((entry) => entry.placement !== 'append-if-empty');
    const extra = primary.length === 0 && !used.size ? unused.slice(0, 1) : primary;
    extra.forEach((entry) => parts.push(...entry.cards));
  }
  if (!parts.length) parts.push({ text: '', title: '', tool: '', detail: '', points: [], bars: false });
  return parts;
}

export function chartFraction(value: number, low: number, high: number): number {
  return high > low && Number.isFinite(high - low) ? Math.max(0, Math.min(1, (value - low) / (high - low))) : 0.5;
}
