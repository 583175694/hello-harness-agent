import type { MarketSlice } from '@harness/agent-protocol';
import { date } from './analytics';
import type { Dataset, Row } from './dataset';
import { round } from './rankings';

type Report = NonNullable<MarketSlice['financials']>[number];
const number = (v: unknown): v is number => typeof v === 'number' && Number.isFinite(v);

function financials(tool: string, code: string, data: Dataset) {
  // Keep one consolidated version per period. Never mix single-quarter statements.
  const versions = new Map<string, { i: number; key: string }>();
  for (let i = 0; i < data.length; i++) {
    const end = data.get(i, 'end_date');
    const type = data.get(i, 'report_type');
    if (!date(end) || !/(0331|0630|0930|1231)$/.test(end) || (type != null && String(type) !== '1'))
      continue;
    const ann = data.get(i, 'f_ann_date') ?? data.get(i, 'ann_date');
    const key = (date(ann) ? ann : '') + String(data.get(i, 'update_flag') ?? '');
    if (!versions.has(end) || key > versions.get(end)!.key) versions.set(end, { i, key });
  }
  const reports: Report[] = [];
  function add(metric: Report['metric'], field: string) {
    const values = new Map<string, number>();
    for (const end of [...versions.keys()].sort()) {
      const i = versions.get(end)!.i;
      const value = data.get(i, field);
      if (!number(value)) continue;
      if (metric === 'debt') {
        const assets = data.get(i, 'total_assets');
        if (number(assets) && assets > 0) values.set(end, (value / assets) * 100);
      } else values.set(end, value / 1e8);
    }
    const points = [...values].slice(-40).map(([date, value]) => {
      const prior = values.get(String(Number(date) - 10000));
      return {
        date,
        value: round(value, 6),
        yoy:
          metric !== 'debt' && prior !== undefined && prior > 0
            ? round((value / prior - 1) * 100, 4)
            : undefined,
      };
    });
    if (points.length >= 2) reports.push({ code, metric, points });
  }
  if (tool === 'income') {
    add('revenue', data.fields.includes('revenue') ? 'revenue' : 'total_revenue');
    add('profit', 'n_income_attr_p');
  }
  if (tool === 'balancesheet') add('debt', 'total_liab');
  if (tool === 'cashflow') add('cash', 'n_cashflow_act');
  if (reports.length) return { financials: reports };
}

export function securityChart(tool: string, data: Dataset, args: Row): MarketSlice | undefined {
  if (
    !['daily', 'moneyflow', 'income', 'balancesheet', 'cashflow'].includes(tool) ||
    data.length < 2
  )
    return;
  const symbol = (i: number) =>
    data.get(i, 'ts_code') ?? data.get(i, 'symbol') ?? args.ts_code ?? args.symbol;
  const code = symbol(0);
  if (typeof code !== 'string' || !/^\d{6}\.(SH|SZ|BJ)$/.test(code)) return;
  for (let i = 1; i < data.length; i++) if (symbol(i) !== code) return;
  if (tool !== 'daily' && tool !== 'moneyflow') return financials(tool, code, data);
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
  for (const day of dates.slice(-269)) {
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
