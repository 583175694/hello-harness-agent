import { memo, useId } from 'react';
import { resolveExposure, type LightingPhase } from '../../model/landing-landscape-light';
import { useLandingLandscapePreference } from '../../model/landing-landscape-preference';
import { useLandscapeClock } from '../../model/use-landscape-clock';
import type { projectTown } from './projection';
import map from './map.png';

// Per-channel curves at 0%, 25%, 50%, 75%, 100%. Keep the roads, grass and
// fine outlines distinct even in moonlight. Daylight uses the original pixels.
const curves = {
  dawn: [
    [43, 95, 140, 181, 255],
    [29, 77, 133, 186, 237],
    [75, 120, 156, 189, 240],
  ],
  dusk: [
    [34, 88, 145, 196, 255],
    [21, 50, 84, 134, 201],
    [60, 83, 88, 102, 166],
  ],
  night: [
    [9, 17, 27, 42, 77],
    [12, 28, 43, 68, 101],
    [39, 68, 103, 163, 213],
  ],
};

// Coordinates are in the full 2688 × 630 panorama, including both river banks.
const rooms = [
  [848, 68, 260, 106],
  [1183, 47, 304, 126],
  [1634, 60, 180, 111],
  [1184, 285, 174, 119],
  [1394, 285, 170, 119],
  [856, 493, 142, 106],
  [1099, 497, 130, 106],
  [1267, 497, 130, 106],
  [1435, 497, 130, 106],
  [1676, 493, 160, 106],
] as const;
const windows = [
  [861, 72],
  [941, 72],
  [991, 72],
  [1071, 72],
  [1206, 52],
  [1436, 52],
  [1413, 290],
  [1521, 290],
  [960, 499],
  [1112, 501],
  [1192, 501],
  [1280, 501],
  [1360, 501],
  [1448, 501],
  [1528, 501],
  [1799, 498],
] as const;
const requestRoute = 'M943 568H936V540H928';
const responseRoute = 'M1016 540H1008V568H1001';
// Resident order matches projection.ts. The reader works outdoors under the apple tree.
const desks = [
  [1271, 365],
  [962, 348],
  [1424, 326],
  [1723, 117],
  [936, 554],
  [1335, 100],
  [1756, 560],
] as const;
const lamps = [
  [597, 194],
  [681, 247],
  [843, 241],
  [1104, 196],
  [1162, 421],
  [1518, 193],
  [1590, 421],
  [1810, 193],
  [1002, 466],
  [1671, 470],
  [1990, 234],
  [2201, 425],
] as const;
const sparks = [
  [733, 155],
  [841, 315],
  [893, 372],
  [998, 276],
  [1050, 334],
  [1137, 306],
  [1151, 101],
  [1386, 458],
  [1575, 161],
  [1608, 333],
  [1692, 317],
  [1784, 391],
  [1848, 286],
  [1870, 173],
  [2077, 322],
  [632, 421],
] as const;

export const TownLandscape = memo(function TownLandscape({
  people,
}: {
  people: ReturnType<typeof projectTown>['people'];
}) {
  const id = useId().replace(/:/g, '');
  const {
    preference: { light, motion },
  } = useLandingLandscapePreference();
  const now = useLandscapeClock();
  const [from, to, t] = resolveExposure(light, now);
  const weight = (phase: LightingPhase) =>
    Number(from === phase) * (1 - t) + Number(to === phase) * t;
  const dawn = weight('dawn'),
    dusk = weight('dusk'),
    night = weight('night');
  const evening = dusk + night;
  const channel = (index: number) => {
    const value = (phase: LightingPhase, i: number) =>
      phase === 'day' ? i / 4 : curves[phase][index]![i]! / 255;
    return [0, 1, 2, 3, 4]
      .map((i) => (value(from, i) * (1 - t) + value(to, i) * t).toFixed(4))
      .join(' ');
  };
  const glow = 'url(#' + id + '-glow)';
  return (
    <div className="town-landscape" data-phase={t < 0.5 ? from : to} data-motion={motion}>
      <img
        src={map}
        alt="像素小镇全景"
        draggable={false}
        style={{ filter: dawn + dusk + night ? 'url(#' + id + '-light)' : undefined }}
      />
      <svg viewBox="0 0 2688 630" aria-hidden="true" preserveAspectRatio="none">
        <defs>
          <filter
            id={id + '-light'}
            colorInterpolationFilters="sRGB"
            x="0"
            y="0"
            width="100%"
            height="100%"
          >
            <feComponentTransfer>
              <feFuncR type="table" tableValues={channel(0)} />
              <feFuncG type="table" tableValues={channel(1)} />
              <feFuncB type="table" tableValues={channel(2)} />
            </feComponentTransfer>
          </filter>
          <radialGradient id={id + '-glow'}>
            <stop stopColor="#fff9aa" stopOpacity=".95" />
            <stop offset=".35" stopColor="#ffba49" stopOpacity=".62" />
            <stop offset="1" stopColor="#ff7532" stopOpacity="0" />
          </radialGradient>
          <linearGradient id={id + '-sun'} x2="1" y2=".35">
            <stop offset=".25" stopColor={dawn > 0 ? '#ffceca' : '#ffebbb'} stopOpacity=".65" />
            <stop offset=".52" stopColor="#ff8b67" stopOpacity=".14" />
            <stop offset=".8" stopColor="#703477" stopOpacity=".45" />
          </linearGradient>
          <clipPath id={id + '-rooms'}>
            {rooms.map(([x, y, w, h]) => (
              <rect key={x} x={x + 5} y={y + 5} width={w - 10} height={h - 10} />
            ))}
          </clipPath>
        </defs>
        <g opacity={dusk} fill="#502353" fillOpacity=".32">
          {rooms.map(([x, y, w, h]) => (
            <path key={x} transform={`translate(${x} ${y})`} d={`M0 ${h}h${w}V0l34 18v${h}H34Z`} />
          ))}
        </g>
        <rect
          width="2688"
          height="630"
          fill={'url(#' + id + '-sun)'}
          opacity={dusk * 0.72 + dawn * 0.49}
        />
        {evening > 0 && (
          <image
            href={map}
            width="2688"
            height="630"
            clipPath={'url(#' + id + '-rooms)'}
            opacity={night * 0.33 + dusk * 0.17}
          />
        )}
        <g shapeRendering="crispEdges">
          {windows.map(([x, y], i) => (
            <g
              key={x}
              transform={`translate(${x} ${y})`}
              opacity={Math.min(
                1,
                evening * (1.5 - (i % 3) * 0.25) + (i % 4 === 0 ? dawn * 0.72 : 0),
              )}
            >
              <ellipse cx="11" cy="12" rx="51" ry="42" fill={glow} opacity=".83" />
              <path fill="#ffb349" d="M1 1h20v13H1z" />
              <path fill="#fff6ae" d="M1 1h9v5H1zM12 1h9v5h-9zM1 8h9v5H1zM12 8h9v5h-9z" />
            </g>
          ))}
          {lamps.map(([x, y], i) => (
            <g key={x} transform={`translate(${x} ${y})`}>
              <ellipse rx="54" ry="23" fill={glow} opacity={evening * 0.72} />
              <path fill="#493753" d="M-6 0v-5h3v-20h-4v-12h-3v-3h5v-4H5v4h5v3H7v12H3v20h3v5z" />
              <path fill="#a36c4d" d="M-1-23h2v17h-2zM-4-3h8v2h-8z" />
              <path fill="#e7c896" d="M-5-36H5v9H-5z" />
              <g opacity={Math.min(1, evening * (1.45 - (i % 4) * 0.15) + dawn * 0.22)}>
                <circle cy="-31" r="51" fill={glow} opacity=".82" />
                <path fill="#fffcc9" d="M-5-36H5v9H-5z" />
              </g>
            </g>
          ))}
        </g>
        {desks.map(([x, y], i) => (
          <g
            key={x}
            transform={`translate(${x} ${y})`}
            data-working={people[i]?.working}
            className="town-desk-light"
            opacity={(night + dusk * 0.78 + dawn * 0.4) * (people[i]?.working ? 0.64 : 0.19)}
          >
            <ellipse rx="115" ry="91" fill={glow} />
            <ellipse rx="55" ry="36" fill={glow} opacity=".5" />
          </g>
        ))}
        {/* The generator draws the console in core coordinates, 784px into the panorama. */}
        <g transform="translate(784 0)" shapeRendering="crispEdges">
          <g opacity={0.28 + night * 0.7 + dusk * 0.34}>
            <path
              fill="#56fbe2"
              d="M905 529h5v5h-5zM905 551h5v5h-5zM947 547h8v2h-8zM947 551h14v1h-14z"
            />
            <path fill="#ffcd67" d="M1020 529h5v5h-5zM982 547h8v2h-8zM982 551h14v1h-14z" />
          </g>
          <g opacity={night * 0.62 + dusk * 0.35}>
            <rect x="905" y="456" width="5" height="5" fill="#ff8261" />
            <path d={requestRoute} stroke="#55e7cd" fill="none" strokeWidth="2" />
            <path d={responseRoute} stroke="#ffb753" fill="none" strokeWidth="2" />
          </g>
          {people[6]?.working && (
            <g className="town-mcp-transfer">
              <path d={requestRoute} stroke="#9ffff5" />
              <path d={responseRoute} stroke="#fff5a5" />
              <rect x="905" y="456" width="5" height="5" fill="#ffef97" />
            </g>
          )}
        </g>
        {dawn > 0 && (
          <g opacity={dawn} fill="#fff4ef">
            <path
              opacity=".26"
              className="town-mist"
              d="M660 191h160v-6h102v5h95v6h76v5H660zM1440 445h115v-6h126v5h109v7h-350zM1538 36h115v-6h194v5h133v7h-442z"
            />
            {[865, 1112, 1448].map((x, i) => (
              <g key={x} transform={`translate(${x} ${i === 0 ? 68 : 497})`}>
                <path fill="#895865" d="M-6 0v-12h-2v-5H8v5H6V0z" />
                {[0, 1, 2].map((n) => (
                  <path
                    key={n}
                    className="town-smoke"
                    style={{ animationDelay: -(n * 1.6 + i) + 's' }}
                    d="M-5-20v-6h4v-3h8v3h3v6z"
                  />
                ))}
              </g>
            ))}
          </g>
        )}
        {night > 0 && (
          <g opacity={night}>
            {sparks.map(([x, y], i) => (
              <g key={x} transform={`translate(${x} ${y})`}>
                <g className="town-firefly" style={{ animationDelay: -i * 1.37 + 's' }}>
                  <circle r="10" fill={glow} opacity=".65" />
                  <rect x="-2" y="-2" width="4" height="4" fill="#ffff99" />
                </g>
              </g>
            ))}
          </g>
        )}
      </svg>
    </div>
  );
});
