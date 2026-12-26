import { useCallback, useSyncExternalStore } from 'react';

export type LandingScene = 'ridge' | 'headland' | 'alpine';
export type LandingLight = 'auto' | 'dawn' | 'day' | 'dusk' | 'night';

export type LandingLandscapePreference = {
  scene: LandingScene;
  light: LandingLight;
  motion: boolean;
  showTown: boolean;
};

export const LANDING_LANDSCAPE_STORAGE_KEY = 'harness-landing-landscape';
const LANDING_LANDSCAPE_CHANGE_EVENT = 'harness-landing-landscape-change';

export const DEFAULT_LANDING_LANDSCAPE_PREFERENCE: LandingLandscapePreference = {
  scene: 'ridge',
  light: 'auto',
  motion: true,
  showTown: true,
};

export const LANDING_SCENES: ReadonlyArray<{ id: LandingScene; label: string }> = [
  { id: 'ridge', label: '山间小屋' },
  { id: 'headland', label: '海岸灯塔' },
  { id: 'alpine', label: '森林湖畔' },
];

export const LANDING_LIGHT_OPTIONS: ReadonlyArray<{ id: LandingLight; label: string }> = [
  { id: 'auto', label: '跟随时间' },
  { id: 'dawn', label: '清晨' },
  { id: 'day', label: '白天' },
  { id: 'dusk', label: '黄昏' },
  { id: 'night', label: '夜晚' },
];

// 缓存最近一次读取的快照，保证 useSyncExternalStore 引用稳定。
let cachedRawValue: string | null = null;
let cachedSnapshot: LandingLandscapePreference = DEFAULT_LANDING_LANDSCAPE_PREFERENCE;

function isValidScene(value: unknown): value is LandingScene {
  return value === 'ridge' || value === 'headland' || value === 'alpine';
}

function isValidLight(value: unknown): value is LandingLight {
  return (
    value === 'auto' ||
    value === 'dawn' ||
    value === 'day' ||
    value === 'dusk' ||
    value === 'night'
  );
}

/** 从 localStorage 读取首页风景偏好配置。 */
export function readLandingLandscapePreference(): LandingLandscapePreference {
  if (typeof window === 'undefined') return DEFAULT_LANDING_LANDSCAPE_PREFERENCE;
  try {
    const raw = window.localStorage.getItem(LANDING_LANDSCAPE_STORAGE_KEY);
    if (!raw) {
      cachedRawValue = null;
      cachedSnapshot = DEFAULT_LANDING_LANDSCAPE_PREFERENCE;
      return cachedSnapshot;
    }
    if (raw === cachedRawValue) return cachedSnapshot;
    const parsed = JSON.parse(raw) as Partial<LandingLandscapePreference>;
    const next: LandingLandscapePreference = {
      scene: isValidScene(parsed.scene) ? parsed.scene : DEFAULT_LANDING_LANDSCAPE_PREFERENCE.scene,
      light: isValidLight(parsed.light) ? parsed.light : DEFAULT_LANDING_LANDSCAPE_PREFERENCE.light,
      showTown: parsed.showTown !== false,
      motion:
        typeof parsed.motion === 'boolean'
          ? parsed.motion
          : DEFAULT_LANDING_LANDSCAPE_PREFERENCE.motion,
    };
    cachedRawValue = raw;
    cachedSnapshot = next;
    return cachedSnapshot;
  } catch {
    return DEFAULT_LANDING_LANDSCAPE_PREFERENCE;
  }
}

/** 更新首页风景偏好并通知所有订阅组件。 */
export function setLandingLandscapePreference(
  patch: Partial<LandingLandscapePreference>,
): LandingLandscapePreference {
  const current = readLandingLandscapePreference();
  const next: LandingLandscapePreference = {
    scene: patch.scene ?? current.scene,
    light: patch.light ?? current.light,
    motion: patch.motion ?? current.motion,
    showTown: patch.showTown ?? current.showTown,
  };
  if (typeof window !== 'undefined') {
    const serialized = JSON.stringify(next);
    window.localStorage.setItem(LANDING_LANDSCAPE_STORAGE_KEY, serialized);
    cachedRawValue = serialized;
    cachedSnapshot = next;
    window.dispatchEvent(new Event(LANDING_LANDSCAPE_CHANGE_EVENT));
  } else {
    cachedSnapshot = next;
  }
  return next;
}

/** 恢复首页风景默认配置。 */
export function resetLandingLandscapePreference(): LandingLandscapePreference {
  return setLandingLandscapePreference(DEFAULT_LANDING_LANDSCAPE_PREFERENCE);
}

function subscribeLandingLandscape(onStoreChange: () => void): () => void {
  if (typeof window === 'undefined') return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === null || event.key === LANDING_LANDSCAPE_STORAGE_KEY) {
      onStoreChange();
    }
  };
  window.addEventListener(LANDING_LANDSCAPE_CHANGE_EVENT, onStoreChange);
  window.addEventListener('storage', onStorage);
  return () => {
    window.removeEventListener(LANDING_LANDSCAPE_CHANGE_EVENT, onStoreChange);
    window.removeEventListener('storage', onStorage);
  };
}

/** 订阅首页风景偏好状态与更新方法。 */
export function useLandingLandscapePreference(): {
  preference: LandingLandscapePreference;
  updatePreference: (patch: Partial<LandingLandscapePreference>) => void;
  resetPreference: () => void;
} {
  const preference = useSyncExternalStore(
    subscribeLandingLandscape,
    readLandingLandscapePreference,
    () => DEFAULT_LANDING_LANDSCAPE_PREFERENCE,
  );

  const updatePreference = useCallback((patch: Partial<LandingLandscapePreference>) => {
    setLandingLandscapePreference(patch);
  }, []);

  const resetPreference = useCallback(() => {
    resetLandingLandscapePreference();
  }, []);

  return { preference, updatePreference, resetPreference };
}
