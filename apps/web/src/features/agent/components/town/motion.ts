import type { projectTown } from './projection';
type Snapshot = ReturnType<typeof projectTown>;
type Point = readonly [number, number];

// Paths run from each desk through its doorway to a shared stretch of road.
// Reversing the distance mid-trip lets an interruption redirect a walker without teleporting.
function street(stop: number, ...points: Point[]) {
  let length = 0;
  const nodes = points.map(([x, y], i) => {
    if (i) length += Math.hypot(x - points[i - 1]![0], y - points[i - 1]![1]);
    return { x, y, at: length };
  });
  function at(d: number) {
    const j = nodes.findIndex((n) => n.at >= d);
    if (j <= 0) return { x: nodes[0]!.x, y: nodes[0]!.y };
    const a = nodes[j - 1]!,
      b = nodes[j]!,
      f = (d - a.at) / (b.at - a.at);
    return { x: a.x + (b.x - a.x) * f, y: a.y + (b.y - a.y) * f };
  }
  return { at, length, stop: nodes[stop]!.at };
}
const streets = [
  street(3, [452, 339], [487, 339], [487, 284], [487, 239], [519, 239]),
  street(3, [191, 346], [183, 304], [183, 210], [398, 210], [519, 210], [519, 239]),
  street(3, [716, 350], [695, 350], [695, 285], [695, 239], [583, 239]),
  street(2, [940, 116], [940, 208], [752, 208], [583, 208], [583, 239]),
  street(3, [144, 538], [144, 449], [341, 449], [341, 240], [551, 239]),
  street(1, [551, 125], [551, 182], [551, 239]),
];
export const home = (id: number) => streets[id]!.at(0);
export type Frame = {
  x: number;
  y: number;
  direction: string;
  moving: boolean;
  prop?: number;
  hint?: string;
  hideBubble?: boolean;
};
type Meeting = { from: number; to: number; arrived: number };
const side = (dx: number, dy: number) =>
  Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north';
export function createMotion(initial: Snapshot) {
  const walkers = streets.map((_, i) => ({
    distance: 0,
    outside: true,
    wait: i * 0.55,
    recent: 0,
    last: initial.live ? undefined : initial.people[i]!.lastResult?.toolCallId,
    label: '',
  }));
  let meeting: Meeting | undefined;
  const pending = new Map<number, number>();
  let delivered = initial.fileCount;
  let cooldown = 0;
  // This is a visual handoff only. Never delay the tool list or file availability.
  return function step(state: Snapshot, dt: number): Frame[] {
    const live = state.live;
    const finished = state.finished;
    if (!live) {
      pending.clear();
      if (!finished || meeting?.to !== 4) meeting = undefined;
    }
    for (const p of state.people) {
      const w = walkers[p.id]!;
      const result = p.lastResult;
      if (result && result.toolCallId !== w.last) {
        w.last = result.toolCallId;
        if (live) {
          w.recent = 3.8;
          w.label = result.status === 'failed' ? '调用失败' : p.resultAction + '完成';
          if (
            result.status === 'completed' &&
            p.id < 3 &&
            meeting?.from !== p.id &&
            !pending.has(p.id)
          )
            pending.set(p.id, 0.85);
        }
      }
    }
    if (state.fileCount > delivered && (live || finished)) {
      meeting = { from: 3, to: 4, arrived: 0 };
      pending.clear();
    }
    delivered = state.fileCount;
    cooldown = Math.max(0, cooldown - dt);
    // Even a sub-frame MCP call gets a moment at the desk before the handoff.
    for (const [id, remaining] of pending) {
      if (walkers[id]!.distance === 0) pending.set(id, remaining - dt);
    }
    if (!meeting && live && !cooldown) {
      const from = [...pending.keys()].find((id) => pending.get(id)! <= 0);
      if (from !== undefined) {
        pending.delete(from);
        meeting = { from, to: 5, arrived: 0 };
      }
    }
    const pair = meeting;
    const frames = walkers.map((w, i): Frame => {
      const route = streets[i]!,
        p = state.people[i]!;
      const partner = pair && (i === pair.from || i === pair.to);
      const old = route.at(w.distance);
      w.recent = live ? Math.max(0, w.recent - dt) : 0;
      let target = w.distance;
      if (partner) {
        target = route.length;
        w.wait = 0;
        w.outside = false;
      } else if (live) {
        if (p.working || w.recent > 0 || p.output || pending.has(i)) {
          target = 0;
          w.outside = true;
          w.wait = 1.6;
        } else {
          w.wait -= dt;
          target = w.outside ? route.stop : 0;
          if (target === w.distance && w.wait <= 0) {
            w.outside = !w.outside;
            w.wait = 2.6 + i * 0.45;
          }
          if (w.wait > 0) target = w.distance;
        }
      } else if (finished) target = 0;
      if (dt === 0) target = w.distance;
      const delta = target - w.distance;
      const speed = partner
        ? 130
        : finished
          ? 104
          : live && (p.working || w.recent)
            ? 108
            : 64 + i * 3;
      w.distance += Math.sign(delta) * Math.min(Math.abs(delta), speed * dt);
      const now = route.at(w.distance);
      const moving = old.x !== now.x || old.y !== now.y;
      const frame: Frame = {
        ...now,
        moving,
        direction: moving ? side(now.x - old.x, now.y - old.y) : 'south',
      };
      if (w.recent && !p.working) frame.hint = w.label;
      if (p.working || p.output || w.recent) frame.prop = i;
      return frame;
    });
    if (pair) {
      const a = frames[pair.from]!,
        b = frames[pair.to]!;

      const arrived = [pair.from, pair.to].every(
        (i) => walkers[i]!.distance === streets[i]!.length,
      );
      if (!arrived) {
        a.hint = pair.to === 4 ? '送文件' : '送资料';
        b.hideBubble = Math.abs(a.x - b.x) < 100 && Math.abs(a.y - b.y) < 28;
      }
      if (arrived) {
        pair.arrived += dt;
        a.direction = a.x < b.x ? 'east' : 'west';
        b.direction = a.x < b.x ? 'west' : 'east';
        a.hideBubble = pair.arrived >= 1;
        b.hideBubble = !a.hideBubble;
        a.hint = ['交资料', '交笔记', '交结果', '交文件'][pair.from];
        b.hint = '收到啦';
      }
      const prop = pair.to === 4 ? 4 : pair.from;
      a.prop = pair.arrived < 1 ? prop : undefined;
      b.prop = pair.arrived >= 1 ? prop : undefined;
      if (pair.arrived >= 2.1) {
        meeting = undefined;
        cooldown = 1.6;
      }
    }
    return frames;
  };
}
