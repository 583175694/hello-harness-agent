import { describe, expect, it } from 'vitest';
import { createExtensionRegistry, type McpToolDescriptor } from '@harness/agent-extension';
import type { MessageWidget } from '@harness/agent-protocol';
import { TushareResultProcessor, createMarketExtension, isTushareHost } from '../src/index.js';

const tushareDaily: McpToolDescriptor = {
  publicName: 'mcp__quotes__daily',
  serverName: 'quotes',
  serverHost: 'api.tushare.pro',
  rawName: 'daily',
  parameters: {
    type: 'object',
    properties: {
      symbol: { type: 'string' },
      fields: { type: 'array' },
    },
  },
};

describe('createMarketExtension & Tushare middleware', () => {
  it('recognizes Tushare hosts and rewrites ts_code / symbol fields', () => {
    expect(isTushareHost('api.tushare.pro')).toBe(true);
    expect(isTushareHost('t.xiaodefa.top')).toBe(true);
    expect(isTushareHost('api.github.com')).toBe(false);

    const registry = createExtensionRegistry([createMarketExtension()]);
    expect(
      registry.applyBeforeToolCall(tushareDaily, {
        ts_code: '000001.SZ',
        fields: ['symbol', 'close'],
      }),
    ).toEqual({
      symbol: '000001.SZ',
      fields: ['ts_code', 'close'],
    });
  });

  it('falls back to structuredContent when mapped output is (empty)', () => {
    const registry = createExtensionRegistry([createMarketExtension()]);
    const result = registry.applyAfterToolResult(
      tushareDaily,
      { structuredContent: { fields: ['ts_code'], items: [['000001.SZ']] } },
      { status: 'succeeded', output: '(empty)' },
    );
    expect(result).toEqual({
      status: 'succeeded',
      output: JSON.stringify({ fields: ['ts_code'], items: [['000001.SZ']] }),
    });
  });

  it('activates projection & policy for unrelated prompts when Tushare tools exist, without injecting market hints', () => {
    const registry = createExtensionRegistry([createMarketExtension()]);
    const run = registry.createRun({
      tools: [tushareDaily],
      initialUserMessage: '帮我整理今天的待办事项',
    });
    expect(run).not.toBeNull();
    expect(run!.getInitialHints?.()).toEqual([]);
    expect(run!.deferUnphasedTextDuringToolRounds).toBe(false);
    expect(run!.getToolPolicy?.(tushareDaily)).toEqual({
      cache: 'inflight-only',
      traceContent: false,
    });
  });

  it('caps oversized (>3MB) and large unparseable Tushare payloads with restricted previews', () => {
    const processor = new TushareResultProcessor([tushareDaily]);
    const oversized = 'x'.repeat(3_000_010);
    const largeMalformed = '{bad-json-' + 'y'.repeat(5_000);
    const projections = processor.project([
      { toolCallId: 'c1', toolName: tushareDaily.publicName, input: {}, output: oversized },
      { toolCallId: 'c2', toolName: tushareDaily.publicName, input: {}, output: largeMalformed },
    ]);
    expect(projections).toHaveLength(2);
    expect(JSON.parse(projections[0]!.model!.content).output.truncated).toBe(true);
    expect(JSON.parse(projections[1]!.model!.content).output.parseError).toBe(true);
  });

  it('reuses same-day market widgets across turns while blocking cross-security reuse', () => {
    const stockBasic: McpToolDescriptor = {
      publicName: 'mcp__quotes__stock_basic',
      serverName: 'quotes',
      serverHost: 'api.tushare.pro',
      rawName: 'stock_basic',
      parameters: {},
    };
    const historicalWidgets: MessageWidget[] = [
      {
        id: 'rankings',
        type: 'market.rankings',
        version: 1,
        title: '个股排名',
        data: {
          rankings: {
            date: '20261221',
            sampleSize: 1,
            beijingCount: 0,
            denominatorYi: 10,
            turnover: { totalYi: 10, sharePct: 100, rows: [[1, '600519.SH', 1500, 1, 10, null]] },
            gainers: { totalYi: 10, sharePct: 100, rows: [[1, '600519.SH', 1500, 1, 10, null]] },
            losers: { totalYi: 10, sharePct: 100, rows: [[1, '600519.SH', 1500, 1, 10, null]] },
          },
        },
        sources: [{ toolCallId: 'prev-daily' }],
      },
      {
        id: 'stock-600519.SH',
        type: 'market.stock',
        version: 1,
        title: '600519.SH 个股日 K 与量价',
        data: {
          stock: {
            code: '600519.SH',
            points: [
              { date: '20261220', open: 10, high: 11, low: 9, close: 10 },
              { date: '20261221', open: 10, high: 12, low: 10, close: 11 },
            ],
          },
        },
        sources: [{ toolCallId: 'prev-stock' }],
      },
    ];

    const registry = createExtensionRegistry([createMarketExtension()]);

    // Same-day follow-up calling only stock_basic should reuse rankings widget.
    const sameDayRun = registry.createRun({
      tools: [tushareDaily, stockBasic],
      initialUserMessage: '查询2026年12月21日成交额前10的股票',
      historicalWidgets,
    })!;
    const batchProj = sameDayRun.projectResults!(
      [
        {
          toolCallId: 'call-basic',
          toolName: stockBasic.publicName,
          input: { ts_code: '600519.SH' },
          output: JSON.stringify([{ ts_code: '600519.SH', name: '贵州茅台', industry: '白酒' }]),
        },
      ],
      { latestUserMessage: '查询2026年12月21日成交额前10的股票' },
    );
    expect(batchProj.flatMap((p) => p.widgets ?? []).map((w) => w.id)).toContain('rankings');

    // Different stock query must NOT reuse 600519.SH widget.
    const diffStockRun = registry.createRun({
      tools: [tushareDaily, stockBasic],
      initialUserMessage: '看看 300750.SZ 宁德时代的日线',
      historicalWidgets,
    })!;
    expect(
      diffStockRun.resolveReusableWidgets?.('[[slot:stock-600519.SH]]', new Set()),
    ).toEqual([]);

    // Same stock, different month / chart type ("11月资金流只要资金流图") must NOT reuse Dec daily K-line.
    const diffIntentRun = registry.createRun({
      tools: [tushareDaily, stockBasic],
      initialUserMessage: '查询 600519.SH 11月资金流，只要资金流图',
      historicalWidgets,
    })!;
    expect(
      diffIntentRun.resolveReusableWidgets?.('[[slot:stock-600519.SH]]', new Set()),
    ).toEqual([]);

    // Zero-tool follow-up on same day should resolve cited widgets with placement='none'.
    const zeroToolRun = registry.createRun({
      tools: [tushareDaily, stockBasic],
      initialUserMessage: '复用 20261221 的榜单结果，只展示榜单',
      historicalWidgets,
    })!;
    const resolved = zeroToolRun.resolveReusableWidgets?.('[[slot:rankings]]', new Set());
    expect(resolved).toHaveLength(1);
    expect(resolved?.[0]?.id).toBe('rankings');
    expect(resolved?.[0]?.fallback?.placement).toBe('none');
  });

  it('caps large valid JSON (>20,000 rows) rejected by normalize with bounded fallback preview', () => {
    const processor = new TushareResultProcessor([tushareDaily]);
    const rows = Array.from({ length: 20_001 }, (_, i) => ({
      ts_code: `${String(600000 + (i % 1000)).padStart(6, '0')}.SH`,
      close: 10,
    }));
    const projections = processor.project([
      {
        toolCallId: 'c-big',
        toolName: tushareDaily.publicName,
        input: {},
        output: JSON.stringify(rows),
      },
    ]);
    expect(projections).toHaveLength(1);
    expect(JSON.parse(projections[0]!.model!.content).output.normalizedRejected).toBe(true);
  });

  it('auto-completes required chart columns when index_daily specifies custom fields', () => {
    const registry = createExtensionRegistry([createMarketExtension()]);
    const indexDaily: McpToolDescriptor = {
      publicName: 'mcp__stock_api__index_daily',
      serverName: 'stock_api',
      serverHost: 't.xiaodefa.top',
      rawName: 'index_daily',
      parameters: { type: 'object', properties: { symbol: { type: 'string' }, fields: { type: 'array' } } },
    };
    const next = registry.applyBeforeToolCall(indexDaily, {
      symbol: '000001.SH',
      fields: ['trade_date', 'open', 'close', 'pct_chg'],
    });
    expect(next.fields).toEqual(['trade_date', 'open', 'close', 'pct_chg', 'pre_close']);
  });
});
