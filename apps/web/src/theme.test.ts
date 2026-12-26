import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest';

import {
  THEME_STORAGE_KEY,
  applyTheme,
  bootstrapAppearance,
  readDocumentTheme,
  readStoredTheme,
  setThemePreference,
  toggleThemePreference,
} from './theme';

describe('theme DOM bridge', () => {
  let stop: (() => void) | undefined;
  afterEach(() => {
    stop?.();
    vi.useRealTimers();
  });

  beforeEach(() => {
    window.localStorage.clear();
    document.documentElement.removeAttribute('data-theme');
    document.documentElement.style.removeProperty('color-scheme');
  });

  it('applies theme to the document root without React state', () => {
    applyTheme('dark');
    expect(readDocumentTheme()).toBe('dark');
    expect(document.documentElement.style.colorScheme).toBe('dark');
  });

  it('persists preference and toggles through the DOM API', () => {
    setThemePreference('light');
    expect(window.localStorage.getItem(THEME_STORAGE_KEY)).toBe('light');
    toggleThemePreference();
    expect(readDocumentTheme()).toBe('dark');
  });

  it('bootstraps from storage before React mounts', () => {
    window.localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    stop = bootstrapAppearance();
    expect(readDocumentTheme()).toBe('dark');
  });

  it('follows local time by default without persisting the resolved color', () => {
    vi.useFakeTimers();
    vi.setSystemTime(new Date(2026, 3, 12, 4, 59, 59));
    stop = bootstrapAppearance();
    expect(readDocumentTheme()).toBe('dark');
    vi.advanceTimersByTime(1000);
    expect(readDocumentTheme()).toBe('light');
    vi.setSystemTime(new Date(2026, 3, 12, 18, 59, 59));
    document.dispatchEvent(new Event('visibilitychange'));
    vi.advanceTimersByTime(1000);
    expect(readDocumentTheme()).toBe('dark');
    expect(readStoredTheme()).toBe('auto');
    setThemePreference('light');
    vi.advanceTimersByTime(1); // Flush the storage event queued by jsdom.
    expect(vi.getTimerCount()).toBe(0);
    window.dispatchEvent(new Event('pageshow'));
    expect(readDocumentTheme()).toBe('light');
    setThemePreference('auto');
    expect(readDocumentTheme()).toBe('dark');
    expect(localStorage.getItem(THEME_STORAGE_KEY)).toBe('auto');
  });

  it('syncs preference changes from other tabs', () => {
    localStorage.setItem(THEME_STORAGE_KEY, 'dark');
    stop = bootstrapAppearance();
    localStorage.setItem(THEME_STORAGE_KEY, 'light');
    window.dispatchEvent(new StorageEvent('storage', { key: THEME_STORAGE_KEY }));
    expect(readDocumentTheme()).toBe('light');
  });
});
