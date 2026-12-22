import { describe, expect, it, vi } from 'vitest';
import { render, screen, waitFor } from '@testing-library/react';
import type { MessageWidget } from '@harness/agent-protocol';
import { RichMessageResponse } from './rich-message-response';
import { registerSlotRenderer } from './slot-registry';
import type { ToolCallView } from '../model/types';

describe('RichMessageResponse', () => {
  it('renders non-stock bi.bar widgets and stock widgets together via [[slot:id]]', async () => {
    const widgets: MessageWidget[] = [
      {
        id: 'sales-1',
        type: 'bi.bar',
        version: 1,
        title: '门店销售额排名',
        data: { categories: ['上海店', '北京店'], values: [860, 720], unit: '万元' },
      },
      {
        id: 'overview',
        type: 'market.overview',
        version: 1,
        title: '指数走势',
        data: {
          series: [
            {
              code: '000001.SH',
              points: Array.from({ length: 6 }, (_, i) => ({
                trade_date: `2026120${i + 1}`,
                close: 3000 + i * 10,
                pre_close: 2990 + i * 10,
                pct_chg: 0.33,
              })),
            },
          ],
        },
      },
    ];

    render(
      <RichMessageResponse
        widgets={widgets}
        onFocusWorkbench={vi.fn()}
        text={'## 门店销售\n\n[[slot:sales-1]]\n\n## 市场指数\n\n[[slot:overview]]'}
        pending=""
        complete={true}
        stopped={false}
        isAnimating={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('门店销售额排名')).toBeInTheDocument();
      expect(screen.getByText('上海店')).toBeInTheDocument();
      expect(screen.getByText('860 万元')).toBeInTheDocument();
      expect(document.querySelector('.market-recap[data-chart="overview"]')).not.toBeNull();
    });
  });

  it('buffers partial streaming markers and preserves code blocks', () => {
    const widgets: MessageWidget[] = [
      {
        id: 'sales-1',
        type: 'bi.bar',
        version: 1,
        title: '门店销售额排名',
        data: { categories: ['上海店'], values: [100] },
      },
    ];
    const { container, rerender } = render(
      <RichMessageResponse
        widgets={widgets}
        onFocusWorkbench={vi.fn()}
        text={'```md\n[[slot:sales-1]]\n```\n\n分析中\n[[slot:sa'}
        pending=""
        complete={false}
        stopped={false}
        isAnimating={true}
      />,
    );

    expect(container.textContent).not.toContain('[[slot:sa\n');
    expect(container.textContent).not.toMatch(/分析中.*\[\[slot/);
    expect(container.textContent).toContain('[[slot:sales-1]]');
    expect(document.querySelector('[data-slot-type="bi.bar"]')).toBeNull();

    rerender(
      <RichMessageResponse
        widgets={widgets}
        onFocusWorkbench={vi.fn()}
        text={'分析完成\n\n[[slot:sales-1]]'}
        pending=""
        complete={true}
        stopped={false}
        isAnimating={false}
      />,
    );
    expect(document.querySelector('.assistant-text-block')?.textContent).toContain('分析完成');
  });

  it('falls back gracefully for unknown widget types and isolates crashed widgets', async () => {
    registerSlotRenderer({
      type: 'test.crash',
      version: 1,
      component: () => {
        throw new Error('boom');
      },
    });
    const spy = vi.spyOn(console, 'error').mockImplementation(() => {});

    const widgets: MessageWidget[] = [
      {
        id: 'unknown-1',
        type: 'unknown.future',
        version: 1,
        title: '未来组件',
        fallback: { text: '【未来组件降级展示】' },
        data: {},
      },
      {
        id: 'crash-1',
        type: 'test.crash',
        version: 1,
        title: '故障组件',
        fallback: { text: '【故障组件已安全降级】' },
        data: {},
      },
    ];

    render(
      <RichMessageResponse
        widgets={widgets}
        onFocusWorkbench={vi.fn()}
        text={'正文段落\n\n[[slot:unknown-1]]\n\n[[slot:crash-1]]'}
        pending=""
        complete={true}
        stopped={false}
        isAnimating={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('正文段落')).toBeInTheDocument();
      expect(screen.getByText('【未来组件降级展示】')).toBeInTheDocument();
      expect(screen.getByText('【故障组件已安全降级】')).toBeInTheDocument();
    });
    spy.mockRestore();
  });

  it('plays back legacy market slices with [[chart:id]] markers', async () => {
    const legacyExecutions: ToolCallView[] = [
      {
        toolCallId: 't1',
        runId: 'r1',
        stepId: 's1',
        toolName: 'external_tool',
        title: 'index_daily',
        detail: '',
        status: 'completed',
        elapsed: '10ms',
        inputSummary: '',
        market: {
          series: [
            {
              code: '000001.SH',
              points: Array.from({ length: 6 }, (_, i) => ({
                trade_date: `2026120${i + 1}`,
                close: 3000 + i * 10,
                pre_close: 2990 + i * 10,
                pct_chg: 0.33,
              })),
            },
          ],
        },
      },
    ];

    render(
      <RichMessageResponse
        executions={legacyExecutions}
        onFocusWorkbench={vi.fn()}
        text={'历史行情\n\n[[chart:overview]]'}
        pending=""
        complete={true}
        stopped={false}
        isAnimating={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText('历史行情')).toBeInTheDocument();
      expect(document.querySelector('.market-recap[data-chart="overview"]')).not.toBeNull();
    });
  });

  it('renders multiple distinct stock widgets in the same message and rejects invalid widget payloads', async () => {
    const makeStockWidget = (code: string): MessageWidget => ({
      id: `stock-${code}`,
      type: 'market.stock',
      version: 1,
      title: `${code} 个股日 K 与量价`,
      data: {
        stock: {
          code,
          points: [
            { date: '20261220', open: 10, high: 12, low: 9, close: 11 },
            { date: '20261221', open: 11, high: 13, low: 10, close: 12 },
          ],
        },
      },
    });
    const invalidBar: MessageWidget = {
      id: 'bad-bar',
      type: 'bi.bar',
      version: 1,
      title: '损坏图表',
      fallback: { text: '【数据校验失败已降级】' },
      data: { categories: [], values: 'not-an-array' },
    };

    render(
      <RichMessageResponse
        widgets={[makeStockWidget('600519.SH'), makeStockWidget('300750.SZ'), invalidBar]}
        onFocusWorkbench={vi.fn()}
        text={'[[slot:stock-600519.SH]]\n\n[[slot:stock-300750.SZ]]\n\n[[slot:bad-bar]]'}
        pending=""
        complete={true}
        stopped={false}
        isAnimating={false}
      />,
    );

    await waitFor(() => {
      expect(screen.getByText(/600519\.SH/)).toBeInTheDocument();
      expect(screen.getByText(/300750\.SZ/)).toBeInTheDocument();
      expect(screen.getByText('【数据校验失败已降级】')).toBeInTheDocument();
    });
  });
});
