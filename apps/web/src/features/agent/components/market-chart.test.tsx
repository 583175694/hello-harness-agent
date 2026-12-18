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
