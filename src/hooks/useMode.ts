import { useCallback, useEffect, useSyncExternalStore } from 'react';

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

let currentMode: AppMode = readStoredAppMode();
const listeners = new Set<() => void>();

function notifyListeners(): void {
  for (const listener of listeners) {
    listener();
  }
}

function subscribe(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function getSnapshot(): AppMode {
  return currentMode;
}

function getServerSnapshot(): AppMode {
  return 'manga';
}

export function getCurrentAppMode(): AppMode {
  return currentMode;
}

export function setAppMode(newMode: AppMode): void {
  if (currentMode === newMode) return;
  currentMode = newMode;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(APP_MODE_STORAGE_KEY, newMode);
    }
  } catch {
    // Silencioso si localStorage no está disponible
  }
  notifyListeners();
}

export function useMode() {
  const mode = useSyncExternalStore(subscribe, getSnapshot, getServerSnapshot);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleStorage = (ev: StorageEvent) => {
      if (ev.key !== APP_MODE_STORAGE_KEY) return;
      const next: AppMode = ev.newValue === 'anime' ? 'anime' : 'manga';
      if (next !== currentMode) {
        currentMode = next;
        notifyListeners();
      }
    };
    window.addEventListener('storage', handleStorage);
    return () => window.removeEventListener('storage', handleStorage);
  }, []);

  const setMode = useCallback((newMode: AppMode) => {
    setAppMode(newMode);
  }, []);

  return { mode, setMode };
}
