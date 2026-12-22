import { useState, useRef, useEffect, type ReactNode } from 'react';
import type { MarketSlice } from '@harness/market/contracts';
import './security-chart.css';

type Stock = NonNullable<MarketSlice['stock']>;
type Flow = NonNullable<MarketSlice['flow']>;
type Financials = NonNullable<MarketSlice['financials']>;
type Rankings = NonNullable<MarketSlice['rankings']>;
const blue = 'var(--plot-blue)',
  gold = 'var(--plot-gold)';
const tone = (n: number) =>
  n > 0 ? 'var(--rise)' : n < 0 ? 'var(--fall)' : 'var(--theme-text-muted)';
const fmt = (n?: number | null) =>
  n == null
    ? '—'
    : n.toLocaleString('en-US', { minimumFractionDigits: 2, maximumFractionDigits: 2 });
const pct = (n?: number | null) => (n == null ? '—' : (n > 0 ? '+' : '') + fmt(n) + '%');
const date = (d: string) => [d.slice(0, 4), d.slice(4, 6), d.slice(6)].join('.');
function Tabs<T extends string>({
  options,
  current,
  select,
}: {
  options: [T, string][];
  current: T;
  select: (t: T) => void;
}) {
  return (
    <div className="security-tabs">
      {options.map(([id, title]) => (
        <button key={id} type="button" aria-pressed={current === id} onClick={() => select(id)}>
          {title}
        </button>
      ))}
    </div>
  );
}
function Header({
  title,
  subtitle,
  children,
}: {
  title: string;
  subtitle: string;
  children?: ReactNode;
}) {
  return (
    <div className="security-head">
      <div>
        <strong>{title}</strong>
        <small>{subtitle}</small>
      </div>
      {children}
    </div>
  );
}
type Panel = {
  label: string;
  bars?: (number | undefined)[];
  line?: (number | undefined)[];
  candles?: Stock['points'];
  color?: (i: number) => string;
};
// Panels have independent scales and share the date cursor.
function Timeline({
  dates,
  panels,
  readout,
  years = false,
}: {
  dates: string[];
  panels: Panel[];
  readout: (i: number) => ReactNode;
  years?: boolean;
}) {
  const [cursor, setCursor] = useState<number>();
  const last = dates.length - 1;
  const selected = Math.min(cursor ?? last, last);
  const ref = useRef<SVGSVGElement>(null);
  const [width, setWidth] = useState(620);
  useEffect(() => {
    if (!ref.current || typeof ResizeObserver === 'undefined') return;
    const observer = new ResizeObserver(([entry]) => {
      if (entry?.contentRect.width) setWidth(entry.contentRect.width);
    });
    observer.observe(ref.current);
    return () => observer.disconnect();
  }, []);
  const left = 64,
    right = width - 7,
    step = Math.max(1, right - left) / dates.length;
  const x = (i: number) => left + step * (i + 0.5);
  const height = panels.length === 1 ? 217 : 330;
  const labelCount = Math.max(2, Math.floor((right - left) / 64));
  const ticks = Array.from({ length: Math.min(labelCount, dates.length) }, (_, i) =>
    Math.round((i * last) / (Math.min(labelCount, dates.length) - 1 || 1)),
  );
  return (
    <>
      <div className="security-readout" aria-live="polite">
        <b>{date(dates[selected]!)}</b>
        {readout(selected)}
      </div>
      <svg
        ref={ref}
        width="100%"
        height={height}
        role="slider"
        tabIndex={0}
        aria-label="选择数据日期"
        aria-valuemin={0}
        aria-valuemax={last}
        aria-valuenow={selected}
        aria-valuetext={date(dates[selected]!)}
        onPointerMove={(e) =>
          setCursor(
            Math.max(
              0,
              Math.min(
                last,
                Math.floor(
                  (e.clientX - e.currentTarget.getBoundingClientRect().left - left) / step,
                ),
              ),
            ),
          )
        }
        onPointerLeave={(e) => {
          if (e.pointerType === 'mouse') setCursor(undefined);
        }}
        onKeyDown={(e) => {
          const next = (
            { ArrowLeft: selected - 1, ArrowRight: selected + 1, Home: 0, End: last } as Record<
              string,
              number
            >
          )[e.key];
          if (next !== undefined) {
            e.preventDefault();
            setCursor(Math.min(last, Math.max(0, next)));
          }
        }}
      >
        {panels.map(({ label, bars, line, candles, color }, j) => {
          const top = j === 0 ? 26 : 226,
            bottom = j === 0 ? 186 : 303;
          const ma5 = candles?.map((p) => p.ma5),
            ma20 = candles?.map((p) => p.ma20);
          const values = [
            ...(candles?.flatMap((p) => [p.low, p.high, p.ma5, p.ma20]) ?? [0]),
            ...(bars ?? []),
            ...(line ?? []),
          ].filter((n): n is number => n !== undefined);
          const lo = Math.min(...values),
            hi = Math.max(...values);
          const min = hi === lo ? lo - 1 : lo,
            max = hi === lo ? hi + 1 : hi;
          const y = (v: number) => bottom - ((v - min) / (max - min)) * (bottom - top);
          const path = (a: (number | undefined)[], stroke: string) => (
            <path
              fill="none"
              stroke={stroke}
              strokeWidth={1.8}
              strokeLinejoin="round"
              d={a
                .map((v, i) =>
                  v === undefined ? '' : (a[i - 1] === undefined ? 'M' : 'L') + x(i) + ' ' + y(v),
                )
                .join(' ')}
            />
          );
          const w = Math.min(36, step * 0.68);
          const levels = Array.from(
            { length: j ? 3 : 5 },
            (_, k) => max - ((max - min) * k) / (j ? 2 : 4),
          );
          return (
            <g key={label}>
              <text x={0} y={top - 15}>
                {label}
              </text>
              {levels.map((v, k) => (
                <g key={k}>
                  <line
                    x1={left}
                    x2={right}
                    y1={y(v)}
                    y2={y(v)}
                    stroke="var(--theme-border-subtle)"
                    strokeDasharray="3 3"
                  />
                  <text x={left - 7} y={y(v) + 4} textAnchor="end">
                    {Math.abs(v) >= 1000 ? Math.round(v).toLocaleString('en-US') : fmt(v)}
                  </text>
                </g>
              ))}
              {min < 0 && max > 0 && (
                <line
                  x1={left}
                  x2={right}
                  y1={y(0)}
                  y2={y(0)}
                  stroke="currentColor"
                  opacity=".45"
                />
              )}
              {bars?.map((v, i) =>
                v == null ? null : (
                  <rect
                    key={i}
                    x={x(i) - w / 2}
                    y={Math.min(y(0), y(v))}
                    width={w}
                    height={Math.abs(y(v) - y(0))}
                    rx={years ? 3 : 0}
                    fill={color?.(i) ?? tone(v)}
                    opacity={i === selected ? 1 : 0.8}
                  />
                ),
              )}
              {candles?.map((p, i) => (
                <g key={p.date} stroke={tone(p.close - p.open)}>
                  <line x1={x(i)} x2={x(i)} y1={y(p.high)} y2={y(p.low)} />
                  <rect
                    x={x(i) - w / 2}
                    width={w}
                    y={Math.min(y(p.open), y(p.close))}
                    height={Math.max(1, Math.abs(y(p.close) - y(p.open)))}
                    strokeWidth=".6"
                    fill={tone(p.close - p.open)}
                  />
                </g>
              ))}
              {ma5 && path(ma5, gold)}
              {ma20 && path(ma20, blue)}
              {line && path(line, blue)}
              {line?.map((v, i) =>
                v !== undefined && (years || i === selected) ? (
                  <circle key={i} cx={x(i)} cy={y(v)} r={i === selected ? 4 : 3} fill={blue} />
                ) : null,
              )}
            </g>
          );
        })}
        <line
          x1={x(selected)}
          x2={x(selected)}
          y1="20"
          y2={height - 25}
          stroke="currentColor"
          opacity=".42"
          strokeDasharray="3 3"
        />
        {ticks.map((i) => (
          <text
            key={i}
            x={Math.min(width - 21, Math.max(left + 12, x(i)))}
            y={height - 6}
            textAnchor="middle"
          >
            {years ? dates[i]!.slice(0, 4) : date(dates[i]!).slice(5)}
          </text>
        ))}
      </svg>
    </>
  );
}

export function StockCard({ stock }: { stock: Stock }) {
  const [days, setDays] = useState('250');
  const [metric, setMetric] = useState<'vol' | 'amountYi'>('vol');
  const points = stock.points.slice(-Number(days));
  const options = (
    [
      ['vol', '成交量'],
      ['amountYi', '成交额'],
    ] as const
  )
    .filter(([key]) => points.some((p) => p[key] != null))
    .map(([key, label]): ['vol' | 'amountYi', string] => [key, label]);
  const key = options.find(([k]) => k === metric)?.[0] ?? options[0]?.[0];
  const panels: Panel[] = [{ label: '日 K · 元', candles: points }];
  if (key)
    panels.push({
      label: key === 'vol' ? '成交量 · 手' : '成交额 · 亿元',
      bars: points.map((p) => p[key]),
      color: (i) => tone(points[i]!.close - points[i]!.open),
    });
  return (
    <section className="market-card security-card">
      <Header
        title={stock.code + ' · 日 K'}
        subtitle={
          date(points[0]!.date) +
          ' – ' +
          date(points.at(-1)!.date) +
          ' · ' +
          points.length +
          ' 日 · 未复权'
        }
      >
        <Tabs
          current={days}
          select={setDays}
          options={['20', '60', '250']
            .filter((d) => d === '250' || +d < stock.points.length)
            .map((d) => [
              d,
              d === '250' ? (stock.points.length === 250 ? '250 日' : '全部') : d + ' 日',
            ])}
        />
      </Header>
      <Timeline
        dates={points.map((p) => p.date)}
        panels={panels}
        readout={(i) => {
          const p = points[i]!;
          return (
            <>
              <span>
                开 {fmt(p.open)}
                {'  '}高 {fmt(p.high)}
              </span>
              <span>
                低 {fmt(p.low)}
                {'  '}收 {fmt(p.close)}
              </span>
              <span style={{ color: gold }}>MA5 {fmt(p.ma5)}</span>
              <span style={{ color: blue }}>MA20 {fmt(p.ma20)}</span>
              {key && (
                <span>
                  {fmt(p[key])}
                  {key === 'vol' ? ' 手' : ' 亿'}
                </span>
              )}
            </>
          );
        }}
      />
      {options.length > 1 && <Tabs current={key!} select={setMetric} options={options} />}
    </section>
  );
}

export function FlowCard({ flow }: { flow: Flow }) {
  const { points } = flow;
  return (
    <section className="market-card security-card">
      <Header
        title={flow.code + ' · 资金净流入'}
        subtitle={'自 ' + date(flow.start) + ' 起累计 · 图示 ' + points.length + ' 日'}
      >
        <strong style={{ color: blue }}>累计 {fmt(points.at(-1)!.sumYi)} 亿</strong>
      </Header>
      <Timeline
        dates={points.map((p) => p.date)}
        panels={[
          { label: '累计净流入 · 亿元', line: points.map((p) => p.sumYi) },
          { label: '每日净流入 · 亿元', bars: points.map((p) => p.netYi) },
        ]}
        readout={(i) => (
          <>
            <span style={{ color: tone(points[i]!.netYi) }}>当日 {fmt(points[i]!.netYi)} 亿</span>
            <span style={{ color: blue }}>累计 {fmt(points[i]!.sumYi)} 亿</span>
          </>
        )}
      />
    </section>
  );
}

const labels = {
  revenue: '营业收入',
  profit: '归母净利润',
  cash: '经营现金流净额',
  debt: '资产负债率',
};
export function FinanceCard({ reports }: { reports: Financials }) {
  const [metric, setMetric] = useState('revenue');
  const report = reports.find((r) => r.metric === metric) ?? reports[0]!;
  const [period, setPeriod] = useState('1231');
  const periods: [string, string][] = [
    ['1231', '年度'],
    ['0930', '前三季'],
    ['0630', '半年'],
    ['0331', '一季度'],
  ];
  const options = periods.filter(([md]) => report.points.some((p) => p.date.endsWith(md)));
  const current = options.find(([md]) => md === period)?.[0] ?? options[0]![0];
  const points = report.points.filter((p) => p.date.endsWith(current));
  const unit = report.metric === 'debt' ? '%' : '亿元';
  const panels: Panel[] = [
    {
      label: labels[report.metric] + ' · ' + unit,
      bars: points.map((p) => p.value),
      color: () => blue,
    },
  ];
  if (points.some((p) => p.yoy != null))
    panels.push({ label: '同比增长 · %', line: points.map((p) => p.yoy) });
  return (
    <section className="market-card security-card">
      <Header
        title={report.code + ' · 财务趋势'}
        subtitle={
          '合并报表 · ' +
          (report.metric === 'debt' ? '期末值' : '年初至报告期末累计') +
          ' · 最新报告期 ' +
          date(report.points.at(-1)!.date)
        }
      >
        <Tabs current={current} select={setPeriod} options={options} />
      </Header>
      <Tabs
        current={report.metric}
        select={setMetric}
        options={reports.map((r) => [r.metric, labels[r.metric]])}
      />
      <Timeline
        key={current}
        dates={points.map((p) => p.date)}
        panels={panels}
        years
        readout={(i) => (
          <>
            <span>
              {labels[report.metric]} {fmt(points[i]!.value)} {unit}
            </span>
            {points[i]!.yoy != null && (
              <span style={{ color: tone(points[i]!.yoy!) }}>同比 {pct(points[i]!.yoy)}</span>
            )}
          </>
        )}
      />
    </section>
  );
}

export function RankingCard({
  rankings: r,
  names,
}: {
  rankings: Rankings;
  names: Map<string, string>;
}) {
  const [metric, setMetric] = useState('turnover');
  const options = (['turnover', 'gainers', 'losers'] as const).filter((key) => r[key]);
  const key = options.find((k) => k === metric) ?? options[0];
  if (!key) return null;
  const board = r[key]!;
  const amount = key === 'turnover';
  const column = amount ? 4 : 3;
  const max = Math.max(...board.rows.map((row) => Math.abs(row[column] ?? 0))) || 1;
  const titles = { turnover: '成交额', gainers: '涨幅', losers: '跌幅' };
  return (
    <section className="market-card security-card">
      <Header
        title={'个股排名 · TOP ' + board.rows.length}
        subtitle={
          date(r.date) +
          ' · ' +
          r.sampleSize.toLocaleString('en-US') +
          ' 只 · 北交所 ' +
          r.beijingCount +
          ' 只'
        }
      >
        <Tabs current={key} select={setMetric} options={options.map((k) => [k, titles[k]])} />
      </Header>
      <div className="security-ranking">
        <div>
          <span>#</span>
          <span>股票</span>
          <span>{titles[key]}</span>
          <span className="rank-price">收盘 / 元</span>
          <span>成交额 / 亿</span>
          <span>涨跌幅</span>
        </div>
        {board.rows.map(([rank, code, close, change, amountYi]) => (
          <div key={code}>
            <span>{rank}</span>
            <span>
              {names.get(code) ?? code}
              {names.has(code) && <small>{code}</small>}
              <small className="rank-mobile-price">收盘 {fmt(close)}</small>
            </span>
            <i>
              <i
                style={{
                  width: (Math.abs((amount ? amountYi : change) ?? 0) / max) * 100 + '%',
                  background: amount ? blue : tone(change ?? 0),
                }}
              />
            </i>
            <span className="rank-price">{fmt(close)}</span>
            <span>{fmt(amountYi)}</span>
            <span style={{ color: tone(change ?? 0) }}>{pct(change)}</span>
          </div>
        ))}
      </div>
      <footer>
        榜内成交额 {fmt(board.totalYi)} 亿{' '}
        {board.sharePct != null && ' · 占样本成交额 ' + board.sharePct.toFixed(4) + '%'}
      </footer>
    </section>
  );
}
