import { fireEvent, render, screen } from '@testing-library/react';
import { useRef, type ReactNode } from 'react';
import { describe, expect, it } from 'vitest';

import { useInnerStickToBottom } from './use-inner-stick-to-bottom';

function Probe({ enabled, text }: { enabled: boolean; text: string }) {
  const ref = useRef<HTMLDivElement>(null);
  const bind = useInnerStickToBottom(ref, { enabled, contentKey: text });
  return (
    <div data-testid="scroller" ref={ref} {...bind}>
      {text}
    </div>
  );
}

function setupMetrics(node: HTMLElement, scrollHeight: number, clientHeight = 80) {
  let height = scrollHeight;
  Object.defineProperty(node, 'scrollHeight', {
    get: () => height,
    configurable: true,
  });
  Object.defineProperty(node, 'clientHeight', {
    value: clientHeight,
    configurable: true,
  });
  return {
    setScrollHeight: (next: number) => {
      height = next;
    },
  };
}

function renderProbe(ui: ReactNode) {
  const view = render(ui);
  const node = screen.getByTestId('scroller');
  return { ...view, node };
}

describe('useInnerStickToBottom', () => {
  it('follows the bottom while enabled', () => {
    const { node, rerender } = renderProbe(<Probe enabled text="a" />);
    const metrics = setupMetrics(node, 200);
    rerender(<Probe enabled text="ab" />);
    expect(node.scrollTop).toBe(200);

    metrics.setScrollHeight(360);
    rerender(<Probe enabled text="abc" />);
    expect(node.scrollTop).toBe(360);
  });

  it('stops following after the user wheels up', () => {
    const { node, rerender } = renderProbe(<Probe enabled text="a" />);
    const metrics = setupMetrics(node, 200);
    rerender(<Probe enabled text="ab" />);
    expect(node.scrollTop).toBe(200);

    fireEvent.wheel(node, { deltaY: -40 });
    node.scrollTop = 40;
    fireEvent.scroll(node);

    metrics.setScrollHeight(400);
    rerender(<Probe enabled text="abcd" />);
    expect(node.scrollTop).toBe(40);
  });

  it('re-engages when the user scrolls back within the threshold', () => {
    const { node, rerender } = renderProbe(<Probe enabled text="a" />);
    const metrics = setupMetrics(node, 200, 80);
    rerender(<Probe enabled text="ab" />);

    fireEvent.wheel(node, { deltaY: -40 });
    node.scrollTop = 20;
    fireEvent.scroll(node);

    node.scrollTop = 110;
    fireEvent.scroll(node);

    metrics.setScrollHeight(300);
    rerender(<Probe enabled text="abc" />);
    expect(node.scrollTop).toBe(300);
  });

  it('does not follow when disabled, then re-engages on a new stream', () => {
    const { node, rerender } = renderProbe(<Probe enabled text="done" />);
    const metrics = setupMetrics(node, 200);
    rerender(<Probe enabled={false} text="done" />);
    node.scrollTop = 10;

    metrics.setScrollHeight(500);
    rerender(<Probe enabled={false} text="done expanded" />);
    expect(node.scrollTop).toBe(10);

    metrics.setScrollHeight(280);
    rerender(<Probe enabled text="new stream" />);
    expect(node.scrollTop).toBe(280);
  });
});
