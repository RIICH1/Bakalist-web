import type { MangaOrigin } from '../types';
import { safeGetItem, safeSetItem } from '../utils/safeStorage';

export interface CachedMangaInfo {
  coverUrl: string | null;
  title: string;
  author?: string;
  genres?: string[];
  status?: string;
  type?: string;
  publisher?: string | null;
  rating?: number | null;
  origin?: MangaOrigin;
  cachedAt: number;
}

const STORAGE_KEY = 'bakalist_manga_info_cache_v1';
export const MANGA_INFO_CACHE_TTL_MS = 7 * 24 * 60 * 60 * 1000; // 7 días
const MAX_ENTRIES = 250;

const mangaInfoCache = new Map<string, CachedMangaInfo>();
let hydratedFromStorage = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

function normalizeId(mangaId: string | number | null | undefined): string | null {
  if (mangaId === null || mangaId === undefined) return null;
  const str = String(mangaId).trim();
  if (!str || str === '0' || str === 'NaN') return null;
  return str;
}

function isUsableCover(url: string | null | undefined): url is string {
  if (!url || typeof url !== 'string') return false;
  const trimmed = url.trim();
  if (!trimmed) return false;
  if (trimmed.startsWith('blob:') || (trimmed.startsWith('data:') && trimmed.length > 2048)) {
    return false;
  }
  return true;
}

function ensureHydrated(): void {
  if (hydratedFromStorage) return;
  hydratedFromStorage = true;
  try {
    const raw = safeGetItem(STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, CachedMangaInfo>;
    if (!parsed || typeof parsed !== 'object') return;
    const now = Date.now();
    for (const [id, entry] of Object.entries(parsed)) {
      if (!entry || typeof entry.cachedAt !== 'number') continue;
      if (now - entry.cachedAt > MANGA_INFO_CACHE_TTL_MS) continue;
      mangaInfoCache.set(id, {
        ...entry,
        coverUrl: isUsableCover(entry.coverUrl) ? entry.coverUrl : null,
      });
    }
  } catch {
    // Ignore malformed persisted cache
  }
}

function flushPersist(): void {
  try {
    const now = Date.now();
    const validEntries = Array.from(mangaInfoCache.entries())
      .filter(([, entry]) => entry && now - entry.cachedAt <= MANGA_INFO_CACHE_TTL_MS)
      .sort((a, b) => b[1].cachedAt - a[1].cachedAt)
      .slice(0, MAX_ENTRIES);

    const out: Record<string, CachedMangaInfo> = {};
    for (const [id, entry] of validEntries) {
      out[id] = {
        ...entry,
        coverUrl: isUsableCover(entry.coverUrl) ? entry.coverUrl : null,
      };
    }
    safeSetItem(STORAGE_KEY, JSON.stringify(out));
  } catch {
    // Ignore persistence failures
  }
}

function schedulePersist(): void {
  if (typeof window === 'undefined') return;
  if (persistTimer !== null) clearTimeout(persistTimer);
  persistTimer = setTimeout(() => {
    persistTimer = null;
    flushPersist();
  }, 250);
}

export function getCachedMangaInfo(mangaId: string | number | null | undefined): CachedMangaInfo | null {
  ensureHydrated();
  const key = normalizeId(mangaId);
  if (!key) return null;

  const entry = mangaInfoCache.get(key);
  if (!entry) return null;

  if (Date.now() - entry.cachedAt > MANGA_INFO_CACHE_TTL_MS) {
    mangaInfoCache.delete(key);
    schedulePersist();
    return null;
  }

  return entry;
}

export function setCachedMangaInfo(
  mangaId: string | number | null | undefined,
  info: {
    coverUrl?: string | null;
    title: string;
    author?: string | null;
    genres?: string[];
    status?: string | null;
    type?: string | null;
    publisher?: string | null;
    rating?: number | null;
    origin?: MangaOrigin;
  },
): void {
  ensureHydrated();
  const key = normalizeId(mangaId);
  if (!key) return;

  const prev = mangaInfoCache.get(key);
  const nextCover = isUsableCover(info.coverUrl)
    ? info.coverUrl
    : prev && isUsableCover(prev.coverUrl)
      ? prev.coverUrl
      : null;

  const cleanTitle = (info.title || prev?.title || '').trim();
  if (!cleanTitle) return;

  const nextEntry: CachedMangaInfo = {
    coverUrl: nextCover,
    title: cleanTitle,
    author: info.author ?? prev?.author ?? undefined,
    genres: info.genres && info.genres.length > 0 ? info.genres : prev?.genres,
    status: info.status ?? prev?.status ?? undefined,
    type: info.type ?? prev?.type ?? undefined,
    publisher: info.publisher ?? prev?.publisher ?? null,
    rating: info.rating ?? prev?.rating ?? null,
    origin: info.origin ?? prev?.origin,
    cachedAt: Date.now(),
  };

  if (mangaInfoCache.has(key)) {
    mangaInfoCache.delete(key);
  }
  while (mangaInfoCache.size >= MAX_ENTRIES) {
    const oldestKey = mangaInfoCache.keys().next().value;
    if (oldestKey === undefined) break;
    mangaInfoCache.delete(oldestKey);
  }
  mangaInfoCache.set(key, nextEntry);
  schedulePersist();
}

export function updateCachedMangaCover(
  mangaId: string | number | null | undefined,
  title: string | undefined,
  coverUrl: string | null | undefined,
): void {
  if (!isUsableCover(coverUrl)) return;
  const key = normalizeId(mangaId);
  if (!key) return;
  const existing = getCachedMangaInfo(key);
  setCachedMangaInfo(key, {
    coverUrl,
    title: existing?.title || title || `Serie #${key}`,
    author: existing?.author,
    genres: existing?.genres,
    status: existing?.status,
    type: existing?.type,
    publisher: existing?.publisher,
    rating: existing?.rating,
    origin: existing?.origin,
  });
}

export function clearMangaInfoCache(): void {
  mangaInfoCache.clear();
  hydratedFromStorage = true;
  if (persistTimer !== null) {
    clearTimeout(persistTimer);
    persistTimer = null;
  }
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(STORAGE_KEY);
    }
  } catch {
    // Ignore
  }
}
