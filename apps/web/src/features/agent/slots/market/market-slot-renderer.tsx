import { useMemo } from 'react';
import {
  collectMarket,
  isMarketWidgetType,
  MARKET_WIDGET_TYPES,
  type MarketChartId,
  type MarketSlice,
} from '@harness/market/contracts';
import type { ToolCallView } from '../../model/types';
import type { SlotRendererProps } from '../slot-registry';
import { MarketChart } from '../../components/market-chart';

function chartIdForWidget(widgetType: string, widgetData: MarketSlice, widgetId: string): MarketChartId {
  switch (widgetType) {
    case MARKET_WIDGET_TYPES.stock:
      return 'stock';
    case MARKET_WIDGET_TYPES.flow:
      return 'flow';
    case MARKET_WIDGET_TYPES.financials:
      return 'financials';
    case MARKET_WIDGET_TYPES.rankings:
      return 'rankings';
    case MARKET_WIDGET_TYPES.overview:
      return 'overview';
    case MARKET_WIDGET_TYPES.boards:
      return 'boards';
    case MARKET_WIDGET_TYPES.breadth:
      return 'breadth';
    case MARKET_WIDGET_TYPES.industries:
      return 'industries';
    case MARKET_WIDGET_TYPES.index:
      return widgetData.series?.[0]?.code ?? (widgetId as MarketChartId);
    default:
      return widgetId as MarketChartId;
  }
}

export default function MarketSlotRenderer({
  widget,
  allWidgets,
  executions,
  actions,
}: SlotRendererProps) {
  const widgetData = widget.data as MarketSlice;
  const isSingleSecurityWidget =
    widget.type === MARKET_WIDGET_TYPES.stock ||
    widget.type === MARKET_WIDGET_TYPES.flow ||
    widget.type === MARKET_WIDGET_TYPES.financials;

  const market = useMemo(() => {
    const completed = executions.filter((t) => t.status === 'completed');
    // Independent per-security widgets render directly from their own widget.data
    // so multiple securities (e.g. stock-600519.SH & stock-300750.SZ) never overwrite each other.
    if (isSingleSecurityWidget) {
      return collectMarket([{ market: widgetData } as unknown as ToolCallView & { market?: MarketSlice }]);
    }
    const widgetSlices = allWidgets
      .filter((w) => isMarketWidgetType(w.type))
      .map((w) => {
        const sourceId = w.sources?.[0]?.toolCallId;
        const tool = sourceId ? completed.find((t) => t.toolCallId === sourceId) : undefined;
        return {
          ...(tool ?? {}),
          market: w.data as MarketSlice,
        };
      });
    const sourceItems = widgetSlices.length
      ? widgetSlices
      : completed.filter((t) => Boolean(t.market));
    return collectMarket(sourceItems as Array<ToolCallView & { market?: MarketSlice }>);
  }, [allWidgets, executions, isSingleSecurityWidget, widgetData]);

  const chartId = chartIdForWidget(widget.type, widgetData, widget.id);
  if (!market.charts.has(chartId)) {
    return (
      <div className="rounded-lg border border-border-subtle bg-surface-subtle px-3 py-2 text-xs text-text-secondary">
        {widget.fallback?.text ?? widget.title}
      </div>
    );
  }

  return (
    <MarketChart
      chart={chartId}
      market={market}
      onFocus={(target) => actions.openDetail(target)}
    />
  );
}
