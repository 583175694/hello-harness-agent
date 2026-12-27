import { useLayoutEffect, useRef } from 'react';
import { prefersReducedMotion } from './use-smooth-streaming-text';

// React updates text nodes in place. Static ranges keep their offsets when the
// next chunk arrives, without splitting words or emoji into separate DOM nodes.
export function useStreamingFade(active: boolean) {
  const root = useRef<HTMLDivElement>(null);
  useLayoutEffect(() => {
    const node = root.current;
    if (
      !active ||
      !node ||
      !globalThis.CSS?.highlights ||
      typeof StaticRange === 'undefined' ||
      typeof Highlight === 'undefined' ||
      prefersReducedMotion()
    )
      return;
    const duration = node.closest('.ai-reasoning__content') ? 120 : 150;
    const ranges = new Map<StaticRange, { start: number; layer?: Highlight }>();
    let frame: number | undefined;
    function paint() {
      const now = performance.now();
      for (const [range, entry] of ranges) {
        const step = Math.floor(((now - entry.start) * 5) / duration);
        if (step >= 5 || !range.startContainer.isConnected || document.hidden) {
          entry.layer?.delete(range);
          ranges.delete(range);
          continue;
        }
        const name = 'stream-fade-' + step;
        let layer = CSS.highlights.get(name);
        if (!layer) {
          layer = new Highlight();
          CSS.highlights.set(name, layer);
        }
        if (layer !== entry.layer) {
          entry.layer?.delete(range);
          layer.add(range);
          entry.layer = layer;
        }
      }
      frame = ranges.size ? requestAnimationFrame(paint) : undefined;
    }
    const observer = new MutationObserver((records) => {
      if (document.hidden || prefersReducedMotion()) return;
      for (const { target, oldValue } of records) {
        if (
          !(target instanceof Text) ||
          !oldValue ||
          !target.data.startsWith(oldValue) ||
          target.length <= oldValue.length ||
          target.parentElement?.closest('pre, code, .katex, svg')
        )
          continue;
        const range = new StaticRange({
          startContainer: target,
          startOffset: oldValue.length,
          endContainer: target,
          endOffset: target.length,
        });
        ranges.set(range, { start: performance.now() });
      }
      if (ranges.size && frame === undefined) paint();
    });
    observer.observe(node, { subtree: true, characterData: true, characterDataOldValue: true });
    return () => {
      observer.disconnect();
      if (frame !== undefined) cancelAnimationFrame(frame);
      for (const [range, entry] of ranges) entry.layer?.delete(range);
    };
  }, [active]);
  return root;
}
