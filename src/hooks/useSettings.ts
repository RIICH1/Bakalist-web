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

  const save = useCallback(async () => {
    setLoading(true);
    setError(null);
    setSavedNotice(null);
    try {
      const normalized: AppUserSettings = {
        ...settings,
        tmdbKey: settings.tmdbKey?.trim() || undefined,
        region: settings.region || 'AR',
        annUsername: settings.annUsername?.trim() || undefined,
        annPassword: settings.annPassword || undefined,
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
      setSavedNotice('Configuración guardada en este dispositivo.');
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo guardar la configuración en este dispositivo.',
      );
    } finally {
      setLoading(false);
    }
  }, [settings]);

  const clearTmdbKey = useCallback(() => {
    update({ tmdbKey: '' });
  }, [update]);

  return { settings, update, save, clearTmdbKey, loading, pending, savedNotice, error };
}
