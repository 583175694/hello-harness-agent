import { securityChart } from './security-chart.js';
import { indexSeriesSchema, marketSliceSchema, type MarketSlice } from '../contracts/market-schema.js';
import { select, type Dataset, type Row } from '../analytics/dataset.js';
import { date, type Statistics } from '../analytics/analytics.js';
const codes = ['000001.SH', '399001.SZ', '399006.SZ'] as const;
function indices(rows: Row[], args: Row): MarketSlice | undefined {
  const series = [];
  for (const code of codes) {
    const matches = rows.filter(
      (r) => (r.ts_code ?? r.symbol ?? args.ts_code ?? args.symbol) === code,
    );
    if (matches.length < 6 || matches.some((r) => !date(r.trade_date))) continue;
    const points = matches
      .sort((a, b) => String(a.trade_date).localeCompare(String(b.trade_date)))
      .slice(-21);
    const parsed = indexSeriesSchema.safeParse({ code, points });
    if (!parsed.success) continue;
    const values = parsed.data.points;
    if (
      values.some(
        (p, i) =>
          Math.abs((p.close / p.pre_close - 1) * 100 - p.pct_chg) > 0.01 ||
          (i > 0 &&
            (values[i - 1]!.trade_date === p.trade_date ||
              Math.abs(values[i - 1]!.close - p.pre_close) > 0.0001)),
      )
    )
      continue;
    for (const point of values) {
      if (point.amount !== undefined) point.amountYi = point.amount / 1e5;
    }
    series.push(parsed.data);
  }
  return series.length ? { series } : undefined;
}

export function projectChart(
  tool: string,
  data: Dataset,
  args: Row,
  stats: Statistics,
  range?: { start: string; end: string },
): MarketSlice | undefined {
  if (
    data.hasMore ||
    args.offset ||
    (tool === 'daily' && args.limit && !args.ts_code && !args.symbol)
  )
    return;
  if (tool === 'stock_basic' && data.length <= 150 && data.fields.includes('name')) {
    return marketSliceSchema.safeParse({
      names: Array.from({ length: data.length }, (_, i) => [
        data.get(i, 'ts_code') ?? data.get(i, 'symbol'),
        data.get(i, 'name'),
      ]),
    }).data;
  }
  let chart: MarketSlice | undefined;
  if (stats.financials) return marketSliceSchema.safeParse({ financials: stats.financials }).data;
  if (tool === 'index_daily') {
    chart = indices(
      [
        ...select(data, [
          'ts_code',
          'symbol',
          'trade_date',
          'open',
          'high',
          'low',
          'close',
          'pre_close',
          'pct_chg',
          'vol',
          'amount',
        ]),
      ],
      args,
    );
  } else if (tool === 'trade_cal') {
    const rows = [...select(data, ['cal_date', 'is_open', 'exchange'])];
    const calendar = rows
      .filter(
        (r) => String(r.is_open ?? args.is_open) === '1' && (r.exchange ?? args.exchange) === 'SSE',
      )
      .map((r) => r.cal_date)
      .filter(date)
      .sort()
      .slice(-64);

    if (calendar.length) chart = { calendar };
  } else {
    const { breadth, coverage } = stats;
    const industries = stats.incompleteJoin ? undefined : stats.industries;
    const boards = stats.boards && stats.boards.items.length >= 2 ? stats.boards : undefined;
    const turnover = stats.turnover
      ?.slice(-42)
      .map((v) => ({ ...v, totalYi: Number((v.sh + v.sz).toFixed(2)) }));
    const validBreadth =
      breadth && breadth.up + breadth.down + breadth.flat >= 1000 && data.length < 6000;
    if (
      boards ||
      turnover ||
      validBreadth ||
      (industries && coverage?.matched === coverage?.total)
    ) {
      chart = {
        ...(boards && { boards }),
        ...(turnover && { turnover }),
        ...(validBreadth && { breadth }),
        ...(validBreadth && stats.fullBreadth && { fullBreadth: stats.fullBreadth }),
        ...(industries && coverage?.matched === coverage?.total && { industries }),
      };
    }
  }
  const security = securityChart(tool, data, args, range);
  const ranks = stats.dailyRanks;
  const rankings =
    ranks && !ranks.partial && (ranks.turnover || ranks.gainers || ranks.losers)
      ? marketSliceSchema.shape.rankings.safeParse(ranks).data
      : undefined;
  if (!chart && !security && !rankings) return;
  return marketSliceSchema.safeParse({ ...chart, ...security, ...(rankings && { rankings }) }).data;
}
