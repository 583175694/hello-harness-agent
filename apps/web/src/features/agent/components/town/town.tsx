import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import type { SpaceScope } from '../../model/workbench-interaction';
import { residents, type projectTown } from './projection';
import { home, createMotion, type Frame } from './motion';
import { TownLandscape } from './town-landscape';
import './town.css';

type Person = ReturnType<typeof projectTown>['people'][number];
function portrait(id: number) {
  return (
    <span
      className="town-face"
      aria-hidden
      style={{ backgroundPositionY: (id * 100) / (residents.length - 1) + '%' }}
    />
  );
}

type Snapshot = ReturnType<typeof projectTown>;
function useWalkers(snapshot: Snapshot, step: ReturnType<typeof createMotion>) {
  const current = useRef(snapshot);
  useLayoutEffect(() => {
    current.current = snapshot;
  }, [snapshot]);

  const [frames, setFrames] = useState<Frame[] | null>(null);
  useLayoutEffect(() => {
    const reduced = window.matchMedia?.('(prefers-reduced-motion: reduce)');
    let raf = 0,
      last = performance.now();
    const tick = (now: number) => {
      const dt = raf ? Math.min(0.1, (now - last) / 1000) : 1 / 32;
      if (dt >= 1 / 32 || !raf) {
        last = now;
        const state = current.current;
        const next = step(state, dt);
        setFrames(next);
        if (!state.live && !next.some((f) => f.moving || f.settling || f.hideBubble !== undefined))
          return;
      }
      raf = requestAnimationFrame(tick);
    };
    const start = () => {
      cancelAnimationFrame(raf);
      if (!reduced || reduced.matches) {
        setFrames(null);
        return;
      }
      raf = 0;
      tick(performance.now());
    };
    start();
    reduced?.addEventListener('change', start);
    return () => {
      cancelAnimationFrame(raf);
      reduced?.removeEventListener('change', start);
    };
  }, [step, snapshot.live, snapshot.finished, snapshot.fileCount]);
  return (
    frames ??
    snapshot.people.map((p) => ({
      ...home(p.id),
      direction: 'south',
      moving: false,
      prop: p.working || p.output ? p.id : undefined,
    }))
  );
}
function Actor({
  p,
  frame,
  select,
  selected,
}: {
  p: Person;
  frame: Frame;
  select: () => void;
  selected: boolean;
}) {
  const message = frame.hideBubble ? undefined : (frame.hint ?? p.message);
  return (
    <button
      type="button"
      className={[
        'town-actor',
        frame.direction,
        frame.moving ? 'moving' : '',
        p.working ? 'busy' : '',
      ].join(' ')}
      title={p.name + ' · ' + p.detail}
      aria-label={p.name + ' · ' + p.detail}
      aria-pressed={selected}
      onClick={select}
      style={{ left: frame.x / 11.2 + '%', top: frame.y / 6.3 + '%', zIndex: Math.round(frame.y) }}
    >
      {portrait(p.id)}
      {message && (
        <span className="town-talk">
          {p.name} · {message}
        </span>
      )}
      {frame.prop !== undefined && <span className={'town-prop prop-' + frame.prop} aria-hidden />}
    </button>
  );
}
type Props = {
  snapshot: Snapshot;
  showTown: boolean;
  motion?: ReturnType<typeof createMotion>;
  selected?: number;
  onScope: (scope: SpaceScope) => void;
  onSelectAll?: () => void;
  totalCount?: number;
  children: ReactNode;
};
function Scene({
  snapshot,
  selected,
  onScope,
  step,
}: Pick<Props, 'snapshot' | 'selected' | 'onScope'> & { step: ReturnType<typeof createMotion> }) {
  const frames = useWalkers(snapshot, step);
  const { people } = snapshot;
  return (
    <div className="town town-top town-map">
      <div className="town-core">
        <TownLandscape people={people} />
        {people.map((p) => (
          <Actor
            key={p.id}
            p={p}
            frame={frames[p.id]!}
            select={() => onScope({ kind: 'resident', id: p.id })}
            selected={selected === p.id}
          />
        ))}
      </div>
    </div>
  );
}
export default function Town({
  snapshot,
  showTown,
  motion,
  selected,
  children,
  onScope,
  onSelectAll,
  totalCount,
}: Props) {
  const { people, fileCount } = snapshot;
  const activeIndex = (selected ?? -1) + (onSelectAll ? 1 : 0);
  const [fallbackStep] = useState(() => createMotion(snapshot));
  const step = motion ?? fallbackStep;
  const content = useRef<HTMLDivElement>(null);
  const previousIndex = useRef(activeIndex);

  useLayoutEffect(() => {
    const from = previousIndex.current;
    previousIndex.current = activeIndex;
    if (from === activeIndex || from < 0 || activeIndex < 0) return;
    if (window.matchMedia?.('(prefers-reduced-motion: reduce)').matches) return;

    // Match the selection's easing, keeping text travel short even across distant tabs.
    const offset = activeIndex > from ? -12 : 12;
    const entrance = content.current?.animate?.(
      [
        { opacity: 0.45, transform: `translateX(${offset}px)` },
        { opacity: 1, transform: 'translateX(0)' },
      ],
      { duration: 320, easing: 'cubic-bezier(0.22, 1, 0.36, 1)' },
    );
    return () => entrance?.cancel();
  }, [activeIndex]);

  return (
    <>
      {showTown && <Scene step={step} snapshot={snapshot} selected={selected} onScope={onScope} />}
      <div className={showTown ? 'town-reading' : 'town-reading is-compact'}>
        <div className="town town-sticky">
          <div className={`town-list${onSelectAll ? ' has-all' : ''}`}>
            {activeIndex >= 0 && (
              <span
                aria-hidden
                className="town-selection"
                style={{ transform: `translateX(calc(${activeIndex} * (100% + var(--tab-gap))))` }}
              />
            )}
            {onSelectAll ? (
              <button
                type="button"
                aria-label="查看总览"
                aria-pressed={selected === undefined}
                title={`总览 · 共 ${totalCount ?? 0} 次执行`}
                onClick={onSelectAll}
              >
                {showTown && <span className="town-face town-all-icon" aria-hidden />}
                <span>
                  总览
                  {showTown && <small>{totalCount ?? 0} 次</small>}
                </span>
              </button>
            ) : null}
            {people.map((p) => (
              <button
                type="button"
                key={p.id}
                aria-label={showTown ? '关注' + p.name : p.role}
                aria-pressed={selected === p.id}
                className={p.working ? 'busy' : ''}
                title={(showTown ? p.name : p.role) + ' · ' + p.detail}
                onClick={() => onScope({ kind: 'resident', id: p.id })}
              >
                {showTown && portrait(p.id)}
                {showTown ? (
                  <span>
                    {p.name}
                    <small>
                      {p.working
                        ? p.activeCount > 1
                          ? p.role + ' ×' + p.activeCount
                          : p.role + '中'
                        : p.output
                          ? fileCount + ' 份'
                          : p.history.length
                            ? p.completed === p.history.length
                              ? p.completed + ' 次'
                              : p.completed + '/' + p.history.length
                            : p.role}
                    </small>
                  </span>
                ) : (
                  p.role
                )}
              </button>
            ))}
          </div>
        </div>
        <div ref={content}>{children}</div>
      </div>
    </>
  );
}
