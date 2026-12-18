import { useCallback, useEffect, useState } from 'react';

export type AppMode = 'manga' | 'anime';

export const APP_MODE_STORAGE_KEY = 'bakalist-app-mode';

export function readStoredAppMode(): AppMode {
  try {
    if (typeof localStorage === 'undefined') return 'manga';
    const stored = localStorage.getItem(APP_MODE_STORAGE_KEY);
    return stored === 'anime' ? 'anime' : 'manga';
  } catch {
    return 'manga';
  }
}

export function useMode() {
  const [mode, setModeState] = useState<AppMode>(() => readStoredAppMode());

  useEffect(() => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(APP_MODE_STORAGE_KEY, mode);
      }
    } catch {
      // Silencioso si localStorage no está disponible
    }
  }, [mode]);

  const setMode = useCallback((newMode: AppMode) => {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(APP_MODE_STORAGE_KEY, newMode);
      }
    } catch {
      // Silencioso si localStorage no está disponible
    }
    setModeState(newMode);
    if (typeof window !== 'undefined') {
      window.location.reload();
    }
  }, []);

  return { mode, setMode };
}
