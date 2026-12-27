import { act, render, screen } from '@testing-library/react';
import { afterEach, describe, expect, it } from 'vitest';
import { AGENT_UI_COPY } from '../config/ui.constants';
import { resolveUpcomingHolidayLabel } from '../model/landing-festival';
import {
  resetLandingLandscapePreference,
  setLandingLandscapePreference,
} from '../model/landing-landscape-preference';
import { LandingHero } from './landing-hero';
import { formatEditorialGreetingMeta } from './landing-greeting';
import { LandingLandscapeArt } from './landing-landscape-art';

describe('LandingHero', () => {
  afterEach(() => {
    act(() => { resetLandingLandscapePreference(); });
  });

  it('formats Chinese date, weekday, and greeting for morning, noon, and evening', () => {
    expect(formatEditorialGreetingMeta(new Date(2026, 11, 17, 9, 30))).toBe(
      '12月17日 · 星期四 · 上午好',
    );
    expect(formatEditorialGreetingMeta(new Date(2026, 11, 17, 12, 15))).toBe(
      '12月17日 · 星期四 · 中午好',
    );
    expect(formatEditorialGreetingMeta(new Date(2026, 11, 17, 20, 0))).toBe(
      '12月17日 · 星期四 · 晚上好',
    );
  });

  it('computes upcoming Chinese holiday and solar-term countdowns within 21 days', () => {
    expect(resolveUpcomingHolidayLabel(new Date(2026, 11, 17, 12, 15))).toBe('距冬至还有 5 天');
    expect(resolveUpcomingHolidayLabel(new Date(2026, 11, 22, 9, 0))).toBe('今天是冬至');
    expect(resolveUpcomingHolidayLabel(new Date(2026, 6, 15, 12, 0))).toBeNull();
  });

  it('renders the welcome headline, holiday countdown badge, and reacts to landscape preference updates', () => {
    const { container } = render(<LandingHero now={new Date(2026, 11, 17, 12, 15)} />);

    expect(
      screen.getByRole('heading', { level: 1, name: AGENT_UI_COPY.newSessionWelcome }),
    ).toBeInTheDocument();
    expect(screen.getByText('12月17日 · 星期四 · 中午好')).toBeInTheDocument();
    expect(screen.getByText('距冬至还有 5 天')).toBeInTheDocument();

    const art = container.querySelector('.landing-art');
    expect(art).toHaveAttribute('data-scene', 'ridge');
    expect(art).toHaveAttribute('data-phase', 'day');

    act(() => {
      setLandingLandscapePreference({ scene: 'headland', light: 'dusk', motion: false });
    });

    const updatedArt = container.querySelector('.landing-art');
    expect(updatedArt).toHaveAttribute('data-scene', 'headland');
    expect(updatedArt).toHaveAttribute('data-phase', 'dusk');
    expect(updatedArt).toHaveAttribute('data-lamp', 'on');
    expect(container.querySelector('.landing-art__particles')).not.toBeInTheDocument();
  });
});

describe('LandingLandscapeArt', () => {
  it('supports ridge, headland, and alpine scenes with time-of-day and active lamp states', () => {
    const noon = new Date(2026, 6, 15, 12, 0);
    const { container, rerender } = render(
      <LandingLandscapeArt scene="alpine" light="auto" now={noon} active={false} />,
    );

    const art = container.querySelector('.landing-art');
    expect(art).toHaveAttribute('data-scene', 'alpine');
    expect(art).toHaveAttribute('data-phase', 'day');
    expect(art).toHaveAttribute('data-lamp', 'off');
    expect(container.querySelector('.landing-art__lamp')).not.toBeInTheDocument();

    rerender(<LandingLandscapeArt scene="alpine" light="auto" now={noon} active={true} />);
    expect(container.querySelector('.landing-art')).toHaveAttribute('data-lamp', 'on');
    expect(container.querySelector('.landing-art__lamp')).toBeInTheDocument();

    const winterNight = new Date(2026, 11, 17, 21, 0);
    rerender(<LandingLandscapeArt scene="headland" light="auto" now={winterNight} active={false} />);
    expect(container.querySelector('.landing-art')).toHaveAttribute('data-scene', 'headland');
    expect(container.querySelector('.landing-art')).toHaveAttribute('data-phase', 'night');
    expect(container.querySelector('.landing-art')).toHaveAttribute('data-lamp', 'on');
    expect(container.querySelector('.landing-art__particles')).toHaveClass('is-winter');
  });
});
