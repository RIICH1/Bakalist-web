import { registerPlugin } from '@capacitor/core';
import { isNativeRuntime } from './nativeHttp';

export interface NativeDetectedExtension {
  packageName: string;
  appName: string;
  versionName: string;
  versionCode: number;
  icon: string | null;
  sourceLang: string;
  sourceName: string;
  isNsfw: boolean;
  isInstalled: boolean;
  apkPath?: string;
  sourceClassName?: string;
  sourceClassNames?: string[];
}

interface ExtensionDetectorPlugin {
  getInstalledExtensions(): Promise<{ extensions?: NativeDetectedExtension[] }>;
}

const ExtensionDetector = registerPlugin<ExtensionDetectorPlugin>('ExtensionDetector');

const NATIVE_SCAN_CACHE_KEY = 'bakalist_native_ext_scan_v2';
const NATIVE_SCAN_TTL_MS = 5 * 60 * 1000;

let memoryCache: { fetchedAt: number; items: NativeDetectedExtension[] } | null = null;
let inflightPromise: Promise<NativeDetectedExtension[]> | null = null;

function sanitizeDetectedItem(raw: unknown): NativeDetectedExtension | null {
  if (!raw || typeof raw !== 'object') return null;
  const obj = raw as Record<string, unknown>;
  const packageName = typeof obj.packageName === 'string' ? obj.packageName.trim() : '';
  if (!packageName) return null;

  const appName =
    typeof obj.appName === 'string' && obj.appName.trim() ? obj.appName.trim() : packageName;
  const versionName = typeof obj.versionName === 'string' ? obj.versionName.trim() : '';
  const versionCode = typeof obj.versionCode === 'number' && Number.isFinite(obj.versionCode) ? obj.versionCode : 0;
  const icon = typeof obj.icon === 'string' && obj.icon.startsWith('data:image/') ? obj.icon : null;
  const sourceLang =
    typeof obj.sourceLang === 'string' && obj.sourceLang.trim()
      ? obj.sourceLang.trim().toLowerCase()
      : 'all';
  const sourceName =
    typeof obj.sourceName === 'string' && obj.sourceName.trim()
      ? obj.sourceName.trim()
      : packageName.split('.').pop() || appName;
  const apkPath =
    typeof obj.apkPath === 'string' && obj.apkPath.trim() ? obj.apkPath.trim() : undefined;
  const sourceClassName =
    typeof obj.sourceClassName === 'string' && obj.sourceClassName.trim()
      ? obj.sourceClassName.trim()
      : undefined;
  const sourceClassNames = Array.isArray(obj.sourceClassNames)
    ? obj.sourceClassNames
        .filter((x): x is string => typeof x === 'string' && x.trim().length > 0)
        .map((x) => x.trim())
    : sourceClassName
      ? sourceClassName
          .split(';')
          .map((x) => x.trim())
          .filter(Boolean)
      : undefined;

  return {
    packageName,
    appName,
    versionName,
    versionCode,
    icon,
    sourceLang,
    sourceName,
    isNsfw: Boolean(obj.isNsfw),
    isInstalled: obj.isInstalled !== false,
    apkPath,
    sourceClassName,
    sourceClassNames,
  };
}

function readLocalScanCache(): NativeDetectedExtension[] | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(NATIVE_SCAN_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { fetchedAt?: number; items?: unknown[] };
    if (
      typeof parsed?.fetchedAt !== 'number' ||
      Date.now() - parsed.fetchedAt >= NATIVE_SCAN_TTL_MS ||
      !Array.isArray(parsed.items)
    ) {
      return null;
    }
    const items = parsed.items
      .map(sanitizeDetectedItem)
      .filter((x): x is NativeDetectedExtension => x !== null);
    // Invalidate legacy/partial cache entries missing apkPath
    if (items.some((item) => !item.apkPath)) {
      return null;
    }
    return items;
  } catch {
    return null;
  }
}

function writeLocalScanCache(items: NativeDetectedExtension[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    // Strip heavy base64 icons if needed so localStorage never overflows
    const lightweight = items.map((item) => ({
      ...item,
      icon: item.icon && item.icon.length <= 16_000 ? item.icon : null,
    }));
    localStorage.setItem(
      NATIVE_SCAN_CACHE_KEY,
      JSON.stringify({ fetchedAt: Date.now(), items: lightweight }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function cleanExtensionAppLabel(appName: string, fallbackSourceName: string): string {
  const cleaned = appName
    .replace(/^(?:Tachiyomi|Mihon|Keiyoushi|Aniyomi)\s*:\s*/i, '')
    .trim();
  if (cleaned) return cleaned;
  return fallbackSourceName
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());
}

export async function getNativeInstalledExtensions(
  forceRefresh = false,
): Promise<NativeDetectedExtension[]> {
  if (!isNativeRuntime()) return [];

  if (
    !forceRefresh &&
    memoryCache &&
    Date.now() - memoryCache.fetchedAt < NATIVE_SCAN_TTL_MS &&
    !memoryCache.items.some((item) => !item.apkPath)
  ) {
    return memoryCache.items;
  }

  if (!forceRefresh && !memoryCache) {
    const stored = readLocalScanCache();
    if (stored) {
      memoryCache = { fetchedAt: Date.now(), items: stored };
      return stored;
    }
  }

  if (inflightPromise && !forceRefresh) {
    return inflightPromise;
  }

  const run = async (): Promise<NativeDetectedExtension[]> => {
    try {
      const res = await ExtensionDetector.getInstalledExtensions();
      const rawList = Array.isArray(res?.extensions) ? res.extensions : [];
      const parsed = rawList
        .map(sanitizeDetectedItem)
        .filter((x): x is NativeDetectedExtension => x !== null);

      console.log(`[Native] ExtensionDetector found ${parsed.length} installed extension APKs`);
      memoryCache = { fetchedAt: Date.now(), items: parsed };
      writeLocalScanCache(parsed);
      return parsed;
    } catch (err) {
      console.warn('[Native] ExtensionDetector scan failed:', err);
      return memoryCache?.items ?? [];
    } finally {
      if (inflightPromise === currentPromise) {
        inflightPromise = null;
      }
    }
  };

  const currentPromise = run();
  inflightPromise = currentPromise;
  return currentPromise;
}

export function invalidateNativeExtensionCache(): void {
  memoryCache = null;
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(NATIVE_SCAN_CACHE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export function updateCachedNativeExtensionVersion(
  packageName: string,
  versionName: string,
  versionCode?: number,
): void {
  const pkgLower = packageName.trim().toLowerCase();
  if (!pkgLower) return;

  if (memoryCache) {
    memoryCache = {
      fetchedAt: memoryCache.fetchedAt,
      items: memoryCache.items.map((item) =>
        item.packageName.toLowerCase() === pkgLower
          ? {
              ...item,
              versionName: versionName || item.versionName,
              versionCode:
                typeof versionCode === 'number' && Number.isFinite(versionCode)
                  ? versionCode
                  : item.versionCode,
            }
          : item,
      ),
    };
  }

  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(NATIVE_SCAN_CACHE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as { fetchedAt?: number; items?: NativeDetectedExtension[] };
    if (!Array.isArray(parsed?.items)) return;
    const updated = parsed.items.map((item) =>
      item?.packageName?.toLowerCase() === pkgLower
        ? {
            ...item,
            versionName: versionName || item.versionName,
            versionCode:
              typeof versionCode === 'number' && Number.isFinite(versionCode)
                ? versionCode
                : item.versionCode,
          }
        : item,
    );
    localStorage.setItem(
      NATIVE_SCAN_CACHE_KEY,
      JSON.stringify({ fetchedAt: parsed.fetchedAt ?? Date.now(), items: updated }),
    );
  } catch {
    // Ignore storage errors
  }
}
