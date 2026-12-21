import { z } from 'zod';

const date = z.string().regex(/^\d{8}$/);
const positive = z.number().finite().positive();
const count = z.number().int().nonnegative();
const quote = z.object({
  trade_date: date,
  close: positive,
  pre_close: positive,
  pct_chg: z.number().finite(),
  open: positive.optional(),
  high: positive.optional(),
  low: positive.optional(),
  vol: z.number().finite().nonnegative().optional(),
  amount: z.number().finite().nonnegative().optional(),
  amountYi: z.number().finite().nonnegative().optional(),
});
export const indexSeriesSchema = z.object({
  code: z.enum(['000001.SH', '399001.SZ', '399006.SZ']),
  points: z.array(quote).min(6).max(21),
});
export type IndexSeries = z.infer<typeof indexSeriesSchema>;

const breadthBucketSchema = z.object({
  label: z.string().min(1).max(16),
  count,
  tone: z.enum(['rise', 'flat', 'fall']),
});

const boardItemSchema = z.object({
  code: z.string().min(1).max(20),
  name: z.string().min(1).max(24),
  amount: positive,
  pe: z.number().finite().positive().optional(),
  tr: z.number().finite().nonnegative().optional(),
  count: count.optional(),
});

const stockCode = z.string().regex(/^\d{6}\.(SH|SZ|BJ)$/);
const value = z.number().finite();
const board = z.object({
  totalYi: value.nullable(),
  sharePct: value.nullable(),
  rows: z
    .array(
      z.tuple([
        count.positive(),
        stockCode,
        positive.nullable(),
        value.nullable(),
        value.nullable(),
        value.nullable(),
      ]),
    )
    .min(1)
    .max(50),
});
const metric = z.enum(['revenue', 'profit', 'cash', 'debt']);

const breadthSchema = z.object({
  date,
  verified: z.object({ up: count, down: count }).optional(),
  up: count,
  flat: count,
  down: count,
  median: z.number().finite().optional(),
  limitUp: count.optional(),
  limitDown: count.optional(),
  buckets: z.array(breadthBucketSchema).max(10).optional(),
});

// Each slice belongs to its enclosing external tool execution. Never send constituent rows.
export const marketSliceSchema = z.object({
  stock: z
    .object({
      code: stockCode,
      points: z
        .array(
          z.object({
            date,
            open: positive,
            high: positive,
            low: positive,
            close: positive,
            vol: value.nonnegative().optional(),
            amountYi: value.nonnegative().optional(),
            ma5: positive.optional(),
            ma20: positive.optional(),
          }),
        )
        .min(2)
        .max(250),
    })
    .optional(),
  flow: z
    .object({
      code: stockCode,
      start: date,
      points: z
        .array(z.object({ date, netYi: value, sumYi: value }))
        .min(2)
        .max(250),
    })
    .optional(),
  financials: z
    .array(
      z.object({
        code: stockCode,
        metric,
        points: z
          .array(
            z.object({ date: date.regex(/(0331|0630|0930|1231)$/), value, yoy: value.optional() }),
          )
          .min(2)
          .max(40),
      }),
    )
    .min(1)
    .max(4)
    .optional(),
  rankings: z
    .object({
      date,
      scope: z.string().max(32),
      sampleSize: count,
      beijingCount: count,
      denominatorYi: value.nullable(),
      turnover: board.optional(),
      gainers: board.optional(),
      losers: board.optional(),
    })
    .refine((r) => !!(r.turnover || r.gainers || r.losers))
    .optional(),
  names: z
    .array(z.tuple([stockCode, z.string().min(1).max(20)]))
    .max(150)
    .optional(),
  series: z.array(indexSeriesSchema).max(3).optional(),
  calendar: z.array(date).max(64).optional(),
  turnover: z
    .array(z.object({ date, sh: positive, sz: positive, totalYi: positive.optional() }))
    .max(42)
    .optional(),
  boards: z
    .object({
      date,
      items: z.array(boardItemSchema).min(2).max(12),
    })
    .optional(),
  breadth: breadthSchema.optional(),
  fullBreadth: breadthSchema.optional(),
  industries: z
    .object({
      date,
      groups: z
        .array(
          z.object({
            name: z.string().min(1).max(20),
            change: z.number().finite(),
            count: count.positive(),
          }),
        )
        .max(40),
    })
    .optional(),
});
export type MarketSlice = z.infer<typeof marketSliceSchema>;

// N trading sessions require N + 1 closes. The base day is never a plotted point.
export function marketWindow(series: IndexSeries, days: 5 | 20) {
  const base = series.points.at(-days - 1);
  if (!base) return;
  const data = series.points.slice(-days).map((p) => ({
    ...p,
    change: 100 * (p.close / base.close - 1),
  }));
  return { base, data };
}

export const indexLabels = {
  '000001.SH': '上证指数',
  '399001.SZ': '深证成指',
  '399006.SZ': '创业板指',
};

export const marketChartTitles = {
  stock: '个股日 K 与量价',
  flow: '每日与累计资金净流入',
  financials: '财务指标及同比趋势',
  rankings: '个股排名',
  overview: '指数走势',
  '000001.SH': '上证指数走势',
  '399001.SZ': '深证成指走势',
  '399006.SZ': '创业板指走势',
  boards: '分板块成交与估值结构',
  breadth: '沪深 A 股涨跌分布',
  industries: '申万一级行业样本等权涨跌幅',
} as const;
export type MarketChartId = keyof typeof marketChartTitles;
type Turnover = NonNullable<MarketSlice['turnover']>[number];
export function collectMarket<T extends { market?: MarketSlice }>(executions: readonly T[]) {
  const byCode = new Map<string, IndexSeries & { tool: T }>();
  const turnover = new Map<string, Turnover>();
  const calendar = new Set<string>();
  const slices: MarketSlice[] = [];
  for (const tool of executions) {
    const m = tool.market;
    if (!m) continue;
    slices.push(m);
    for (const d of m.calendar ?? []) calendar.add(d);
    for (const v of m.turnover ?? []) turnover.set(v.date, v);
    for (const s of m.series ?? []) {
      const old = byCode.get(s.code);
      const value = { ...s, tool };
      if (
        !old ||
        value.points.at(-1)!.trade_date > old.points.at(-1)!.trade_date ||
        (value.points.at(-1)!.trade_date === old.points.at(-1)!.trade_date &&
          s.points.length >= old.points.length)
      )
        byCode.set(s.code, value);
    }
  }
  const date =
    [...byCode.values()]
      .map((s) => s.points.at(-1)!.trade_date)
      .sort()
      .at(-1) ??
    slices
      .flatMap((m) => (m.breadth ? [m.breadth.date] : []))
      .sort()
      .at(-1);
  const dates = [...calendar].sort();
  const series = Object.keys(indexLabels).flatMap((code) => {
    const s = byCode.get(code);
    if (!s || s.points.at(-1)!.trade_date !== date) return [];
    const end = dates.indexOf(date);
    if (end >= 0) {
      const valid = s.points
        .slice()
        .reverse()
        .findIndex((p, i) => dates[end - i] !== p.trade_date);
      if (valid >= 0) return valid < 6 ? [] : [{ ...s, points: s.points.slice(-valid) }];
    }
    return [s];
  });
  const distribution = slices.findLast((m) => m.breadth?.date === date);
  const { breadth, fullBreadth } = distribution ?? {};
  const industries = slices.findLast((m) => m.industries?.date === date)?.industries;
  const boards = slices
    .map((m) => m.boards)
    .filter((b): b is NonNullable<MarketSlice['boards']> => Boolean(b && (!date || b.date <= date)))
    .sort((a, b) => a.date.localeCompare(b.date))
    .at(-1);
  const charts = new Set<MarketChartId>();
  const stock = slices.findLast((m) => m.stock)?.stock;
  const flow = slices.findLast((m) => m.flow)?.flow;
  const rankings = slices.findLast((m) => m.rankings)?.rankings;
  const names = new Map(slices.flatMap((m) => m.names ?? []));
  const reports = slices.flatMap((m) => m.financials ?? []);
  const financials = [
    ...new Map(
      reports.filter((r) => r.code === reports.at(-1)?.code).map((r) => [r.metric, r]),
    ).values(),
  ];
  if (flow) charts.add('flow');
  if (financials.length) charts.add('financials');
  if (rankings) charts.add('rankings');
  if (stock) charts.add('stock');
  if (series.length) charts.add('overview');
  for (const s of series) charts.add(s.code);
  if (boards && boards.items.length >= 2) charts.add('boards');
  if (breadth) {
    charts.add('breadth');
    if (
      industries &&
      industries.groups.length >= 6 &&
      industries.groups.reduce((sum, g) => sum + g.count, 0) ===
        breadth.up + breadth.flat + breadth.down
    )
      charts.add('industries');
  }
  return {
    stock,
    flow,
    financials,
    rankings,
    names,
    series,
    turnover,
    boards,
    breadth,
    fullBreadth,
    industries,
    date,
    charts,
  };
}
