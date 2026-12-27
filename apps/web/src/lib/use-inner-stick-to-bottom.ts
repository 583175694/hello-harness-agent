import { useDampedScroll } from './use-damped-scroll';
import {
  useCallback,
  useLayoutEffect,
  useRef,
  type RefObject,
  type TouchEvent,
  type UIEvent,
  type WheelEvent,
} from 'react';

export function distanceFromScrollBottom(node: HTMLElement): number {
  return Math.max(0, node.scrollHeight - node.scrollTop - node.clientHeight);
}

/** 内层滚动区（推理 / 终端）距底小于该值时重新吸底。 */
export const INNER_STICK_TO_BOTTOM_THRESHOLD_PX = 16;

type InnerStickToBottomBind = {
  onWheel: (event: WheelEvent<HTMLElement>) => void;
  onScroll: (event: UIEvent<HTMLElement>) => void;
  onTouchStart: (event: TouchEvent<HTMLElement>) => void;
  onTouchMove: (event: TouchEvent<HTMLElement>) => void;
  onTouchEnd: () => void;
  onTouchCancel: () => void;
};

/**
 * 流式输出时把容器钉在底部；用户上滑后停跟，滚回底部阈值内再吸上。
 * `enabled` 从 false 变为 true 时重新吸底（新一轮流式）。
 */
export function useInnerStickToBottom(
  containerRef: RefObject<HTMLElement | null>,
  options: {
    enabled: boolean;
    contentKey: unknown;
    thresholdPx?: number;
    damped?: boolean;
  },
): InnerStickToBottomBind {
  const { enabled, contentKey, thresholdPx = INNER_STICK_TO_BOTTOM_THRESHOLD_PX } = options;
  const { follow, cancel } = useDampedScroll();
  const { damped } = options;
  const stickRef = useRef(true);
  const wasEnabledRef = useRef(enabled);
  const lastScrollTopRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);

  const disengage = useCallback(() => {
    cancel();
    stickRef.current = false;
  }, [cancel]);

  useLayoutEffect(() => {
    const finishing = damped && wasEnabledRef.current && !enabled;
    if (enabled && !wasEnabledRef.current) stickRef.current = true;
    wasEnabledRef.current = enabled;
    if (!enabled && !finishing) return cancel();
    const node = containerRef.current;
    if (!node || !stickRef.current) return cancel();
    if (damped) {
      follow(node, () => {
        lastScrollTopRef.current = node.scrollTop;
      });
      return;
    }
    node.scrollTop = node.scrollHeight;
    lastScrollTopRef.current = node.scrollTop;
  }, [containerRef, contentKey, enabled, damped, follow, cancel]);

  const onScroll = useCallback(() => {
    const node = containerRef.current;
    if (!node) return;
    const distance = distanceFromScrollBottom(node);
    const delta = node.scrollTop - lastScrollTopRef.current;
    if (Math.abs(delta) >= 0.5) lastScrollTopRef.current = node.scrollTop;
    if (delta < -0.5 && distance > 0) {
      disengage();
      return;
    }
    if (distance <= thresholdPx && delta > 0.5) {
      stickRef.current = true;
    }
  }, [containerRef, thresholdPx, disengage]);

  const onWheel = useCallback(
    (event: WheelEvent<HTMLElement>) => {
      if (event.deltaY < 0) disengage();
    },
    [disengage],
  );

  const onTouchStart = useCallback((event: TouchEvent<HTMLElement>) => {
    touchStartYRef.current = event.touches[0]?.clientY ?? null;
  }, []);

  const onTouchMove = useCallback(
    (event: TouchEvent<HTMLElement>) => {
      const currentY = event.touches[0]?.clientY;
      if (
        touchStartYRef.current !== null &&
        currentY !== undefined &&
        currentY > touchStartYRef.current + 2
      ) {
        disengage();
      }
    },
    [disengage],
  );

  const onTouchEnd = useCallback(() => {
    touchStartYRef.current = null;
  }, []);

  return {
    onWheel,
    onScroll,
    onTouchStart,
    onTouchMove,
    onTouchEnd,
    onTouchCancel: onTouchEnd,
  };
}
