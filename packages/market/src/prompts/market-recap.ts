import type { McpToolDescriptor } from '@harness/agent-extension';
import type { MessageWidget } from '@harness/agent-protocol';
import { isTushareServer } from '../adapters/tushare/endpoints.js';
import { collectMarket, type MarketSlice } from '../contracts/index.js';

// Scoped to a single run and one authorized provider. No extra tool calls or credential access.
export class MarketRecap {
  private readonly snapshots: { market: MarketSlice }[] = [];
  private readonly visibleWidgets = new Map<string, MessageWidget>();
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
    const { charts, series, turnover, breadth } = collectMarket(this.snapshots);
    return (
      series.length === 3 &&
      series.every(
        (s) => s.points.length === 21 && s.points.slice(1).every((p) => turnover.has(p.trade_date)),
      ) &&
      (!this.verifyLimits || !!breadth?.verified) &&
      charts.has('breadth') &&
      charts.has('industries')
    );
  }

  get hasChartCatalog() {
    return Boolean(this.lastCatalog);
  }

  chartInstruction() {
    if (!this.snapshots.length) return;
    const { charts, date, breadth, fullBreadth } = collectMarket(this.snapshots);
    const catalogEntries: Array<{ id: string; title: string }> = [];
    for (const widget of this.visibleWidgets.values()) {
      if (widget.fallback?.placement === 'none' && !charts.has(widget.id as never)) continue;
      // Only include overview/index/boards/breadth/industries if collectMarket validates them,
      // plus every recorded stock/flow/financials/rankings instance.
      if (
        widget.type === 'market.stock' ||
        widget.type === 'market.flow' ||
        widget.type === 'market.financials' ||
        charts.has(widget.id as never)
      ) {
        catalogEntries.push({ id: widget.id, title: widget.title });
      }
    }
    const catalog = catalogEntries.map((item) => `[[slot:${item.id}]] ${item.title}`).join('\n');
    const scope = fullBreadth ?? breadth;
    const check =
      scope && !scope.verified && this.verifyLimits
        ? '涨跌停尚未核验。需要该统计时查询同日 stk_limit 与 daily.close。若缺失或权限不足请注明无法核验。'
        : '';
    const version = String(date) + catalog + check;
    if (!catalog || this.lastCatalog === version) return;
    this.lastCatalog = version;
    return [
      '当前回答可用的行情图表（各图日期以图内为准，此目录替代此前目录）：',
      catalog,
      check,
      charts.has('rankings')
        ? '[[slot:rankings]] 已完整列出各榜代码、名称（如已查）、收盘价、涨跌幅和成交额。正文用该图展示三榜，除非明确要求纯文本表格，不再手工抄写排名明细。逐榜概括合计和分布，涨幅榜的涨停分布只代表该榜，不得外推全市场或整个板块。'
        : '',
      '按自然语言标注范围和单位，正文不展示内部字段名。只用 windows 的 returnPct 或 sumYi 回答对应窗口，不重新选基准日，不引入窗口外日期解释窗口内变化。金额与统计已有结果时直接引用，不向沙箱手抄整表。没有前一日数据不能判断放量，成交额不能说明净流入，个股涨跌停仅按 rankedLimits 逐只核验。不能从股票简称推断上市日、退市风险或基本面。资金净额不能用来判定资金主体、交易动机或股价变动原因，未查分单数据不得对大小单做判断。未查资金流时只讨论成交活跃度，不对资金进出或具体去向做推断。',
      '只在最终正文中插图。先给结论，再按主题分节。每一节在对应分析段落后另起一行原样写一个目录中的双括号标记，前后各空一行，不要复制标记后的名称。标记是图表排版的一部分，不写在代码块、表格、列表、执行说明或思考中。',
      '综合复盘用 overview 一张可切换指数图。若分节分析不同指数，每节用该指数代码的独立图，省略 overview。成交额/板块结构、市场涨跌家数和行业强弱各用对应的图（如 boards、breadth、industries）。只选与本节有关且目录中存在的图，每张一次。避免在正文重复行情表格和完整排名。',
    ].join('\n');
  }

  private constructor(
    readonly server: string,
    readonly hint: string,
    private readonly recap: boolean,
    private readonly verifyLimits = false,
  ) {}

  static create(tools: ReadonlyArray<McpToolDescriptor> | undefined, query = '') {
    if (
      !tools?.length ||
      !/Tushare|个股|股票|日线|股价|资金流|净流入|净流出|财报|营收|归母|利润表|资产负债表|现金流量表|成交额|涨幅榜|跌幅榜|K线|涨跌分布|涨跌家数|涨停|跌停|涨跌停|(?<!\d)\d{6}\.(?:SH|SZ|BJ)|A\s*股|大盘|沪深|三大指数|上证|深证|创业板指|沪指|深成指|000001\.SH|39900[16]\.SZ/i.test(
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
      .map((name) => tools.find((t) => isTushareServer(t) && t.rawName === name)?.serverName)
      .find(Boolean);
    if (!server) return;
    const entries = tools.filter((t) => isTushareServer(t) && t.serverName === server);

    const has = (n: string) => entries.some((t) => t.rawName === n);
    const verifyLimits = has('stk_limit') && has('daily');
    const lookup =
      'tool_search 按需逐个精确查询接口名，例如 query="daily"、limit=1，禁止把业务描述拼进接口名。只从搜索返回的工具中调用。rankings、verified、breadth、windows 是结果内的字段，不是工具名。未要求报告文件时直接在正文作答。用户指定 Tushare 时以本轮该源数据为准，除非明确要求外部资料，不搜索新闻补充原因。';
    const scopeHint =
      lookup +
      '涨跌家数、比例和中位数必须标明范围，沪深北用 fullBreadth，沪深用 breadth。只可引用对应 verified.up/down 作为收盘涨跌停家数，未核验时禁止用涨跌幅或阈值推断。' +
      (verifyLimits
        ? '做大盘复盘、全市场排名或涨跌停统计时，用两次精确搜索分别激活 daily 和 stk_limit，同日 trade_date 查询 daily（含 ts_code、trade_date、pct_chg、close）和 stk_limit（ts_code、trade_date、up_limit、down_limit），以最后返回的核验结果为准。'
        : '');
    if (!recap && !/指数|沪指|深成指/.test(query))
      return new MarketRecap(
        server,
        scopeHint +
          '按用户问题使用已授权的 Tushare 工具。日线图需 daily 的开高低收、成交量和成交额，资金流图需 moneyflow 的 trade_date 和 net_mf_amount，未要求大小单拆分时只查询这两列。资金变化用 netFlow.monthly 和 windows 分析，财务图需合并报表报告期和更新标记。财报分别查 income、balancesheet、cashflow，年度和最新累计指标直接引用 reportSummary。个股排名按同日 daily 查询，保留股票代码、收盘价、涨跌幅和成交额。需要股票名称时用 stock_basic 一次批量查询榜内代码，将各榜代码去重后用英文逗号连接为一个 ts_code 字符串（如 "300308.SZ,300502.SZ"），取 ts_code、name、industry、list_date，避免全量或逐只查询。分析成交集中方向按返回的 industry 列举代表股，区分成交活跃与净流入，不能自行归入未核实的概念板块。金额 _yi 和 Yi 已换算为亿元，直接引用 rankings 的排名、totalYi、sharePct 和 denominatorYi，不要重算。只查询问题需要的数据。Web 自动绘图，无需生成代码。',
        false,
        verifyLimits,
      );
    const hint = [
      scopeHint,
      '根据用户问题使用已授权的 Tushare 工具，个股日线用 daily，估值用 daily_basic，资金流用 moneyflow（仅限已挂载接口），按需通过 tool_search 精确搜索工具名。不要为无关问题额外取数。Web 会自动绘制合格的行情，无需生成图表代码。',
      '常规 A 股复盘包括指数、成交额、涨跌分布及行业强弱。大盘复盘请分别调用 index_daily 查询上证 000001.SH、深证 399001.SZ、创业板 399006.SZ，指定单个指数则只查它。每次按接口参数说明传 symbol 或 ts_code 和截至目标日期往前约 50 个自然日的 start_date、end_date（YYYYMMDD），保留默认字段，至少取 21 个交易日。按实际最新共同收盘日说明日期，日线不能推断分时走势。',
      has('trade_cal')
        ? '同步查询同区间 trade_cal，exchange=SSE，is_open="1"，用于核验交易日。'
        : '',
      has('daily_info')
        ? '复盘同时查同区间 daily_info（不指定板块），沪深股票成交额为同日 SH_MARKET 与 SZ_MARKET 合计，含 B 股，单位亿元。'
        : '',
      has('daily')
        ? '大盘复盘取得收盘日后查 daily，基础统计传 trade_date 和 fields 数组 ["ts_code","trade_date","pct_chg","close"] 获取当日样本涨跌家数。用户要求分析成交额、量价或排名时按需增选 amount、vol、close 等字段。'
        : '',
      has('index_member_all')
        ? '大盘复盘需要分析行业强弱时查 index_member_all，is_new="Y"，fields 数组 ["ts_code","l1_code","l1_name","in_date","out_date"]，结合当日样本计算申万一级行业成分股等权均值，不能称为指数收益。若 has_more 为 true 或匹配不完整，须说明覆盖范围，不得宣称全市场排名。'
        : '',
      '用户要求复盘时，直接用工具返回的 windows 数据回答区间表现。days 是返回日线的间隔数，若缺日则不能称为连续交易日，start 到 end 是展示范围，baseDate 是基准收盘日，returnPct 已是百分数，不要重新计数、另找基准日或猜星期。若返回 rankings，请直接按各榜 rows 输出，使用 totalYi、sharePct 和 denominatorYi，不要重算或混用其他市场分母。_yi 和 Yi 金额已换算为亿元。不得用日线推断盘中时间或主力意图。不要搜索本地文件补充行情。图中已有行情表和行业排名，正文优先给出简短结论，不重复列大表。只陈述有数据支持的结论，权限不足不要重复请求。',
    ]
      .filter(Boolean)
      .join('\n');
    return new MarketRecap(server, hint, recap, verifyLimits);
  }

  record(market: MarketSlice, widgets?: ReadonlyArray<MessageWidget>) {
    this.snapshots.push({ market });
    for (const widget of widgets ?? []) {
      if (
        widget.type === 'market.names' ||
        widget.type === 'market.turnover' ||
        widget.type === 'market.calendar'
      ) {
        continue;
      }
      this.visibleWidgets.set(widget.id, widget);
    }
  }
}
