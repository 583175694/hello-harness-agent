import { dailyRankings } from './rankings';
import type { RunMcpSnapshot } from '../../mcp/mcp.types';
import type { PendingToolResult } from '../pending-tool-result';
import type { MarketRecap } from '../market-recap';
import { date, MarketAnalytics, type Statistics } from './analytics';
import { supportsTushare } from '../../mcp/tushare-endpoints';
import { dataWarnings, normalize, requestedRange, dateView, type Row } from './dataset';
import { projectChart } from './chart';
import { projectModel, smallerMarketViews } from './model';

export class TushareResultProcessor {
  private readonly servers = new Map<string, MarketAnalytics>();
  private readonly entries = new Map<string, { serverName: string; rawName: string }>();
  constructor(snapshot?: RunMcpSnapshot) {
    for (const entry of snapshot?.entries ?? []) {
      if (supportsTushare(entry)) this.entries.set(entry.publicName, entry);
    }
  }

  project(batch: PendingToolResult[], query = '', recap?: MarketRecap) {
    for (const { event, candidate } of batch) {
      if (event?.type !== 'tool.completed') continue;
      const entry = this.entries.get(event.toolName);
      if (!entry || typeof event.output !== 'string' || event.output.length > 3_000_000) continue;
      const { serverName, rawName } = entry;
      const input = (event.input ?? {}) as Row;
      // MCP accepts numeric dates, while Tushare rows use YYYYMMDD strings.
      const args =
        typeof input.trade_date === 'number' && date(String(input.trade_date))
          ? { ...input, trade_date: String(input.trade_date) }
          : input;
      let data;
      try {
        data = normalize(JSON.parse(event.output));
      } catch {
        continue;
      }
      if (!data) continue;
      const analytics = this.servers.get(serverName) ?? new MarketAnalytics();
      this.servers.set(serverName, analytics);
      const requested =
        (rawName === 'daily' || rawName === 'moneyflow') && !args.trade_date
          ? requestedRange(query)
          : undefined;
      const range =
        requested && date(requested.start) && date(requested.end) ? requested : undefined;
      const display = range ? dateView(data, range) : data;
      const warnings = dataWarnings(rawName, data);
      let stats: Statistics = {};
      try {
        const dailyRanks = rawName === 'daily' ? dailyRankings(data, args, query) : undefined;
        if (rawName === 'daily' && !args.ts_code && !args.symbol)
          analytics.rememberRankings(dailyRanks);
        stats = analytics.calculate(rawName, data, args);
        if (dailyRanks) stats.dailyRanks = dailyRanks;
      } catch {
        warnings.push('统计计算失败');
      }
      try {
        if (
          stats.incompleteJoin ||
          (stats.coverage && stats.coverage.matched < stats.coverage.total)
        )
          warnings.push('成分或行情未覆盖全部样本，仅供局部分析，不得给出全市场行业排名。');
        const output = display.length
          ? projectModel(rawName, display, args, stats, query, warnings)
          : { endpoint: rawName, rows: 0, warning: '查询结果未覆盖指定日期区间' };
        if (display !== data)
          Object.assign(output, { sourceRows: data.length, requestedRange: range });
        candidate.content = JSON.stringify({ ok: true, untrustedToolData: true, output });
        candidate.smallerViews = (content) => smallerMarketViews(content, query);
      } catch {
        warnings.push('模型投影失败，沿用原结果');
      }
      if (recap?.server === serverName) {
        try {
          const chart = projectChart(
            rawName,
            rawName === 'daily' ? data : display,
            args,
            stats,
            range,
          );
          if (chart) {
            event.market = chart;
            recap.record(chart);
          }
        } catch {
          warnings.push('图表投影失败');
        }
      }
      // The event becomes both the Workbench preview and the archive input.
      event.output = JSON.stringify({
        endpoint: rawName,
        rows: data.length,
        fields: data.fields,
        coverage: stats.coverage,
        has_more: data.hasMore,
        chart: !!event.market,
        warnings,
        preview: data
          .values(0)
          .map((v) =>
            typeof v === 'string'
              ? v.slice(0, 80)
              : typeof v === 'object' && v !== null
                ? '[…]'
                : v,
          ),
        note: '仅展示首行预览，未归档完整行情。',
      });
    }
  }
}
