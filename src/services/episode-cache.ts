export type EpisodeCacheSource = 'kitsu' | 'jikan' | 'anidb';

export interface CachedEpisodeItem {
  n: number;
  t: string;
  d: string; // YYYY-MM-DD
}

export interface CachedAnimeEpisodes {
  ts: number;
  source: EpisodeCacheSource;
  eps: CachedEpisodeItem[];
  complete?: boolean;
  minDate?: string;
  maxDate?: string;
}

const EPISODE_CACHE_KEY = 'bakalist-episode-cache-v1';
const EPISODE_CACHE_TTL_MS = 30 * 86400 * 1000;
const MAX_CACHED_ANIME = 200;

let memoryStore: Record<string, CachedAnimeEpisodes> | null = null;

function loadStore(): Record<string, CachedAnimeEpisodes> {
  if (memoryStore) return memoryStore;
  try {
    if (typeof localStorage === 'undefined') {
      memoryStore = {};
      return memoryStore;
    }
    const raw = localStorage.getItem(EPISODE_CACHE_KEY);
    memoryStore = raw ? (JSON.parse(raw) as Record<string, CachedAnimeEpisodes>) : {};
  } catch {
    memoryStore = {};
  }
  return memoryStore;
}

function persistStore(store: Record<string, CachedAnimeEpisodes>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Object.keys(store);
    if (keys.length > MAX_CACHED_ANIME) {
      keys
        .sort((a, b) => (store[a]?.ts || 0) - (store[b]?.ts || 0))
        .slice(0, keys.length - MAX_CACHED_ANIME)
        .forEach((k) => delete store[k]);
    }
    localStorage.setItem(EPISODE_CACHE_KEY, JSON.stringify(store));
  } catch {
    // Ignore localStorage quota errors — in-memory cache remains active
  }
}

export function buildAnimeEpisodeCacheKey(
  aniListId: string | number,
  malId?: number | null,
): string {
  if (malId && Number.isInteger(malId) && malId > 0) {
    return `mal:${malId}`;
  }
  return `al:${aniListId}`;
}

export function getCachedEpisodes(key: string): CachedAnimeEpisodes | null {
  if (!key) return null;
  const store = loadStore();
  const hit = store[key];
  if (!hit || !Array.isArray(hit.eps)) return null;
  if (Date.now() - hit.ts >= EPISODE_CACHE_TTL_MS) {
    delete store[key];
    return null;
  }
  return hit;
}

/**
 * Returns matched episodes for `targetYMD` if the cached per-anime record
 * definitively covers that date (complete series or target inside [minDate, maxDate]).
 * Returns `null` when the cache does not cover `targetYMD` and a network lookup is needed.
 */
export function getCachedEpisodesForDate(
  key: string,
  targetYMD: string,
): { source: EpisodeCacheSource; matches: CachedEpisodeItem[] } | null {
  const hit = getCachedEpisodes(key);
  if (!hit) return null;
  const coversDate =
    Boolean(hit.complete) ||
    (Boolean(hit.minDate) &&
      Boolean(hit.maxDate) &&
      hit.minDate! <= targetYMD &&
      hit.maxDate! >= targetYMD);
  if (!coversDate) return null;
  return {
    source: hit.source,
    matches: hit.eps.filter((ep) => ep.d === targetYMD),
  };
}

export function setCachedEpisodes(
  key: string,
  eps: CachedEpisodeItem[],
  source: EpisodeCacheSource,
  complete = false,
): void {
  if (!key) return;
  const store = loadStore();
  const sorted = [...eps].sort((a, b) => a.n - b.n);
  const dates = sorted
    .map((e) => e.d)
    .filter((d) => /^\d{4}-\d{2}-\d{2}$/.test(d))
    .sort();
  store[key] = {
    ts: Date.now(),
    source,
    eps: sorted,
    complete,
    minDate: dates[0],
    maxDate: dates[dates.length - 1],
  };
  persistStore(store);
}
