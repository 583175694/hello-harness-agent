import * as Dialog from '@radix-ui/react-dialog';
import type { WorkspaceView } from '../model/types';
import { useCallback, useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';

import {
  ResizableHandle,
  ResizablePanel,
  ResizablePanelGroup,
} from '../../../components/ui/resizable';
import { useGroupRef } from 'react-resizable-panels';
import { panelBounds, useAgentSplitLayout } from '../hooks/use-agent-split-layout';

/** Vitest/jsdom 下 react-resizable-panels 无法稳定挂载，回退旧 grid 布局。 */
const useLegacySplitLayout = import.meta.env.MODE === 'test';

const SOLO_LAYOUT = { conversation: 100, workbench: 0 } as const;

function useIsMobileViewport(): boolean {
  const [isMobile, setIsMobile] = useState(() =>
    typeof window !== 'undefined' && typeof window.matchMedia === 'function'
      ? window.matchMedia('(max-width: 768px)').matches
      : false,
  );

  useEffect(() => {
    if (typeof window === 'undefined' || typeof window.matchMedia !== 'function') return undefined;
    const mql = window.matchMedia('(max-width: 768px)');
    const onChange = (event: MediaQueryListEvent) => setIsMobile(event.matches);
    setIsMobile(mql.matches);
    mql.addEventListener('change', onChange);
    return () => mql.removeEventListener('change', onChange);
  }, []);

  return isMobile;
}

export function AgentSplitLayout({
  initialView,
  waiting,
  workbenchPresent,
  workbenchOpen,
  conversation,
  workbench,
  onWorkbenchClose,
}: {
  /** 仅在打开时选择初始分栏比例。 */
  initialView?: WorkspaceView;
  waiting?: boolean;
  workbenchPresent: boolean;
  /** 用户是否展开工作台 */
  workbenchOpen: boolean;
  conversation: ReactNode;
  workbench: ReactNode;
  onWorkbenchClose?: () => void;
}) {
  const isMobile = useIsMobileViewport();
  const element = useRef<HTMLDivElement>(null);
  const [width, setWidth] = useState(1100);
  useLayoutEffect(() => {
    const el = element.current;
    if (!el || isMobile || useLegacySplitLayout) return;
    const measure = () => setWidth(el.clientWidth);
    measure();
    const observer = new ResizeObserver(measure);
    observer.observe(el);
    return () => observer.disconnect();
  }, [isMobile]);
  const compact = width < 860 && workbenchOpen && !isMobile;
  const { min, max } = panelBounds(Math.max(860, width), initialView === 'tool_results');
  const { defaultLayout: openLayout, onLayoutChanged } = useAgentSplitLayout(
    workbenchOpen,
    width,
    initialView === 'tool_results',
  );
  const split = workbenchOpen && !compact;
  const layout = compact ? { conversation: 0, workbench: 100 } : split ? openLayout : SOLO_LAYOUT;

  const groupRef = useGroupRef();
  const [isAnimating, setIsAnimating] = useState(false);
  const prevWorkbenchOpenRef = useRef(workbenchOpen);
  const animTimerRef = useRef<number | null>(null);

  useEffect(
    () => () => {
      if (animTimerRef.current !== null) {
        window.clearTimeout(animTimerRef.current);
      }
    },
    [],
  );

  const handleLayoutChanged = useCallback(
    (
      layout: { conversation?: number; workbench?: number },
      meta: { isUserInteraction: boolean },
    ) => {
      if (!split || !meta.isUserInteraction) return;
      onLayoutChanged(layout, meta);
    },
    [split, onLayoutChanged],
  );

  // Workbench 展开/收起只改 Panel 比例，避免切换另一套 DOM 树导致 Conversation remount。
  useLayoutEffect(() => {
    if (useLegacySplitLayout || isMobile) {
      prevWorkbenchOpenRef.current = workbenchOpen;
      return;
    }
    if (prevWorkbenchOpenRef.current !== workbenchOpen) {
      prevWorkbenchOpenRef.current = workbenchOpen;
      setIsAnimating(true);
      if (animTimerRef.current !== null) {
        window.clearTimeout(animTimerRef.current);
      }
      animTimerRef.current = window.setTimeout(() => {
        setIsAnimating(false);
        animTimerRef.current = null;
      }, 240);
    }
    // The separator mounts in this commit. Wait for the group to register its new constraints.
    const frame = requestAnimationFrame(() => {
      groupRef.current?.setLayout(
        compact ? { conversation: 0, workbench: 100 } : workbenchOpen ? openLayout : SOLO_LAYOUT,
      );
    });
    return () => cancelAnimationFrame(frame);
  }, [workbenchOpen, compact, isMobile, openLayout, groupRef]);

  // Desktop always keeps Conversation as the direct panel child so it stretches
  // across the whole column and retains its editor when the first result arrives.
  if (!workbenchPresent && isMobile) {
    return (
      <div className="workbench-grid without-workbench min-h-0 min-w-0 flex-1 overflow-hidden">
        {conversation}
      </div>
    );
  }

  if (isMobile) {
    return (
      <div className="workbench-grid without-workbench relative min-h-0 min-w-0 flex-1 overflow-hidden">
        {conversation}
        <Dialog.Root open={workbenchOpen} onOpenChange={(open) => {
          if (!open) onWorkbenchClose?.();
        }}>
          <Dialog.Portal>
            <Dialog.Overlay className="mobile-workbench-backdrop is-open" />
            <Dialog.Content
              className="mobile-workbench-sheet is-open"
              aria-describedby={undefined}
              onCloseAutoFocus={(event) => {
                event.preventDefault();
                document.querySelector<HTMLButtonElement>('.topbar .workbench-open-button')
                  ?.focus({ preventScroll: true });
              }}
            >
              <Dialog.Title className="sr-only">工作台</Dialog.Title>
              <div className="mobile-workbench-sheet__handle" aria-hidden="true" />
              <div className="mobile-workbench-sheet__body">{workbench}</div>
            </Dialog.Content>
          </Dialog.Portal>
        </Dialog.Root>
      </div>
    );
  }

  if (useLegacySplitLayout) {
    return (
      <div
        className={`workbench-grid min-h-0 min-w-0 flex-1 overflow-hidden ${workbenchOpen ? 'has-workbench' : 'without-workbench'}`}
      >
        {conversation}
        {workbenchOpen ? workbench : null}
      </div>
    );
  }

  return (
    <ResizablePanelGroup
      className={`agent-split-layout min-h-0 min-w-0 flex-1${workbenchOpen ? '' : ' agent-split-layout--workbench-collapsed'}${isAnimating ? ' agent-split-layout--animating' : ''}`}
      id="pipishrimp-agent-split"
      groupRef={groupRef}
      elementRef={element}
      orientation="horizontal"
      defaultLayout={layout}
      onLayoutChanged={handleLayoutChanged}
    >
      <ResizablePanel
        id="conversation"
        inert={compact}
        aria-hidden={compact}
        className="agent-split-panel agent-split-panel--conversation"
        minSize={compact ? '0%' : split ? min + '%' : '100%'}
        maxSize={compact ? '0%' : split ? max + '%' : '100%'}
      >
        {conversation}
      </ResizablePanel>
      {split ? <ResizableHandle withHandle /> : null}
      <ResizablePanel
        id="workbench"
        className="agent-split-panel agent-split-panel--workbench"
        minSize={compact ? '100%' : split ? 100 - max + '%' : '0%'}
        maxSize={workbenchOpen ? undefined : '0%'}
        style={workbenchOpen ? undefined : { overflow: 'hidden', flexGrow: 0 }}
      >
        <div
          className="agent-split-workbench-host flex flex-col h-full min-h-0"
          aria-hidden={workbenchOpen ? undefined : true}
          {...(!workbenchOpen ? { inert: true as unknown as boolean } : {})}
        >
          {compact ? (
            <button
              type="button"
              className="secondary-button self-start m-2"
              onClick={onWorkbenchClose}
            >
              {waiting ? '返回对话处理待确认事项' : '返回对话'}
            </button>
          ) : null}
          {workbench}
        </div>
      </ResizablePanel>
    </ResizablePanelGroup>
  );
}
