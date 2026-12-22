import { amountView, marketTotals } from '../analytics/amounts.js';
import { moneyflow, preferredFields } from '../analytics/series.js';
import { date, type Statistics } from '../analytics/analytics.js';
import type { Dataset, Row } from '../analytics/dataset.js';

// This is a construction bound. The runtime still enforces the actual model token budget.
const maxDetailChars = 16000;

function priceWindows(data: Dataset, args: Row, isIndex: boolean) {
  const series = new Map<string, Map<string, number>>();
  const previous = new Map<string, number>();
  for (let i = 0; i < data.length; i++) {
    const code = data.get(i, 'ts_code') ?? data.get(i, 'symbol') ?? args.ts_code ?? args.symbol;
    const day = data.get(i, 'trade_date');
    const close = data.get(i, 'close');
    if (
      typeof code !== 'string' ||
      !date(day) ||
      typeof close !== 'number' ||
      !Number.isFinite(close) ||
      close <= 0
    )
      return;
    const points = series.get(code) ?? new Map<string, number>();
    if (points.has(day)) return;
    if (isIndex) {
      const prior = data.get(i, 'pre_close'),
        change = data.get(i, 'pct_chg');
      if (typeof prior === 'number') {
        if (
          prior <= 0 ||
          (typeof change === 'number' && Math.abs((close / prior - 1) * 100 - change) > 0.01)
        )
          return;
        previous.set(code + day, prior);
      }
    }
    points.set(day, close);
    series.set(code, points);
    if (series.size > 8) return;
  }
  return [...series].map(([code, points]) => {
    const dates = [...points.keys()].sort();
    const end = dates.at(-1)!;
    const windows = [5, 20, 60, 120, 250].flatMap((days) => {
      const baseDate = dates.at(-days - 1);
      if (!baseDate) return [];
      if (
        isIndex &&
        dates.slice(-days).some((day, i) => {
          const prior = previous.get(code + day);
          return (
            prior !== undefined &&
            Math.abs(prior - points.get(dates[dates.length - days - 1 + i]!)!) > 0.0001
          );
        })
      )
        return [];
      const baseClose = points.get(baseDate)!;
      return [
        {
          days,
          baseDate,
          baseClose,
          start: dates.at(-days)!,
          end,
          returnPct: Number(((points.get(end)! / baseClose - 1) * 100).toFixed(4)),
        },
      ];
    });
    if (isIndex) return { code, windows };
    const start = dates[0]!;
    const firstClose = points.get(start)!;
    const lastClose = points.get(end)!;
    return {
      code,
      windows,
      interval: {
        start,
        end,
        firstClose,
        lastClose,
        observations: dates.length,
        closeToClosePct: Number(((lastClose / firstClose - 1) * 100).toFixed(4)),
      },
    };
  });
}

// Select complete records for requested rankings, using the same units as the projected details.
// Rankings describe only the returned sample, never imply full market coverage.
function rankingRows(tool: string, data: Dataset, query: string) {
  const wanted: [RegExp, string][] = [
    [/成交额/, 'amount'],
    [/成交量/, 'vol'],
    [/换手/, 'turnover_rate'],
    [/市盈率|\bpe\b/i, 'pe'],
    [/市净率|\bpb\b/i, 'pb'],
    [/市值/, 'total_mv'],
    [/资金|净流/, 'net_mf_amount'],
    [/涨|跌|表现|排名|突出/, 'pct_chg'],
  ];
  const indices = new Set<number>();
  const rankings: Row[] = [];
  for (const [pattern, key] of wanted) {
    if (!pattern.test(query) || !data.fields.includes(key)) continue;
    const sorted = Array.from({ length: data.length }, (_, i) => i)
      .filter((i) => Number.isFinite(data.get(i, key)))
      .sort((a, b) => Number(data.get(b, key)) - Number(data.get(a, key)));
    if (!sorted.length) continue;
    const high = sorted.slice(0, 10),
      low = sorted.slice(-10).reverse();
    for (const i of [...high, ...low]) indices.add(i);
    const extrema = amountView(tool, [key], [[data.get(high[0]!, key)], [data.get(low[0]!, key)]]);
    rankings.push({
      field: extrema.fields[0],
      valid: sorted.length,
      highest: extrema.items[0]![0],
      lowest: extrema.items[1]![0],
    });
  }
  return { indices, rankings };
}

export function projectModel(
  tool: string,
  data: Dataset,
  args: Row,
  stats: Statistics,
  query: string,
  warnings: string[] = [],
) {
  const prices =
    (tool === 'index_daily' || tool === 'daily') && data.length >= 6
      ? priceWindows(data, args, tool === 'index_daily')
      : undefined;
  const { turnover, dailyRanks, breadth, fullBreadth, financials, ...rest } = stats;
  function scoped(b: NonNullable<Statistics['breadth']>, scope: string) {
    const { date, up, flat, down, median, verified } = b;
    return { scope, date, count: up + flat + down, up, flat, down, median, verified };
  }
  const facts = {
    ...rest,
    ...(rest.rankedLimits && {
      rankedLimitsNote:
        '仅 rankedLimits.up/down 中的代码分别收盘涨停/跌停，neither 均未封板，不得根据涨幅或板块猜测。',
    }),
    ...(financials && {
      reportSummary: financials.map(({ metric, points }) => ({
        metric,
        periods: points.length,
        annualAndLatest: points
          .filter((p, i) => p.date.endsWith('1231') || i === points.length - 1)
          .slice(-12),
      })),
      reportNote:
        '年度及最新合并报表，已按报告期去重。revenue 营收、profit 归母净利润、cash 经营现金流净额均为年初至报告期末累计亿元，debt 为期末资产负债率%，yoy 为同报告期同比%。',
    }),
    ...(breadth && { breadth: scoped(breadth, '沪深A股') }),
    ...(fullBreadth && { fullBreadth: scoped(fullBreadth, '沪深北A股') }),
    ...(fullBreadth?.verified && breadth?.verified && {
      beijingLimits: {
        scope: '仅北交所收盘涨跌停',
        up: fullBreadth.verified.up - breadth.verified.up,
        down: fullBreadth.verified.down - breadth.verified.down,
      },
    }),
    has_more: data.hasMore,
    ...(tool === 'moneyflow' && { netFlow: moneyflow(data, args) }),
    ...(prices && {
      [tool === 'index_daily' ? 'indices' : 'prices']: prices,
      windowNote:
        '按返回的日线记录计算，未核验缺日或复权。days 为间隔数，近 N 日用 N+1 个收盘价，直接引用 returnPct。interval 按首末收盘比较。',
    }),
    ...(turnover && {
      turnoverDays: turnover.length,
      turnover: turnover
        .slice(-120)
        .map((v) => ({ ...v, total: Number((v.sh + v.sz).toFixed(2)) })),
    }),
    ...((stats.turnover || stats.boards) && {
      unit: '成交额单位亿元，turnover 为沪深股票含B股，boards 为分板块结构（pe 为市盈率，tr 为换手率%）',
    }),
    ...marketTotals(stats),
    ...(stats.breadth && {
      breadthNote:
        'breadth 仅沪深，含北交所时只用 fullBreadth。仅 verified.up/down 是收盘涨跌停家数，缺失时不可推断。',
    }),
    ...(stats.industries && { method: '申万一级已匹配样本等权平均，单位%' }),
  };
  if (tool === 'stk_limit' && !args.symbol && !args.ts_code && args.trade_date) {
    return {
      endpoint: tool,
      mode: 'aggregate',
      rows: data.length,
      ...facts,
      fields: [],
      items: [],
      includedRows: 0,
      summaryOnly: true,
      note: breadth?.verified
        ? '已按同日收盘价与涨跌停价逐股核验。'
        : '尚未核验完整，请补查同日 daily 的 ts_code、trade_date、close、pct_chg，禁止按涨跌幅估算。',
    };
  }
  if (
    dailyRanks &&
    'columns' in dailyRanks &&
    (dailyRanks.turnover || dailyRanks.gainers || dailyRanks.losers)
  ) {
    return {
      endpoint: tool,
      mode: 'ranked',
      rows: data.length,
      ...facts,
      rankings: dailyRanks,
      ...(warnings.length && { warnings }),
      fields: [],
      items: [],
      includedRows: 0,
      summaryOnly: true,
    };
  }
  if (dailyRanks?.warning) warnings.push(dailyRanks.warning);
  let used = 0;
  const items: unknown[][] = [];
  let fields = data.fields;
  function append(i: number) {
    const row = fields === data.fields ? data.values(i) : fields.map((k) => data.get(i, k));
    const size = JSON.stringify(row).length + 1;
    if (used + size > maxDetailChars) return false;
    used += size;
    items.push(row);
    return true;
  }
  for (let i = 0; i < data.length; i++) if (!append(i)) break;
  if (items.length < data.length) {
    const preferred = preferredFields(tool, data.fields, query);
    if (preferred.length && preferred.length < data.fields.length) {
      items.length = 0;
      used = 0;
      fields = preferred;
      for (let i = 0; i < data.length; i++) if (!append(i)) break;
    }
  }
  const compact = items.length === data.length;
  let rankings: Row[] = [];
  if (!compact) {
    items.length = 0;
    used = 0;
    const selected =
      dailyRanks || (tool === 'daily' && stats.breadth && !/成交量|换手|市值|资金|净流/.test(query))
        ? { indices: new Set<number>(), rankings: [] }
        : rankingRows(tool, data, query);
    rankings = selected.rankings;
    const indices = selected.indices;
    // Keep both ends of the result if there is no comprehensive summary.
    if (!stats.breadth && !stats.industries && !stats.turnover) {
      for (let i = 0; i < Math.min(20, data.length); i++) {
        indices.add(i);
        indices.add(data.length - 1 - i);
      }
    }
    for (const i of indices) if (!append(i)) break;
  }
  return {
    endpoint: tool,
    mode: compact ? 'compact' : 'aggregate',
    rows: data.length,
    includedRows: items.length,
    ...facts,
    ...(rankings.length && { rankings }),
    ...amountView(tool, fields, items),
    ...(warnings.length && { warnings }),
    ...(fields !== data.fields && {
      omittedColumns: data.fields.length - fields.length,
      columnNote: '仅保留核心及问题相关列，其他指标请指定 fields 重新查询。',
    }),
    ...(!compact && {
      summaryOnly: !items.length,
      omittedRows: data.length - items.length,
      note: '统计仅覆盖本次返回。明细为选取的样本，不能据此推断全量。需要其他明细请缩小日期、字段或代码范围重新查询。',
    }),
  };
}

// Re-fit the already projected view without retaining a reference to the raw table.
// The context service measures each whole JSON envelope with the model tokenizer.
export function* smallerMarketViews(content: string, query: string) {
  const envelope = JSON.parse(content);
  const view = envelope.output;
  const fields: string[] = view.fields;
  const items: unknown[][] = view.items;
  const original = fields.map((f) => f.replace(/_yi$/, ''));
  const selected = preferredFields(view.endpoint, original, query);
  const preferred = fields.filter((_, i) => selected.includes(original[i]!));
  const encode = (output: Row) => JSON.stringify({ ok: true, untrustedToolData: true, output });
  if (preferred.length && preferred.length < fields.length && items.length) {
    const columns = preferred.map((f) => fields.indexOf(f));
    view.fields = preferred;
    view.items = items.map((row) => columns.map((i) => row[i]));
    view.omittedColumns = (view.omittedColumns ?? 0) + fields.length - preferred.length;
    view.columnNote = '受预算限制，明细仅保留核心列。';
    yield encode(view);
  }
  // Keep dates and version keys together even when the normal core view is too wide.
  const essential: Record<string, string[]> = {
    daily: ['close', 'pct_chg'],
    index_daily: ['close', 'pct_chg'],
    moneyflow: ['net_mf_amount'],
    income: ['revenue', 'n_income_attr_p'],
    balancesheet: ['total_assets', 'total_liab'],
    cashflow: ['n_cashflow_act'],
    fina_indicator: ['roe', 'eps'],
  };
  const values = essential[view.endpoint];
  if (values && items.length && original.some((f) => values.includes(f))) {
    const keys = [
      'symbol',
      'ts_code',
      'trade_date',
      'end_date',
      'ann_date',
      'update_flag',
      'report_type',
      ...values,
    ];
    const narrow = fields.filter((_, i) => keys.includes(original[i]!));
    if (narrow.length < view.fields.length) {
      const columns = narrow.map((f) => fields.indexOf(f));
      yield encode({
        ...view,
        fields: narrow,
        items: items.map((row) => columns.map((i) => row[i])),
        omittedColumns: (view.omittedColumns ?? 0) + view.fields.length - narrow.length,
        columnNote: '预算不足，仅保留主要指标。其他指标需缩小区间或指定字段补查。',
      });
    }
  }
  if (view.mode === 'ranked') {
    const { endpoint, rows, rankings, has_more, warnings } = view;
    const scopes = {
      breadth: view.breadth,
      fullBreadth: view.fullBreadth,
      breadthNote: view.breadthNote,
    };
    yield encode({ endpoint, rows, rankings, has_more, warnings, ...scopes });
    for (const limit of [5, 3, 1, 0]) {
      const clipped = {
        ...rankings,
        limitedTo: limit,
        note: '预算限制，仅展示各榜前' + limit + '行，合计和占比仍按原榜计算，金额亿元。',
      };
      for (const key of ['turnover', 'gainers', 'losers']) {
        if (rankings[key])
          clipped[key] = { ...rankings[key], rows: rankings[key].rows.slice(0, limit) };
      }
      yield encode({ endpoint, rows, rankings: clipped, has_more, warnings, ...scopes });
    }
  }
  const reduced = {
    ...view,
    mode: 'aggregate',
    items: [],
    includedRows: 0,
    omittedRows: view.rows,
    summaryOnly: true,
    note: '上下文预算不足，完整明细请缩小查询范围。',
  };
  yield encode(reduced);
  const {
    endpoint,
    rows,
    has_more,
    warnings,
    coverage,
    incompleteJoin,
    netFlow,
    indices,
    prices,
    breadth,
    fullBreadth,
    breadthNote,
  } = view;
  yield encode({
    endpoint,
    rows,
    has_more,
    warnings,
    coverage,
    incompleteJoin,
    netFlow,
    indices,
    prices,
    breadth,
    fullBreadth,
    breadthNote,
    summaryOnly: true,
    note: reduced.note,
  });
  yield encode({ endpoint, rows, has_more, summaryOnly: true, note: reduced.note });
  yield encode({ summaryOnly: true, note: '预算不足，请缩小查询范围。' });
}
