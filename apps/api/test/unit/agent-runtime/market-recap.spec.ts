import { describe, expect, it } from 'vitest';
import { assistantContentBlockSchema, externalToolResultSchema } from '@harness/agent-protocol';
import { MarketRecap } from '../../../src/agent-runtime/market-recap';
import type { PendingToolResult } from '../../../src/agent-runtime/pending-tool-result';
import { ConversationBlockCollector } from '../../../src/projection/conversation-block.collector';

const snapshot = {
  catalogGeneration: 1,
  serverInstructions: [],
  latchedServerNames: ['quotes'],
  serverIcons: [],
  serverToolPolicy: [],
  entries: ['daily_info', 'index_daily', 'index_member_all', 'daily', 'trade_cal'].map(
    (rawName) => ({
      rawName,
      serverName: 'quotes',
      tushare: true,
      publicName: 'mcp__quotes__' + rawName,
      description: '',
      parameters: {},
      boundGeneration: 1,
      defaultApproval: 'auto_execute' as const,
      toolCallTimeoutMs: 5000,
    }),
  ),
};
const project = () => MarketRecap.create(snapshot, 'A 股复盘')!;
const day = '20261217';
function pending(tool: string, data: unknown, input: unknown = {}) {
  const toolName = 'mcp__quotes__' + tool;
  const event = {
    type: 'tool.completed' as const,
    toolCallId: tool,
    toolName,
    input,
    output: JSON.stringify(data),
    completedAt: new Date().toISOString(),
    durationMs: 1,
    roundId: 'round',
    roundSequence: 1,
    blockSequence: 1,
  };
  return {
    event,
    candidate: { toolName, toolCallId: tool, content: 'raw' },
    summary: { toolName, toolCallId: tool, status: 'succeeded' },
  } as PendingToolResult;
}
function market(p: PendingToolResult) {
  return p.event?.type === 'tool.completed' ? p.event.market : undefined;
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
        { ...snapshot, entries: snapshot.entries.map((t) => ({ ...t, tushare: false })) },
        'A股复盘',
      ),
    ).toBeUndefined();
    expect(MarketRecap.create(snapshot, 'A股复盘，只要文字')).toBeUndefined();
    expect(MarketRecap.create(snapshot, '你好')).toBeUndefined();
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
    const blocks = new ConversationBlockCollector('msg');
    blocks.startTool({
      toolName: 'mcp__quotes__index_daily',
      roundSequence: 1,
      blockSequence: 0,
      roundId: '1',
      summary: '',
      startedAt: new Date().toISOString(),
      toolCallId: 't',
    });
    blocks.completeTool({
      toolCallId: 't',
      completedAt: new Date().toISOString(),
      durationMs: 10,
      summary: '收盘行情',
      market: m,
    });
    expect(
      assistantContentBlockSchema.parse(JSON.parse(JSON.stringify(blocks.snapshot()[0]))),
    ).toMatchObject({ market: live.market });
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
      expect(p.candidate.content).toBe('raw');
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
    expect(market(p)?.turnover).toEqual([{ date: day, sh: 5, sz: 6 }]);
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
      expect(d.candidate.content.length).toBeLessThan(1000);
      expect(
        JSON.stringify(d.event?.type === 'tool.completed' && d.event.output).length,
      ).toBeGreaterThan(131072);
    },
  );
});
it('publishes only verified views and closes a fully sourced simple recap, not compound requests', () => {
  const recap = project();
  expect(recap.chartInstruction()).toBeUndefined();
  recap.project([pending('index_daily', quotes, { ts_code: '000001.SH' })]);
  const catalog = recap.chartInstruction();
  expect(catalog).toContain('[[chart:000001.SH]]');
  expect(catalog).not.toContain('[[chart:399001.SZ]]');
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
  expect(recap.chartInstruction()).toContain('[[chart:industries]]');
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
  const stocks = Array.from({ length: 1200 }, (_, i) => [600000 + i + '.SH', '20261221', i % 2 ? 1 : -1]);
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
  expect(market(info)?.turnover).toEqual([{ date: '20261221', sh: 6211.12, sz: 7270.59 }]);
  expect(market(info)?.boards?.items.map((b) => b.code)).toEqual([
    'SH_A',
    'SZ_MAIN',
    'SZ_GEM',
    'SH_KCB',
  ]);
  expect(market(d)?.breadth?.up).toBe(600);
  expect(market(mem)?.industries?.groups).toHaveLength(6);
});
