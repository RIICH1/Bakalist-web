import { isNativeRuntime, requestJson } from '../nativeHttp';

interface CacheEntry {
  url: string | null;
  expiresAt: number;
}

interface MangaDexMangaSearchResponse {
  data?: Array<{
    id?: string;
    relationships?: Array<{
      type?: string;
      attributes?: {
        fileName?: string;
      };
    }>;
  }>;
}

const HIT_TTL_MS = 60 * 60 * 1000;
const MISS_TTL_MS = 15 * 60 * 1000;
const MAX_CACHE_ENTRIES = 300;
const MAX_CONCURRENT_REQUESTS = 3;
const RATE_LIMIT_COOLDOWN_MS = 6000;

const coverCache = new Map<string, CacheEntry>();
const inflightLookups = new Map<string, Promise<string | null>>();

let activeRequests = 0;
let cooldownUntil = 0;
const waitQueue: Array<() => void> = [];

function normalizeTitleKey(title: string): string {
  return title
    .replace(/\[add\]/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

function cacheKey(cleanTitle: string): string {
  return cleanTitle.toLowerCase();
}

function readCached(key: string): { hit: boolean; value: string | null } {
  const entry = coverCache.get(key);
  if (!entry) return { hit: false, value: null };
  if (Date.now() > entry.expiresAt) {
    coverCache.delete(key);
    return { hit: false, value: null };
  }
  // Touch LRU order
  coverCache.delete(key);
  coverCache.set(key, entry);
  return { hit: true, value: entry.url };
}

function writeCached(key: string, url: string | null): void {
  if (coverCache.has(key)) {
    coverCache.delete(key);
  }
  while (coverCache.size >= MAX_CACHE_ENTRIES) {
    const oldestKey = coverCache.keys().next().value;
    if (oldestKey === undefined) break;
    coverCache.delete(oldestKey);
  }
  coverCache.set(key, {
    url,
    expiresAt: Date.now() + (url ? HIT_TTL_MS : MISS_TTL_MS),
  });
}

function acquireSlot(): Promise<void> {
  if (activeRequests < MAX_CONCURRENT_REQUESTS) {
    activeRequests += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    waitQueue.push(() => {
      activeRequests += 1;
      resolve();
    });
  });
}

function releaseSlot(): void {
  activeRequests = Math.max(0, activeRequests - 1);
  const next = waitQueue.shift();
  if (next) next();
}

export function buildMangaDexTitleCoverUrl(
  mangaId: string,
  fileName: string,
  size: '256' | '512' | 'raw' = '256',
): string {
  const base = `https://uploads.mangadex.org/covers/${encodeURIComponent(mangaId)}/${encodeURIComponent(fileName)}`;
  if (size === 'raw') return base;
  return `${base}.${size}.jpg`;
}

export async function getCoverFromMangaDex(title: string): Promise<string | null> {
  const cleanTitle = normalizeTitleKey(title || '');
  if (!cleanTitle || cleanTitle.length < 2 || cleanTitle.toLowerCase() === 'sin título') {
    return null;
  }

  const key = cacheKey(cleanTitle);
  const cached = readCached(key);
  if (cached.hit) return cached.value;

  const existing = inflightLookups.get(key);
  if (existing) return existing;

  const task = (async (): Promise<string | null> => {
    if (Date.now() < cooldownUntil) {
      return null;
    }

    await acquireSlot();
    try {
      if (Date.now() < cooldownUntil) {
        return null;
      }

      const endpoint =
        `https://api.mangadex.org/manga?title=${encodeURIComponent(cleanTitle)}` +
        `&includes[]=cover_art&limit=1`;

      const headers: Record<string, string> = isNativeRuntime()
        ? {
            Accept: 'application/json',
            'User-Agent': 'BakaList/1.0 (+https://github.com/RIICH1/Bakalist-web)',
          }
        : {
            Accept: 'application/json',
          };

      const data = await requestJson<MangaDexMangaSearchResponse>(endpoint, {
        headers,
        timeoutMs: 8000,
      });

      const manga = data?.data?.[0];
      if (!manga?.id) {
        writeCached(key, null);
        return null;
      }

      const coverRel = manga.relationships?.find((r) => r.type === 'cover_art');
      const fileName = coverRel?.attributes?.fileName?.trim();
      if (!fileName) {
        writeCached(key, null);
        return null;
      }

      const coverUrl = buildMangaDexTitleCoverUrl(manga.id, fileName, '256');
      writeCached(key, coverUrl);
      return coverUrl;
    } catch (err) {
      const status = (err as { status?: number } | null)?.status;
      if (status === 429) {
        cooldownUntil = Date.now() + RATE_LIMIT_COOLDOWN_MS;
      }
      // Cache null briefly on 404/no-result; skip long miss caching on transient 429
      if (status !== 429) {
        writeCached(key, null);
      }
      return null;
    } finally {
      releaseSlot();
      inflightLookups.delete(key);
    }
  })();

  inflightLookups.set(key, task);
  return task;
}

export function clearCoverFallbackCache(): void {
  coverCache.clear();
  inflightLookups.clear();
  cooldownUntil = 0;
}
