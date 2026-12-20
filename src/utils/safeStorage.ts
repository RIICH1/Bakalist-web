import type { StateStorage } from 'zustand/middleware';

const DISPOSABLE_CACHE_KEYS = [
  'bakalist-cache-old',
  'bakalist-ann-eps-cache',
  'bakalist_cache_releases_v1',
  'bakalist_search_cache_v1',
  'bakalist_bg_search_cache_v1',
  'bakalist_cover_cache_v1',
  'bakalist_mu_meta_v1',
  'bakalist_ext_icon_cache_v1',
  'bakalist_keiyoushi_catalog_v1',
  'bakalist_bu_query_cache_v1',
] as const;

const DISPOSABLE_CACHE_PREFIXES = [
  'bakalist-global-week-v1-',
  'bakalist-global-week-v2-',
  'bakalist-global-week-v3-',
  'bakalist-past-day-v1-',
  'bakalist-past-day-v2-',
  'bakalist-season-v2-',
  'bakalist-season-v3-',
] as const;

export function cleanupDisposableCaches(exceptKey?: string): void {
  if (typeof localStorage === 'undefined') return;
  for (const oldKey of DISPOSABLE_CACHE_KEYS) {
    if (oldKey === exceptKey) continue;
    try {
      localStorage.removeItem(oldKey);
    } catch {
      // Ignore individual key removal errors
    }
  }
  try {
    const keysToRemove: string[] = [];
    for (let i = 0; i < localStorage.length; i += 1) {
      const k = localStorage.key(i);
      if (!k || k === exceptKey) continue;
      if (DISPOSABLE_CACHE_PREFIXES.some((prefix) => k.startsWith(prefix))) {
        keysToRemove.push(k);
      }
    }
    for (const k of keysToRemove) {
      try {
        localStorage.removeItem(k);
      } catch {
        // Ignore individual key removal errors
      }
    }
  } catch {
    // Ignore localStorage iteration errors
  }
}

export function safeGetItem(key: string): string | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    return localStorage.getItem(key);
  } catch {
    return null;
  }
}

export function safeRemoveItem(key: string): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.removeItem(key);
  } catch {
    // Ignore storage removal errors
  }
}

export function safeSetItem(key: string, value: string): boolean {
  if (typeof localStorage === 'undefined') return false;
  try {
    localStorage.setItem(key, value);
    return true;
  } catch (err) {
    console.warn('[Storage] Quota exceeded, cleaning old data', err);
    cleanupDisposableCaches(key);
    try {
      localStorage.setItem(key, value);
      return true;
    } catch {
      // Never crash the app if storage quota remains exhausted
      return false;
    }
  }
}

export function createSafeStorage(): StateStorage {
  return {
    getItem: (name: string) => safeGetItem(name),
    setItem: (name: string, value: string) => {
      safeSetItem(name, value);
    },
    removeItem: (name: string) => {
      safeRemoveItem(name);
    },
  };
}
