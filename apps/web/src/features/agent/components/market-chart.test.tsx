import { fireEvent, render, screen } from '@testing-library/react';
import { describe, expect, it, vi } from 'vitest';
import type { ToolCallView } from '../model/types';
import { MarketAnswer, MarketPoint } from './market-chart';

const points = Array.from({ length: 21 }, (_, i) => ({
  trade_date: String(20261201 + i),
  close: 101 + i,
  pre_close: 100 + i,
  pct_chg: 100 / (100 + i),
}));
const tool: ToolCallView = {
  toolCallId: 'call',
  stepId: 'call',
  runId: 'run',
  toolName: 'mcp__a__index_daily',
  title: '指数日线',
  elapsed: '1 秒',
  detail: '',
  inputSummary: '',
  status: 'completed',
  market: { series: [{ code: '000001.SH', points }] },
};
const sz: ToolCallView = {
  ...tool,
  stepId: 'second',
  toolCallId: 'second',
  market: { series: [{ code: '399001.SZ', points }] },
};
const money: ToolCallView = {
  ...tool,
  market: { turnover: points.map((p) => ({ date: p.trade_date, sh: 10, sz: 20 })) },
};
describe('market card', () => {
  it('selects windows locally, deduplicates replays and resolves a day to its source call', () => {
    const focus = vi.fn();
    render(
      <MarketAnswer
        text="[[chart:overview]]"
        pending=""
        complete
        stopped={false}
        isAnimating={false}
        executions={[tool, sz, sz, money]}
        onFocus={focus}
      />,
    );
    expect(screen.getByText('深证成指')).toBeInTheDocument();
    expect(screen.getByText(/区间 \+19.80%/)).toBeInTheDocument();
    fireEvent.click(screen.getByText('深证成指'));
    fireEvent.click(screen.getByText('近 5 日'));
    expect(screen.getByText(/区间 \+4.31%/)).toBeInTheDocument();
    fireEvent.click(screen.getByLabelText('显示成交额'));
    expect(screen.queryByText(/含 B 股/)).toBeNull();
    const chart = screen.getByRole('slider');
    fireEvent.keyDown(chart, { key: 'ArrowLeft' });
    fireEvent.keyDown(chart, { key: 'Enter' });
    expect(focus).toHaveBeenCalledWith({
      kind: 'tool_call',
      runId: 'run',
      stepId: 'second',
      toolCallId: 'second',
      marketPoint: { code: '399001.SZ', date: '20261220' },
    });
    render(<MarketPoint tool={sz} target={focus.mock.calls[0]![0]} />);
    expect(screen.getByText('20261220')).toBeInTheDocument();
  });
  it('suppresses stale amounts and breadth, and does not join across missing trading dates', () => {
    const partial: ToolCallView = {
      ...tool,
      market: {
        calendar: points.map((p) => p.trade_date).filter((d) => d !== '20261212'),
        breadth: { date: '20261219', up: 1, down: 1, flat: 0 },
        turnover: [{ date: '20261221', sh: 2, sz: 3 }],
      },
    };
    render(
      <MarketAnswer
        text="[[chart:overview]]"
        pending=""
        complete
        stopped={false}
        isAnimating={false}
        executions={[tool, partial]}
        onFocus={vi.fn()}
      />,
    );
    expect(screen.getByText('近 5 日')).toBeInTheDocument();
    expect(screen.queryByText('近 20 日')).toBeNull();
    expect(screen.queryByLabelText('显示成交额')).toBeNull();
    expect(screen.queryByText('沪深 A 股涨跌分布')).toBeNull();
  });
  it('leaves ordinary tool responses alone', () => {
    const { container } = render(
      <MarketAnswer
        text="[[chart:overview]]"
        pending=""
        complete
        stopped={false}
        isAnimating={false}
        executions={[{ ...tool, market: undefined }]}
        onFocus={vi.fn()}
      />,
    );
    expect(container).toBeEmptyDOMElement();
  });
});

it('streams each index in place and retains the active window through completion', () => {
  const start = '## 上证指数\n\n第一段\n\n[[chart:000001.SH]]\n';
  const next = '\n## 深证成指\n\n第二段\n\n[[chart:399001.SZ]]\n';
  const executions = [tool, sz];
  const view = (text: string, pending = '', complete = false) => (
    <MarketAnswer
      executions={executions}
      onFocus={vi.fn()}
      text={text}
      pending={pending}
      complete={complete}
      stopped={false}
      isAnimating={!complete}
    />
  );
  const { container, rerender } = render(view(''));
  expect(container.querySelector('.market-card')).toBeNull();
  rerender(view('', start + next));
  expect(container.querySelector('.market-card')).toBeNull();
  expect(container.textContent).not.toContain('[[');
  expect(container).toHaveTextContent('第二段');
  rerender(view(start));
  const first = container.querySelector('.market-card');
  expect(first).toHaveTextContent('上证指数');
  expect(first).not.toHaveTextContent('深证成指');
  fireEvent.click(screen.getByText('近 5 日'));
  rerender(view(start + next));
  rerender(view(start + next + '\n总结', '', true));
  expect(container.querySelector('.market-card')).toBe(first);
  expect(first).toHaveTextContent('+4.31%');
  expect([...container.children].map((c) => c.getAttribute('data-chart') ?? 'text')).toEqual([
    'text',
    '000001.SH',
    'text',
    '399001.SZ',
    'text',
  ]);
});

it('shows turnover bars when only the latest session is pending and renders boards & breadth bins', () => {
  const partialMoney: ToolCallView = {
    ...tool,
    toolCallId: 'money-partial',
    stepId: 'money-partial',
    market: {
      turnover: points.slice(0, -1).map((p) => ({ date: p.trade_date, sh: 10, sz: 20 })),
      boards: {
        date: '20261220',
        items: [
          { code: 'SH_A', name: '沪市主板', amount: 5200, pe: 14.5, tr: 1.2 },
          { code: 'SZ_GEM', name: '创业板', amount: 4100, pe: 33.1, tr: 3.6 },
        ],
      },
      breadth: {
        date: '20261221',
        up: 1800,
        flat: 200,
        down: 3000,
        median: -0.65,
        limitUp: 42,
        limitDown: 11,
        buckets: [
          { label: '≤-7%', count: 60, tone: 'fall' },
          { label: '-7~-3%', count: 540, tone: 'fall' },
          { label: '-3~0%', count: 2400, tone: 'fall' },
          { label: '0%', count: 200, tone: 'flat' },
          { label: '0~3%', count: 1400, tone: 'rise' },
          { label: '3~7%', count: 320, tone: 'rise' },
          { label: '≥7%', count: 80, tone: 'rise' },
        ],
      },
    },
  };
  render(
    <MarketAnswer
      text={'[[chart:overview]]\n\n[[chart:boards]]\n\n[[chart:breadth]]'}
      pending=""
      complete
      stopped={false}
      isAnimating={false}
      executions={[tool, partialMoney]}
      onFocus={vi.fn()}
    />,
  );
  expect(screen.getByLabelText('显示成交额')).toBeInTheDocument();
  expect(screen.getByText(/最新日待披露/)).toBeInTheDocument();
  expect(screen.getByText('分板块成交与估值结构')).toBeInTheDocument();
  expect(screen.getByText(/沪深合计（含 B 股）30.00 亿元/)).toBeInTheDocument();
  expect(screen.getByText('沪市主板')).toBeInTheDocument();
  expect(screen.getByText('-0.65%')).toBeInTheDocument();
  expect(screen.getByLabelText('个股涨跌幅区间分布')).toBeInTheDocument();
});

describe("standalone charts", () => {
  function display(market: ToolCallView["market"]) {
    return render(
      <MarketAnswer
        text="行情分析"
        complete
        stopped={false}
        pending=""
        isAnimating={false}
        onFocus={vi.fn()}
        executions={[{ ...tool, market }]}
      />,
    );
  }
  it("renders breadth without index and supports net flow keyboard inspection", () => {
    const { unmount } = display({
      breadth: { date: "20261218", up: 1200, down: 800, flat: 100 },
    });
    expect(screen.getByText("沪深 A 股涨跌分布")).toBeInTheDocument();
    unmount();
    display({
      flow: {
        start: "20261217",
        code: "600519.SH",
        points: [
          { date: "20261217", netYi: 10, sumYi: 10 },
          { date: "20261218", netYi: -2, sumYi: 8 },
        ],
      },
    });
    fireEvent.keyDown(screen.getByRole("slider"), { key: "ArrowLeft" });
    expect(screen.getByText("当日 10.00 亿")).toBeInTheDocument();
  });
  it("switches ranking lists and preserves the backend totals", () => {
    display({
      rankings: {
        date: "20261218",
        scope: "沪深北",
        sampleSize: 2,
        beijingCount: 1,
        denominatorYi: 5,
        turnover: {
          rows: [[1, "600519.SH", 9, 1, 3, 60]],
          totalYi: 3,
          sharePct: 60,
        },
        gainers: {
          rows: [[1, "920097.BJ", 8, 2, 2, 40]],
          totalYi: 2,
          sharePct: 40,
        },
      },
      names: [["920097.BJ", "N泓毅"]],
    });
    fireEvent.click(screen.getByRole("button", { name: "涨幅" }));
    expect(screen.getByText("N泓毅")).toBeInTheDocument();
    expect(screen.getByText(/占样本成交额 40.0000%/)).toBeInTheDocument();
  });
  it("keeps fiscal years separate from nine-month cumulative reports", () => {
    display({
      financials: [
        {
          metric: "profit",
          code: "600519.SH",
          points: [
            { date: "20251231", value: 100 },
            { date: "20260930", value: 80, yoy: 10 },
          ],
        },
      ],
    });
    expect(screen.getByText("归母净利润 100.00 亿元")).toBeInTheDocument();
    fireEvent.click(screen.getByText("前三季"));
    expect(screen.getByText("同比 +10.00%")).toBeInTheDocument();
  });
});

it('switches breadth and verified closing limits together',()=>{
 const breadth={date:'20261221',up:4389,flat:81,down:745,verified:{up:92,down:18}};
 const fullBreadth={...breadth,up:4714,flat:84,down:777,verified:{up:92,down:19}};
 render(<MarketAnswer text="涨跌分布" complete stopped={false} pending="" isAnimating={false} onFocus={vi.fn()} executions={[{...tool,market:{breadth,fullBreadth}}]}/>);
 expect(screen.getByText(/5,575/)).toBeInTheDocument();
 expect(screen.getByText('19')).toBeInTheDocument();
 fireEvent.click(screen.getByRole('button',{name:'沪深'}));
 expect(screen.getByText(/5,215/)).toBeInTheDocument();
 expect(screen.getByText('18')).toBeInTheDocument();
});
