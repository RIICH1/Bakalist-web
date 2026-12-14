import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { isNativeRuntime } from './nativeHttp';
import type { AccountSettings, CatalogSourceItem, MyListItem, RpgState, UserProfile } from './types';
import { safeSetItem } from './utils/safeStorage';

const BACKUP_FILE_NAME = 'bakalist-backup.json';

const STORAGE_KEYS = {
  settings: 'bakalist_settings',
  installedSources: 'bakalist_installed_sources',
  cachedExtensions: 'bakalist_cached_extensions_v1',
  myList: 'bakalist_mylist',
  rpg: 'bakalist_rpg',
  user: 'bakalist_user',
} as const;

export interface AppBackupPayload {
  backupVersion: 1;
  appId: string;
  timestamp: number;
  username: string | null;
  preferences: Partial<AccountSettings> | null;
  sources: CatalogSourceItem[];
  cachedExtensions: CatalogSourceItem[];
  mangaList: MyListItem[];
  rpg: Partial<RpgState> | null;
}

export interface BackupRestoreSummary {
  sourcesCount: number;
  cachedExtensionsCount: number;
  mangaCount: number;
  restoredSettings: boolean;
  restoredRpg: boolean;
  timestamp: number;
}

function safeParseJson<T>(raw: string | null): T | null {
  if (!raw) return null;
  try {
    return JSON.parse(raw) as T;
  } catch {
    return null;
  }
}

function sanitizeSourceHeadersMap(
  rawMap: unknown,
): Record<string, { userAgent?: string; referer?: string }> | undefined {
  if (!rawMap || typeof rawMap !== 'object' || Array.isArray(rawMap)) return undefined;
  const cleaned: Record<string, { userAgent?: string; referer?: string }> = {};
  for (const [sourceId, hdrs] of Object.entries(rawMap as Record<string, unknown>)) {
    if (!hdrs || typeof hdrs !== 'object') continue;
    const h = hdrs as { userAgent?: unknown; referer?: unknown };
    const entry: { userAgent?: string; referer?: string } = {};
    if (typeof h.userAgent === 'string' && h.userAgent.trim()) entry.userAgent = h.userAgent;
    if (typeof h.referer === 'string' && h.referer.trim()) entry.referer = h.referer;
    if (entry.userAgent || entry.referer) {
      cleaned[sourceId] = entry;
    }
  }
  return Object.keys(cleaned).length > 0 ? cleaned : undefined;
}

function sanitizeSourcesForBackup(items: unknown): CatalogSourceItem[] {
  if (!Array.isArray(items)) return [];
  return items.filter(
    (item): item is CatalogSourceItem =>
      Boolean(item && typeof item === 'object' && typeof (item as CatalogSourceItem).id === 'string'),
  );
}

export function buildAppBackupPayload(): AppBackupPayload {
  const rawSettings = safeParseJson<Partial<AccountSettings>>(localStorage.getItem(STORAGE_KEYS.settings));
  const safeSettings = rawSettings
    ? {
        ...rawSettings,
        // Never persist client-side age flags or private cookies inside backup
        birthDate: '',
        isAdult: false,
        sourceHeaders: sanitizeSourceHeadersMap(rawSettings.sourceHeaders),
      }
    : null;

  const sources = sanitizeSourcesForBackup(
    safeParseJson<CatalogSourceItem[]>(localStorage.getItem(STORAGE_KEYS.installedSources)),
  );
  const cachedExtensions = sanitizeSourcesForBackup(
    safeParseJson<CatalogSourceItem[]>(localStorage.getItem(STORAGE_KEYS.cachedExtensions)),
  );
  const rawList = safeParseJson<MyListItem[]>(localStorage.getItem(STORAGE_KEYS.myList));
  const mangaList = Array.isArray(rawList) ? rawList : [];
  const rpg = safeParseJson<Partial<RpgState>>(localStorage.getItem(STORAGE_KEYS.rpg));
  const user = safeParseJson<Partial<UserProfile>>(localStorage.getItem(STORAGE_KEYS.user));

  return {
    backupVersion: 1,
    appId: 'com.riichi.bakalist.web',
    timestamp: Date.now(),
    username: typeof user?.username === 'string' ? user.username : null,
    preferences: safeSettings,
    sources,
    cachedExtensions,
    mangaList,
    rpg,
  };
}

export async function exportAppBackup(): Promise<{
  locationLabel: string;
  json: string;
  payload: AppBackupPayload;
}> {
  const payload = buildAppBackupPayload();
  const json = JSON.stringify(payload, null, 2);

  if (isNativeRuntime()) {
    const dirsToTry: Array<{ dir: Directory; label: string }> = [
      { dir: Directory.Documents, label: `Documentos/${BACKUP_FILE_NAME}` },
      { dir: Directory.Data, label: `Datos internos/${BACKUP_FILE_NAME}` },
    ];
    let savedLabel: string | null = null;
    for (const target of dirsToTry) {
      try {
        await Filesystem.writeFile({
          path: BACKUP_FILE_NAME,
          data: json,
          directory: target.dir,
          encoding: Encoding.UTF8,
          recursive: true,
        });
        if (!savedLabel) savedLabel = target.label;
      } catch {
        // Try next directory
      }
    }
    if (!savedLabel) {
      throw new Error('No se pudo guardar bakalist-backup.json en el dispositivo.');
    }
    return { locationLabel: savedLabel, json, payload };
  }

  triggerBackupJsonDownload(json, BACKUP_FILE_NAME);
  return { locationLabel: `Descarga (${BACKUP_FILE_NAME})`, json, payload };
}

export function triggerBackupJsonDownload(json: string, filename = BACKUP_FILE_NAME): void {
  if (typeof document === 'undefined') return;
  const blob = new Blob([json], { type: 'application/json' });
  const url = URL.createObjectURL(blob);
  const link = document.createElement('a');
  link.href = url;
  link.download = filename;
  link.rel = 'noopener noreferrer';
  document.body.appendChild(link);
  link.click();
  document.body.removeChild(link);
  setTimeout(() => URL.revokeObjectURL(url), 1000);
}

export async function readDeviceBackupIfPresent(): Promise<{
  rawJson: string;
  payload: AppBackupPayload;
  sourceLabel: string;
} | null> {
  if (!isNativeRuntime()) return null;
  for (const target of [
    { dir: Directory.Documents, label: `Documentos/${BACKUP_FILE_NAME}` },
    { dir: Directory.Data, label: `Datos internos/${BACKUP_FILE_NAME}` },
  ]) {
    try {
      const res = await Filesystem.readFile({
        path: BACKUP_FILE_NAME,
        directory: target.dir,
        encoding: Encoding.UTF8,
      });
      const rawJson = typeof res.data === 'string' ? res.data : '';
      if (!rawJson.trim()) continue;
      const parsed = JSON.parse(rawJson) as AppBackupPayload;
      if (parsed && parsed.backupVersion === 1) {
        return { rawJson, payload: parsed, sourceLabel: target.label };
      }
    } catch {
      // Not present in this directory
    }
  }
  return null;
}

export async function deleteDeviceBackup(): Promise<void> {
  if (!isNativeRuntime()) return;
  for (const dir of [Directory.Documents, Directory.Data]) {
    await Filesystem.deleteFile({ path: BACKUP_FILE_NAME, directory: dir }).catch(() => undefined);
  }
}

export function restoreAppBackupFromJson(rawJson: string): BackupRestoreSummary {
  let parsed: unknown;
  try {
    parsed = JSON.parse(rawJson);
  } catch {
    throw new Error('El archivo de copia de seguridad no es JSON válido.');
  }

  if (!parsed || typeof parsed !== 'object') {
    throw new Error('Formato de copia de seguridad inválido.');
  }
  const obj = parsed as Partial<AppBackupPayload>;
  if (obj.backupVersion !== 1) {
    throw new Error('Versión de copia de seguridad no compatible.');
  }

  let restoredSettings = false;
  if (obj.preferences && typeof obj.preferences === 'object') {
    const existing = safeParseJson<Record<string, unknown>>(localStorage.getItem(STORAGE_KEYS.settings)) ?? {};
    const merged = {
      ...existing,
      ...obj.preferences,
      // Keep strict fail-closed age rules on restore
      birthDate: '',
      isAdult: false,
      sourceHeaders: sanitizeSourceHeadersMap(obj.preferences.sourceHeaders),
    };
    safeSetItem(STORAGE_KEYS.settings, JSON.stringify(merged));
    restoredSettings = true;
  }

  const sources = sanitizeSourcesForBackup(obj.sources);
  if (sources.length > 0) {
    safeSetItem(STORAGE_KEYS.installedSources, JSON.stringify(sources));
  }

  const cachedExtensions = sanitizeSourcesForBackup(obj.cachedExtensions);
  if (cachedExtensions.length > 0) {
    safeSetItem(STORAGE_KEYS.cachedExtensions, JSON.stringify(cachedExtensions));
  }

  const mangaList = Array.isArray(obj.mangaList) ? obj.mangaList : [];
  if (mangaList.length > 0) {
    safeSetItem(STORAGE_KEYS.myList, JSON.stringify(mangaList));
  }

  let restoredRpg = false;
  if (obj.rpg && typeof obj.rpg === 'object') {
    safeSetItem(STORAGE_KEYS.rpg, JSON.stringify(obj.rpg));
    restoredRpg = true;
  }

  return {
    sourcesCount: sources.length,
    cachedExtensionsCount: cachedExtensions.length,
    mangaCount: mangaList.length,
    restoredSettings,
    restoredRpg,
    timestamp: typeof obj.timestamp === 'number' ? obj.timestamp : Date.now(),
  };
}
