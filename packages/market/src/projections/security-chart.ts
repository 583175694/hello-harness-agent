import type { MarketSlice } from '../contracts/market-schema.js';
import { date } from '../analytics/analytics.js';
import type { Dataset, Row } from '../analytics/dataset.js';
import { round } from '../analytics/rankings.js';

const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

export function securityChart(
  tool: string,
  data: Dataset,
  args: Row,
  range?: { start: string; end: string },
): MarketSlice | undefined {
  if (!['daily', 'moneyflow'].includes(tool) || data.length < 2) return;
  const symbol = (i: number) =>
    data.get(i, 'ts_code') ?? data.get(i, 'symbol') ?? args.ts_code ?? args.symbol;
  const code = symbol(0);
  if (typeof code !== 'string' || !/^\d{6}\.(SH|SZ|BJ)$/.test(code)) return;
  for (let i = 1; i < data.length; i++) if (symbol(i) !== code) return;

  const days = new Map<string, number>();
  for (let i = 0; i < data.length; i++) {
    const day = data.get(i, 'trade_date');
    if (!date(day) || days.has(day)) return;
    days.set(day, i);
  }
  const dates = [...days.keys()].sort();
  if (tool === 'moneyflow') {
    let sum = 0;
    const points = [];
    for (const day of dates) {
      const net = data.get(days.get(day)!, 'net_mf_amount');
      if (!number(net)) return;
      sum += net;
      points.push({ date: day, netYi: round(net / 1e4, 6), sumYi: round(sum / 1e4, 6) });
    }
    return { flow: { code, start: dates[0]!, points: points.slice(-250) } };
  }
  const closes: number[] = [];
  const points = [];
  const ma = (n: number) =>
    closes.length < n ? undefined : round(closes.slice(-n).reduce((s, v) => s + v, 0) / n, 4);
  for (const day of dates.filter((day) => !range || day <= range.end).slice(-269)) {
    const get = (field: string) => data.get(days.get(day)!, field);
    const open = get('open'),
      close = get('close'),
      high = get('high'),
      low = get('low');
    if (
      !number(open) ||
      !number(close) ||
      !number(high) ||
      !number(low) ||
      low <= 0 ||
      high < Math.max(open, close) ||
      low > Math.min(open, close)
    )
      return;
    closes.push(close);
    if (range && day < range.start) continue;
    const amount = get('amount'),
      vol = get('vol');
    points.push({
      date: day,
      open,
      high,
      low,
      close,
      ma5: ma(5),
      ma20: ma(20),
      amountYi: number(amount) && amount >= 0 ? round(amount / 1e5, 8) : undefined,
      vol: number(vol) && vol >= 0 ? vol : undefined,
    });
  }
  return { stock: { code, points: points.slice(-250) } };
}
