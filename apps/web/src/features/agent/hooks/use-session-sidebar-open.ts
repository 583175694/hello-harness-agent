import { useCallback, useEffect, useState } from 'react';

export const SESSION_SIDEBAR_OPEN_STORAGE_KEY = 'pipishrimp.shell.sessionSidebarOpen';

function readStoredSessionSidebarOpen(): boolean {
  if (typeof window === 'undefined') return true;
  const stored = window.localStorage.getItem(SESSION_SIDEBAR_OPEN_STORAGE_KEY);
  if (stored === 'false') return false;
  return true;
}

/** 桌面端会话列表侧栏展开/收起；移动端仍使用抽屉，不受此项影响。 */
export function useSessionSidebarOpen() {
  const [sessionSidebarOpen, setSessionSidebarOpen] = useState(readStoredSessionSidebarOpen);

  useEffect(() => {
    window.localStorage.setItem(SESSION_SIDEBAR_OPEN_STORAGE_KEY, String(sessionSidebarOpen));
  }, [sessionSidebarOpen]);

  const toggleSessionSidebar = useCallback(() => {
    setSessionSidebarOpen((current) => !current);
  }, []);

  return { sessionSidebarOpen, setSessionSidebarOpen, toggleSessionSidebar };
}

// Only the effective visibility changes while a narrow workbench is open.
// An explicit toggle takes precedence and still updates the saved preference.
export function useWorkbenchSidebar(open: boolean) {
  const saved = useSessionSidebarOpen();
  const [override, setOverride] = useState(false);
  const [narrow, setNarrow] = useState(false);
  useEffect(() => {
    const media = window.matchMedia?.('(min-width: 769px) and (max-width: 1131px)');
    if (!media) return;
    const sync = () => setNarrow(media.matches);
    sync();
    media.addEventListener('change', sync);
    return () => media.removeEventListener('change', sync);
  }, []);
  useEffect(() => {
    if (!open) setOverride(false);
  }, [open]);
  const sessionSidebarOpen = saved.sessionSidebarOpen && (!open || !narrow || override);
  return {
    sessionSidebarOpen,
    toggleSessionSidebar: () => {
      setOverride(true);
      saved.setSessionSidebarOpen(!sessionSidebarOpen);
    },
  };
}
