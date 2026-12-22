import { date } from './analytics.js';
import type { Dataset, Row } from './dataset.js';

export const round = (value: number, places = 2) => Number(value.toFixed(places));
export function percent(part: number, total: number) {
  return total > 0 ? round((part / total) * 100, 4) : null;
}

type Quote = { code: string; close: number | null; change: number | null; amount: number | null };
function finite(v: unknown) {
  return typeof v === 'number' && Number.isFinite(v) ? v : null;
}

function requestedCount(query: string) {
  const count = query.match(/(?:top\s*|前\s*|最高的?\s*|最大的?\s*)(\d{1,3})/i)?.[1];
  return Math.min(50, Math.max(1, Number(count ?? 10)));
}

// A ranking and its denominator always come from the same one-day daily table.
// daily_info includes B shares and must never supply this denominator.
export function dailyRankings(data: Dataset, args: Row, query: string) {
  if (
    !date(args.trade_date) ||
    args.ts_code ||
    args.symbol ||
    !/榜|排行|排名|前\s*\d|最高|最低|最大|top\s*\d|领涨|领跌|涨幅|跌幅/i.test(query)
  )
    return;
  const shsz =
    /(?:仅|只|限于|只看|仅看|仅统计|只统计|纯)沪深|(?:不含|不包括|不包含|排除|剔除|去掉)北交所|沪深[ＡA]股(?!.*(?:含|包括)北交所)/i.test(
      query,
    );
  const count = requestedCount(query);
  if (!/成交额|成交金额|成交榜|amount|涨幅|领涨|涨跌|涨榜|跌幅|领跌|跌榜/i.test(query)) return;
  const quotes: Quote[] = [];
  const seen = new Set<string>();
  let bj = 0;
  for (let i = 0; i < data.length; i++) {
    const code = data.get(i, 'ts_code') ?? data.get(i, 'symbol');
    if (
      typeof code !== 'string' ||
      !/^\d{6}\.(?:SH|SZ|BJ)$/.test(code) ||
      seen.has(code) ||
      (data.get(i, 'trade_date') ?? args.trade_date) !== args.trade_date
    )
      return { warning: '股票代码或日期缺失、重复或混杂，无法生成可信榜单。' };
    seen.add(code);
    if (code.endsWith('.BJ')) bj++;
    if (shsz && !/^(?:6\d{5}\.SH|[03]\d{5}\.SZ)$/.test(code)) continue;
    const amount = finite(data.get(i, 'amount'));
    quotes.push({
      code,
      close: finite(data.get(i, 'close')),
      change: finite(data.get(i, 'pct_chg')),
      amount: amount !== null && amount >= 0 ? amount : null,
    });
  }
  if (!quotes.length) return { warning: '请求范围无有效股票。' };
  // Sum in fen, round only for display. The source amount unit is 千元.
  function sum(list: Quote[]) {
    let fen = 0;
    for (const q of list) {
      if (q.amount === null) return null;
      fen += Math.round(q.amount * 1e5);
    }
    return Number.isSafeInteger(fen) ? fen / 1e10 : null;
  }
  const partial =
    data.length >= 6000 || data.hasMore === true || Boolean(args.offset) || Boolean(args.limit);
  const denominator = partial ? null : sum(quotes);
  function board(metric: 'amount' | 'change', direction: 1 | -1) {
    const sorted = quotes
      .filter((q) => q[metric] !== null)
      .sort((a, b) => direction * (b[metric]! - a[metric]!) || a.code.localeCompare(b.code));
    const top = sorted.slice(0, count);
    if (!top.length) return;
    const total = sum(top);
    return {
      valid: sorted.length,
      directionCounts: top.every((r) => r.change !== null)
        ? {
            up: top.filter((r) => r.change! > 0).length,
            flat: top.filter((r) => r.change === 0).length,
            down: top.filter((r) => r.change! < 0).length,
          }
        : undefined,
      totalYi: total === null ? null : round(total),
      sharePct: total !== null && denominator ? percent(total, denominator) : null,
      meanChangePct: top.every((r) => r.change !== null)
        ? round(top.reduce((s, r) => s + r.change!, 0) / top.length, 4)
        : null,
      rows: top.map((q, i) => [
        i + 1,
        q.code,
        q.close,
        q.change,
        q.amount === null ? null : round(q.amount / 1e5),
        q.amount !== null && denominator ? percent(q.amount / 1e5, denominator) : null,
      ]),
    };
  }
  const turnover = /成交额|成交金额|成交榜|amount/i.test(query);
  const up = /涨幅|领涨|涨跌|涨榜/.test(query);
  const down = /跌幅|领跌|涨跌|跌榜/.test(query);
  return {
    date: args.trade_date,
    scope: shsz ? '沪深A股样本' : '本次 daily 返回样本',
    sampleSize: quotes.length,
    beijingCount: shsz ? 0 : bj,
    partial,
    requested: count,
    denominatorYi: denominator === null ? null : round(denominator),
    note:
      '金额已换算为亿元，占比为同一股票样本成交额的百分比。榜内涨平跌家数直接引用 directionCounts，金额不再换算或改用 daily_info。空值表示不可计算。' +
      (partial ? '仅部分数据，不能宣称全市场排名。' : ''),
    columns: ['rank', 'ts_code', 'close', 'pct_chg', 'amountYi', 'sharePct'],
    turnover: turnover ? board('amount', /成交额最低|成交额最小/.test(query) ? -1 : 1) : undefined,
    gainers: up || (!turnover && !down) ? board('change', 1) : undefined,
    losers: down || (!turnover && !up) ? board('change', -1) : undefined,
  };
}
