import { useMemo, useLayoutEffect, useRef, useState } from 'react';
import { Maximize2, Minimize2, ChevronRight } from 'lucide-react';
import type { WorkbenchState, ToolCallView } from '../../model/types';
import { projectTown } from './projection';
import { home, createMotion, type Frame } from './motion';
import map from './map.png';
import './town.css';

type Props = { state: WorkbenchState; onTool: (tool: ToolCallView) => void; onFiles: () => void };
type Person = ReturnType<typeof projectTown>['people'][number];
function portrait(id: number) {
  return <span className="town-face" aria-hidden style={{ backgroundPositionY: id * 20 + '%' }} />;
}

type Snapshot = ReturnType<typeof projectTown>;
function useWalkers(snapshot: Snapshot) {
  const current = useRef(snapshot);
  useLayoutEffect(() => {
    current.current = snapshot;
  }, [snapshot]);
  const [step] = useState(() => createMotion(snapshot));
  const [frames, setFrames] = useState<Frame[] | null>(null);
  useLayoutEffect(() => {
    const reduced = window.matchMedia('(prefers-reduced-motion: reduce)');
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
      if (reduced.matches) {
        setFrames(null);
        return;
      }
      raf = 0;
      tick(performance.now());
    };
    start();
    reduced.addEventListener('change', start);
    return () => {
      cancelAnimationFrame(raf);
      reduced.removeEventListener('change', start);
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
  enabled,
}: {
  p: Person;
  frame: Frame;
  select: () => void;
  enabled: boolean;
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
      disabled={!enabled}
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
export default function Town({ state, onTool, onFiles }: Props) {
  const snapshot = useMemo(() => projectTown(state), [state]);
  const { people, fileCount, status, live, current } = snapshot;
  const frames = useWalkers(snapshot);
  const [expanded, setExpanded] = useState(false);
  const plan = useRef<HTMLDivElement>(null);
  const dialog = useRef<HTMLDialogElement>(null);
  function select(p: Person) {
    if (expanded) dialog.current?.close();
    if (p.working && p.tool) onTool(p.tool);
    else if (p.output) onFiles();
    else if (p.tool) onTool(p.tool);
    else if (p.id === 5) plan.current?.scrollIntoView({ block: 'nearest' });
  }
  const enabled = (p: Person) => Boolean(p.tool || p.output || (p.id === 5 && state.plan));
  // Map buildings share the same navigation as the accessible roster below.
  const areas = [
    [400, 285, 174, 119, '图书馆'],
    [94, 264, 198, 137, '公园'],
    [610, 285, 170, 119, '数据室'],
    [850, 60, 180, 111, '教室'],
    [72, 493, 142, 106, '邮局'],
    [399, 47, 304, 126, '咖啡馆'],
  ] as const;
  const scene = (
    <div className="town-map">
      <img src={map} alt="像素小镇全景" draggable={false} />
      {areas.map(([x, y, width, height, name], id) => {
        const person = people[id]!;
        if (!enabled(person)) return null;
        return (
          <button
            key={name}
            type="button"
            className="town-area"
            title={name + ' · ' + person.detail}
            aria-label={name + ' · ' + person.detail}
            onClick={() => select(person)}
            style={{
              left: x / 11.2 + '%',
              top: y / 6.3 + '%',
              width: width / 11.2 + '%',
              height: height / 6.3 + '%',
            }}
          />
        );
      })}
      {people.map((p) => (
        <Actor
          key={p.id}
          p={p}
          frame={frames[p.id]!}
          select={() => select(p)}
          enabled={enabled(p)}
        />
      ))}
    </div>
  );
  const title = (
    <div className="town-heading">
      <strong>像素小镇</strong>
      <span className={live ? 'live' : ''}>{status}</span>
      <button
        type="button"
        title={expanded ? '退出大图' : '展开小镇'}
        aria-label={expanded ? '退出大图' : '展开小镇'}
        onClick={() => {
          if (expanded) dialog.current?.close();
          else {
            dialog.current?.showModal();
            setExpanded(true);
          }
        }}
      >
        {expanded ? <Minimize2 size={17} /> : <Maximize2 size={17} />}
      </button>
    </div>
  );
  return (
    <div className="town">
      {!expanded && (
        <>
          {title}
          {scene}
        </>
      )}
      <dialog ref={dialog} onClose={() => setExpanded(false)} aria-label="小镇全景">
        {expanded && (
          <>
            {title}
            {scene}
          </>
        )}
      </dialog>
      <div className="town-summary">
        <strong>任务分工</strong>
        <span>
          {state.executions.length} 次调用 · {state.sources.length} 个来源 · {fileCount} 个文件
        </span>
      </div>
      <div className="town-list">
        {people.map((p) => (
          <button
            key={p.id}
            type="button"
            disabled={!enabled(p)}
            onClick={() => select(p)}
            className={p.working ? 'busy' : ''}
          >
            {portrait(p.id)}
            <span>
              {p.name}
              <small>{p.role}</small>
            </span>
            <span className="town-label">{p.detail}</span>
            {(p.tool || p.output) && <ChevronRight size={14} />}
          </button>
        ))}
      </div>
      {state.plan?.plan.length ? (
        <div className="town-plan" ref={plan}>
          <strong>任务计划</strong>
          {state.plan.plan.map((step, i) => (
            <div key={i} className={current === step && live ? 'busy' : ''}>
              <span>{step.status === 'completed' ? '✓' : i + 1}</span>
              {step.step}
            </div>
          ))}
        </div>
      ) : null}
    </div>
  );
}
