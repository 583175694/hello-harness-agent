import { describe, expect, it } from 'vitest';
import { externalToolResultSchema, type MessageWidget } from '@harness/agent-protocol';
import type { ExtensionToolBatchItem } from '@harness/agent-extension';
import {
  collectMarket,
  marketSliceToWidgets,
  TushareResultProcessor,
  MarketRecap,
  type MarketSlice,
} from '../src/index.js';

type LegacyPendingTool = {
  event: {
    type: 'tool.completed';
    toolCallId: string;
    toolName: string;
    input: unknown;
    output: string;
    widgets?: MessageWidget[];
    market?: MarketSlice;
  };
  candidate: {
    toolName: string;
    toolCallId: string;
    content: string;
    smallerViews?: (content: string) => Iterable<string>;
  };
};

const entries = ['daily_info', 'index_daily', 'index_member_all', 'daily', 'trade_cal'].map(
  (rawName) => ({
    rawName,
    serverName: 'quotes',
    serverHost: 'api.tushare.pro',
    publicName: 'mcp__quotes__' + rawName,
    parameters: {},
  }),
);
const snapshot = { entries };
function runProject(
  processor: TushareResultProcessor,
  batch: LegacyPendingTool[],
  query = 'A 股复盘',
  recap?: MarketRecap,
) {
  const items: ExtensionToolBatchItem[] = batch.map((b) => ({
    toolCallId: b.event.toolCallId,
    toolName: b.event.toolName,
    input: b.event.input,
    output: b.event.output,
  }));
  const projections = processor.project(items, query, recap);
  for (const proj of projections) {
    const target = batch.find((b) => b.event.toolCallId === proj.toolCallId);
    if (!target) continue;
    if (proj.model) {
      target.candidate.content = proj.model.content;
      target.candidate.smallerViews = proj.model.smallerViews;
    }
    if (proj.preview) target.event.output = proj.preview.content;
    if (proj.widgets?.length) {
      target.event.widgets = proj.widgets;
      const merged: MarketSlice = {};
      for (const w of proj.widgets) {
        Object.assign(merged, w.data as MarketSlice);
      }
      target.event.market = merged;
    }
  }
}
function project() {
  const recap = MarketRecap.create(entries, 'A 股复盘')!;
  const processor = new TushareResultProcessor(entries);
  return {
    project: (batch: LegacyPendingTool[]) => runProject(processor, batch, 'A 股复盘', recap),
    chartInstruction: () => recap.chartInstruction(),
    canFinish: (query: string) => recap.canFinish(query),
  };
}
const day = '20261217';
let callSeq = 0;
function pending(tool: string, data: unknown, input: unknown = {}): LegacyPendingTool {
  const toolName = 'mcp__quotes__' + tool;
  const toolCallId = `${tool}-${++callSeq}`;
  const event = {
    type: 'tool.completed' as const,
    toolCallId,
    toolName,
    input,
    output: JSON.stringify(data),
  };
  return {
    event,
    candidate: { toolName, toolCallId, content: 'raw' },
  };
}
function market(p: LegacyPendingTool) {
  return p.event.market;
}
const quotes = Array.from({ length: 21 }, (_, i) => ({
  trade_date: String(20261201 + i),
  close: 101 + i,
  pre_close: 100 + i,
  pct_chg: 100 / (100 + i),
}));
describe('Tushare recap', () => {
  it('requires a latched provider and respects text-only requests', () => {
    expect(
      MarketRecap.create(
        entries.map((t) => ({ ...t, serverHost: 'example.com' })),
        'A股复盘',
      ),
    ).toBeUndefined();
    expect(MarketRecap.create(entries, 'A股复盘，只要文字')).toBeUndefined();
    expect(MarketRecap.create(entries, '你好')).toBeUndefined();
  });
  it('normalizes descending rows with a single request code and restores the same slice', () => {
    const tool = pending('index_daily', [...quotes].reverse(), { ts_code: '000001.SH' });
    project().project([tool]);
    const m = market(tool);
    expect(m?.series?.[0]?.points).toEqual(quotes);
    expect(JSON.parse(tool.candidate.content).output.indices[0].windows[1]).toMatchObject({
      days: 20,
      baseDate: '20261201',
      start: '20261202',
      end: '20261221',
      returnPct: 19.802,
    });
    const live = externalToolResultSchema.parse({ preview: 'truncated', market: m });
    expect(live.market).toEqual(m);
  });
  it('rejects ambiguous, inconsistent, incomplete or malformed price ranges', () => {
    const args = { ts_code: '000001.SH' };
    const batch = [
      pending('index_daily', quotes, {}),
      pending('index_daily', quotes.slice(0, 5), args),
      pending('index_daily', quotes.slice(0, 10).concat(quotes.slice(11)), args),
      pending('index_daily', [...quotes, quotes.at(-1)], args),
      pending('index_daily', '[', args),
    ];
    project().project(batch);
    for (const p of batch) {
      expect(market(p)).toBeUndefined();
      if (p === batch.at(-1)) expect(p.candidate.content).toBe('raw');
      else expect(JSON.parse(p.candidate.content).output.mode).toBe('compact');
    }
  });
  it('pairs stock-market totals by date and extracts latest board structure', () => {
    const p = pending('daily_info', [
      { ts_code: 'SH_A', ts_name: '沪市主板', amount: 3000, pe: 14.2, tr: 1.1, trade_date: day },
      { ts_code: 'SZ_GEM', ts_name: '创业板', amount: 2500, pe: 32.5, tr: 3.4, trade_date: day },
      { ts_code: 'SH_MARKET', amount: 5, trade_date: day },
      { ts_code: 'SZ_MARKET', amount: 6, trade_date: day },
      { ts_code: 'SZ_MARKET', amount: 9, trade_date: '20261216' },
    ]);
    project().project([p]);
    expect(market(p)?.turnover).toEqual([{ date: day, sh: 5, sz: 6, totalYi: 11 }]);
    expect(market(p)?.boards).toEqual({
      date: day,
      items: [
        { code: 'SH_A', name: '沪市主板', amount: 3000, pe: 14.2, tr: 1.1 },
        { code: 'SZ_GEM', name: '创业板', amount: 2500, pe: 32.5, tr: 3.4 },
      ],
    });
  });
  it.each([true, false])(
    'aggregates before preview truncation in either order (members first %s)',
    (first) => {
      const data = Array.from({ length: 5000 }, (_, i) => ({
        ts_code: 600000 + i + '.SH',
        trade_date: day,
        pct_chg: i % 2 ? -1 : 2,
      }));
      const d = pending(
        'daily',
        [...data, { ts_code: '920123.BJ', pct_chg: -1, trade_date: day }],
        { trade_date: day, fields: ['ts_code', 'trade_date', 'pct_chg'] },
      );
      const m = pending(
        'index_member_all',
        data.map((r) => ({
          ts_code: r.ts_code,
          in_date: '20200101',
          out_date: null,
          l1_code: '801010.SI',
          l1_name: '行业',
        })),
        { is_new: 'Y' },
      );
      const instance = project();
      instance.project([first ? m : d]);
      instance.project([first ? d : m]);
      expect(market(d)?.breadth).toMatchObject({
        date: day,
        up: 2500,
        down: 2500,
        flat: 0,
        median: 0.5,
        limitUp: 0,
        limitDown: 0,
      });
      expect(market(d)?.breadth?.buckets).toHaveLength(7);
      expect(market(first ? d : m)?.industries?.groups).toEqual([
        { name: '行业', change: 0.5, count: 5000 },
      ]);
      expect(d.candidate.content.length).toBeLessThan(1250);
      expect(
        JSON.stringify(d.event?.type === 'tool.completed' && d.event.output).length,
      ).toBeLessThan(1024);
    },
  );
});
it('publishes only verified views and closes a fully sourced simple recap, not compound requests', () => {
  const recap = project();
  expect(recap.chartInstruction()).toBeUndefined();
  recap.project([pending('index_daily', quotes, { ts_code: '000001.SH' })]);
  const catalog = recap.chartInstruction();
  expect(catalog).toContain('[[slot:000001.SH]]');
  expect(catalog).not.toContain('[[slot:399001.SZ]]');
  expect(recap.canFinish('请复盘一下今天 A 股')).toBe(false);
  const changes = Array.from({ length: 1200 }, (_, i) => ({
    ts_code: 600000 + i + '.SH',
    pct_chg: i % 2 ? 1 : -1,
  }));
  recap.project([
    ...['399001.SZ', '399006.SZ'].map((ts_code) => pending('index_daily', quotes, { ts_code })),
    pending(
      'daily_info',
      quotes.flatMap((q) =>
        ['SH_MARKET', 'SZ_MARKET'].map((ts_code) => ({
          ts_code,
          trade_date: q.trade_date,
          amount: 10,
        })),
      ),
    ),
    pending('daily', changes, { trade_date: '20261221' }),
    pending(
      'index_member_all',
      changes.map(({ ts_code }, i) => ({
        ts_code,
        l1_code: '801010.SI',
        l1_name: '行业' + (i % 6),
        in_date: '20200101',
        out_date: null,
      })),
    ),
  ]);
  expect(recap.chartInstruction()).toContain('[[slot:industries]]');
  expect(recap.canFinish('请复盘一下今天 A 股')).toBe(true);
  expect(recap.canFinish('复盘今日 A 股并写 PPT')).toBe(false);
});

it('parses native Tushare {code, data: {fields, items}} tables from proxy MCPs', () => {
  const recap = project();
  const idx = pending(
    'index_daily',
    {
      code: 0,
      msg: null,
      data: {
        fields: ['symbol', 'trade_date', 'close', 'pre_close', 'pct_chg'],
        items: quotes.map((q) => ['000001.SH', q.trade_date, q.close, q.pre_close, q.pct_chg]),
      },
    },
    { ts_code: '000001.SH' },
  );
  const info = pending('daily_info', {
    code: 0,
    msg: null,
    data: {
      fields: ['trade_date', 'symbol', 'ts_name', 'com_count', 'amount', 'vol', 'exchange'],
      items: [
        ['20261221', null, '上海A股', 1700, 4184.89, 384.27, 'SH'],
        ['20261221', null, '科创板', 618, 2025.0, 38.97, 'SH'],
        ['20261221', null, '股票', 2359, 6211.12, 423.45, 'SH'],
        ['20261221', null, '主板', 1496, 3906.06, 364.92, 'SZ'],
        ['20261221', null, '创业板', 1412, 3364.52, 157.18, 'SZ'],
        ['20261221', null, '深圳市场', 2908, 7270.59, null, 'SZ'],
      ],
    },
  });
  const stocks = Array.from({ length: 1200 }, (_, i) => [
    600000 + i + '.SH',
    '20261221',
    i % 2 ? 1 : -1,
  ]);
  const d = pending(
    'daily',
    { code: 0, msg: null, data: { fields: ['ts_code', 'trade_date', 'pct_chg'], items: stocks } },
    { trade_date: '20261221', fields: ['ts_code', 'trade_date', 'pct_chg'] },
  );
  const mem = pending(
    'index_member_all',
    {
      code: 0,
      msg: null,
      data: {
        fields: ['ts_code', 'l1_code', 'l1_name', 'in_date', 'out_date'],
        items: stocks.map(([code], i) => [code, '801010.SI', '行业' + (i % 6), '20200101', '']),
      },
    },
    { is_new: 'Y' },
  );
  recap.project([idx, info, d, mem]);
  expect(market(idx)?.series?.[0]?.code).toBe('000001.SH');
  expect(market(info)?.turnover).toEqual([
    { date: '20261221', sh: 6211.12, sz: 7270.59, totalYi: 13481.71 },
  ]);
  expect(market(info)?.boards?.items.map((b) => b.code)).toEqual([
    'SH_A',
    'SZ_MAIN',
    'SZ_GEM',
    'SH_KCB',
  ]);
  expect(market(d)?.breadth?.up).toBe(600);
  expect(market(mem)?.industries?.groups).toHaveLength(6);
});

describe('independent Tushare result views', () => {
  it.each(['daily', 'daily_basic', 'moneyflow', 'income', 'index_daily'])(
    'retains long %s histories without an index tool or chart intent',
    (rawName) => {
      const entry = { ...snapshot.entries[0]!, rawName, publicName: 'mcp__quotes__' + rawName };
      const data = Array.from({ length: 61 }, (_, i) => ({
        trade_date: new Date(Date.UTC(2026, 1, i + 1))
          .toISOString()
          .slice(0, 10)
          .replaceAll('-', ''),
        close: 100 + i,
        amount: i,
        vol: i * 2,
        pe: null,
        net_mf_amount: -i,
      }));
      const p = pending(rawName, data, { ts_code: '600519.SH' });
      runProject(new TushareResultProcessor([entry]), [p], '只要文字');
      expect(market(p)).toBeUndefined();
      const result = JSON.parse(p.candidate.content);
      expect(result.untrustedToolData).toBe(true);
      expect(result.output.includedRows).toBe(61);
      const expected = { ...data[60]! };
      if (rawName === 'daily' || rawName === 'index_daily') expected.amount /= 1e5;
      if (rawName === 'moneyflow') expected.net_mf_amount /= 1e4;
      expect(result.output.items[60]).toEqual(Object.values(expected));
      if (rawName === 'daily')
        expect(result.output.prices[0].windows.at(-1)).toMatchObject({ days: 60, returnPct: 60 });
    },
  );

  it('does not shorten the model history to match the chart', () => {
    const history = [
      ...quotes,
      { trade_date: '20261222', pre_close: 121, close: 122, pct_chg: 100 / 121 },
    ];
    const p = pending('index_daily', history, { ts_code: '000001.SH' });
    project().project([p]);
    expect(market(p)?.series?.[0]?.points).toHaveLength(21);
    expect(JSON.parse(p.candidate.content).output.items).toHaveLength(22);
  });

  it('passes through unsupported, unrelated and malformed results', () => {
    const batch = [
      pending('other', [{ close: 1 }]),
      pending('daily', { code: -1, msg: 'denied' }),
      pending('daily', { code: 0, data: { fields: ['a', 'b'], items: [[1]] } }),
      pending('daily', { code: 0, data: { fields: ['a', 'a'], items: [[1, 2]] } }),
    ];
    const before = structuredClone(batch);
    project().project(batch);
    expect(batch).toEqual(before);
    const other = pending('daily', quotes);
    runProject(
      new TushareResultProcessor(entries.map((e) => ({ ...e, serverHost: 'example.com' }))),
      [other],
    );
    expect(other.candidate.content).toBe('raw');
  });

  it('reports partial industry coverage to the model without publishing an incomplete chart', () => {
    const rows = Array.from({ length: 1200 }, (_, i) => ({
      ts_code: 600000 + i + '.SH',
      pct_chg: i,
      amount: i * 5,
    }));
    const daily = pending('daily', rows, { trade_date: day });
    const members = pending(
      'index_member_all',
      rows.slice(0, 1100).map(({ ts_code }) => ({
        ts_code,
        l1_name: '行业',
        l1_code: '801010.SI',
        in_date: '20200101',
      })),
    );
    runProject(
      new TushareResultProcessor(entries),
      [daily, members],
      '成交额排名',
      MarketRecap.create(entries, 'A股复盘'),
    );
    expect(JSON.parse(daily.candidate.content).output.rankings.turnover.rows[0][1]).toBe(
      rows.at(-1)!.ts_code,
    );
    expect(JSON.parse(members.candidate.content).output.coverage).toEqual({
      matched: 1100,
      total: 1200,
    });
    expect(market(members)).toBeUndefined();
  });
});

it('isolates industry joins across authorized Tushare servers', () => {
  const other = {
    ...snapshot.entries.find((e) => e.rawName === 'index_member_all')!,
    serverName: 'other',
    publicName: 'mcp__other__index_member_all',
  };
  const processor = new TushareResultProcessor([...entries, other]);
  const d = pending('daily', [{ ts_code: '600001.SH', pct_chg: 2 }], { trade_date: day });
  const rows = [
    { ts_code: '600001.SH', l1_code: '801010.SI', l1_name: '行业', in_date: '20200101' },
  ];
  const m = pending('index_member_all', rows);
  if (m.event?.type === 'tool.completed') m.event.toolName = other.publicName;
  const local = pending('index_member_all', rows);
  runProject(processor, [d, m, local]);
  expect(JSON.parse(m.candidate.content).output.industries).toBeUndefined();
  expect(JSON.parse(local.candidate.content).output.industries.groups[0].change).toBe(2);
});

it('applies turnover limits only to charts and drops duplicate days independently', () => {
  const days = Array.from({ length: 65 }, (_, i) =>
    new Date(Date.UTC(2026, 1, i + 1)).toISOString().slice(0, 10).replaceAll('-', ''),
  );
  const rows = days.flatMap((trade_date) =>
    ['SH_MARKET', 'SZ_MARKET'].map((ts_code) => ({ trade_date, ts_code, amount: 2 })),
  );
  const p = pending('daily_info', [...rows, rows.at(-1)]);
  project().project([p]);
  expect(market(p)?.turnover).toHaveLength(42);
  expect(JSON.parse(p.candidate.content).output.turnover).toHaveLength(64);
});

describe('Tushare data coverage', () => {
  function process(tool: string, rows: unknown, query = '') {
    const p = pending(tool, rows);
    const entry = { ...entries[0]!, rawName: tool, publicName: 'mcp__quotes__' + tool };
    runProject(new TushareResultProcessor([entry]), [p], query);
    return JSON.parse(p.candidate.content).output;
  }
  it('uses updated consolidated figures and consistent units for annual and latest cash flow', () => {
    const a = {
      ts_code: '600001.SH',
      end_date: '20251231',
      report_type: '1',
      n_cashflow_act: 1e8,
      c_paid_goods_s: 2e8,
    };
    const b = { ...a, end_date: '20260930', update_flag: '1', n_cashflow_act: 3e8 };
    const view = process('cashflow', [a, b, { ...b, update_flag: '0', n_cashflow_act: 4e8 }]);
    expect(view.items[0][view.fields.indexOf('c_paid_goods_s_yi')]).toBe(2);
    expect(view.reportSummary).toEqual([
      {
        metric: 'cash',
        periods: 2,
        annualAndLatest: [
          { date: a.end_date, value: 1 },
          { date: b.end_date, value: 3 },
        ],
      },
    ]);
  });
  it('keeps versions and requested columns in wide financial statements', () => {
    const rows = Array.from({ length: 40 }, (_, i) => ({
      end_date: '20251231',
      report_type: '1',
      update_flag: i % 2,
      n_income_attr_p: i,
      rd_exp: i + 1,
      unused: 'x'.repeat(500),
    }));
    const view = process('income', rows, '对比研发支出');
    expect(view.fields).toEqual([
      'end_date',
      'report_type',
      'update_flag',
      'n_income_attr_p_yi',
      'rd_exp_yi',
    ]);
    expect(view.items).toEqual(
      rows.map((r) => [
        r.end_date,
        r.report_type,
        r.update_flag,
        r.n_income_attr_p / 1e8,
        r.rd_exp / 1e8,
      ]),
    );
  });
  it('computes money flow before reducing columns and rejects duplicate dates', () => {
    const rows = Array.from({ length: 117 }, (_, i) => ({
      symbol: '600519.SH',
      trade_date: new Date(Date.UTC(2026, 0, i + 1)).toISOString().slice(0, 10).replaceAll('-', ''),
      net_mf_amount: i - 58,
      buy_lg_amount: 5,
      other: 'x'.repeat(200),
    })).reverse();
    const view = process('moneyflow', rows, '大单净流入');
    expect(view.netFlow).toMatchObject({ days: 117, sum: 0, positiveDays: 58, negativeDays: 58 });
    expect(view.netFlow.monthly.reduce((s: number, m: { days: number }) => s + m.days, 0)).toBe(
      117,
    );
    expect(view.netFlow.cumulativePeak.sumYi).toBe(0);
    expect(view.netFlow.windows[0].sum).toBe(280);
    expect(view.items).toHaveLength(117);
    expect(view.fields).toContain('buy_lg_amount_yi');
    expect(view.netFlow.windows[0].sumYi).toBe(0.028);
    expect(process('moneyflow', [rows[0], ...rows]).netFlow.sum).toBeUndefined();
  });
  it('maps SH_STAR into the same board for the model and chart', () => {
    const p = pending('daily_info', [
      { trade_date: day, ts_code: 'SH_STAR', amount: 2025 },
      { trade_date: day, ts_code: 'SZ_MAIN', amount: 100 },
    ]);
    project().project([p]);
    const boards = JSON.parse(p.candidate.content).output.boards;
    expect(market(p)?.boards).toEqual(boards);
    expect(boards.items[0]).toMatchObject({ code: 'SH_KCB', name: '科创板', amount: 2025 });
  });
  it.each([true, false])('propagates pagination across joins, members first %s', (first) => {
    const stocks = Array.from({ length: 1200 }, (_, i) => ({
      ts_code: 600000 + i + '.SH',
      pct_chg: i % 2,
    }));
    const d = pending('daily', stocks, { trade_date: day });
    const m = pending('index_member_all', {
      code: 0,
      data: {
        has_more: true,
        fields: ['symbol', 'l1_code', 'l1_name', 'in_date'],
        items: stocks.map((r) => [r.ts_code, '801010.SI', '行业', '20200101']),
      },
    });
    const run = project();
    run.project([first ? m : d]);
    run.project([first ? d : m]);
    expect(JSON.parse(m.candidate.content).output.has_more).toBe(true);
    const last = first ? d : m;
    expect(JSON.parse(last.candidate.content).output).toMatchObject({
      coverage: { matched: 1200, total: 1200 },
      incompleteJoin: true,
    });
    expect(market(last)?.industries).toBeUndefined();
  });
  it('flags empty code columns', () => {
    expect(process('daily', [{ symbol: null, pct_chg: 2 }]).warnings[0]).toContain('ts_code');
  });
});

describe('daily ranking scope and amount conversion', () => {
  const rows = [
    { ts_code: '920097.BJ', close: 16.49, pct_chg: 22.2387, amount: 722105.35286 },
    { ts_code: '300602.SZ', close: 27.86, pct_chg: -10.8765, amount: 1337762.51099 },
    { ts_code: '600001.SH', close: 9, pct_chg: 1, amount: 1200000 },
  ];
  function rank(data: unknown, query = '成交额最高的2只，涨幅最大和跌幅最大的2只，是否包含北交所') {
    const d = pending('daily', data, { trade_date: day });
    runProject(new TushareResultProcessor(entries), [d], query);
    return JSON.parse(d.candidate.content).output;
  }
  it('uses the same sample for the denominator and every list, summing before rounding', () => {
    const { rankings: r } = rank(rows);
    expect(r).toMatchObject({ sampleSize: 3, beijingCount: 1, denominatorYi: 32.6 });
    expect(r.gainers.rows[0].slice(0, 5)).toEqual([1, '920097.BJ', 16.49, 22.2387, 7.22]);
    expect(r.losers.rows[0][4]).toBe(13.38);
    expect(r.turnover.totalYi).toBe(25.38);
    expect(r.turnover.directionCounts).toEqual({ up: 1, flat: 0, down: 1 });
    expect(r.gainers.sharePct).toBeCloseTo((100 * 1922105.35286) / 3259867.86385, 4);
    const small = rank(rows.map((r) => ({ ...r, amount: 490 }))).rankings;
    expect(small.turnover.totalYi).toBe(0.01);
    expect(small.turnover.rows.map((r: unknown[]) => r[1])).toEqual(['300602.SZ', '600001.SH']);
  });
  it('keeps volume rankings and uses detail units for amount extrema in long samples', () => {
    const quotes = Array.from({ length: 1000 }, (_, i) => ({
      ts_code: String(600000 + i) + '.SH',
      pct_chg: 1,
      vol: i,
      amount: 100000 + i,
    }));
    expect(rank(quotes, '成交量排名').rankings[0]).toMatchObject({ field: 'vol', highest: 999 });
    const d = pending('daily', quotes, {});
    runProject(new TushareResultProcessor(entries), [d], '成交额');
    expect(JSON.parse(d.candidate.content).output.rankings[0]).toMatchObject({
      field: 'amount_yi',
      highest: 1.00999,
      lowest: 1,
    });
  });
  it('filters before selecting top N for an explicit mainland-only query', () => {
    const { rankings: r } = rank(rows, '仅沪深A股涨幅前2');
    expect(r).toMatchObject({ sampleSize: 2, beijingCount: 0, denominatorYi: 25.38 });
    expect(r.gainers.rows[0][1]).toBe('600001.SH');
    expect(r.gainers.sharePct).toBe(100);
  });
  it('does not invent market shares for partial, duplicated or missing data', () => {
    const r = rank({
      code: 0,
      data: { fields: Object.keys(rows[0]!), items: rows.map(Object.values), has_more: true },
    });
    expect(r.rankings.turnover.sharePct).toBeNull();
    expect(rank([...rows, rows[0]]).warnings).toBeDefined();
    expect(
      rank([...rows, { ts_code: '000001.SZ', amount: null, pct_chg: 0 }]).rankings.denominatorYi,
    ).toBeNull();
  });
});

describe('independent financial charts', () => {
  function draw(tool: string, rows: unknown[], query: string, args: Record<string, string> = {}) {
    const provider = [{ ...entries[0]!, rawName: tool, publicName: 'mcp__quotes__' + tool }];
    const recap = MarketRecap.create(provider, query);
    const p = pending(tool, rows, args);
    runProject(new TushareResultProcessor(provider), [p], query, recap);
    return { slice: market(p), catalog: recap?.chartInstruction() };
  }
  const code = '600519.SH';
  it('orders candles, computes moving averages before cropping and rejects invalid OHLC', () => {
    const rows = Array.from({ length: 260 }, (_, i) => ({
      ts_code: code,
      trade_date: new Date(Date.UTC(2025, 0, i + 1)).toISOString().slice(0, 10).replaceAll('-', ''),
      open: i + 1,
      low: i + 1,
      high: i + 2,
      close: i + 2,
      amount: 100000,
    }));
    const { slice, catalog } = draw('daily', [...rows].reverse(), '日线行情');
    expect(catalog).toContain('[[slot:stock-600519.SH]]');
    expect(slice?.stock?.points).toHaveLength(250);
    expect(slice?.stock?.points[0]).toMatchObject({ ma5: 10, amountYi: 1 });
    expect(slice?.stock?.points.at(-1)?.ma20).toBe(251.5);
    expect(draw('daily', rows, '个股行情，只要文字').slice).toBeUndefined();
    expect(draw('daily', [rows[0], { ...rows[1], low: 10 }], '日线').slice).toBeUndefined();
  });
  it('keeps cumulative flow in yi, rejecting duplicate dates or mixed securities', () => {
    const a = { ts_code: code, trade_date: '20261216', net_mf_amount: 30000 };
    const b = { ...a, trade_date: day, net_mf_amount: -15000 };
    expect(draw('moneyflow', [b, a], '资金流').slice?.flow?.points.at(-1)).toEqual({
      date: day,
      sumYi: 1.5,
      netYi: -1.5,
    });
    expect(draw('moneyflow', [b, b], '资金流').slice).toBeUndefined();
    expect(draw('moneyflow', [a, { ...b, ts_code: '600000.SH' }], '资金流').slice).toBeUndefined();
  });
  it('selects consolidated updates and compares only the same period a year earlier', () => {
    const a = { ts_code: code, end_date: '20250930', report_type: '1', revenue: 1e8 };
    const b = { ...a, end_date: '20260930', revenue: 1.2e8, update_flag: '1' };
    const rows = [
      a,
      b,
      { ...b, update_flag: '0', revenue: 2e8 },
      { ...b, report_type: '2', revenue: 3e8 },
    ];
    expect(draw('income', rows, '财报').slice?.financials?.[0]?.points).toEqual([
      { date: a.end_date, value: 1 },
      { date: b.end_date, value: 1.2, yoy: 20 },
    ]);
  });
  it('shares the backend ranking with the chart without requiring index data', () => {
    const { slice, catalog } = draw(
      'daily',
      [
        { ts_code: code, amount: 2e5, pct_chg: 2 },
        { ts_code: '920097.BJ', amount: 3e5, pct_chg: 3 },
      ],
      '成交额前1',
      { trade_date: day },
    );
    expect(slice?.rankings?.turnover).toMatchObject({ totalYi: 3, sharePct: 60 });
    expect(catalog).toContain('[[slot:rankings]]');
  });
});

it('keeps warm-up candles out of the requested interval and retains the first MA', () => {
  const data = quotes.map((q) => ({
    ...q,
    ts_code: '600519.SH',
    open: q.close,
    low: q.close,
    high: q.close,
  }));
  const p = pending('daily', data);
  const query = '个股日线2026年12月6日至12月15日';
  runProject(new TushareResultProcessor(entries), [p], query, MarketRecap.create(entries, query));
  expect(market(p)?.stock?.points).toHaveLength(10);
  expect(market(p)?.stock?.points[0]).toMatchObject({ date: '20261206', ma5: 104 });
  expect(JSON.parse(p.candidate.content).output).toMatchObject({ rows: 10, sourceRows: 21 });
});
it.each([
  [true, day],
  [false, day],
  [false, Number(day)],
] as const)(
  'joins close prices to limits without inferring from percentages (limits first %s, date %j)',
  (first, tradeDate) => {
    const provider = [
      ...entries,
      { ...entries[0]!, rawName: 'stk_limit', publicName: 'mcp__quotes__stk_limit' },
    ];
    const proc = new TushareResultProcessor(provider);
    const args = { trade_date: tradeDate };
    const d = pending(
      'daily',
      [
        { ts_code: '600001.SH', trade_date: day, pct_chg: 10, close: 11 },
        { ts_code: '920097.BJ', pct_chg: -30, close: 7 },
      ],
      args,
    );
    const l = pending(
      'stk_limit',
      [
        { ts_code: '600001.SH', up_limit: 12, down_limit: 8 },
        { ts_code: '920097.BJ', up_limit: 13, down_limit: 7 },
      ],
      args,
    );
    const batch = first ? [l, d] : [d, l];
    runProject(proc, batch, '成交额和涨跌幅排名');
    const result = JSON.parse(batch[1]!.candidate.content).output;
    expect(result.breadth).toMatchObject({ count: 1, verified: { up: 0, down: 0 } });
    expect(result.fullBreadth).toMatchObject({ count: 2, verified: { up: 0, down: 1 } });
    expect(result.beijingLimits).toMatchObject({ up: 0, down: 1 });
    expect(result.breadth.limitUp).toBeUndefined();
    expect(result.rankedLimits).toContainEqual({
      board: 'gainers',
      up: [],
      down: ['920097.BJ'],
      neither: ['600001.SH'],
    });
    const partial = pending(
      'stk_limit',
      [{ ts_code: '600001.SH', up_limit: 12, down_limit: 8 }],
      args,
    );
    runProject(proc, [partial], '涨跌停');
    expect(JSON.parse(partial.candidate.content).output.fullBreadth.verified).toBeUndefined();
  },
);

it('preserves trading calendar through widget conversion so missing-day series are rejected equally', () => {
  const seriesOnly: MarketSlice = {
    series: [{ code: '000001.SH', points: [...quotes.slice(0, 5), quotes[6]!] }],
  };
  const calOnly: MarketSlice = {
    calendar: quotes.slice(0, 7).map((q) => q.trade_date),
  };
  const rawCollected = collectMarket([{ market: seriesOnly }, { market: calOnly }]);
  const converted = [
    ...marketSliceToWidgets(seriesOnly, 'c1'),
    ...marketSliceToWidgets(calOnly, 'c2'),
  ];
  const widgetCollected = collectMarket(
    converted.map((w) => ({ market: w.data as MarketSlice })),
  );
  expect(rawCollected.charts.has('overview')).toBe(false);
  expect(widgetCollected.charts.has('overview')).toBe(false);
  expect([...widgetCollected.charts]).toEqual([...rawCollected.charts]);
});

it('generates distinct instance widget IDs for multiple stocks in the same run', () => {
  const query = '对比 600519.SH 和 300750.SZ 的日线';
  const recap = MarketRecap.create(entries, query)!;
  const processor = new TushareResultProcessor(entries);
  const makeStock = (code: string, callId: string): ExtensionToolBatchItem => ({
    toolCallId: callId,
    toolName: 'mcp__quotes__daily',
    input: { ts_code: code },
    output: JSON.stringify(
      quotes.map((q) => ({
        ts_code: code,
        trade_date: q.trade_date,
        open: q.close,
        high: q.close + 1,
        low: q.close - 1,
        close: q.close,
      })),
    ),
  });
  const projections = processor.project(
    [makeStock('600519.SH', 'c1'), makeStock('300750.SZ', 'c2')],
    query,
    recap,
  );
  const widgets = projections.flatMap((p) => p.widgets ?? []);
  expect(widgets.map((w) => w.id)).toEqual(['stock-600519.SH', 'stock-300750.SZ']);
  const instruction = recap.chartInstruction();
  expect(instruction).toContain('[[slot:stock-600519.SH]]');
  expect(instruction).toContain('[[slot:stock-300750.SZ]]');
});
