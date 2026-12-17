import { memo, useId } from 'react';
import alpineSvg from '../../../assets/landscapes/alpine.svg';
import headlandSvg from '../../../assets/landscapes/headland.svg';
import ridgeSvg from '../../../assets/landscapes/ridge.svg';
import {
  computeLandscapeLighting,
  type LandscapeLighting,
} from '../model/landing-landscape-light';
import type { LandingLight, LandingScene } from '../model/landing-landscape-preference';

const SCENE_CONFIG: Record<
  LandingScene,
  { src: string; sunX: number; lamp: readonly [number, number] }
> = {
  ridge: { src: ridgeSvg, sunX: 253, lamp: [273, 128] },
  headland: { src: headlandSvg, sunX: 221, lamp: [319, 49] },
  alpine: { src: alpineSvg, sunX: 215, lamp: [302, 94] },
};

/** 渲染各场景专属的暖黄灯光与灯塔光束。 */
function SceneWorkLight({ id, scene }: { id: string; scene: LandingScene }) {
  return (
    <g className="landing-art__lamp">
      <defs>
        <radialGradient id={`${id}-window`}>
          <stop offset="0%" stopColor="var(--h-art-lamp-core)" />
          <stop offset="32%" stopColor="var(--h-art-lamp-glow)" stopOpacity="0.7" />
          <stop offset="100%" stopColor="var(--h-art-lamp-glow)" stopOpacity="0" />
        </radialGradient>
        <linearGradient id={`${id}-beam`}>
          <stop offset="0%" stopColor="var(--h-art-lamp-glow)" stopOpacity="0" />
          <stop offset="100%" stopColor="var(--h-art-lamp-core)" stopOpacity="0.78" />
        </linearGradient>
      </defs>
      {scene === 'headland' ? (
        <>
          <path d="M0-3L-154 61V88L0 3Z" fill={`url(#${id}-beam)`} />
          <path d="M-5-3H5V3H-5Z" fill="var(--h-art-lamp-core)" />
          <path d="M-2-3V3M2-3V3" stroke="var(--h-art-lamp-glow)" />
        </>
      ) : (
        <>
          <path d="M-3 2L-14 9 3 8 3 2Z" fill="var(--h-art-lamp-glow)" opacity="0.52" />
          {scene === 'alpine' ? (
            <>
              <path fill="var(--h-art-lamp-core)" d="M5-2H9V2H5Z" />
              <path
                fill="var(--h-art-lamp-glow)"
                opacity="0.82"
                d="M-8 15H9l-6 1-8-.3zm6 2h15l-7 1-10-.4zm-5 2H5l-7 1.3zm6 3h11l-7 1.1h-7zm-3 3h7l-3 1zm6 3h5l-3 .8z"
              />
            </>
          ) : null}
        </>
      )}
      <circle r={scene === 'headland' ? 21 : 14} fill={`url(#${id}-window)`} />
      <rect x="-2.6" y="-2.6" width="5.2" height="5.2" fill="var(--h-art-lamp-core)" />
      {scene !== 'headland' ? (
        <path d="M0-3V3M-3 0H3" stroke="var(--h-art-lamp-glow)" strokeWidth="0.7" />
      ) : null}
    </g>
  );
}

/** 渲染随时间变化的天空、星辰、日月圆盘、云朵与飞鸟。 */
function LandscapeSkyLayer({
  id,
  sunX,
  lighting,
}: {
  id: string;
  sunX: number;
  lighting: LandscapeLighting;
}) {
  const { night, y, depth } = lighting;
  return (
    <>
      <defs>
        <radialGradient id={`${id}-edge`}>
          <stop offset="28%" stopColor="white" />
          <stop offset="64%" stopColor="white" stopOpacity="0.77" />
          <stop offset="100%" stopColor="white" stopOpacity="0" />
        </radialGradient>
        <mask id={`${id}-fade`} maskUnits="userSpaceOnUse" x="0" y="0" width="440" height="155">
          <ellipse cx="249" cy="84" rx="171" ry="85" fill={`url(#${id}-edge)`} />
        </mask>
        <linearGradient id={`${id}-sky`} x2="0" y2="1">
          <stop stopColor={lighting.sky[0]} />
          <stop offset="57%" stopColor={lighting.sky[1]} />
          <stop offset="100%" stopColor={lighting.sky[2]} />
        </linearGradient>
        <linearGradient id={`${id}-disc`} x2="0.16" y2="1">
          <stop stopColor={lighting.disc[0]} />
          <stop offset="100%" stopColor={lighting.disc[1]} />
        </linearGradient>
        <radialGradient id={`${id}-halo`}>
          <stop stopColor="var(--h-art-lamp-core)" stopOpacity="0.92" />
          <stop offset="44%" stopColor="var(--h-art-sun-end)" stopOpacity="0.4" />
          <stop offset="100%" stopColor="var(--h-art-sun-end)" stopOpacity="0" />
        </radialGradient>
        <path
          id={`${id}-star`}
          d="M0-5Q.45-.6 3.5 0Q.5.45 0 5Q-.5.45-3.5 0Q-.45-.6 0-5Z"
        />
      </defs>

      <g mask={`url(#${id}-fade)`}>
        <rect width="440" height="133" fill={`url(#${id}-sky)`} opacity={depth} />
        <g fill="var(--h-art-lamp-core)" opacity={night}>
          <path
            d="M128 63h1m18-16h1m8 12h1m14-32h1m12 21h1m10-34h1m6 13h1m20-8h1m24-4h1m28 6h1m12 7h1m9 13h1m12-25h1m18 7h1m17 5h1m7-12h1m26 14h1m11 22h1m-85 12h1m-139 7h1m-18 4h1m40-16h1"
            stroke="var(--h-art-lamp-core)"
            strokeWidth="1.35"
            strokeLinecap="round"
          />
          <use href={`#${id}-star`} x="180" y="38" />
          <use href={`#${id}-star`} x="282" y="23" />
          <use href={`#${id}-star`} x="353" y="39" />
          <path d="M235 17l-32 12 8-4Z" opacity="0.72" />
        </g>
      </g>

      <g transform={`translate(${sunX} ${y})`}>
        <circle r="58" fill={`url(#${id}-halo)`} opacity={0.44 + 0.42 * depth} />
        <circle r={21 - 3 * night} fill={`url(#${id}-disc)`} />
        <g fill="var(--h-art-sun-end)" opacity={0.2 * night}>
          <path d="M-16 1q3-10 6-8t7 3q-3 4-1 7t-7 7Q-16 8-16 1M1 13q-2-3 3-5t8 0q-5 7-11 5" />
          <circle cx="9" cy="-7" r="2.5" />
          <circle cx="-4" cy="-12" r="2" />
        </g>
        <path
          d="M-74 10q15-3 28-2c8-4 17-3 24 0l31 2ZM-29 15l19-2 63 2Z"
          fill="var(--h-art-lamp-core)"
          opacity={0.9 - night * 0.7}
        />
      </g>

      <path
        d="M290 49q10-3 20-2 10-6 21-2 12-1 21 3ZM326 52l36-2 13 2ZM112 76q17-3 26-3l6-2q9-1 15 3l23 2Z"
        fill="var(--h-art-lamp-core)"
        opacity={0.78 - night * 0.68}
      />
      <path
        d="M141 48q6-2 10 4 3-6 10-7m9-11q4 0 7 4 2-4 7-5m-15 27q4-1 7 3 2-4 7-5"
        fill="none"
        stroke="var(--h-art-bird)"
        strokeLinecap="round"
        strokeWidth="1.5"
        opacity={1 - night}
      />
    </>
  );
}

export interface LandingLandscapeArtProps {
  /** 风景场景：山间小屋 / 海岸灯塔 / 森林湖畔。 */
  scene?: LandingScene;
  /** 时段光影模式。 */
  light?: LandingLight;
  /** 用于计算时段光影与季节粒子的参考时间。 */
  now?: Date;
  /** 后台任务执行或等待确认时点亮工作灯/灯塔。 */
  active?: boolean;
  /** 是否渲染轻量季节微粒子（遵循 prefers-reduced-motion）。 */
  animate?: boolean;
  className?: string;
}

/** 空状态与设置预览共用的三款活体风景插画，支持时间光影与任务灯光联动。 */
export const LandingLandscapeArt = memo(function LandingLandscapeArt({
  scene = 'ridge',
  light = 'auto',
  now = new Date(),
  active = false,
  animate = true,
  className,
}: LandingLandscapeArtProps) {
  const rawId = useId();
  const uid = rawId.replace(/[^a-zA-Z0-9_-]/g, '');
  const lighting = computeLandscapeLighting(light, now);
  const lampOn = active || lighting.phase === 'dusk' || lighting.phase === 'night';
  const { src, sunX, lamp } = SCENE_CONFIG[scene];
  const month = now.getMonth();
  const isWinter = month === 11 || month === 0 || month === 1;

  return (
    <span
      aria-hidden="true"
      data-scene={scene}
      data-phase={lighting.phase}
      data-lamp={lampOn ? 'on' : 'off'}
      className={className ? `landing-art ${className}` : 'landing-art'}
    >
      <svg viewBox="0 0 440 155" preserveAspectRatio="xMaxYMid slice" className="landing-art__svg">
        <LandscapeSkyLayer id={uid} sunX={sunX} lighting={lighting} />

        {lighting.tint > 0 ? (
          <defs>
            <filter
              id={`${uid}-terrain`}
              colorInterpolationFilters="sRGB"
              x="0"
              y="0"
              width="100%"
              height="100%"
            >
              <feColorMatrix type="saturate" values="0" />
              <feComponentTransfer>
                <feFuncR type="table" tableValues={lighting.red} />
                <feFuncG type="table" tableValues={lighting.green} />
                <feFuncB type="table" tableValues={lighting.blue} />
              </feComponentTransfer>
              <feComposite
                in2="SourceGraphic"
                operator="arithmetic"
                k2={lighting.tint}
                k3={1 - lighting.tint}
              />
            </filter>
          </defs>
        ) : null}

        <image
          href={src}
          width="440"
          height="155"
          filter={lighting.tint > 0 ? `url(#${uid}-terrain)` : undefined}
        />

        {scene !== 'ridge' ? (
          <path
            transform={`translate(${sunX} 106)`}
            fill={lighting.disc[0]}
            opacity={0.54 * lighting.depth}
            d="M-12 0H12L2 2H-8ZM-8 4H15L10 5H-15ZM-6 7H9L3 8H-8ZM-13 10H8L2 11H-10ZM-4 12H5L1 13H-7Z"
          />
        ) : null}

        {lampOn ? (
          <g transform={`translate(${lamp[0]} ${lamp[1]})`}>
            <SceneWorkLight id={uid} scene={scene} />
          </g>
        ) : null}
      </svg>

      {animate ? (
        <span className={`landing-art__particles ${isWinter ? 'is-winter' : 'is-shimmer'}`}>
          <i />
          <i />
          <i />
          <i />
          <i />
        </span>
      ) : null}
    </span>
  );
});
