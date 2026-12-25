import { type ReactNode, useLayoutEffect, useRef, useState } from 'react';
import { Radio, Pin } from 'lucide-react';
import type { SpaceScope } from '../../model/workbench-interaction';
import type { projectTown } from './projection';
import { home, createMotion, type Frame } from './motion';
import map from './map.png';
import './town.css';

type Person = ReturnType<typeof projectTown>['people'][number];
function portrait(id: number) {
  return <span className="town-face" aria-hidden style={{ backgroundPositionY: id * 20 + '%' }} />;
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
  selected?: number;
  scope?: SpaceScope;
  onScope: (scope: SpaceScope) => void;
  children: ReactNode;
  pinned: boolean;
  onResume?: () => void;
  resumeText?: string;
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
        <img src={map} alt="像素小镇全景" draggable={false} />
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
  selected,
  children,
  scope,
  onScope,
  pinned,
  onResume,
  resumeText,
}: Props) {
  const { people, status, live, fileCount } = snapshot;
  const person = selected === undefined ? undefined : people[selected];
  const [step] = useState(() => createMotion(snapshot));
  const name = person?.name;
  const action = person?.detail;
  const fixed = scope?.toolCallId;
  return (
    <>
      <Scene step={step} snapshot={snapshot} selected={selected} onScope={onScope} />
      <div className="town-reading">
        <div className="town town-sticky">
          <div className="town-list">
            {people.map((p) => (
              <button
                type="button"
                key={p.id}
                aria-label={'关注' + p.name}
                aria-pressed={selected === p.id}
                className={p.working ? 'busy' : ''}
                title={p.name + ' · ' + p.detail}
                onClick={() => onScope({ kind: 'resident', id: p.id })}
              >
                {portrait(p.id)}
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
              </button>
            ))}
          </div>
          <div className="town-context">
            {pinned ? <Pin size={14} /> : <Radio size={15} />}
            <strong>{name ?? '工作现场'}</strong>
            <span>
              {scope ? '关注中 · ' : ''}
              {fixed || (pinned && !scope) ? '已固定' : (action ?? status)}
            </span>
            <div className="town-spacer" />
            {pinned ? (
              <button type="button" onClick={onResume}>
                {resumeText?.startsWith('回到最新') ? resumeText : '回到最新'}
              </button>
            ) : (
              <small>
                {live ? '自动跟随' : people.reduce((n, p) => n + p.history.length, 0) + ' 次调用'}
              </small>
            )}
          </div>
        </div>
        {children}
      </div>
    </>
  );
}
