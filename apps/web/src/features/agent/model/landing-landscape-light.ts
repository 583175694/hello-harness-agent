import type { LandingLight } from './landing-landscape-preference';

export type LightingPhase = Exclude<LandingLight, 'auto'>;

export type LandscapeLighting = {
  phase: LightingPhase;
  sky: [string, string, string];
  disc: [string, string];
  depth: number;
  y: number;
  night: number;
  tint: number;
  red: string;
  green: string;
  blue: string;
};

// 四个时段的天空渐变、日月圆盘与地形着色色阶。
const PALETTES = {
  dawn: {
    sky: [0x979ae2, 0xffc7ba, 0xffefd8],
    disc: [0xff8571, 0xffebaa],
    depth: 0.72,
    y: 54,
    tint: 0.43,
    terrain: [0x233861, 0x61588e, 0x988ec8, 0xfabdb8, 0xfff4d9],
  },
  day: {
    sky: [0x89c6fa, 0xd8eeff, 0xffefd7],
    disc: [0xff976e, 0xffdfb6],
    depth: 0.38,
    y: 39,
    tint: 0,
    terrain: [0x14275d, 0x334e91, 0x688bdb, 0xbacff9, 0xfff6ec],
  },
  dusk: {
    sky: [0x7066ba, 0xff957e, 0xffda92],
    disc: [0xffedb6, 0xff6749],
    depth: 0.95,
    y: 58,
    tint: 0.76,
    terrain: [0x151e48, 0x3b336a, 0x8766a1, 0xe7928e, 0xffedbb],
  },
  night: {
    sky: [0x10194b, 0x334488, 0xb5b6f7],
    disc: [0xfffef1, 0xffe7ad],
    depth: 1,
    y: 42,
    tint: 0.94,
    terrain: [0x050e2e, 0x102053, 0x253f89, 0x5678c0, 0xc5e0ff],
  },
} as const;

const TRANSITIONS: ReadonlyArray<readonly [number, LightingPhase, LightingPhase]> = [
  [5, 'night', 'dawn'],
  [8, 'dawn', 'day'],
  [17, 'day', 'dusk'],
  [19, 'dusk', 'night'],
];

/** 根据小时数判定当前所属基础时段。 */
export function resolveDaylightPhase(hour: number): LightingPhase {
  return TRANSITIONS.find(([center]) => hour < center)?.[1] ?? 'night';
}

// 在晨昏交界前后各 1 小时做平滑过渡。
function resolveExposure(light: LandingLight, hour: number): [LightingPhase, LightingPhase, number] {
  if (light !== 'auto') return [light, light, 0];
  for (const [center, before, after] of TRANSITIONS) {
    const t = (hour - center + 1) / 2;
    if (t >= 0 && t <= 1) return [before, after, t * t * (3 - 2 * t)];
  }
  const phase = resolveDaylightPhase(hour);
  return [phase, phase, 0];
}

/** 计算指定时段或当前时间下的风景光影与 SVG 滤镜参数。 */
export function computeLandscapeLighting(light: LandingLight, now: Date): LandscapeLighting {
  const hour = now.getHours() + now.getMinutes() / 60;
  const [from, to, t] = resolveExposure(light, hour);
  const a = PALETTES[from];
  const b = PALETTES[to];

  const mix = (x: number, y: number) => x + t * (y - x);
  const channel = (color: number, shift: number) => (color >> shift) & 255;
  const formatColor = (x: number, y: number) => {
    const rgb = [16, 8, 0].map((shift) => Math.round(mix(channel(x, shift), channel(y, shift))));
    return `rgb(${rgb.join(',')})`;
  };

  const season = Math.floor(((now.getMonth() + 1) % 12) / 3);
  const seasonalSun = [0xffa980, 0xff9979, 0xffbc5c, 0xfa8851][season] ?? 0xff976e;
  const crown = (phase: LightingPhase) => (phase === 'day' ? seasonalSun : PALETTES[phase].disc[0]);
  const table = (shift: number) =>
    a.terrain
      .map((stop, i) =>
        (mix(channel(stop, shift), channel(b.terrain[i] ?? stop, shift)) / 255).toFixed(4),
      )
      .join(' ');

  return {
    phase: light === 'auto' ? resolveDaylightPhase(hour) : light,
    sky: [
      formatColor(a.sky[0], b.sky[0]),
      formatColor(a.sky[1], b.sky[1]),
      formatColor(a.sky[2], b.sky[2]),
    ],
    disc: [formatColor(crown(from), crown(to)), formatColor(a.disc[1], b.disc[1])],
    depth: mix(a.depth, b.depth),
    y: mix(a.y, b.y),
    night: mix(Number(from === 'night'), Number(to === 'night')),
    tint: mix(a.tint, b.tint),
    red: table(16),
    green: table(8),
    blue: table(0),
  };
}
