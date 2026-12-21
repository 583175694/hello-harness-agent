import type { dailyRankings } from './rankings';
import type { MarketSlice } from '@harness/agent-protocol';
import { select, type Dataset, type Row } from './dataset';

export type Statistics = Pick<MarketSlice, 'turnover' | 'boards' | 'breadth' | 'industries'> & {
  dailyRanks?: ReturnType<typeof dailyRankings>;
  incompleteJoin?: boolean;
  coverage?: { matched: number; total: number };
};
export function date(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{8}$/.test(value)) return false;
  const d = new Date(
    value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6) + 'T00:00:00Z',
  );
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10).replaceAll('-', '') === value;
}

const boardLabels: Record<string, string> = {
  SH_A: '沪市主板',
  SH_KCB: '科创板',
  SZ_MAIN: '深市主板',
  SZ_GEM: '创业板',
  SH_B: '沪市B股',
  SZ_B: '深市B股',
};

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function resolveDailyInfoCode(r: Row): string | undefined {
  const code = r.ts_code ?? r.symbol;
  if (typeof code === 'string' && code) return code === 'SH_STAR' ? 'SH_KCB' : code;
  const name = typeof r.ts_name === 'string' ? r.ts_name.trim() : '';
  const ex = typeof r.exchange === 'string' ? r.exchange.trim().toUpperCase() : '';
  if (!name) return;
  if (ex === 'SH') {
    if (name === '股票' || name === '上海市场') return 'SH_MARKET';
    if (name === '上海A股') return 'SH_A';
    if (name === '上海B股') return 'SH_B';
    if (name === '科创板') return 'SH_KCB';
  }
  if (ex === 'SZ') {
    if (name === '深圳市场' || name === '股票') return 'SZ_MARKET';
    if (name === '主板' || name === '深市主板' || name === '深圳主板') return 'SZ_MAIN';
    if (name === '创业板') return 'SZ_GEM';
    if (name === '深市B股' || name === '深圳B股') return 'SZ_B';
  }
  return;
}

function dailyInfo(rows: Iterable<Row>): Statistics | undefined {
  const days = new Map<string, { sh?: number; sz?: number }>();
  const boardsByDay = new Map<
    string,
    Map<string, NonNullable<MarketSlice['boards']>['items'][number]>
  >();
  const duplicates = new Set<string>();
  for (const r of rows) {
    if (!date(r.trade_date)) continue;
    const code = resolveDailyInfoCode(r);
    const amount = positiveNumber(r.amount);
    if (!code || amount === undefined) continue;
    const side = code === 'SH_MARKET' ? 'sh' : code === 'SZ_MARKET' ? 'sz' : undefined;
    if (side) {
      const pair = days.get(r.trade_date) ?? {};
      if (pair[side] !== undefined) {
        duplicates.add(r.trade_date);
      } else {
        pair[side] = amount;
        days.set(r.trade_date, pair);
      }
      continue;
    }
    if (code in boardLabels) {
      const dayBoards = boardsByDay.get(r.trade_date) ?? new Map();
      if (!dayBoards.has(code)) {
        const pe = positiveNumber(r.pe);
        const tr = nonNegativeNumber(r.tr);
        const count =
          typeof r.com_count === 'number' && Number.isInteger(r.com_count) && r.com_count >= 0
            ? r.com_count
            : undefined;
        dayBoards.set(code, {
          code,
          name:
            typeof r.ts_name === 'string' && r.ts_name.trim() && r.ts_name.trim().length <= 24
              ? r.ts_name.trim()
              : boardLabels[code]!,
          amount,
          ...(pe !== undefined ? { pe } : {}),
          ...(tr !== undefined ? { tr } : {}),
          ...(count !== undefined ? { count } : {}),
        });
        boardsByDay.set(r.trade_date, dayBoards);
      }
    }
  }
  const turnoverValues = [...days.keys()]
    .filter((d) => !duplicates.has(d))
    .sort()
    .flatMap((d) => {
      const { sh, sz } = days.get(d)!;
      return sh && sz ? [{ date: d, sh, sz }] : [];
    });
  const latestBoardDate = [...boardsByDay.keys()].sort().at(-1);
  const boardItems = latestBoardDate
    ? [...boardsByDay.get(latestBoardDate)!.values()].sort((a, b) => b.amount - a.amount)
    : [];
  const boards =
    latestBoardDate && boardItems.length > 0
      ? { date: latestBoardDate, items: boardItems }
      : undefined;
  if (!turnoverValues.length && !boards) return;
  return {
    ...(turnoverValues.length ? { turnover: turnoverValues } : {}),
    ...(boards ? { boards } : {}),
  };
}

function buildBreadth({ day, changes }: Sample): NonNullable<MarketSlice['breadth']> {
  const values = [...changes.values()].sort((a, b) => a - b);
  let up = 0;
  let flat = 0;
  let down = 0;
  let limitUp = 0;
  let limitDown = 0;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const v of values) {
    if (v > 0) up++;
    else if (v < 0) down++;
    else flat++;
    if (v >= 9.5) limitUp++;
    if (v <= -9.5) limitDown++;
    if (v <= -7) counts[0]!++;
    else if (v <= -3) counts[1]!++;
    else if (v < 0) counts[2]!++;
    else if (v === 0) counts[3]!++;
    else if (v < 3) counts[4]!++;
    else if (v < 7) counts[5]!++;
    else counts[6]!++;
  }
  const mid = values.length >> 1;
  const rawMedian = values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  const median = Number(rawMedian.toFixed(2));
  const buckets: NonNullable<NonNullable<MarketSlice['breadth']>['buckets']> = [
    { label: '≤-7%', count: counts[0]!, tone: 'fall' },
    { label: '-7~-3%', count: counts[1]!, tone: 'fall' },
    { label: '-3~0%', count: counts[2]!, tone: 'fall' },
    { label: '0%', count: counts[3]!, tone: 'flat' },
    { label: '0~3%', count: counts[4]!, tone: 'rise' },
    { label: '3~7%', count: counts[5]!, tone: 'rise' },
    { label: '≥7%', count: counts[6]!, tone: 'rise' },
  ];
  return { date: day, up, flat, down, median, limitUp, limitDown, buckets };
}

type Sample = { day: string; changes: Map<string, number> };
function sampleForDay(data: Dataset, args: Row): Sample | undefined {
  if (args.ts_code || args.symbol || !date(args.trade_date)) return;
  const changes = new Map<string, number>();
  for (const r of select(data, ['ts_code', 'symbol', 'trade_date', 'pct_chg'])) {
    const code = r.ts_code ?? r.symbol;
    if (typeof code !== 'string' || (r.trade_date ?? args.trade_date) !== args.trade_date) return;
    if (!/^(?:6\d{5}\.SH|[03]\d{5}\.SZ)$/.test(code)) continue;
    if (changes.has(code) || typeof r.pct_chg !== 'number' || !Number.isFinite(r.pct_chg)) return;
    changes.set(code, r.pct_chg);
  }
  // The caption always reports the sample size. A partial page cannot establish full coverage.
  return changes.size > 0 ? { day: args.trade_date, changes } : undefined;
}

function industryMeans({ changes, day }: Sample, members: Row[]): Statistics | undefined {
  const names = new Map<string, string>();
  for (const m of members) {
    if (typeof m.ts_code !== 'string' || !changes.has(m.ts_code)) continue;
    if (
      !date(m.in_date) ||
      m.in_date > day ||
      (m.out_date != null && m.out_date !== '' && (!date(m.out_date) || m.out_date <= day))
    )
      continue;
    if (
      names.has(m.ts_code) ||
      typeof m.l1_name !== 'string' ||
      !/^\d{6}\.SI$/.test(String(m.l1_code))
    )
      return;
    names.set(m.ts_code, m.l1_name);
  }
  const coverage = { matched: names.size, total: changes.size };
  if (!names.size) return { coverage };
  const totals = new Map<string, { sum: number; count: number }>();
  for (const [code, value] of changes) {
    const name = names.get(code);
    if (!name) continue;
    const group = totals.get(name) ?? { sum: 0, count: 0 };
    group.sum += value;
    group.count++;
    totals.set(name, group);
  }
  const groups = [...totals]
    .map(([name, g]) => ({ name, change: g.sum / g.count, count: g.count }))
    .sort((a, b) => b.change - a.change);
  return { coverage, industries: { date: day, groups } };
}

// One instance per server per run. Keep only the columns needed by the join.
export class MarketAnalytics {
  private sample?: Sample;
  private members?: Row[];
  private samplePartial = false;
  private membersPartial = false;

  private join(): Statistics {
    if (!this.sample || !this.members) return {};
    const stats = industryMeans(this.sample, this.members);
    if (this.samplePartial || this.membersPartial) return { ...stats, incompleteJoin: true };
    return stats ?? {};
  }

  calculate(tool: string, data: Dataset, args: Row): Statistics {
    if (tool === 'daily_info')
      return (
        dailyInfo(
          select(data, [
            'trade_date',
            'ts_code',
            'symbol',
            'ts_name',
            'exchange',
            'amount',
            'pe',
            'tr',
            'com_count',
          ]),
        ) ?? {}
      );
    if (tool === 'daily') {
      if (!args.ts_code && !args.symbol) this.sample = undefined;
      const sample = sampleForDay(data, args);
      if (!sample) return {};
      this.sample = sample;
      this.samplePartial = data.hasMore === true;
      return {
        breadth: buildBreadth(sample),
        ...this.join(),
      };
    }
    if (
      tool === 'index_member_all' &&
      !args.ts_code &&
      !args.symbol &&
      !args.l1_code &&
      !args.l2_code &&
      !args.l3_code
    ) {
      this.membersPartial = data.hasMore === true;
      this.members = [];
      for (const row of select(data, [
        'ts_code',
        'symbol',
        'l1_code',
        'l1_name',
        'in_date',
        'out_date',
      ])) {
        row.ts_code ??= row.symbol;
        this.members.push(row);
      }
      return this.join();
    }
    return {};
  }
}
