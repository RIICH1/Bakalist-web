import { useCallback, useState } from 'react';
import { readStoredAppMode } from './useMode';
import { clearTmdbKeyCache } from '../services/tmdb-api';
import {
  readStoredUserSettings,
  SETTINGS_STORAGE_KEY,
  type AppUserSettings,
} from '../services/user-settings-storage';

export type { AppUserSettings } from '../services/user-settings-storage';

export function useSettings() {
  const [settings, setSettings] = useState<AppUserSettings>(() => {
    const stored = readStoredUserSettings();
    return {
      ...stored,
      appMode: readStoredAppMode(),
    };
  });
  const [loading, setLoading] = useState(false);
  const [pending, setPending] = useState(false);
  const [savedNotice, setSavedNotice] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const update = useCallback((partial: Partial<AppUserSettings>) => {
    setSettings((prev) => ({ ...prev, ...partial }));
    setPending(true);
    setSavedNotice(null);
    setError(null);
  }, []);

  const persistSettings = useCallback((next: AppUserSettings, notice: string) => {
    const normalized: AppUserSettings = {
      ...next,
      tmdbKey: next.tmdbKey?.trim() || undefined,
      region: next.region || 'AR',
      annUsername: next.annUsername?.trim() || undefined,
      annPassword: next.annPassword || undefined,
      anilistUsername: next.anilistUsername?.trim() || undefined,
      anilistClientId: next.anilistClientId?.trim() || undefined,
      // Stored strictly in localStorage; stripped by buildCloudSafeSettings().
      anilistToken: next.anilistToken?.trim() || undefined,
      bakaUpdatesToken: next.bakaUpdatesToken?.trim() || undefined,
      appMode: readStoredAppMode(),
      // Cloud sync requires an active Supabase configuration/session in this build.
      syncedToCloud: false,
    };
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(SETTINGS_STORAGE_KEY, JSON.stringify(normalized));
    }
    clearTmdbKeyCache();
    setSettings(normalized);
    setPending(false);
    setSavedNotice(notice);
    setError(null);
  }, []);

  const save = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSavedNotice(null);
    try {
      persistSettings(settings, 'Configuración guardada en este dispositivo.');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la configuración en este dispositivo.',
      );
    } finally {
      setLoading(false);
    }
  }, [persistSettings, settings]);

  const saveImmediate = useCallback(
    (partial: Partial<AppUserSettings>, notice = 'Configuración guardada en este dispositivo.') => {
      try {
        persistSettings({ ...settings, ...partial }, notice);
      } catch (err) {
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo guardar la configuración en este dispositivo.',
        );
      }
    },
    [persistSettings, settings],
  );

  const clearTmdbKey = useCallback(() => {
    update({ tmdbKey: '' });
  }, [update]);

  return {
    settings,
    update,
    save,
    saveImmediate,
    clearTmdbKey,
    loading,
    pending,
    savedNotice,
    error,
  };
}

