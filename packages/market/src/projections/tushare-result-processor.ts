import type {
  ExtensionToolBatchItem,
  McpToolDescriptor,
  ToolResultProjection,
} from '@harness/agent-extension';
import { supportsTushare } from '../adapters/tushare/endpoints.js';
import { date, MarketAnalytics, type Statistics } from '../analytics/analytics.js';
import { dataWarnings, dateView, normalize, requestedRange, type Row } from '../analytics/dataset.js';
import { dailyRankings } from '../analytics/rankings.js';
import { marketSliceToWidgets } from '../contracts/index.js';
import type { MarketRecap } from '../prompts/market-recap.js';
import { projectChart } from './chart.js';
import { projectModel, smallerMarketViews } from './model.js';

const LARGE_UNPARSED_THRESHOLD = 4_000;

function boundedFallbackProjection(
  toolCallId: string,
  rawName: string,
  rawOutput: string,
  warnings: string[],
  flags: Record<string, boolean>,
): ToolResultProjection {
  const summary = {
    endpoint: rawName,
    ...flags,
    rawLength: rawOutput.length,
    warnings,
    preview: rawOutput.slice(0, 500),
  };
  return {
    toolCallId,
    model: {
      content: JSON.stringify({ ok: true, untrustedToolData: true, output: summary }),
    },
    preview: {
      content: JSON.stringify(summary),
    },
  };
}

export class TushareResultProcessor {
  private readonly servers = new Map<string, MarketAnalytics>();
  private readonly entries = new Map<string, { serverName: string; rawName: string }>();

  constructor(tools: ReadonlyArray<McpToolDescriptor> = []) {
    for (const entry of tools) {
      if (supportsTushare(entry)) {
        this.entries.set(entry.publicName, {
          serverName: entry.serverName,
          rawName: entry.rawName,
        });
      }
    }
  }

  project(
    batch: ReadonlyArray<ExtensionToolBatchItem>,
    query = '',
    recap?: MarketRecap,
  ): ToolResultProjection[] {
    const projections: ToolResultProjection[] = [];
    for (const item of batch) {
      const entry = this.entries.get(item.toolName);
      if (!entry || typeof item.output !== 'string') continue;
      const { serverName, rawName } = entry;
      if (item.output.length > 3_000_000) {
        projections.push(
          boundedFallbackProjection(
            item.toolCallId,
            rawName,
            item.output,
            ['原始行情数据超过单次处理上限（3MB），已截断为受限预览，请缩小日期或标的查询范围。'],
            { truncated: true },
          ),
        );
        continue;
      }
      const input = (item.input ?? {}) as Row;
      // MCP accepts numeric dates, while Tushare rows use YYYYMMDD strings.
      const args =
        typeof input.trade_date === 'number' && date(String(input.trade_date))
          ? { ...input, trade_date: String(input.trade_date) }
          : input;
      let data;
      try {
        data = normalize(JSON.parse(item.output));
      } catch {
        if (item.output.length > LARGE_UNPARSED_THRESHOLD) {
          projections.push(
            boundedFallbackProjection(
              item.toolCallId,
              rawName,
              item.output,
              ['Tushare 返回报文解析失败且体积过大，已截断为受限预览。'],
              { parseError: true },
            ),
          );
        }
        continue;
      }
      if (!data) {
        if (item.output.length > LARGE_UNPARSED_THRESHOLD) {
          projections.push(
            boundedFallbackProjection(
              item.toolCallId,
              rawName,
              item.output,
              ['Tushare 返回数据超出标准化限制（如行数超过上限），已截断为受限预览，请缩小查询范围。'],
              { normalizedRejected: true },
            ),
          );
        }
        continue;
      }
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
        if (rawName === 'daily' && !args.ts_code && !args.symbol) {
          analytics.rememberRankings(dailyRanks);
        }
        stats = analytics.calculate(rawName, data, args);
        if (dailyRanks) stats.dailyRanks = dailyRanks;
      } catch {
        warnings.push('统计计算失败');
      }
      let modelProjection: ToolResultProjection['model'];
      try {
        if (
          stats.incompleteJoin ||
          (stats.coverage && stats.coverage.matched < stats.coverage.total)
        ) {
          warnings.push('成分或行情未覆盖全部样本，仅供局部分析，不得给出全市场行业排名。');
        }
        const output = display.length
          ? projectModel(rawName, display, args, stats, query, warnings)
          : { endpoint: rawName, rows: 0, warning: '查询结果未覆盖指定日期区间' };
        if (display !== data) {
          Object.assign(output, { sourceRows: data.length, requestedRange: range });
        }
        modelProjection = {
          content: JSON.stringify({ ok: true, untrustedToolData: true, output }),
          smallerViews: (content) => smallerMarketViews(content, query),
        };
      } catch {
        warnings.push('模型投影失败，已返回受限预览');
        // Never fall back to raw multi-thousand-row tables when projection fails.
        modelProjection = {
          content: JSON.stringify({
            ok: true,
            untrustedToolData: true,
            output: {
              endpoint: rawName,
              rows: data.length,
              fields: data.fields,
              warnings,
            },
          }),
        };
      }
      let widgets: ReturnType<typeof marketSliceToWidgets> | undefined;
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
            widgets = marketSliceToWidgets(chart, item.toolCallId);
            recap.record(chart, widgets);
          }
        } catch {
          warnings.push('图表投影失败');
        }
      }
      // The preview becomes both the Workbench preview and the archive input.
      const previewContent = JSON.stringify({
        endpoint: rawName,
        rows: data.length,
        fields: data.fields,
        coverage: stats.coverage,
        has_more: data.hasMore,
        chart: Boolean(widgets?.length),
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
      projections.push({
        toolCallId: item.toolCallId,
        model: modelProjection,
        preview: { content: previewContent },
        ...(widgets?.length ? { widgets } : {}),
      });
    }
    return projections;
  }
}
