import { act, render } from '@testing-library/react';
import { afterEach, describe, expect, it, vi } from 'vitest';
import {
  resetLandingLandscapePreference,
  setLandingLandscapePreference,
} from '../../model/landing-landscape-preference';
import { LandingHero } from '../landing-hero';
import { projectTown } from './projection';
import { TownLandscape } from './town-landscape';

const session = {
  runId: 'test',
  title: '',
  subtitle: '',
  open: true,
  executions: [],
  sources: [],
  activeView: 'tool_results',
  followMode: 'auto',
  activityStatus: 'running',
} satisfies Parameters<typeof projectTown>[0];
const { people } = projectTown(session);

describe('Town landscape', () => {
  afterEach(() => {
    vi.useRealTimers();
    act(() => {
      resetLandingLandscapePreference();
    });
  });

  it.each([
    [5, 'night', 'dawn'],
    [8, 'dawn', 'day'],
    [17, 'day', 'dusk'],
    [19, 'dusk', 'night'],
  ] as const)(
    'keeps the hero and map in sync at %i:00 without remounting',
    (hour, before, after) => {
      vi.useFakeTimers();
      vi.setSystemTime(new Date(2026, 5, 10, hour - 1, 59, 59));
      const { container, unmount } = render(
        <>
          <LandingHero />
          <TownLandscape people={people} />
        </>,
      );
      const phases = () =>
        Array.from(container.querySelectorAll('[data-phase]'), (el) =>
          el.getAttribute('data-phase'),
        );
      expect(phases()).toEqual([before, before]);
      const curve = () =>
        container.querySelector('.town-landscape feFuncR')?.getAttribute('tableValues');
      const previous = curve();
      act(() => {
        vi.advanceTimersByTime(1000);
      });
      expect(phases()).toEqual([after, after]);
      expect(curve()).not.toBe(previous);
      unmount();
      expect(vi.getTimerCount()).toBe(0);
    },
  );

  it('shows the relay only during an external tool call', () => {
    const scene = (status: 'running' | 'completed', toolName = 'mcp__docs__readPage') => {
      const town = projectTown({
        ...session,
        executions: [
          {
            toolCallId: 'call',
            runId: session.runId,
            title: '读取资料',
            stepId: 'step',
            toolName,
            status,
            elapsed: '1s',
            detail: '',
            inputSummary: '',
          },
        ],
      });
      return <TownLandscape people={town.people} />;
    };
    const { container, rerender } = render(scene('running', 'web_search'));
    const signal = () => container.querySelector('.town-mcp-transfer');
    expect(signal()).toBeNull();
    rerender(scene('running'));
    expect(signal()).toBeInTheDocument();
    rerender(scene('completed'));
    expect(signal()).toBeNull();
  });

  it('reacts to fixed light and motion settings and highlights the active desk', () => {
    const { container } = render(
      <>
        <LandingHero />
        <TownLandscape people={people} />
      </>,
    );
    for (const light of ['dawn', 'day', 'dusk', 'night'] as const) {
      act(() => {
        setLandingLandscapePreference({ light, motion: false });
      });
      expect(container.querySelector('.landing-art')).toHaveAttribute('data-phase', light);
      expect(container.querySelector('.town-landscape')).toHaveAttribute('data-phase', light);
    }
    expect(container.querySelector('.town-landscape')).toHaveAttribute('data-motion', 'false');
    expect(container.querySelector('.town-firefly')).toBeInTheDocument();
    const level = (working: boolean) =>
      Number(
        container
          .querySelector(`.town-desk-light[data-working="${working}"]`)
          ?.getAttribute('opacity'),
      );
    expect(level(true)).toBeGreaterThan(level(false));
  });
});
