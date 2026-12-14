import type {
  CatalogSourceItem,
  GlobalSourceSearchGroup,
  SourceMangaResult,
} from '../types';

export const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
export const MAX_SEARCH_CACHE_ENTRIES = 20;
const LEGACY_SEARCH_CACHE_KEYS = [
  'bakalist_search_cache_v1',
  'bakalist_bg_search_cache_v1',
] as const;

export interface SearchCacheEntry {
  cacheKey: string;
  mangaId: string;
  queryLower: string;
  scopedSourceIds: string[];
  alternativeTitles: string[];
  groupsById: Record<string, GlobalSourceSearchGroup>;
  totalResults: number;
  cachedAt: number;
}

function compactCoverUrl(rawUrl: string | null | undefined): string | null {
  if (!rawUrl || typeof rawUrl !== 'string') return null;
  // Avoid caching massive inline base64 blobs
  if (rawUrl.startsWith('data:') && rawUrl.length > 2048) return null;
  return rawUrl;
}

function compactMangaResult(r: SourceMangaResult): SourceMangaResult {
  return {
    id: r.id,
    title: r.title,
    url: r.url,
    coverUrl: compactCoverUrl(r.coverUrl),
    sourceId: r.sourceId,
    sourceName: r.sourceName,
    lang: r.lang,
    baseUrl: r.baseUrl,
  };
}

function compactGroup(group: GlobalSourceSearchGroup): GlobalSourceSearchGroup {
  return {
    sourceId: group.sourceId,
    sourceName: group.sourceName,
    lang: group.lang,
    baseUrl: group.baseUrl,
    iconUrl: compactCoverUrl(group.iconUrl),
    status: group.status,
    results: (group.results ?? []).slice(0, 24).map(compactMangaResult),
    matchedQuery: group.matchedQuery,
    requiresHeaders: group.requiresHeaders,
    error: group.error,
    durationMs: group.durationMs,
    runtime: group.runtime,
    nativeError: group.nativeError,
  };
}

function computeTotalResults(groupsById: Record<string, GlobalSourceSearchGroup>): number {
  let sum = 0;
  for (const group of Object.values(groupsById)) {
    sum += group.results.length;
  }
  return sum;
}

export function buildSearchCacheKey(
  mangaId: string,
  query: string,
  sourceIds?: string[],
): string {
  const cleanManga = mangaId.trim().toLowerCase();
  const cleanQuery = query.trim().toLowerCase();
  const sortedIds = sourceIds && sourceIds.length > 0 ? [...sourceIds].sort().join(',') : 'all';
  return `${cleanManga}::${cleanQuery}::${sortedIds}`;
}

function purgeLegacyLocalStorageSearchCaches(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    for (const key of LEGACY_SEARCH_CACHE_KEYS) {
      localStorage.removeItem(key);
    }
  } catch {
    // Ignore storage cleanup errors
  }
}

/**
 * Pure in-memory LRU cache (max 20 entries, 1h TTL) for multi-source search results.
 * Never persists search payloads to localStorage so storage quota is never exceeded.
 */
export class SearchCacheService {
  private cache = new Map<string, SearchCacheEntry>();
  private ttlMs: number;
  private maxEntries: number;

  constructor(ttlMs = SEARCH_CACHE_TTL_MS, maxEntries = MAX_SEARCH_CACHE_ENTRIES) {
    this.ttlMs = ttlMs;
    this.maxEntries = Math.max(1, maxEntries);
    purgeLegacyLocalStorageSearchCaches();
  }

  pruneExpired(now = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.cache.entries()) {
      if (now - entry.cachedAt > this.ttlMs) {
        this.cache.delete(key);
        removed += 1;
      }
    }
    return removed;
  }

  private touchLru(key: string, entry: SearchCacheEntry): void {
    this.cache.delete(key);
    this.cache.set(key, entry);
  }

  getCachedSearch(
    mangaId: string,
    query: string,
    targetSources?: CatalogSourceItem[],
    now = Date.now(),
  ): SearchCacheEntry | undefined {
    const cleanManga = mangaId.trim().toLowerCase();
    const cleanQuery = query.trim().toLowerCase();
    if (!cleanManga || !cleanQuery) return undefined;

    this.pruneExpired(now);

    const sourceIds = (targetSources ?? []).map((s) => s.id);
    if (sourceIds.length > 0) {
      const exactKey = buildSearchCacheKey(cleanManga, cleanQuery, sourceIds);
      const exact = this.cache.get(exactKey);
      if (exact && now - exact.cachedAt <= this.ttlMs) {
        this.touchLru(exactKey, exact);
        return exact;
      }
    }

    let bestMatch: SearchCacheEntry | undefined;
    for (const entry of this.cache.values()) {
      if (entry.mangaId !== cleanManga || entry.queryLower !== cleanQuery) continue;
      if (now - entry.cachedAt > this.ttlMs) continue;
      if (sourceIds.length > 0) {
        const coversAll = sourceIds.every((id) => Boolean(entry.groupsById[id]));
        if (!coversAll) continue;
      }
      if (!bestMatch || entry.cachedAt > bestMatch.cachedAt) {
        bestMatch = entry;
      }
    }
    if (bestMatch) {
      this.touchLru(bestMatch.cacheKey, bestMatch);
    }
    return bestMatch;
  }

  setCachedSearch(params: {
    mangaId: string;
    query: string;
    scopedSourceIds: string[];
    alternativeTitles?: string[];
    groupsById: Record<string, GlobalSourceSearchGroup>;
    cachedAt?: number;
  }): SearchCacheEntry {
    const now = params.cachedAt ?? Date.now();
    this.pruneExpired(now);

    const cacheKey = buildSearchCacheKey(params.mangaId, params.query, params.scopedSourceIds);
    const compactedGroups: Record<string, GlobalSourceSearchGroup> = {};
    for (const [sourceId, group] of Object.entries(params.groupsById)) {
      if (!group) continue;
      compactedGroups[sourceId] = compactGroup(group);
    }

    const entry: SearchCacheEntry = {
      cacheKey,
      mangaId: params.mangaId.trim().toLowerCase(),
      queryLower: params.query.trim().toLowerCase(),
      scopedSourceIds: [...params.scopedSourceIds],
      alternativeTitles: [...(params.alternativeTitles ?? [])].slice(0, 8),
      groupsById: compactedGroups,
      totalResults: computeTotalResults(compactedGroups),
      cachedAt: now,
    };

    // Re-insert so it becomes most-recently-used, then evict oldest beyond maxEntries
    this.cache.delete(cacheKey);
    this.cache.set(cacheKey, entry);
    while (this.cache.size > this.maxEntries) {
      const oldestKey = this.cache.keys().next().value;
      if (oldestKey === undefined) break;
      this.cache.delete(oldestKey);
    }
    return entry;
  }

  invalidateSearch(mangaId: string, query?: string): void {
    const cleanManga = mangaId.trim().toLowerCase();
    const cleanQuery = query?.trim().toLowerCase();
    for (const [key, entry] of this.cache.entries()) {
      if (entry.mangaId !== cleanManga) continue;
      if (cleanQuery && entry.queryLower !== cleanQuery) continue;
      this.cache.delete(key);
    }
  }

  clearAll(): void {
    this.cache.clear();
    purgeLegacyLocalStorageSearchCaches();
  }

  size(): number {
    return this.cache.size;
  }
}

export const searchCache = new SearchCacheService();
