import { memo, useMemo, useState, type RefObject } from 'react';
import { AGENT_UI_COPY } from '../config/ui.constants';
import { resolveUpcomingHolidayLabel } from '../model/landing-festival';
import { useLandingLandscapePreference } from '../model/landing-landscape-preference';
import { LandingLandscapeArt } from './landing-landscape-art';

const WEEKDAY_LABELS = ['星期日', '星期一', '星期二', '星期三', '星期四', '星期五', '星期六'] as const;

/** 将当前时间格式化为人文日期、星期与时段问候语。 */
export function formatEditorialGreetingMeta(now: Date): string {
  const month = now.getMonth() + 1;
  const day = now.getDate();
  const weekday = WEEKDAY_LABELS[now.getDay()] ?? '星期一';
  const hour = now.getHours();

  let greeting = '晚上好';
  if (hour >= 5 && hour < 11) greeting = '上午好';
  else if (hour >= 11 && hour < 14) greeting = '中午好';
  else if (hour >= 14 && hour < 18) greeting = '下午好';

  return `${month}月${day}日 · ${weekday} · ${greeting}`;
}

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
  // 保持默认时间引用稳定，避免父组件重渲染时破坏子组件 memo。
  const [defaultNow] = useState(() => new Date());
  const effectiveNow = now ?? defaultNow;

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
