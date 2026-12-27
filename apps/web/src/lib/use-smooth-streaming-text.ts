import { useLayoutEffect, useRef, useState } from 'react';

const profiles = {
  answer: { rate: 55, bufferMs: 100 },
  reasoning: { rate: 95, bufferMs: 65 },
};
const segmenter =
  typeof Intl.Segmenter === 'function'
    ? new Intl.Segmenter(undefined, { granularity: 'grapheme' })
    : null;

export function prefersReducedMotion() {
  return (
    typeof window !== 'undefined' &&
    window.matchMedia?.('(prefers-reduced-motion: reduce)')?.matches
  );
}

// Only pace append operations. Initial snapshots, replacements and terminal states are authoritative.
export function useSmoothStreamingText(
  text: string,
  streaming: boolean,
  profile: keyof typeof profiles,
) {
  const [visible, setVisible] = useState(text);
  const target = useRef(text);
  const shown = useRef(text);
  const frame = useRef<number | null>(null);

  useLayoutEffect(() => {
    if (!streaming || !segmenter) return;
    const media = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    const catchUp = () => {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      shown.current = target.current;
      setVisible(target.current);
    };
    document.addEventListener('visibilitychange', catchUp);
    media?.addEventListener?.('change', catchUp);
    return () => {
      document.removeEventListener('visibilitychange', catchUp);
      media?.removeEventListener?.('change', catchUp);
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
    };
  }, [streaming, profile]);

  useLayoutEffect(() => {
    const append = target.current.length > 0 && text.startsWith(target.current);
    target.current = text;
    if (!streaming || !append || !segmenter || document.hidden || prefersReducedMotion()) {
      if (frame.current !== null) cancelAnimationFrame(frame.current);
      frame.current = null;
      shown.current = text;
      setVisible(text);
      return;
    }
    if (frame.current !== null || shown.current === text) return;
    const graphemes = segmenter;
    const { rate, bufferMs } = profiles[profile];
    let last = performance.now();
    let credit = 0;
    function advance(now: number) {
      frame.current = null;
      const pending = target.current.slice(shown.current.length);
      const elapsed = Math.max(0, now - last);
      last = now;
      // Accelerate on bursts. Bound the cost of large snapshots and slow frames.
      credit += elapsed * Math.max(rate / 1000, pending.length / bufferMs);
      if (credit >= 1 || pending.length > 4096) {
        let end = pending.length;
        if (credit < end && end <= 4096) {
          for (const part of graphemes.segment(pending)) {
            if (credit < 1) {
              end = part.index;
              break;
            }
            credit -= 1;
          }
        }
        shown.current += pending.slice(0, end);
        setVisible(shown.current);
      }
      if (shown.current !== target.current) frame.current = requestAnimationFrame(advance);
    }
    frame.current = requestAnimationFrame(advance);
  }, [text, streaming, profile]);

  return streaming && text.startsWith(visible) ? visible : text;
}
