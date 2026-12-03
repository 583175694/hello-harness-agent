import { useEffect, useRef, useState } from 'react';

import { APP_BRAND } from '../config/ui.constants';

type UseDocumentTitleStatusOptions = {
  hasRunning: boolean;
  hasWaitingForUser: boolean;
  baseTitle?: string;
};

let notificationPermissionRequested = false;

/** 在用户主动提交任务的交互手势中请求一次浏览器桌面通知权限。 */
export function requestTaskNotificationPermissionOnce(): void {
  if (notificationPermissionRequested) return;
  if (typeof window === 'undefined' || typeof window.Notification !== 'function') return;
  if (window.Notification.permission !== 'default') return;
  notificationPermissionRequested = true;
  try {
    void window.Notification.requestPermission();
  } catch {
    // 忽略部分浏览器或测试环境不支持回调/Promise 的异常
  }
}

function sendBackgroundNotification(title: string, body: string): void {
  if (typeof document === 'undefined' || document.visibilityState !== 'hidden') return;
  if (typeof window === 'undefined' || typeof window.Notification !== 'function') return;
  if (window.Notification.permission !== 'granted') return;
  try {
    const notification = new window.Notification(title, {
      body,
      tag: 'harness-task-status',
    });
    notification.onclick = () => {
      window.focus();
      notification.close();
    };
  } catch {
    // 忽略浏览器通知受限异常
  }
}

/** 将任务运行、待确认及后台完成状态同步到浏览器标签页标题，并在后台切出时发送桌面通知。 */
export function useDocumentTitleStatus({
  hasRunning,
  hasWaitingForUser,
  baseTitle = APP_BRAND.name,
}: UseDocumentTitleStatusOptions): void {
  const wasRunningRef = useRef(hasRunning);
  const wasWaitingRef = useRef(hasWaitingForUser);
  const [completedInBackground, setCompletedInBackground] = useState(false);

  useEffect(() => {
    if (hasWaitingForUser && !wasWaitingRef.current) {
      sendBackgroundNotification(
        '任务等待你的确认',
        '有审批或澄清问题需要处理，点击返回查看',
      );
    }
    wasWaitingRef.current = hasWaitingForUser;
  }, [hasWaitingForUser]);

  useEffect(() => {
    if (hasRunning || hasWaitingForUser) {
      setCompletedInBackground(false);
    } else if (
      wasRunningRef.current &&
      !hasRunning &&
      typeof document !== 'undefined' &&
      document.visibilityState === 'hidden'
    ) {
      setCompletedInBackground(true);
      sendBackgroundNotification('回复已完成', '点击返回查看最新结果');
    }
    wasRunningRef.current = hasRunning;
  }, [hasRunning, hasWaitingForUser]);

  useEffect(() => {
    if (typeof document === 'undefined' || typeof window === 'undefined') return undefined;
    const clearIfVisible = () => {
      if (document.visibilityState === 'visible') {
        setCompletedInBackground(false);
      }
    };
    document.addEventListener('visibilitychange', clearIfVisible);
    window.addEventListener('focus', clearIfVisible);
    return () => {
      document.removeEventListener('visibilitychange', clearIfVisible);
      window.removeEventListener('focus', clearIfVisible);
    };
  }, []);

  useEffect(() => {
    if (typeof document === 'undefined') return undefined;
    if (hasWaitingForUser) {
      document.title = `待确认 · ${baseTitle}`;
    } else if (hasRunning) {
      document.title = `运行中… · ${baseTitle}`;
    } else if (completedInBackground) {
      document.title = `✓ 回复已完成 · ${baseTitle}`;
    } else {
      document.title = baseTitle;
    }
    return () => {
      document.title = baseTitle;
    };
  }, [baseTitle, completedInBackground, hasRunning, hasWaitingForUser]);
}
