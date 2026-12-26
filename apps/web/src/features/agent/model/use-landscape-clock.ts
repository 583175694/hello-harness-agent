import { useEffect, useState } from 'react';

// Align both views to the local minute, including after sleep or a background tab.
export function useLandscapeClock(fixed?: Date) {
  const [now, setNow] = useState(() => fixed ?? new Date());
  useEffect(() => {
    if (fixed) return;
    let timer: number;
    const refresh = () => {
      window.clearTimeout(timer);
      const time = new Date();
      setNow((previous) =>
        Math.floor(previous.getTime() / 60_000) === Math.floor(time.getTime() / 60_000)
          ? previous
          : time,
      );
      timer = window.setTimeout(refresh, 60_000 - (time.getTime() % 60_000));
    };
    refresh();
    document.addEventListener('visibilitychange', refresh);
    window.addEventListener('pageshow', refresh);
    return () => {
      window.clearTimeout(timer);
      document.removeEventListener('visibilitychange', refresh);
      window.removeEventListener('pageshow', refresh);
    };
  }, [fixed]);
  return fixed ?? now;
}
