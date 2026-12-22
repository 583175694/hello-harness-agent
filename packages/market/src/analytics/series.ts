import { date } from './analytics.js';
import type { Dataset, Row } from './dataset.js';

const reports: Record<string, string[]> = {
  income: [
    'revenue',
    'total_revenue',
    'n_income_attr_p',
    'basic_eps',
    'operate_profit',
    'total_profit',
    'n_income',
    'oper_cost',
  ],
  balancesheet: [
    'total_assets',
    'total_liab',
    'total_hldr_eqy_exc_min_int',
    'money_cap',
    'total_cur_assets',
    'total_cur_liab',
  ],
  cashflow: [
    'n_cashflow_act',
    'n_cashflow_inv_act',
    'n_cash_flows_fnc_act',
    'c_cash_equ_end_period',
    'net_profit',
  ],
  fina_indicator: [
    'roe',
    'roa',
    'grossprofit_margin',
    'netprofit_margin',
    'eps',
    'debt_to_assets',
    'netprofit_yoy',
    'tr_yoy',
  ],
};
const requested: [RegExp, string[]][] = [
  [/应收/, ['accounts_receiv', 'notes_receiv', 'accounts_receiv_bill']],
  [/存货/, ['inventories', 'invturn_days', 'inv_turn']],
  [/研发/, ['rd_exp', 'rd_expense']],
  [/费用/, ['sell_exp', 'admin_exp', 'fin_exp']],
  [/借款/, ['st_borr', 'lt_borr']],
  [/分红|股利/, ['c_pay_dist_dpcp_int_exp', 'div_payable']],
  [/大单/, ['buy_elg_amount', 'sell_elg_amount', 'buy_lg_amount', 'sell_lg_amount']],
  [/中单/, ['buy_md_amount', 'sell_md_amount']],
  [/小单/, ['buy_sm_amount', 'sell_sm_amount']],
];

// Select columns before sampling dates. Keep the period, version and publication
// keys so revised reports do not silently replace one another.
export function preferredFields(tool: string, fields: string[], query: string) {
  const keys = ['ts_code', 'symbol'];
  const core = reports[tool];
  if (core) keys.push('end_date', 'ann_date', 'f_ann_date', 'report_type', 'update_flag', ...core);
  else if (tool === 'moneyflow') keys.push('trade_date', 'net_mf_amount', 'net_mf_vol');
  else if (tool === 'daily' || tool === 'index_daily')
    keys.push('trade_date', 'close', 'pct_chg', 'vol', 'amount');
  else return fields;
  const names = new Set(query.toLowerCase().match(/[a-z][a-z0-9_]*/g));
  for (const [pattern, extra] of requested) if (pattern.test(query)) keys.push(...extra);
  return fields.filter((f) => keys.includes(f) || names.has(f));
}

export function moneyflow(data: Dataset, args: Row) {
  if (!data.fields.includes('net_mf_amount')) return;
  const records = new Map<string, number>();
  let symbol: string | undefined;
  for (let i = 0; i < data.length; i++) {
    const code = data.get(i, 'symbol') ?? data.get(i, 'ts_code') ?? args.symbol ?? args.ts_code;
    const day = data.get(i, 'trade_date');
    const amount = data.get(i, 'net_mf_amount');
    if (
      typeof code !== 'string' ||
      !code ||
      code.includes(',') ||
      (symbol && code !== symbol) ||
      !date(day) ||
      records.has(day) ||
      typeof amount !== 'number' ||
      !Number.isFinite(amount)
    ) {
      return { warning: '存在多个标的、缺失值或重复日期，未合并为单只股票的资金流。' };
    }
    symbol = code;
    records.set(day, amount);
  }
  const days = [...records.keys()].sort();
  const values = days.map((d) => records.get(d)!);
  const sum = (a: number[]) => Number(a.reduce((x, y) => x + y, 0).toFixed(6));
  const inYi = (v: number) => Number((v / 1e4).toFixed(6));
  let cumulative = 0;
  let peak = -Infinity,
    peakDate = '',
    trough = Infinity,
    troughDate = '';
  const monthly = new Map<string, number[]>();
  for (const day of days) {
    cumulative += records.get(day)!;
    if (cumulative > peak) {
      peak = cumulative;
      peakDate = day;
    }
    if (cumulative < trough) {
      trough = cumulative;
      troughDate = day;
    }
    const month = day.slice(0, 6);
    const group = monthly.get(month) ?? [];
    group.push(records.get(day)!);
    monthly.set(month, group);
  }
  return {
    cumulativePeak: { date: peakDate, sumYi: inYi(peak) },
    cumulativeTrough: { date: troughDate, sumYi: inYi(trough) },
    monthly: [...monthly].slice(-12).map(([month, group]) => ({
      month,
      days: group.length,
      sumYi: inYi(sum(group)),
      positiveDays: group.filter((v) => v > 0).length,
      negativeDays: group.filter((v) => v < 0).length,
    })),
    symbol,
    field: 'net_mf_amount',
    scope:
      '本次返回的全部记录，sum 单位万元，sumYi 和 meanYi 单位亿元，直接引用。monthly 按查询范围内实际记录分月，最多最近12个月，首尾月可能不完整。',
    start: days[0],
    end: days.at(-1),
    days: days.length,
    sum: sum(values),
    sumYi: inYi(sum(values)),
    meanYi: inYi(sum(values) / values.length),
    positiveDays: values.filter((v) => v > 0).length,
    negativeDays: values.filter((v) => v < 0).length,
    windows: [5, 20, 60, 120, 250]
      .filter((n) => n <= values.length)
      .map((n) => ({
        days: n,
        start: days.at(-n),
        sum: sum(values.slice(-n)),
        sumYi: inYi(sum(values.slice(-n))),
        positiveDays: values.slice(-n).filter((v) => v > 0).length,
        negativeDays: values.slice(-n).filter((v) => v < 0).length,
      })),
  };
}
