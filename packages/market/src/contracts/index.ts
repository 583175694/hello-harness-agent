import type { MessageWidget } from '@harness/agent-protocol';
import {
  collectMarket,
  indexLabels,
  indexSeriesSchema,
  marketChartTitles,
  marketSliceSchema,
  marketWindow,
  type IndexSeries,
  type MarketChartId,
  type MarketSlice,
} from './market-schema.js';

export const MARKET_WIDGET_TYPES = {
  stock: 'market.stock',
  flow: 'market.flow',
  financials: 'market.financials',
  rankings: 'market.rankings',
  overview: 'market.overview',
  index: 'market.index',
  boards: 'market.boards',
  breadth: 'market.breadth',
  industries: 'market.industries',
  names: 'market.names',
  turnover: 'market.turnover',
  calendar: 'market.calendar',
} as const;

export type MarketWidgetType = (typeof MARKET_WIDGET_TYPES)[keyof typeof MARKET_WIDGET_TYPES];

const PRIMARY_APPEND_PRIORITIES: Partial<Record<MarketChartId, number>> = {
  flow: 10,
  financials: 20,
  rankings: 30,
  stock: 40,
};

const SECONDARY_APPEND_PRIORITIES: Partial<Record<MarketChartId, number>> = {
  overview: 50,
  breadth: 60,
  boards: 70,
};

function widgetTypeForChart(id: MarketChartId): MarketWidgetType {
  switch (id) {
    case 'stock':
      return MARKET_WIDGET_TYPES.stock;
    case 'flow':
      return MARKET_WIDGET_TYPES.flow;
    case 'financials':
      return MARKET_WIDGET_TYPES.financials;
    case 'rankings':
      return MARKET_WIDGET_TYPES.rankings;
    case 'overview':
      return MARKET_WIDGET_TYPES.overview;
    case 'boards':
      return MARKET_WIDGET_TYPES.boards;
    case 'breadth':
      return MARKET_WIDGET_TYPES.breadth;
    case 'industries':
      return MARKET_WIDGET_TYPES.industries;
    default:
      return MARKET_WIDGET_TYPES.index;
  }
}

function slicePartForChart(slice: MarketSlice, id: MarketChartId): MarketSlice {
  switch (id) {
    case 'stock':
      return { stock: slice.stock };
    case 'flow':
      return { flow: slice.flow };
    case 'financials':
      return { financials: slice.financials };
    case 'rankings':
      return { rankings: slice.rankings, ...(slice.names ? { names: slice.names } : {}) };
    case 'overview':
      return {
        ...(slice.series ? { series: slice.series } : {}),
        ...(slice.turnover ? { turnover: slice.turnover } : {}),
        ...(slice.calendar ? { calendar: slice.calendar } : {}),
      };
    case 'boards':
      return {
        boards: slice.boards,
        ...(slice.turnover ? { turnover: slice.turnover } : {}),
      };
    case 'breadth':
      return { breadth: slice.breadth, ...(slice.fullBreadth ? { fullBreadth: slice.fullBreadth } : {}) };
    case 'industries':
      return { industries: slice.industries };
    default:
      return {
        series: slice.series?.filter((s) => s.code === id),
        ...(slice.turnover ? { turnover: slice.turnover } : {}),
        ...(slice.calendar ? { calendar: slice.calendar } : {}),
      };
  }
}

function instanceWidgetId(
  slice: MarketSlice,
  chartId: MarketChartId,
  preserveLegacyIds: boolean,
): { id: string; title: string } {
  const baseTitle = marketChartTitles[chartId];
  if (preserveLegacyIds) return { id: chartId, title: baseTitle };
  if (chartId === 'stock' && slice.stock?.code) {
    return { id: `stock-${slice.stock.code}`, title: `${slice.stock.code} ${baseTitle}` };
  }
  if (chartId === 'flow' && slice.flow?.code) {
    return { id: `flow-${slice.flow.code}`, title: `${slice.flow.code} ${baseTitle}` };
  }
  if (chartId === 'financials' && slice.financials?.[0]?.code) {
    const code = slice.financials[0].code;
    return { id: `financials-${code}`, title: `${code} ${baseTitle}` };
  }
  return { id: chartId, title: baseTitle };
}

/** Convert a single MarketSlice into generic MessageWidget instances. */
export function marketSliceToWidgets(
  slice: MarketSlice,
  toolCallId?: string,
  options?: { preserveLegacyIds?: boolean },
): MessageWidget[] {
  const preserveLegacyIds = options?.preserveLegacyIds ?? false;
  const { charts } = collectMarket([{ market: slice }]);
  const sources = toolCallId ? [{ toolCallId }] : undefined;
  const widgets: MessageWidget[] = [];
  for (const chartId of charts) {
    const primaryPriority = PRIMARY_APPEND_PRIORITIES[chartId];
    const secondaryPriority = SECONDARY_APPEND_PRIORITIES[chartId];
    const placement =
      primaryPriority !== undefined
        ? 'append'
        : secondaryPriority !== undefined
          ? 'append-if-empty'
          : 'none';
    const priority = primaryPriority ?? secondaryPriority;
    const { id, title } = instanceWidgetId(slice, chartId, preserveLegacyIds);
    widgets.push({
      id,
      type: widgetTypeForChart(chartId),
      version: 1,
      title,
      data: slicePartForChart(slice, chartId),
      fallback: {
        text: `【${title}】`,
        placement,
        ...(priority !== undefined ? { priority } : {}),
      },
      ...(sources ? { sources } : {}),
    });
  }
  // Carry standalone stock names map when stock_basic arrives without rankings in the same call.
  if (slice.names && !charts.has('rankings')) {
    widgets.push({
      id: 'market:names',
      type: MARKET_WIDGET_TYPES.names,
      version: 1,
      title: '证券名称映射',
      data: { names: slice.names },
      fallback: { placement: 'none' },
      ...(sources ? { sources } : {}),
    });
  }
  // Carry standalone turnover when daily_info arrives without boards or index series.
  if (slice.turnover && !charts.has('overview') && !charts.has('boards')) {
    widgets.push({
      id: 'market:turnover',
      type: MARKET_WIDGET_TYPES.turnover,
      version: 1,
      title: '市场成交额',
      data: { turnover: slice.turnover },
      fallback: { placement: 'none' },
      ...(sources ? { sources } : {}),
    });
  }
  // Carry standalone trading calendar when trade_cal arrives separately from index_daily.
  if (slice.calendar?.length && !charts.has('overview')) {
    widgets.push({
      id: 'market:calendar',
      type: MARKET_WIDGET_TYPES.calendar,
      version: 1,
      title: '交易日历',
      data: { calendar: slice.calendar },
      fallback: { placement: 'none' },
      ...(sources ? { sources } : {}),
    });
  }
  // Carry industries when index_member_all arrives separately from daily breadth.
  if (slice.industries && !charts.has('industries')) {
    widgets.push({
      id: 'industries',
      type: MARKET_WIDGET_TYPES.industries,
      version: 1,
      title: marketChartTitles.industries,
      data: { industries: slice.industries },
      fallback: { placement: 'none' },
      ...(sources ? { sources } : {}),
    });
  }
  return widgets;
}

/** Convert legacy persisted `{ market, toolCallId }` records into MessageWidget[]. */
export function legacyMarketSlicesToWidgets(
  slices: ReadonlyArray<{ market?: unknown; toolCallId?: string }>,
): MessageWidget[] {
  return slices.flatMap((item) => {
    const parsed = marketSliceSchema.safeParse(item.market);
    return parsed.success
      ? marketSliceToWidgets(parsed.data, item.toolCallId, { preserveLegacyIds: true })
      : [];
  });
}

export function isMarketWidgetType(type: string): boolean {
  return type.startsWith('market.');
}

export {
  collectMarket,
  indexLabels,
  indexSeriesSchema,
  marketChartTitles,
  marketSliceSchema,
  marketWindow,
  type IndexSeries,
  type MarketChartId,
  type MarketSlice,
};
