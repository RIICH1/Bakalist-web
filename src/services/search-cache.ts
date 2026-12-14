import type { CatalogSourceItem, GlobalSourceSearchGroup } from '../types';

export const SEARCH_CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const SEARCH_CACHE_STORAGE_KEY = 'bakalist_search_cache_v1';
const MAX_SEARCH_CACHE_ENTRIES = 30;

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

export class SearchCacheService {
  private cache = new Map<string, SearchCacheEntry>();
  private ttlMs: number;

  constructor(ttlMs = SEARCH_CACHE_TTL_MS) {
    this.ttlMs = ttlMs;
    this.hydrateFromStorage();
  }

  private hydrateFromStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(SEARCH_CACHE_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as SearchCacheEntry[];
      if (!Array.isArray(parsed)) return;
      const now = Date.now();
      for (const entry of parsed) {
        if (!entry?.cacheKey || !entry.mangaId || !entry.queryLower) continue;
        if (now - (entry.cachedAt ?? 0) > this.ttlMs) continue;
        this.cache.set(entry.cacheKey, entry);
      }
    } catch {
      // Ignore malformed cache storage
    }
  }

  private persistToStorage(): void {
    try {
      if (typeof localStorage === 'undefined') return;
      const now = Date.now();
      const validEntries = Array.from(this.cache.values())
        .filter((entry) => now - entry.cachedAt <= this.ttlMs)
        .sort((a, b) => b.cachedAt - a.cachedAt)
        .slice(0, MAX_SEARCH_CACHE_ENTRIES);
      localStorage.setItem(SEARCH_CACHE_STORAGE_KEY, JSON.stringify(validEntries));
    } catch {
      // Ignore storage quota errors
    }
  }

  pruneExpired(now = Date.now()): number {
    let removed = 0;
    for (const [key, entry] of this.cache.entries()) {
      if (now - entry.cachedAt > this.ttlMs) {
        this.cache.delete(key);
        removed += 1;
      }
    }
    if (removed > 0) {
      this.persistToStorage();
    }
    return removed;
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
    const entry: SearchCacheEntry = {
      cacheKey,
      mangaId: params.mangaId.trim().toLowerCase(),
      queryLower: params.query.trim().toLowerCase(),
      scopedSourceIds: [...params.scopedSourceIds],
      alternativeTitles: [...(params.alternativeTitles ?? [])],
      groupsById: { ...params.groupsById },
      totalResults: computeTotalResults(params.groupsById),
      cachedAt: now,
    };
    this.cache.set(cacheKey, entry);
    this.persistToStorage();
    return entry;
  }

  invalidateSearch(mangaId: string, query?: string): void {
    const cleanManga = mangaId.trim().toLowerCase();
    const cleanQuery = query?.trim().toLowerCase();
    let changed = false;
    for (const [key, entry] of this.cache.entries()) {
      if (entry.mangaId !== cleanManga) continue;
      if (cleanQuery && entry.queryLower !== cleanQuery) continue;
      this.cache.delete(key);
      changed = true;
    }
    if (changed) {
      this.persistToStorage();
    }
  }

  clearAll(): void {
    this.cache.clear();
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem(SEARCH_CACHE_STORAGE_KEY);
      }
    } catch {
      // Ignore storage errors
    }
  }

  size(): number {
    return this.cache.size;
  }
}

export const searchCache = new SearchCacheService();
