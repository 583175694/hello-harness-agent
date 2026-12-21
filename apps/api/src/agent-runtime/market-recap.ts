import { collectMarket, marketChartTitles, type MarketSlice } from '@harness/agent-protocol';
import type { RunMcpSnapshot } from '../mcp/mcp.types';
// Scoped to a single run and one authorized provider. No extra tool calls or credential access.
export class MarketRecap {
  private readonly snapshots: { market: MarketSlice }[] = [];
  private lastCatalog = '';

  // Only close the tool loop for a standalone recap whose requested data is ready.
  // Compound tasks (e.g. writing a report or researching news) keep the normal tool loop.
  canFinish(query: string | undefined) {
    if (!query || !this.recap || !this.snapshots.length) return false;
    const extra = query
      .replace(/\s/g, '')
      .replace(
        /(?:使用|用)?Tushare(?:MCP)?|请|帮我|给我|一下|做个|做一份|今天|今日|昨天|昨日|最新|最近|一个|收盘|交易日|的|行情|复盘|市场|回顾|分析|看看|盘后|大盘|指数|三大|表现|走势|成交额|涨跌家数|行业强弱|简短|总结|A股|[，。！？、,.?!]/gi,
        '',
      );
    if (extra) return false;
    const { charts, series, turnover } = collectMarket(this.snapshots);
    return (
      series.length === 3 &&
      series.every(
        (s) => s.points.length === 21 && s.points.slice(1).every((p) => turnover.has(p.trade_date)),
      ) &&
      charts.has('breadth') &&
      charts.has('industries')
    );
  }

  get hasChartCatalog() {
    return Boolean(this.lastCatalog);
  }

  chartInstruction() {
    if (!this.snapshots.length) return;
    const { charts, date } = collectMarket(this.snapshots);
    const catalog = [...charts]
      .map((id) => '[[chart:' + id + ']] ' + marketChartTitles[id])
      .join('\n');
    const version = String(date) + catalog;
    if (!catalog || this.lastCatalog === version) return;
    this.lastCatalog = version;
    return [
      '当前回答可用的行情图表（各图日期以图内为准，此目录替代此前目录）：',
      catalog,
      '只在最终正文中插图。先给结论，再按主题分节。每一节在对应分析段落后另起一行原样写一个目录中的双括号标记，前后各空一行，不要复制标记后的名称。标记是图表排版的一部分，不写在代码块、表格、列表、执行说明或思考中。',
      '综合复盘用 overview 一张可切换指数图。若分节分析不同指数，每节用该指数代码的独立图，省略 overview。成交额/板块结构、市场涨跌家数和行业强弱各用对应的图（如 boards、breadth、industries）。只选与本节有关且目录中存在的图，每张一次。避免在正文重复行情表格和完整排名。',
    ].join('\n');
  }

  private constructor(
    readonly server: string,
    readonly hint: string,
    private readonly recap: boolean,
  ) {}
  static create(snapshot: RunMcpSnapshot | undefined, query = '') {
    if (
      !snapshot ||
      !/Tushare|个股|股票|日线|股价|资金流|净流入|净流出|财报|营收|归母|利润表|资产负债表|现金流量表|成交额|涨幅榜|跌幅榜|K线|涨跌分布|涨跌家数|(?<!\d)\d{6}\.(?:SH|SZ|BJ)|A\s*股|大盘|沪深|三大指数|上证|深证|创业板指|沪指|深成指|000001\.SH|39900[16]\.SZ/i.test(
        query,
      ) ||
      /纯文[字本]|只要文本|仅(?:用)?文字|不要.{0,4}图|无需.{0,4}图|不用.{0,4}图|只要文字|不[插画配]图/.test(
        query,
      )
    )
      return;
    const recap = /复盘|大盘|三大指数|市场概况|市场回顾/.test(query);
    const endpoints =
      recap || /指数|沪指|深成指/.test(query)
        ? ['index_daily', 'daily', 'daily_info']
        : /资金流|净流/.test(query)
          ? ['moneyflow', 'daily']
          : /财报|营收|利润|负债|现金流量表/.test(query)
            ? ['income', 'balancesheet', 'cashflow']
            : ['daily', 'index_daily'];
    const server = [
      ...endpoints,
      'index_daily',
      'daily',
      'moneyflow',
      'income',
      'balancesheet',
      'cashflow',
      'daily_info',
    ]
      .map((name) => snapshot.entries.find((t) => t.tushare && t.rawName === name)?.serverName)
      .find(Boolean);
    if (!server) return;
    const entries = snapshot.entries.filter((t) => t.tushare && t.serverName === server);

    const has = (n: string) => entries.some((t) => t.rawName === n);
    if (!recap && !/指数|沪指|深成指/.test(query))
      return new MarketRecap(
        server,
        '按用户问题使用已授权的 Tushare 工具。日线图需 daily 的开高低收、成交量和成交额，资金流图需 moneyflow 的 net_mf_amount，财务图需合并报表报告期和更新标记。个股排名按同日 daily 查询，保留股票代码、收盘价、涨跌幅和成交额。金额 _yi 和 Yi 已换算为亿元，直接引用 rankings 的排名、totalYi、sharePct 和 denominatorYi，不要重算。只查询问题需要的数据。Web 自动绘图，无需生成代码。',
        false,
      );
    const hint = [
      '根据用户问题使用已授权的 Tushare 工具，个股日线用 daily，估值用 daily_basic，资金流用 moneyflow（仅限已挂载接口），按需通过 tool_search 精确搜索工具名。不要为无关问题额外取数。Web 会自动绘制合格的行情，无需生成图表代码。',
      '常规 A 股复盘包括指数、成交额、涨跌分布及行业强弱。大盘复盘请分别调用 index_daily 查询上证 000001.SH、深证 399001.SZ、创业板 399006.SZ，指定单个指数则只查它。每次按接口参数说明传 symbol 或 ts_code 和截至目标日期往前约 50 个自然日的 start_date、end_date（YYYYMMDD），保留默认字段，至少取 21 个交易日。按实际最新共同收盘日说明日期，日线不能推断分时走势。',
      has('trade_cal')
        ? '同步查询同区间 trade_cal，exchange=SSE，is_open="1"，用于核验交易日。'
        : '',
      has('daily_info')
        ? '复盘同时查同区间 daily_info（不指定板块），沪深股票成交额为同日 SH_MARKET 与 SZ_MARKET 合计，含 B 股，单位亿元。'
        : '',
      has('daily')
        ? '大盘复盘取得收盘日后查 daily，基础统计传 trade_date 和 fields 数组 ["ts_code","trade_date","pct_chg"] 获取当日样本涨跌家数。用户要求分析成交额、量价或排名时按需增选 amount、vol、close 等字段。'
        : '',
      has('index_member_all')
        ? '大盘复盘需要分析行业强弱时查 index_member_all，is_new="Y"，fields 数组 ["ts_code","l1_code","l1_name","in_date","out_date"]，结合当日样本计算申万一级行业成分股等权均值，不能称为指数收益。若 has_more 为 true 或匹配不完整，须说明覆盖范围，不得宣称全市场排名。'
        : '',
      '用户要求复盘时，直接用工具返回的 windows 数据回答区间表现。days 是返回日线的间隔数，若缺日则不能称为连续交易日，start 到 end 是展示范围，baseDate 是基准收盘日，returnPct 已是百分数，不要重新计数、另找基准日或猜星期。若返回 rankings，请直接按各榜 rows 输出，使用 totalYi、sharePct 和 denominatorYi，不要重算或混用其他市场分母。_yi 和 Yi 金额已换算为亿元。不得用日线推断盘中时间或主力意图。不要搜索本地文件补充行情。图中已有行情表和行业排名，正文优先给出简短结论，不重复列大表。只陈述有数据支持的结论，权限不足不要重复请求。',
    ]
      .filter(Boolean)
      .join('\n');
    return new MarketRecap(server, hint, recap);
  }

  record(market: MarketSlice) {
    this.snapshots.push({ market });
  }
}
