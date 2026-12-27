import { formatEditorialGreetingMeta } from './landing-greeting';
import { memo, useMemo, type RefObject } from 'react';
import { AGENT_UI_COPY } from '../config/ui.constants';
import { resolveUpcomingHolidayLabel } from '../model/landing-festival';
import { useLandingLandscapePreference } from '../model/landing-landscape-preference';
import { useLandscapeClock } from '../model/use-landscape-clock';
import { LandingLandscapeArt } from './landing-landscape-art';

export interface LandingHeroProps {
  /** 后台存在活跃任务或待确认状态时联动点亮灯塔暖光。 */
  active?: boolean;
  /** 可选覆盖徽标文案；未传时展示最近节假日/节气倒计时。 */
  serviceLabel?: string;
  /** 用于测试或可控渲染的参考时间。 */
  now?: Date;
  heroRef?: RefObject<HTMLDivElement | null>;
  className?: string;
}

/** 新对话空状态的人文编辑风欢迎区：日期问候、节气倒计时、衬线主标题与活体风景插画。 */
export const LandingHero = memo(function LandingHero({
  active = false,
  serviceLabel,
  now,
  heroRef,
  className,
}: LandingHeroProps) {
  const { preference } = useLandingLandscapePreference();
  const effectiveNow = useLandscapeClock(now);

  const metaText = useMemo(() => formatEditorialGreetingMeta(effectiveNow), [effectiveNow]);
  const badgeLabel = useMemo(
    () => serviceLabel ?? resolveUpcomingHolidayLabel(effectiveNow),
    [serviceLabel, effectiveNow],
  );

  return (
    <div
      ref={heroRef}
      className={className ? `landing-editorial-hero ${className}` : 'landing-editorial-hero'}
    >
      <div className="landing-editorial-hero__copy">
        <div className="landing-editorial-hero__meta">
          <span className="tabular-nums">{metaText}</span>
          {badgeLabel ? (
            <span className="landing-editorial-hero__badge tabular-nums">{badgeLabel}</span>
          ) : null}
        </div>
        <h1 className="landing-editorial-hero__title">{AGENT_UI_COPY.newSessionWelcome}</h1>
      </div>
      <div className="landing-editorial-hero__art">
        <LandingLandscapeArt
          scene={preference.scene}
          light={preference.light}
          now={effectiveNow}
          active={active}
          animate={preference.motion}
        />
      </div>
    </div>
  );
});
