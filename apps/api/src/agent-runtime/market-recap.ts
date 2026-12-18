import {
  collectMarket,
  marketChartTitles,
  marketWindow,
  indexSeriesSchema,
  marketSliceSchema,
  type MarketSlice,
} from '@harness/agent-protocol';
import type { RunMcpSnapshot } from '../mcp/mcp.types';
import type { PendingToolResult } from './pending-tool-result';

type Row = Record<string, unknown>;
const codes = ['000001.SH', '399001.SZ', '399006.SZ'] as const;
function date(value: unknown): value is string {
  if (typeof value !== 'string' || !/^\d{8}$/.test(value)) return false;
  const d = new Date(
    value.slice(0, 4) + '-' + value.slice(4, 6) + '-' + value.slice(6) + 'T00:00:00Z',
  );
  return Number.isFinite(d.getTime()) && d.toISOString().slice(0, 10).replaceAll('-', '') === value;
}

function indices(rows: Row[], args: Row): MarketSlice | undefined {
  const series = [];
  for (const code of codes) {
    const matches = rows.filter((r) => (r.ts_code ?? r.symbol ?? args.ts_code ?? args.symbol) === code);
    if (matches.length < 6 || matches.some((r) => !date(r.trade_date))) continue;
    const points = matches
      .sort((a, b) => String(a.trade_date).localeCompare(String(b.trade_date)))
      .slice(-21);
    const parsed = indexSeriesSchema.safeParse({ code, points });
    if (!parsed.success) continue;
    const values = parsed.data.points;
    if (
      values.some(
        (p, i) =>
          Math.abs((p.close / p.pre_close - 1) * 100 - p.pct_chg) > 0.01 ||
          (i > 0 &&
            (values[i - 1]!.trade_date === p.trade_date ||
              Math.abs(values[i - 1]!.close - p.pre_close) > 0.0001)),
      )
    )
      continue;
    series.push(parsed.data);
  }
  return series.length ? { series } : undefined;
}

const boardLabels: Record<string, string> = {
  SH_A: '沪市主板',
  SH_KCB: '科创板',
  SZ_MAIN: '深市主板',
  SZ_GEM: '创业板',
  SH_B: '沪市B股',
  SZ_B: '深市B股',
};

function positiveNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value > 0 ? value : undefined;
}

function nonNegativeNumber(value: unknown): number | undefined {
  return typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : undefined;
}

function extractRows(raw: unknown): Row[] | undefined {
  if (Array.isArray(raw)) {
    if (
      !raw.length ||
      raw.length > 10000 ||
      raw.some((r) => !r || typeof r !== 'object' || Array.isArray(r))
    )
      return;
    return raw as Row[];
  }
  if (raw && typeof raw === 'object') {
    const obj = raw as Record<string, unknown>;
    if (obj.code !== undefined && obj.code !== 0) return;
    const inner = obj.data;
    if (!inner || typeof inner !== 'object' || Array.isArray(inner)) return;
    const { fields, items } = inner as Record<string, unknown>;
    if (
      !Array.isArray(fields) ||
      !fields.length ||
      fields.some((f) => typeof f !== 'string') ||
      !Array.isArray(items) ||
      !items.length ||
      items.length > 10000
    )
      return;
    const rows: Row[] = [];
    for (const item of items) {
      if (!Array.isArray(item)) return;
      const row: Row = {};
      for (let i = 0; i < fields.length; i++) {
        row[fields[i] as string] = item[i];
      }
      rows.push(row);
    }
    return rows;
  }
  return;
}

function resolveDailyInfoCode(r: Row): string | undefined {
  if (typeof r.ts_code === 'string' && r.ts_code) return r.ts_code;
  const name = typeof r.ts_name === 'string' ? r.ts_name.trim() : '';
  const ex = typeof r.exchange === 'string' ? r.exchange.trim().toUpperCase() : '';
  if (!name) return;
  if (ex === 'SH') {
    if (name === '股票' || name === '上海市场') return 'SH_MARKET';
    if (name === '上海A股') return 'SH_A';
    if (name === '上海B股') return 'SH_B';
    if (name === '科创板') return 'SH_KCB';
  }
  if (ex === 'SZ') {
    if (name === '深圳市场' || name === '股票') return 'SZ_MARKET';
    if (name === '主板' || name === '深市主板' || name === '深圳主板') return 'SZ_MAIN';
    if (name === '创业板') return 'SZ_GEM';
    if (name === '深市B股' || name === '深圳B股') return 'SZ_B';
  }
  return;
}

function dailyInfo(rows: Row[]): MarketSlice | undefined {
  const days = new Map<string, { sh?: number; sz?: number }>();
  const boardsByDay = new Map<string, Map<string, NonNullable<MarketSlice['boards']>['items'][number]>>();
  let duplicateMarket = false;
  for (const r of rows) {
    if (!date(r.trade_date)) continue;
    const code = resolveDailyInfoCode(r);
    const amount = positiveNumber(r.amount);
    if (!code || amount === undefined) continue;
    const side = code === 'SH_MARKET' ? 'sh' : code === 'SZ_MARKET' ? 'sz' : undefined;
    if (side) {
      const pair = days.get(r.trade_date) ?? {};
      if (pair[side] !== undefined) {
        duplicateMarket = true;
      } else {
        pair[side] = amount;
        days.set(r.trade_date, pair);
      }
      continue;
    }
    if (code in boardLabels) {
      const dayBoards = boardsByDay.get(r.trade_date) ?? new Map();
      if (!dayBoards.has(code)) {
        const pe = positiveNumber(r.pe);
        const tr = nonNegativeNumber(r.tr);
        const count =
          typeof r.com_count === 'number' && Number.isInteger(r.com_count) && r.com_count >= 0
            ? r.com_count
            : undefined;
        dayBoards.set(code, {
          code,
          name:
            typeof r.ts_name === 'string' && r.ts_name.trim() && r.ts_name.trim().length <= 24
              ? r.ts_name.trim()
              : boardLabels[code]!,
          amount,
          ...(pe !== undefined ? { pe } : {}),
          ...(tr !== undefined ? { tr } : {}),
          ...(count !== undefined ? { count } : {}),
        });
        boardsByDay.set(r.trade_date, dayBoards);
      }
    }
  }
  const turnoverValues = duplicateMarket
    ? []
    : [...days.keys()]
        .sort()
        .slice(-42)
        .flatMap((d) => {
          const { sh, sz } = days.get(d)!;
          return sh && sz ? [{ date: d, sh, sz }] : [];
        });
  const latestBoardDate = [...boardsByDay.keys()].sort().at(-1);
  const boardItems = latestBoardDate
    ? [...boardsByDay.get(latestBoardDate)!.values()].sort((a, b) => b.amount - a.amount)
    : [];
  const boards =
    latestBoardDate && boardItems.length >= 2 ? { date: latestBoardDate, items: boardItems } : undefined;
  if (!turnoverValues.length && !boards) return;
  return {
    ...(turnoverValues.length ? { turnover: turnoverValues } : {}),
    ...(boards ? { boards } : {}),
  };
}

function buildBreadth({ day, changes }: Sample): NonNullable<MarketSlice['breadth']> {
  const values = [...changes.values()].sort((a, b) => a - b);
  let up = 0;
  let flat = 0;
  let down = 0;
  let limitUp = 0;
  let limitDown = 0;
  const counts = [0, 0, 0, 0, 0, 0, 0];
  for (const v of values) {
    if (v > 0) up++;
    else if (v < 0) down++;
    else flat++;
    if (v >= 9.5) limitUp++;
    if (v <= -9.5) limitDown++;
    if (v <= -7) counts[0]!++;
    else if (v <= -3) counts[1]!++;
    else if (v < 0) counts[2]!++;
    else if (v === 0) counts[3]!++;
    else if (v < 3) counts[4]!++;
    else if (v < 7) counts[5]!++;
    else counts[6]!++;
  }
  const mid = values.length >> 1;
  const rawMedian =
    values.length % 2 === 1 ? values[mid]! : (values[mid - 1]! + values[mid]!) / 2;
  const median = Number(rawMedian.toFixed(2));
  const buckets: NonNullable<NonNullable<MarketSlice['breadth']>['buckets']> = [
    { label: '≤-7%', count: counts[0]!, tone: 'fall' },
    { label: '-7~-3%', count: counts[1]!, tone: 'fall' },
    { label: '-3~0%', count: counts[2]!, tone: 'fall' },
    { label: '0%', count: counts[3]!, tone: 'flat' },
    { label: '0~3%', count: counts[4]!, tone: 'rise' },
    { label: '3~7%', count: counts[5]!, tone: 'rise' },
    { label: '≥7%', count: counts[6]!, tone: 'rise' },
  ];
  return { date: day, up, flat, down, median, limitUp, limitDown, buckets };
}

type Sample = { day: string; changes: Map<string, number> };
function sampleForDay(rows: Row[], args: Row): Sample | undefined {
  if (args.ts_code || !date(args.trade_date) || rows.length >= 6000) return;
  const changes = new Map<string, number>();
  for (const r of rows) {
    const code = r.ts_code ?? r.symbol;
    if (typeof code !== 'string' || (r.trade_date ?? args.trade_date) !== args.trade_date) return;
    if (!/^(?:6\d{5}\.SH|[03]\d{5}\.SZ)$/.test(code)) continue;
    if (changes.has(code) || typeof r.pct_chg !== 'number' || !Number.isFinite(r.pct_chg)) return;
    changes.set(code, r.pct_chg);
  }
  // The caption always reports the sample size. A partial page cannot establish full coverage.
  return changes.size >= 1000 ? { day: args.trade_date, changes } : undefined;
}

function industryMeans({ changes, day }: Sample, members: Row[]): MarketSlice['industries'] {
  const names = new Map<string, string>();
  for (const m of members) {
    if (typeof m.ts_code !== 'string' || !changes.has(m.ts_code)) continue;
    if (
      !date(m.in_date) ||
      m.in_date > day ||
      (m.out_date != null && m.out_date !== '' && (!date(m.out_date) || m.out_date <= day))
    )
      continue;
    if (
      names.has(m.ts_code) ||
      typeof m.l1_name !== 'string' ||
      !/^\d{6}\.SI$/.test(String(m.l1_code))
    )
      return;
    names.set(m.ts_code, m.l1_name);
  }
  if (names.size !== changes.size) return;
  const totals = new Map<string, { sum: number; count: number }>();
  for (const [code, value] of changes) {
    const name = names.get(code)!;
    const group = totals.get(name) ?? { sum: 0, count: 0 };
    group.sum += value;
    group.count++;
    totals.set(name, group);
  }
  const groups = [...totals]
    .map(([name, g]) => ({ name, change: g.sum / g.count, count: g.count }))
    .sort((a, b) => b.change - a.change);
  return { date: day, groups };
}

function modelFacts(market: MarketSlice) {
  const hasRichQuote = market.series?.some((s) =>
    s.points.some((p) => p.open !== undefined || p.high !== undefined || p.amount !== undefined),
  );
  const indices = market.series?.map((s) => ({
    code: s.code,
    latest: s.points.at(-1),
    windows: ([5, 20] as const).flatMap((days) => {
      const window = marketWindow(s, days);
      if (!window) return [];
      const { base, data } = window;
      const end = data.at(-1)!;
      return [
        {
          days,
          baseDate: base.trade_date,
          baseClose: base.close,
          start: data[0]!.trade_date,
          end: end.trade_date,
          returnPct: Number(end.change.toFixed(4)),
        },
      ];
    }),
    closes: s.points.map((p) =>
      hasRichQuote
        ? [
            p.trade_date,
            p.open ?? null,
            p.high ?? null,
            p.low ?? null,
            p.close,
            p.pct_chg,
            p.amount !== undefined ? Number((p.amount / 1e5).toFixed(2)) : null,
          ]
        : [p.trade_date, p.close, p.pct_chg],
    ),
  }));
  const turnover = market.turnover?.map(({ date, sh, sz }) => ({
    date,
    sh,
    sz,
    total: Number((sh + sz).toFixed(2)),
  }));
  return {
    indices,
    turnover,
    boards: market.boards,
    breadth: market.breadth,
    industries: market.industries,
    ...(indices
      ? {
          columns: hasRichQuote
            ? 'closes 每行依次为日期、开盘、最高、最低、收盘、日涨跌幅(%)、指数成交额(亿元)'
            : 'closes 每行依次为日期、收盘、日涨跌幅百分数',
        }
      : {}),
    ...(turnover || market.boards
      ? { unit: '成交额单位亿元，turnover 为沪深股票含B股，boards 为分板块结构（pe 为市盈率，tr 为换手率%）' }
      : {}),
    ...(market.breadth?.median !== undefined
      ? { breadthNote: 'median 为样本个股中位数涨跌幅(%)，limitUp/limitDown 为涨跌幅≥9.5%/≤-9.5%家数' }
      : {}),
    ...(market.industries ? { method: '申万一级样本等权平均，单位%' } : {}),
  };
}

// Scoped to a single run and one authorized provider. No extra tool calls or credential access.
export class MarketRecap {
  private sample?: Sample;
  private members?: Row[];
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
      '当前回答可用的行情图表（截至 ' + date + '，此目录替代此前目录）：',
      catalog,
      '只在最终正文中插图。先给结论，再按主题分节。每一节在对应分析段落后另起一行原样写一个目录中的双括号标记，前后各空一行，不要复制标记后的名称。标记是图表排版的一部分，不写在代码块、表格、列表、执行说明或思考中。',
      '综合复盘用 overview 一张可切换指数图。若分节分析不同指数，每节用该指数代码的独立图，省略 overview。成交额/板块结构、市场涨跌家数和行业强弱各用对应的图（如 boards、breadth、industries）。只选与本节有关且目录中存在的图，每张一次。避免在正文重复行情表格和完整排名。',
    ].join('\n');
  }

  private constructor(
    private readonly names: Map<string, string>,
    readonly hint: string,
    private readonly recap: boolean,
  ) {}
  static create(snapshot: RunMcpSnapshot | undefined, query = '') {
    if (
      !snapshot ||
      !/A\s*股|大盘|沪深|三大指数|上证|深证|创业板指|沪指|深成指|000001\.SH|39900[16]\.SZ/i.test(
        query,
      ) ||
      /纯文[字本]|仅(?:用)?文字|不要.{0,4}图|无需.{0,4}图|不用.{0,4}图|只要文字|不[插画配]图/.test(
        query,
      )
    )
      return;
    const server = snapshot.entries.find(
      (t) => t.tushare && t.rawName === 'index_daily',
    )?.serverName;
    if (!server) return;
    const entries = snapshot.entries.filter((t) => t.tushare && t.serverName === server);
    const names = new Map(entries.map((t) => [t.publicName, t.rawName]));
    const has = (n: string) => entries.some((t) => t.rawName === n);
    const hint = [
      '仅在用户要求 A 股大盘复盘或指数行情时，使用已授权的 Tushare 工具，按需通过 tool_search 精确搜索工具名。不要为无关问题额外取数。Web 会自动绘制合格的行情，无需生成图表代码。',
      '常规 A 股复盘包括指数、成交额、涨跌分布及行业强弱。大盘复盘请分别调用 index_daily 查询上证 000001.SH、深证 399001.SZ、创业板 399006.SZ，指定单个指数则只查它。每次传 ts_code 和截至目标日期往前约 50 个自然日的 start_date、end_date（YYYYMMDD），保留默认字段，至少取 21 个交易日。按实际最新共同收盘日说明日期，日线不能推断分时走势。',
      has('trade_cal')
        ? '同步查询同区间 trade_cal，exchange=SSE，is_open="1"，用于核验交易日。'
        : '',
      has('daily_info')
        ? '复盘同时查同区间 daily_info（不指定板块），沪深股票成交额为同日 SH_MARKET 与 SZ_MARKET 合计，含 B 股，单位亿元。'
        : '',
      has('daily')
        ? '大盘复盘取得收盘日后查 daily，只传 trade_date 和 fields 数组 ["ts_code","trade_date","pct_chg"] 获取当日样本涨跌家数。'
        : '',
      has('index_member_all')
        ? '大盘复盘需要分析行业强弱时查 index_member_all，is_new="Y"，fields 数组 ["ts_code","l1_code","l1_name","in_date","out_date"]，结合当日样本计算申万一级行业成分股等权均值，不能称为指数收益。'
        : '',
      '用户要求复盘时，直接用工具返回的 windows 数据回答区间表现。days 是交易日数，start 到 end 是展示范围，baseDate 是基准收盘日，returnPct 已是百分数，不要重新计数、另找基准日或猜星期。不要搜索本地文件补充行情。图中已有行情表和行业排名，正文优先给出简短结论，不重复列大表。只陈述有数据支持的结论，权限不足不要重复请求。',
    ]
      .filter(Boolean)
      .join('\n');
    return new MarketRecap(names, hint, /复盘|大盘|三大指数|市场概况|市场回顾/.test(query));
  }

  project(batch: PendingToolResult[]) {
    for (const { event, candidate } of batch) {
      if (
        event?.type !== 'tool.completed' ||
        typeof event.output !== 'string' ||
        event.output.length > 3_000_000
      )
        continue;
      const tool = this.names.get(event.toolName);
      if (
        !tool ||
        !['trade_cal', 'index_daily', 'daily_info', 'daily', 'index_member_all'].includes(tool)
      )
        continue;
      try {
        const data = extractRows(JSON.parse(event.output));
        if (!data) continue;
        const args = (event.input ?? {}) as Row;
        const slice = this.collect(tool, data, args);
        const parsed = marketSliceSchema.safeParse(slice);
        if (parsed.success) {
          event.market = parsed.data;
          this.snapshots.push({ market: parsed.data });
        }
        // Keep normal feedback for custom queries. Only compact the recap's known requests.
        if (!this.recap) continue;
        const memberQuery = tool === 'index_member_all' && this.members === data;
        if (!parsed.success && !memberQuery) continue;
        const recapFields =
          Array.isArray(args.fields) &&
          args.fields.length > 0 &&
          args.fields.every((f) =>
            [
              'ts_code',
              'trade_date',
              'pct_chg',
              'l1_code',
              'l1_name',
              'in_date',
              'out_date',
            ].includes(String(f)),
          );
        const singleIndex =
          tool === 'index_daily' &&
          parsed.data?.series?.length === 1 &&
          data.length <= 45 &&
          codes.some((code) => code === (args.ts_code ?? args.symbol)) &&
          !args.fields;
        if (
          singleIndex ||
          (tool === 'daily_info' && !args.fields && data.length > 100) ||
          ((tool === 'daily' || memberQuery) && recapFields)
        ) {
          candidate.content = JSON.stringify({
            ok: true,
            untrustedToolData: true,
            output: {
              rows: data.length,
              summaryOnly: true,
              ...(parsed.success
                ? modelFacts(parsed.data)
                : {
                    membership:
                      '已读取行业成分，需要匹配同日 daily 样本才能计算行业均值，未匹配时请省略行业排名。',
                  }),
            },
          });
        }
      } catch {
        // A malformed optional visualization must never fail a successful MCP call.
        continue;
      }
    }
  }
  private collect(tool: string, rows: Row[], args: Row): MarketSlice | undefined {
    switch (tool) {
      case 'trade_cal': {
        const calendar = rows
          .filter(
            (r) =>
              String(r.is_open ?? args.is_open) === '1' && (r.exchange ?? args.exchange) === 'SSE',
          )
          .map((r) => r.cal_date)
          .filter(date)
          .sort()
          .slice(-64);
        return calendar.length ? { calendar } : undefined;
      }
      case 'index_daily':
        return indices(rows, args);
      case 'daily_info':
        return dailyInfo(rows);
      case 'daily': {
        const sample = sampleForDay(rows, args);
        if (!sample) return;
        this.sample = sample;
        const breadth = buildBreadth(sample);
        return {
          breadth,
          ...(this.members ? { industries: industryMeans(sample, this.members) } : {}),
        };
      }
      case 'index_member_all': {
        if (args.ts_code || args.l1_code || args.l2_code || args.l3_code || rows.length < 1000)
          return;
        this.members = rows;
        const industries = this.sample && industryMeans(this.sample, rows);
        return industries ? { industries } : undefined;
      }
    }
  }
}
