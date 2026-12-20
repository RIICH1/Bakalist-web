export const SETTINGS_STORAGE_KEY = 'bakalist-settings';

export type SupportedRegion = 'AR' | 'MX' | 'CL' | 'ES' | 'US';

export interface AppUserSettings {
  tmdbKey?: string;
  region: SupportedRegion | string;
  annUsername?: string;
  /** Stored only locally in this device; never uploaded to cloud sync. */
  annPassword?: string;
  anilistUsername?: string;
  anilistClientId?: string;
  /** Stored only locally in this device; never uploaded to cloud sync. */
  anilistToken?: string;
  /** Optional Baka-Updates (MangaUpdates) personal Bearer token stored only locally. */
  bakaUpdatesToken?: string;
  /** Public MyAnimeList Client ID used for native Android PKCE OAuth (no secret). */
  malClientId?: string;
  appMode: 'manga' | 'anime';
  syncedToCloud?: boolean;
}

export const DEFAULT_USER_SETTINGS: AppUserSettings = {
  region: 'AR',
  appMode: 'manga',
  syncedToCloud: false,
};

export function readStoredUserSettings(): AppUserSettings {
  try {
    if (typeof localStorage === 'undefined') return DEFAULT_USER_SETTINGS;
    const raw = localStorage.getItem(SETTINGS_STORAGE_KEY);
    if (!raw) return DEFAULT_USER_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AppUserSettings>;
    if (!parsed || typeof parsed !== 'object') return DEFAULT_USER_SETTINGS;
    return {
      ...DEFAULT_USER_SETTINGS,
      ...parsed,
      region: typeof parsed.region === 'string' && parsed.region.trim() ? parsed.region.trim() : 'AR',
      appMode: parsed.appMode === 'anime' ? 'anime' : 'manga',
    };
  } catch {
    return DEFAULT_USER_SETTINGS;
  }
}

export function getStoredTmdbKey(): string | null {
  const key = readStoredUserSettings().tmdbKey?.trim();
  return key ? key : null;
}

export function getStoredRegion(): string {
  return readStoredUserSettings().region || 'AR';
}

export function buildCloudSafeSettings(
  settings: AppUserSettings,
): Omit<AppUserSettings, 'annPassword' | 'anilistToken' | 'bakaUpdatesToken' | 'syncedToCloud'> {
  const {
    annPassword: _excludedPassword,
    anilistToken: _excludedAnilistToken,
    bakaUpdatesToken: _excludedBakaUpdatesToken,
    syncedToCloud: _excludedSyncFlag,
    ...safe
  } = settings;
  return safe;
}

