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
  // File exchange takes place west of the library, clear of the coordinator.
  street(2, [940, 116], [940, 204], [752, 204], [373, 204], [373, 239]),
  street(3, [144, 538], [144, 449], [341, 449], [341, 239]),
  street(1, [551, 125], [551, 182], [551, 239]),
  street(2, [972, 558], [972, 490], [972, 454], [835, 454], [835, 239], [583, 239]),
];
// Direct routes to 阿枫's handoff point [373, 239] so any producer delivers its own output.
const deliveryStreets = [
  street(3, [452, 339], [487, 339], [487, 239], [373, 239]),
  street(3, [191, 346], [183, 304], [183, 210], [373, 210], [373, 239]),
  street(3, [716, 350], [695, 350], [695, 285], [695, 239], [373, 239]),
  streets[3]!,
  streets[4]!,
  street(1, [551, 125], [551, 239], [373, 239]),
  street(2, [972, 558], [972, 490], [972, 454], [835, 454], [835, 239], [373, 239]),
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
  settling?: boolean;
};
type Meeting = { from: number; to: number; arrived: number; count: number };
type Batch = { desk: number; age: number; count: number };
const MAX_WAIT = 10;
const SWAP = 1;
const GOODBYE = 2.1;
const side = (dx: number, dy: number) =>
  Math.abs(dx) > Math.abs(dy) ? (dx > 0 ? 'east' : 'west') : dy > 0 ? 'south' : 'north';
export function createMotion(initial: Snapshot) {
  const walkers = streets.map((route, i) => ({
    route,
    distance: 0,
    outside: true,
    wait: i * 0.55,
    recent: 0,
    label: '',
  }));
  const seen = new Set(initial.people.flatMap((p) => p.results.map((r) => r.id)));
  const seenDeliveries = new Set(initial.deliveries.map((d) => d.id));
  let previous = initial;
  // All reports share one recipient. File delivery has two separate actors and its own route.
  let report: Meeting | undefined;
  let delivery: Meeting | undefined;
  const pending = new Map<number, Batch>();
  const pendingDeliveries = new Map<number, number>();
  let cooldown = 0;
  let ending = 0;
  function ingest(state: Snapshot) {
    if (state === previous) return;
    for (const p of state.people) {
      const w = walkers[p.id]!;
      for (const result of p.results) {
        if (seen.has(result.id)) continue;
        seen.add(result.id);
        if (!state.live && !state.finished) continue;
        w.recent = 3.8;
        w.label = !result.success
          ? '调用失败'
          : p.completed > 1
            ? '累计完成 ' + p.completed + ' 项'
            : result.action + '完成';
        if (!result.success || (p.id >= 3 && p.id !== 6)) continue;
        // Before the swap, the sender can take more results on this trip.
        if (report?.from === p.id && report.arrived < SWAP) {
          report.count++;
          continue;
        }
        const batch = pending.get(p.id) ?? { age: 0, desk: 0, count: 0 };
        batch.count++;
        pending.set(p.id, batch);
      }
    }
    for (const d of state.deliveries) {
      if (seenDeliveries.has(d.id)) continue;
      seenDeliveries.add(d.id);
      if (!state.live && !state.finished) continue;
      if (delivery?.from === d.from && delivery.arrived < SWAP) {
        delivery.count++;
      } else {
        pendingDeliveries.set(d.from, (pendingDeliveries.get(d.from) ?? 0) + 1);
      }
    }
    previous = state;
  }
  return function step(state: Snapshot, dt: number): Frame[] {
    const { live, finished } = state;
    ingest(state);
    if (!live && !finished) {
      pending.clear();
      pendingDeliveries.clear();
      report = delivery = undefined;
    }
    // Give one ready batch a short chance to leave. Never drain a backlog after completion.
    if (finished) {
      ending += dt;
      if (report || ending > 1.2) pending.clear();
      if (!delivery && ending > 1.2) pendingDeliveries.clear();
    }
    cooldown = Math.max(0, cooldown - dt);
    for (const [id, batch] of pending) {
      batch.age += dt;
      if (batch.age > MAX_WAIT) {
        pending.delete(id);
        continue;
      }
      if (walkers[id]!.distance === 0) batch.desk += dt;
      if (
        !report &&
        !cooldown &&
        delivery?.from !== id &&
        walkers[id]!.distance === 0 &&
        batch.desk >= 0.85 &&
        !state.people[id]!.working
      ) {
        pending.delete(id);
        walkers[id]!.route = streets[id]!;
        report = { from: id, to: 5, arrived: 0, count: batch.count };
      }
    }
    if (!delivery) {
      for (const [from, count] of pendingDeliveries) {
        const sameRoute = deliveryStreets[from] === streets[from];
        if (report?.from !== from && (sameRoute || walkers[from]!.distance === 0)) {
          pendingDeliveries.delete(from);
          walkers[from]!.route = deliveryStreets[from] ?? streets[from]!;
          delivery = { from, to: 4, arrived: 0, count };
          break;
        }
      }
    }
    const meetings = [report, delivery].filter((m): m is Meeting => !!m);
    const frames = walkers.map((w, i): Frame => {
      const p = state.people[i]!;
      const partner = meetings.some((pair) => i === pair.from || i === pair.to);
      if (w.distance === 0 && !partner) w.route = streets[i]!;
      const route = w.route;
      const old = route.at(w.distance);
      w.recent = live ? Math.max(0, w.recent - dt) : 0;
      let target = w.distance;
      if (partner) {
        target = route.length;
        w.wait = 0;
        w.outside = false;
      } else if (live) {
        if (p.working || w.recent > 0 || p.output || pending.has(i) || pendingDeliveries.has(i)) {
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
      } else {
        target = 0;
      }
      if (dt === 0) target = w.distance;
      const delta = target - w.distance;
      const speed = partner
        ? 130
        : finished || !live
          ? 104
          : p.working || w.recent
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
      if (!live && !finished && w.distance > 0) frame.settling = true;
      return frame;
    });
    for (const pair of meetings) {
      const a = frames[pair.from]!,
        b = frames[pair.to]!;

      const arrived = [pair.from, pair.to].every(
        (i) => walkers[i]!.distance === walkers[i]!.route.length,
      );
      if (!arrived) {
        a.hint =
          pair.to === 4 ? '送文件' : pair.count > 1 ? '汇总 ' + pair.count + ' 项' : '送资料';
        b.hideBubble = Math.abs(a.x - b.x) < 100 && Math.abs(a.y - b.y) < 28;
      }
      if (arrived) {
        pair.arrived += dt;
        a.direction = a.x < b.x ? 'east' : 'west';
        b.direction = a.x < b.x ? 'west' : 'east';
        a.hideBubble = pair.arrived >= SWAP;
        b.hideBubble = !a.hideBubble;
        a.hint = ['交资料', '交笔记', '交结果', '交文件', '交文件', '交进度', '交结果'][pair.from];
        b.hint = '收到啦';
      }
      const prop = pair.to === 4 ? 4 : pair.from;
      a.prop = pair.arrived < SWAP ? prop : undefined;
      b.prop = pair.arrived >= SWAP ? prop : undefined;
      if (pair.arrived >= GOODBYE) {
        if (pair === delivery) delivery = undefined;
        else {
          report = undefined;
          cooldown = 1.6;
        }
      }
    }
    // Keep the clock awake when a completed run still has a short desk hold.
    if (finished && (pending.size || pendingDeliveries.size)) {
      for (const id of pending.keys()) frames[id]!.settling = true;
      for (const id of pendingDeliveries.keys()) frames[id]!.settling = true;
    }
    return frames;
  };
}
