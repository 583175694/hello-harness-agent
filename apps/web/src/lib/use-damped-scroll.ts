import { useCallback, useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from './use-smooth-streaming-text';

// One loop per viewport. Re-read the destination each frame so line wraps and
// asynchronous Markdown layout can move it without restarting the animation.
export function useDampedScroll() {
  const frame = useRef<number | null>(null);
  const cancel = useCallback(() => {
    if (frame.current !== null) cancelAnimationFrame(frame.current);
    frame.current = null;
  }, []);
  useLayoutEffect(() => cancel, [cancel]);

  const follow = useCallback((node: HTMLElement, onMove: () => void) => {
    if (frame.current !== null) return;
    const instant = prefersReducedMotion();
    let previous = performance.now();
    function tick(now: number) {
      frame.current = null;
      const gap = node.scrollHeight - node.clientHeight - node.scrollTop;
      if (gap <= 0) return;
      const elapsed = Math.max(1, now - previous);
      previous = now;
      if (instant || gap <= 2 || gap > 160) {
        node.scrollTop = node.scrollHeight;
      } else {
        node.scrollTop += Math.max(1, gap * (1 - Math.exp(-elapsed / 42)));
        frame.current = requestAnimationFrame(tick);
      }
      onMove();
    }
    frame.current = requestAnimationFrame(tick);
  }, []);
  return { follow, cancel };
}
