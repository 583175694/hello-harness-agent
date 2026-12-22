import type { McpToolDescriptor } from '@harness/agent-extension';

const TUSHARE_MCP_HOSTS = new Set(['api.tushare.pro', 't.xiaodefa.top']);

export function isTushareHost(host: string | undefined): boolean {
  return Boolean(host && TUSHARE_MCP_HOSTS.has(host));
}

export function isTushareMcpUrl(url: string): boolean {
  if (!URL.canParse(url)) return false;
  return isTushareHost(new URL(url).hostname);
}

// Only opt in known tabular endpoints on a latched Tushare server. Other MCPs
// can expose the same names or columns without changing their result contract.
const endpoints = new Set([
  'trade_cal',
  'index_daily',
  'daily_info',
  'daily',
  'index_member_all',
  'daily_basic',
  'moneyflow',
  'stock_basic',
  'adj_factor',
  'weekly',
  'monthly',
  'index_basic',
  'index_weight',
  'index_dailybasic',
  'fund_daily',
  'fund_basic',
  'stk_limit',
  'limit_list_d',
  'suspend_d',
  'margin',
  'margin_detail',
  'top_list',
  'income',
  'balancesheet',
  'cashflow',
  'fina_indicator',
  'forecast',
  'express',
  'dividend',
  'moneyflow_hsgt',
  'hsgt_top10',
  'hk_daily',
  'us_daily',
  'cb_daily',
  'fut_daily',
]);

export function isTushareServer(
  entry: Pick<McpToolDescriptor, 'adapter' | 'serverHost'> & { tushare?: boolean },
): boolean {
  return (
    entry.adapter === 'market.tushare' ||
    isTushareHost(entry.serverHost) ||
    entry.tushare === true
  );
}

export function supportsTushare(
  entry: Pick<McpToolDescriptor, 'adapter' | 'serverHost' | 'rawName'> & { tushare?: boolean },
): boolean {
  return isTushareServer(entry) && endpoints.has(entry.rawName);
}

// The proxy uses symbol for the request parameter, but projects a null column
// when symbol is explicitly selected in these two result tables.
export function tushareArguments(
  entry: Pick<McpToolDescriptor, 'adapter' | 'serverHost' | 'rawName' | 'parameters'> & {
    tushare?: boolean;
  },
  input: Record<string, unknown>,
): Record<string, unknown> {
  if (!supportsTushare(entry)) return input;
  const args = { ...input };
  const properties = entry.parameters.properties;
  if (
    properties &&
    typeof properties === 'object' &&
    'symbol' in properties &&
    !('ts_code' in properties) &&
    args.symbol === undefined &&
    typeof args.ts_code === 'string'
  ) {
    args.symbol = args.ts_code;
    delete args.ts_code;
  }
  if (
    ['daily', 'index_member_all', 'stk_limit'].includes(entry.rawName) &&
    Array.isArray(args.fields) &&
    args.fields.includes('symbol')
  ) {
    args.fields = [...new Set(args.fields.map((key) => (key === 'symbol' ? 'ts_code' : key)))];
  }
  if (entry.rawName === 'index_daily' && Array.isArray(args.fields) && args.fields.length > 0) {
    const required = ['trade_date', 'close', 'pre_close', 'pct_chg'];
    args.fields = [...new Set([...args.fields, ...required])];
  }
  return args;
}
