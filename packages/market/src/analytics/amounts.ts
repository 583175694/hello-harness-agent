import type { Row } from './dataset.js';
import { percent, round } from './rankings.js';
import type { Statistics } from './analytics.js';

// Whitelist monetary fields. Per-share prices, percentages, volume and unknown
// fields keep their original meaning. Chart data never passes through here.
const inYuan: Record<string, string[]> = {
  income: [
    'revenue',
    'total_revenue',
    'oper_cost',
    'operate_profit',
    'total_profit',
    'n_income',
    'n_income_attr_p',
    'rd_exp',
    'sell_exp',
    'admin_exp',
    'fin_exp',
  ],
  balancesheet: [
    'total_assets',
    'total_liab',
    'total_hldr_eqy_exc_min_int',
    'money_cap',
    'total_cur_assets',
    'total_cur_liab',
    'inventories',
    'accounts_receiv',
    'notes_receiv',
    'contract_liab',
    'st_borr',
    'lt_borr',
  ],
  cashflow: [
    'n_cashflow_act',
    'c_fr_sale_sg',
    'c_paid_goods_s',
    'c_inf_fr_operate_a',
    'st_cash_out_act',
    'n_cashflow_inv_act',
    'n_cash_flows_fnc_act',
    'free_cashflow',
    'c_pay_acq_const_fiolta',
    'c_pay_dist_dpcp_int_exp',
    'end_bal_cash',
    'c_cash_equ_end_period',
    'net_profit',
  ],
};
function divisor(tool: string, field: string) {
  if ((tool === 'daily' || tool === 'index_daily') && field === 'amount') return 1e5;
  if (tool === 'moneyflow' && field.endsWith('_amount')) return 1e4;
  if (inYuan[tool]?.includes(field)) return 1e8;
}
export function amountView(tool: string, fields: string[], items: unknown[][]) {
  const scales = fields.map((f) => divisor(tool, f));
  if (!scales.some(Boolean)) return { fields, items };
  return {
    fields: fields.map((f, i) => (scales[i] ? f + '_yi' : f)),
    items: items.map((row) =>
      row.map((v, i) =>
        scales[i] ? (typeof v === 'number' ? round(v / scales[i]!, 8) : null) : v,
      ),
    ),
    unitNote: '明细中 _yi 后缀为亿元，已经换算。每股价格为元，空值不代表零。',
  };
}

export function marketTotals(stats: Statistics) {
  const { boards, turnover, breadth } = stats;
  const facts: Row = {};
  for (const [key, b, scope] of [
    ['breadthShares', breadth, '沪深A股样本'],
    ['fullBreadthShares', stats.fullBreadth, '沪深北A股样本'],
  ] as const) {
    if (!b) continue;
    const n = b.up + b.flat + b.down;
    facts[key] = {
      scope,
      count: n,
      upPct: percent(b.up, n),
      flatPct: percent(b.flat, n),
      downPct: percent(b.down, n),
    };
  }
  if (turnover?.length) {
    const last = turnover.at(-1)!;
    const total = last.sh + last.sz;
    facts.turnoverSummary = {
      scope: '沪深股票含B股',
      date: last.date,
      totalYi: round(total),
      shPct: percent(last.sh, total),
      szPct: percent(last.sz, total),
      averages: [...new Set([5, 20, turnover.length])]
        .filter((n) => n <= turnover.length)
        .map((n) => ({
          days: n,
          meanYi: round(turnover.slice(-n).reduce((s, r) => s + r.sh + r.sz, 0) / n),
        })),
    };
    if (boards?.date === last.date)
      facts.boardShares = {
        denominatorYi: round(total),
        sharePct: Object.fromEntries(boards.items.map((b) => [b.code, percent(b.amount, total)])),
      };
  }
  return facts;
}
