import { act, render } from '@testing-library/react';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';

import { useDocumentTitleStatus } from './use-document-title-status';

function Harness({
  hasRunning,
  hasWaitingForUser,
  baseTitle,
}: {
  hasRunning: boolean;
  hasWaitingForUser: boolean;
  baseTitle?: string;
}) {
  useDocumentTitleStatus({ hasRunning, hasWaitingForUser, baseTitle });
  return null;
}

describe('useDocumentTitleStatus', () => {
  let visibility: DocumentVisibilityState = 'visible';

  beforeEach(() => {
    visibility = 'visible';
    Object.defineProperty(document, 'visibilityState', {
      configurable: true,
      get: () => visibility,
    });
    document.title = 'pipishrimp';
  });

  afterEach(() => {
    document.title = 'pipishrimp';
  });

  it('shows running and waiting states with waiting taking precedence', () => {
    const { rerender, unmount } = render(
      <Harness hasRunning={false} hasWaitingForUser={false} baseTitle="pipishrimp" />,
    );
    expect(document.title).toBe('pipishrimp');

    rerender(<Harness hasRunning hasWaitingForUser={false} baseTitle="pipishrimp" />);
    expect(document.title).toBe('运行中… · pipishrimp');

    rerender(<Harness hasRunning hasWaitingForUser baseTitle="pipishrimp" />);
    expect(document.title).toBe('待确认 · pipishrimp');

    unmount();
    expect(document.title).toBe('pipishrimp');
  });

  it('shows background completion notice when hidden and clears when returning visible', () => {
    const { rerender } = render(
      <Harness hasRunning hasWaitingForUser={false} baseTitle="pipishrimp" />,
    );
    expect(document.title).toBe('运行中… · pipishrimp');

    visibility = 'hidden';
    rerender(<Harness hasRunning={false} hasWaitingForUser={false} baseTitle="pipishrimp" />);
    expect(document.title).toBe('✓ 回复已完成 · pipishrimp');

    visibility = 'visible';
    act(() => {
      document.dispatchEvent(new Event('visibilitychange'));
    });
    expect(document.title).toBe('pipishrimp');
  });

  it('does not show completion notice when finishing while tab is visible', () => {
    visibility = 'visible';
    const { rerender } = render(
      <Harness hasRunning hasWaitingForUser={false} baseTitle="pipishrimp" />,
    );
    rerender(<Harness hasRunning={false} hasWaitingForUser={false} baseTitle="pipishrimp" />);
    expect(document.title).toBe('pipishrimp');
  });

  it('dispatches background desktop notifications when permission is granted', () => {
    const notifications: Array<{ title: string; body?: string }> = [];
    const MockNotification = vi.fn((title: string, options?: { body?: string }) => {
      notifications.push({ title, body: options?.body });
      return { close: vi.fn(), onclick: null };
    }) as unknown as typeof Notification;
    Object.defineProperty(MockNotification, 'permission', {
      value: 'granted',
      configurable: true,
    });
    vi.stubGlobal('Notification', MockNotification);

    visibility = 'hidden';
    const { rerender } = render(
      <Harness hasRunning hasWaitingForUser={false} baseTitle="pipishrimp" />,
    );
    rerender(<Harness hasRunning={false} hasWaitingForUser={false} baseTitle="pipishrimp" />);
    expect(notifications).toEqual([
      { title: '回复已完成', body: '点击返回查看最新结果' },
    ]);

    rerender(<Harness hasRunning={false} hasWaitingForUser baseTitle="pipishrimp" />);
    expect(notifications).toEqual([
      { title: '回复已完成', body: '点击返回查看最新结果' },
      { title: '任务等待你的确认', body: '有审批或澄清问题需要处理，点击返回查看' },
    ]);

    vi.unstubAllGlobals();
  });
});
