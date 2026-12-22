import { memo, useId, useRef, useState, useMemo } from 'react';
import { ChartColumn, ChevronRight, Maximize2, X } from 'lucide-react';
import {
  collectMarket,
  indexLabels as labels,
  type MarketChartId,
  marketWindow,
  type IndexSeries,
  type MarketSlice,
} from '@harness/market/contracts';
import type { ToolCallView, WorkbenchFocusTarget } from '../model/types';
import { marketAnswerParts } from '@harness/agent-conversation';
import { MessageResponse } from '../../../components/ai-elements/message';
import './market-chart.css';
import { StockCard, FlowCard, FinanceCard, RankingCard } from './security-chart';

type Series = IndexSeries & { tool: ToolCallView };
type Turnover = NonNullable<MarketSlice['turnover']>[number];
type Focus = (target: WorkbenchFocusTarget) => void;
// Historical messages predate the server-calculated totals.
const turnoverYi = (v: Turnover) => v.totalYi ?? v.sh + v.sz;
const short = (d: string) => d.slice(4, 6) + '/' + d.slice(6);
const format = (n: number) =>
  n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n: number) => (n > 0 ? '+' : '') + n.toFixed(2) + '%';
const tone = (n: number) =>
  n > 0 ? 'var(--rise)' : n < 0 ? 'var(--fall)' : 'var(--theme-text-muted)';
const last = (s: Series) => s.points.at(-1)!;

type MarketToolCallView = ToolCallView & { market?: MarketSlice };

function collect(executions: ToolCallView[]) {
  return collectMarket(
    executions.filter((t) => t.status === 'completed') as MarketToolCallView[],
  );
}

type Market = ReturnType<typeof collect>;
type MarketProps = { executions: ToolCallView[]; onFocus: Focus };

export function MarketAnswer({
  executions,
  onFocus,
  text,
  pending,
  complete,
  stopped,
  isAnimating,
}: MarketProps & {
  text: string;
  pending: string;
  complete: boolean;
  stopped: boolean;
  isAnimating: boolean;
}) {
  const market = useMemo(() => collect(executions), [executions]);
  const phase = stopped ? 'stopped' : complete ? 'complete' : 'streaming';
  const finalParts = marketAnswerParts(text, market.charts, phase);
  const pendingParts = pending ? marketAnswerParts(pending, market.charts, 'pending') : [];
  return (
    <>
      {finalParts.map((part, i) =>
        part.kind === 'text' ? (
          <div key={'text-' + i} className="assistant-text-block">
            <MessageResponse isAnimating={isAnimating && !pendingParts.length && i === finalParts.length - 1}>
              {part.content}
            </MessageResponse>
          </div>
        ) : (
          <MarketChart key={part.id} chart={part.id as MarketChartId} market={market} onFocus={onFocus} />
        ),
      )}
      {pendingParts.map((part, i) =>
        part.kind === 'text' ? (
          <div
            key={'pending-' + i}
            className="assistant-text-block assistant-text-block--pending"
            aria-live="polite"
          >
            <MessageResponse isAnimating={isAnimating && i === pendingParts.length - 1}>
              {part.content}
            </MessageResponse>
          </div>
        ) : null,
      )}
    </>
  );
}

export const MarketChart = memo(function MarketChart({
  market,
  onFocus,
  chart,
}: {
  market: Market;
  onFocus: Focus;
  chart: MarketChartId;
}) {
  const series =
    chart === 'overview' ? market.series : market.series.filter((s) => s.code === chart);
  return (
    <div className="market-recap" data-chart={chart}>
      {chart === 'stock' && market.stock ? (
        <StockCard stock={market.stock} />
      ) : chart === 'flow' && market.flow ? (
        <FlowCard flow={market.flow} />
      ) : chart === 'financials' && market.financials.length ? (
        <FinanceCard reports={market.financials} />
      ) : chart === 'rankings' && market.rankings ? (
        <RankingCard rankings={market.rankings} names={market.names} />
      ) : chart === 'boards' && market.boards ? (
        <Boards boards={market.boards} turnover={market.turnover.get(market.boards.date)} />
      ) : chart === 'breadth' && market.breadth ? (
        <Breadth breadth={market.breadth} full={market.fullBreadth} />
      ) : chart === 'industries' && market.industries ? (
        <Industries industries={market.industries} />
      ) : (
        <PriceCard market={{ ...market, series }} onFocus={onFocus} />
      )}
    </div>
  );
});

function PriceCard({ market, onFocus }: { market: Market; onFocus: Focus }) {
  const [code, setCode] = useState<string>();
  const [period, setPeriod] = useState<5 | 20>(20);
  const [bars, setBars] = useState(true);
  const [hover, setHover] = useState<number>();
  const dialog = useRef<HTMLDialogElement>(null);
  const [expanded, setExpanded] = useState(false);
  const series = market.series.find((s) => s.code === code) ?? market.series[0]!;
  const size = series.points.length > period ? period : 5;
  const { base, data } = marketWindow(series, size)!;
  const amounts = data.map((p) => market.turnover.get(p.trade_date));
  const validAmounts = amounts.filter(Boolean).length;
  const canShow = validAmounts >= Math.max(2, data.length - 1);
  const missingLatestAmount = canShow && !amounts.at(-1);
  const show = bars && canShow;
  const selected = Math.min(hover ?? size - 1, size - 1);
  const point = data[selected]!;
  const amount = amounts[selected];
  const open = (i: number) => {
    const { tool } = series;
    if (dialog.current?.open) dialog.current.close();
    onFocus({
      kind: 'tool_call',
      runId: tool.runId,
      stepId: tool.stepId,
      toolCallId: tool.toolCallId,
      marketPoint: { code: series.code, date: data[i]!.trade_date },
    });
  };
  const renderCard = (inDialog: boolean) => (
    <div className="market-card">
      <div className="market-tabs">
        {market.series.map((s) => (
          <button
            type="button"
            key={s.code}
            aria-pressed={series === s}
            onClick={() => {
              setCode(s.code);
              setHover(undefined);
            }}
          >
            <span>{labels[s.code]}</span>
            <div>
              <b>{format(last(s).close)}</b>
              <span style={{ color: tone(last(s).pct_chg) }}>{pct(last(s).pct_chg)}</span>
            </div>
          </button>
        ))}
      </div>
      <div className="market-controls">
        <div>
          {([5, 20] as const)
            .filter((n) => series.points.length > n)
            .map((n) => (
              <button
                type="button"
                key={n}
                aria-pressed={size === n}
                onClick={() => {
                  setPeriod(n);
                  setHover(undefined);
                }}
              >
                近 {n} 日
              </button>
            ))}
        </div>
        {canShow && (
          <button
            type="button"
            aria-label="显示成交额"
            title="显示成交额"
            aria-pressed={bars}
            onClick={() => setBars(!bars)}
          >
            <ChartColumn size={16} />
          </button>
        )}
        <button
          type="button"
          aria-label={inDialog ? '关闭放大' : '放大行情'}
          onClick={() => {
            if (inDialog) dialog.current?.close();
            else {
              setExpanded(true);
              dialog.current?.showModal();
            }
          }}
        >
          {inDialog ? <X size={17} /> : <Maximize2 size={15} />}
        </button>
      </div>
      <div className="market-plot">
        <Plot
          values={data}
          amounts={show ? amounts : []}
          selected={selected}
          hover={hover !== undefined}
          onSelect={setHover}
          onOpen={open}
        />
        {hover !== undefined && (
          <div
            className="market-tip"
            style={selected >= size / 2 ? { left: '10%' } : { right: '5%' }}
          >
            <b>
              {short(point.trade_date)}
              {'\u2002'}
              {format(point.close)}
            </b>
            <div>
              当日 {pct(point.pct_chg)}
              {'\u2002'}区间 {pct(point.change)}
            </div>
            {show && amount && <div>沪深成交 {format(turnoverYi(amount))} 亿元</div>}
            {point.amount !== undefined && (
              <div>指数成交 {format(point.amountYi ?? point.amount / 1e5)} 亿元</div>
            )}
          </div>
        )}
      </div>
      <div className="market-foot">
        <span title={'区间基准为 ' + base.trade_date + ' 收盘'}>
          {market.date!.slice(0, 4)}/{short(market.date!)} 收盘 · 区间 {pct(data.at(-1)!.change)}
          {show
            ? ' · 柱为沪深股票成交额（含 B 股' + (missingLatestAmount ? '，最新日待披露' : '') + '）'
            : ''}
        </span>
        <button type="button" onClick={() => open(selected)}>
          查看行情明细 <ChevronRight size={14} />
        </button>
      </div>
    </div>
  );
  return (
    <>
      {renderCard(false)}
      <dialog
        aria-label="放大行情"
        ref={dialog}
        className="market-dialog"
        onClick={(e) => {
          if (e.target === dialog.current) dialog.current.close();
        }}
        onClose={() => {
          setExpanded(false);
          setHover(undefined);
        }}
      >
        {expanded && renderCard(true)}
      </dialog>
    </>
  );
}

function Plot({
  values,
  amounts,
  selected,
  hover,
  onSelect,
  onOpen,
}: {
  values: { change: number; trade_date: string }[];
  amounts: (Turnover | undefined)[];
  selected: number;
  hover: boolean;
  onSelect: (n: number | undefined) => void;
  onOpen: (n: number) => void;
}) {
  const id = useId();
  const list = values.map((v) => v.change);
  const step = Math.max(0.25, Math.ceil(Math.max(...list.map(Math.abs)) * 2) / 4);
  const lo = Math.min(-step, Math.floor(Math.min(...list) / step) * step);
  const hi = Math.max(step, Math.ceil(Math.max(...list) / step) * step);
  const count = values.length;
  const x = (i: number) => 62 + (610 * i) / (count - 1);
  const y = (v: number) => 16 + ((hi - v) / (hi - lo)) * 184;
  const path = list.map((v, i) => x(i) + ',' + y(v)).join(' ');
  const zero = y(0);
  const totals = amounts.map((a) => (a ? turnoverYi(a) : 0));
  const height = amounts.length ? 264 : 207;
  const pick = (e: React.MouseEvent<SVGSVGElement>) => {
    const r = e.currentTarget.getBoundingClientRect();
    if (!r.width) return selected;
    return Math.max(
      0,
      Math.min(
        count - 1,
        Math.round(((((e.clientX - r.left) / r.width) * 694 - 62) / 610) * (count - 1)),
      ),
    );
  };
  return (
    <svg
      viewBox={'0 0 694 ' + (height + 23)}
      role="slider"
      tabIndex={0}
      aria-label="选择交易日，按回车查看明细"
      aria-valuemin={1}
      aria-valuemax={count}
      aria-valuenow={selected + 1}
      aria-valuetext={values[selected]!.trade_date + ' ' + pct(list[selected]!)}
      onMouseMove={(e) => onSelect(pick(e))}
      onMouseLeave={() => onSelect(undefined)}
      onClick={(e) => onOpen(pick(e))}
      onKeyDown={(e) => {
        if (e.key === 'Enter') onOpen(selected);
        if (e.key === 'ArrowLeft' || e.key === 'ArrowRight') {
          e.preventDefault();
          onSelect(Math.max(0, Math.min(count - 1, selected + (e.key === 'ArrowLeft' ? -1 : 1))));
        }
      }}
      onBlur={() => onSelect(undefined)}
    >
      {Array.from({ length: Math.round((hi - lo) / step) + 1 }, (_, i) => lo + i * step).map(
        (v) => (
          <g key={v}>
            <text x="0" y={y(v) + 4}>
              {v.toFixed(2)}%
            </text>
            <line
              x1="51"
              x2="686"
              y1={y(v)}
              y2={y(v)}
              stroke={v === 0 ? 'var(--theme-text-muted)' : 'var(--theme-border-subtle)'}
              strokeDasharray={v === 0 ? '4 4' : undefined}
            />
          </g>
        ),
      )}
      {[1, -1].map((sign) => {
        const key = id + 'segment' + sign;
        return (
          <g key={key}>
            <defs>
              <clipPath id={key}>
                <rect width="694" y={sign > 0 ? 0 : zero} height={sign > 0 ? zero : 210 - zero} />
              </clipPath>
              <linearGradient
                id={key + 'fill'}
                gradientUnits="userSpaceOnUse"
                x1="0"
                x2="0"
                y1={zero}
                y2={sign > 0 ? 16 : 200}
              >
                <stop stopColor={tone(sign)} stopOpacity=".01" />
                <stop offset="1" stopColor={tone(sign)} stopOpacity=".15" />
              </linearGradient>
            </defs>
            <g clipPath={'url(#' + key + ')'}>
              <polygon
                points={x(0) + ',' + zero + ' ' + path + ' ' + x(count - 1) + ',' + zero}
                fill={'url(#' + key + 'fill)'}
              />
              <polyline
                points={path}
                stroke={tone(sign)}
                strokeWidth="1.8"
                fill="none"
                strokeLinejoin="round"
              />
            </g>
          </g>
        );
      })}
      {totals.map((value, i) => {
        const maxTotal = Math.max(...totals);
        if (!value || !maxTotal) return null;
        const prev = i ? totals[i - 1]! : 0;
        const h = (value / maxTotal) * 38;
        const width = count === 5 ? 54 : 24;
        return (
          <rect
            key={i}
            x={x(i) - width / 2}
            y={height - h}
            width={width}
            height={h}
            rx={1}
            fill={tone(prev ? value - prev : 0)}
            opacity=".46"
          />
        );
      })}
      {Array.from({ length: 5 }, (_, i) => Math.round((i * (count - 1)) / 4)).map((i) => (
        <text key={i} x={x(i)} y={height + 18} textAnchor="middle">
          {short(values[i]!.trade_date)}
        </text>
      ))}
      {hover && (
        <line
          x1={x(selected)}
          x2={x(selected)}
          y1="12"
          y2={height}
          stroke="var(--theme-text-muted)"
          strokeDasharray="3 3"
        />
      )}
      <circle
        cx={x(selected)}
        cy={y(list[selected]!)}
        r="4.3"
        fill={tone(list[selected]!)}
        stroke="var(--theme-surface)"
      />
    </svg>
  );
}

function Boards({ boards, turnover }: { boards: NonNullable<Market['boards']>; turnover?: Turnover }) {
  const max = Math.max(0.01, ...boards.items.map((item) => item.amount));
  return (
    <div className="market-boards">
      <div className="market-boards-head">
        <strong>分板块成交与估值结构</strong>
        <small>
          {boards.date.slice(0, 4)}/{short(boards.date)}
          {turnover && <> · 沪深合计（含 B 股）{format(turnoverYi(turnover))} 亿元</>}
        </small>
      </div>
      <div className="market-boards-list">
        {boards.items.map((item) => (
          <div key={item.code} className="market-boards-row">
            <span className="market-boards-name">{item.name}</span>
            <i>
              <i style={{ width: (item.amount / max) * 100 + '%' }} />
            </i>
            <b className="market-boards-val">{format(item.amount)}亿</b>
            <span className="market-boards-meta">
              {item.pe !== undefined ? 'PE ' + item.pe.toFixed(1) : ''}
              {item.pe !== undefined && item.tr !== undefined ? ' · ' : ''}
              {item.tr !== undefined ? '换手 ' + item.tr.toFixed(2) + '%' : ''}
            </span>
          </div>
        ))}
      </div>
    </div>
  );
}

function Breadth({breadth:shsz,full}: {breadth:NonNullable<Market['breadth']>;full?:Market['fullBreadth']}) {
  const [includeBJ,setIncludeBJ]=useState(true);
  const breadth=includeBJ && full ? full : shsz;
  const total = breadth.up + breadth.flat + breadth.down;
  const maxBucket = breadth.buckets
    ? Math.max(1, ...breadth.buckets.map((b) => b.count))
    : 1;
  return (
    <div className="market-breadth">
      {full && <div className="security-tabs" style={{width:"fit-content",marginBottom:8}}>
      <button type="button" aria-pressed={includeBJ} onClick={()=>setIncludeBJ(true)}>沪深北</button>
      <button type="button" aria-pressed={!includeBJ} onClick={()=>setIncludeBJ(false)}>沪深</button></div>}
      <strong>{breadth===full?'沪深北':'沪深'} A 股涨跌分布</strong>{' '}
      <small>有行情样本 {total.toLocaleString('en-US')} 只</small>
      {(breadth.verified || breadth.median !== undefined ||
        breadth.limitUp !== undefined ||
        breadth.limitDown !== undefined) && (
        <div className="market-breadth-stats">
          {breadth.median !== undefined && (
            <span>
              中位数{' '}
              <b style={{ color: tone(breadth.median) }}>{pct(breadth.median)}</b>
            </span>
          )}
          {breadth.verified && <><span>收盘涨停 <b style={{color:tone(1)}}>{breadth.verified.up}</b></span><span>收盘跌停 <b style={{color:tone(-1)}}>{breadth.verified.down}</b></span></>}
          {!breadth.verified && breadth.limitUp !== undefined && (
            <span>
              涨≥9.5% <b style={{ color: tone(1) }}>{breadth.limitUp}</b>
            </span>
          )}
          {!breadth.verified && breadth.limitDown !== undefined && (
            <span>
              跌≤-9.5% <b style={{ color: tone(-1) }}>{breadth.limitDown}</b>
            </span>
          )}
        </div>
      )}
      <div>
        <b style={{ color: tone(1) }}>上涨 {breadth.up.toLocaleString('en-US')}</b>
        <span>平盘 {breadth.flat}</span>
        <b style={{ color: tone(-1) }}>下跌 {breadth.down.toLocaleString('en-US')}</b>
      </div>
      <div>
        {[breadth.up, breadth.flat, breadth.down].map((n, i) => (
          <i key={i} style={{ flex: n, background: tone(1 - i) }} />
        ))}
      </div>
      {breadth.buckets && breadth.buckets.length > 0 && (
        <div className="market-breadth-bins" aria-label="个股涨跌幅区间分布">
          {breadth.buckets.map((b) => {
            const color =
              b.tone === 'rise' ? tone(1) : b.tone === 'fall' ? tone(-1) : tone(0);
            return (
              <div key={b.label} className="market-breadth-bin">
                <span className="market-breadth-bin-count">{b.count}</span>
                <div className="market-breadth-bin-track">
                  <i
                    style={{
                      height: Math.max(b.count ? 6 : 0, (b.count / maxBucket) * 100) + '%',
                      background: color,
                    }}
                  />
                </div>
                <span className="market-breadth-bin-label">{b.label}</span>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
function Industries({ industries }: { industries: NonNullable<Market['industries']> }) {
  const [more, setMore] = useState(false);
  const groups = industries.groups;
  const max = Math.max(0.01, ...groups.map((g) => Math.abs(g.change)));
  const shown = more ? groups : groups.slice(0, 3).flatMap((g, i) => [g, groups.at(-1 - i)!]);
  return (
    <div className="market-industry">
      <strong>申万一级行业 · 样本股等权涨跌幅</strong>
      <button type="button" aria-expanded={more} onClick={() => setMore(!more)}>
        {more ? '收起' : '全部 ' + groups.length + ' 个行业'}
      </button>
      <div>
        {shown.map((g) => (
          <div key={g.name} title={g.count + ' 只样本'}>
            {g.name}
            <i>
              <i
                style={{
                  background: tone(g.change),
                  width: (Math.abs(g.change) / max) * 100 + '%',
                }}
              />
            </i>
            <span style={{ color: tone(g.change) }}>{pct(g.change)}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
export function MarketPoint({
  tool,
  target,
}: {
  tool: ToolCallView;
  target?: WorkbenchFocusTarget;
}) {
  const point =
    target?.kind === 'tool_call' && target.toolCallId === tool.toolCallId
      ? target.marketPoint
      : undefined;
  if (!point) return null;
  const widgetSeries = tool.widgets?.flatMap(
    (w) => ((w.data as MarketSlice | undefined)?.series ?? []),
  );
  const legacySeries = (tool.market as MarketSlice | undefined)?.series;
  const s = (legacySeries ?? widgetSeries)?.find((item) => item.code === point.code);
  const row = s?.points.find((p) => p.trade_date === point.date);
  if (!s || !row) return null;
  return (
    <div className="market-source" key={point.code + point.date}>
      <strong>
        {labels[s.code]} · {s.code}
      </strong>
      <span>{row.trade_date}</span>
      <div>
        {[
          ['开盘', row.open],
          ['最高', row.high],
          ['最低', row.low],
          ['收盘', row.close],
          ['昨收', row.pre_close],
          ['涨跌幅', row.pct_chg + '%'],
          ['成交额', row.amount !== undefined ? format(row.amountYi ?? row.amount / 1e5) + ' 亿' : undefined],
        ].map(
          ([key, value]) =>
            value != null && (
              <div key={key}>
                {key}
                <b>{value}</b>
              </div>
            ),
        )}
      </div>
      <small>Tushare · index_daily</small>
    </div>
  );
}
