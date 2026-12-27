import { act, renderHook } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { useSmoothStreamingText } from './use-smooth-streaming-text';
import { useDampedScroll } from './use-damped-scroll';

beforeEach(() => {
  vi.useFakeTimers();
});
afterEach(() => {
  vi.useRealTimers();
  vi.unstubAllGlobals();
});

function advance(ms: number) {
  act(() => {
    vi.advanceTimersByTime(ms);
  });
}

describe('streaming presentation', () => {
  it('renders the initial snapshot, paces bursts and catches up faster for reasoning', () => {
    const { result, rerender } = renderHook(
      (text: string) => ({
        answer: useSmoothStreamingText(text, true, 'answer'),
        reasoning: useSmoothStreamingText(text, true, 'reasoning'),
      }),
      { initialProps: '首字' },
    );
    expect(result.current.answer).toBe('首字');
    const burst = '首字' + '内容'.repeat(20);
    rerender(burst);
    advance(32);
    expect(result.current.answer.length).toBeGreaterThan(2);
    expect(result.current.reasoning.length).toBeGreaterThan(result.current.answer.length);
    expect(result.current.reasoning.length).toBeLessThan(burst.length);
    rerender(burst + '继续');
    advance(500);
    expect(result.current).toEqual({ answer: burst + '继续', reasoning: burst + '继续' });
    expect(vi.getTimerCount()).toBe(0);
  });

  it('keeps grapheme clusters intact and flushes on stop, replacement or visibility change', () => {
    const { result, rerender } = renderHook(
      ({ text, active }) => useSmoothStreamingText(text, active, 'answer'),
      { initialProps: { text: '开头', active: true } },
    );
    const text = '开头👩🏽‍💻é结束了';
    rerender({ text, active: true });
    advance(16);
    expect(['开头', '开头👩🏽‍💻', '开头👩🏽‍💻é']).toContain(result.current);
    rerender({ text, active: false });
    expect(result.current).toBe(text);
    rerender({ text: '重新开始', active: true });
    rerender({ text: '重新开始一段新的消息', active: true });
    expect(result.current).toBe('重新开始');
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(result.current).toBe('重新开始一段新的消息');
    rerender({ text: '重新开始一段新的消息，更多', active: true });
    rerender({ text: '修正', active: true });
    advance(500);
    expect(result.current).toBe('修正');
  });

  it('bypasses pacing for reduced motion and cancels pending work on unmount', () => {
    vi.stubGlobal('matchMedia', () => ({ matches: true }));
    const { result, rerender, unmount } = renderHook(
      (text: string) => useSmoothStreamingText(text, true, 'reasoning'),
      { initialProps: 'A' },
    );
    rerender('ABC');
    expect(result.current).toBe('ABC');
    vi.stubGlobal('matchMedia', () => ({ matches: false }));
    rerender('ABCDEF');
    expect(result.current).toBe('ABC');
    unmount();
    expect(vi.getTimerCount()).toBe(0);
  });

  it('damps small line wraps, follows a moving target and stops on user input', () => {
    const { result } = renderHook(useDampedScroll);
    const node = document.createElement('div');
    let height = 140;
    Object.defineProperties(node, {
      scrollHeight: { get: () => height },
      clientHeight: { value: 100 },
    });
    const move = vi.fn();
    result.current.follow(node, move);
    result.current.follow(node, move);
    advance(16);
    expect(move).toHaveBeenCalledTimes(1);
    expect(node.scrollTop).toBeGreaterThan(0);
    expect(node.scrollTop).toBeLessThan(40);
    height = 180;
    advance(32);
    expect(node.scrollTop).toBeGreaterThan(40);
    result.current.cancel();
    const paused = node.scrollTop;
    advance(500);
    expect(node.scrollTop).toBe(paused);
  });
});
