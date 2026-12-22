import { lazy } from 'react';
import { MARKET_WIDGET_TYPES, marketSliceSchema } from '@harness/market/contracts';
import { registerSlotRenderer } from './slot-registry';

const LazyMarketSlotRenderer = lazy(() => import('./market/market-slot-renderer'));
const LazyBarChartWidget = lazy(() => import('./bi/bar-chart'));

function isValidBarData(data: unknown): boolean {
  if (!data || typeof data !== 'object') return false;
  const obj = data as Record<string, unknown>;
  return (
    Array.isArray(obj.categories) &&
    obj.categories.length > 0 &&
    Array.isArray(obj.values) &&
    obj.values.length > 0
  );
}

let registered = false;

export function ensureDefaultSlotsRegistered(): void {
  if (registered) return;
  registered = true;

  for (const type of [
    MARKET_WIDGET_TYPES.stock,
    MARKET_WIDGET_TYPES.flow,
    MARKET_WIDGET_TYPES.financials,
    MARKET_WIDGET_TYPES.rankings,
    MARKET_WIDGET_TYPES.overview,
    MARKET_WIDGET_TYPES.index,
    MARKET_WIDGET_TYPES.boards,
    MARKET_WIDGET_TYPES.breadth,
    MARKET_WIDGET_TYPES.industries,
  ]) {
    registerSlotRenderer({
      type,
      version: 1,
      validate: (data) => marketSliceSchema.safeParse(data).success,
      component: LazyMarketSlotRenderer,
    });
  }

  registerSlotRenderer({
    type: 'bi.bar',
    version: 1,
    validate: isValidBarData,
    component: LazyBarChartWidget,
  });
}
