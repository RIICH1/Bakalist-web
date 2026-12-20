import { resolveApiUrl } from '../api';

export interface AniDbEpisode {
  number: number;
  title: string;
  airdate: string; // YYYY-MM-DD
}

export interface AniDbLookupInput {
  anidbId?: number;
  anilistId?: number;
  malId?: number;
}

interface AniDbEpisodeApiResponse {
  configured: boolean;
  aid?: number | null;
  episodes: AniDbEpisode[];
}

interface CachedAniDbEntry {
  ts: number;
  aid: number | null;
  episodes: AniDbEpisode[];
}

const ANIDB_EPS_CACHE_KEY = 'bakalist-anidb-eps-v1';
const ANIDB_CACHE_TTL_MS = 30 * 86400 * 1000;
const NOT_CONFIGURED_COOLDOWN_MS = 5 * 60 * 1000;

let notConfiguredUntil = 0;

function readCache(): Record<string, CachedAniDbEntry> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(ANIDB_EPS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CachedAniDbEntry>) : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, CachedAniDbEntry>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Object.keys(cache);
    if (keys.length > 80) {
      keys
        .sort((a, b) => (cache[a]?.ts || 0) - (cache[b]?.ts || 0))
        .slice(0, 25)
        .forEach((k) => delete cache[k]);
    }
    localStorage.setItem(ANIDB_EPS_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore quota errors
  }
}

function makeCacheKey(input: AniDbLookupInput): string | null {
  if (input.anidbId && Number.isInteger(input.anidbId) && input.anidbId > 0) {
    return `aid:${input.anidbId}`;
  }
  if (input.anilistId && Number.isInteger(input.anilistId) && input.anilistId > 0) {
    return `al:${input.anilistId}`;
  }
  if (input.malId && Number.isInteger(input.malId) && input.malId > 0) {
    return `mal:${input.malId}`;
  }
  return null;
}

/**
 * Queries the backend AniDB proxy on demand (supports web and Capacitor APK via resolveApiUrl).
 * Uses a 30-day localStorage cache and short-circuits for 5 minutes if ANIDB_CLIENT is unset on the server.
 */
export async function fetchAniDbEpisodes(
  input: AniDbLookupInput,
): Promise<{ aid: number | null; episodes: AniDbEpisode[]; configured: boolean }> {
  const key = makeCacheKey(input);
  if (!key) {
    return { aid: null, episodes: [], configured: true };
  }

  const cache = readCache();
  const hit = cache[key];
  if (hit && Date.now() - hit.ts < ANIDB_CACHE_TTL_MS && hit.episodes.length > 0) {
    return { aid: hit.aid, episodes: hit.episodes, configured: true };
  }

  if (Date.now() < notConfiguredUntil) {
    return { aid: null, episodes: [], configured: false };
  }

  const params = new URLSearchParams();
  if (input.anidbId && input.anidbId > 0) params.set('id', String(input.anidbId));
  if (input.anilistId && input.anilistId > 0) params.set('anilistId', String(input.anilistId));
  if (input.malId && input.malId > 0) params.set('malId', String(input.malId));

  try {
    const res = await fetch(resolveApiUrl(`/api/anidb/episodes?${params.toString()}`), {
      credentials: 'include',
    });
    if (!res.ok) {
      return { aid: null, episodes: [], configured: true };
    }
    const data = (await res.json()) as AniDbEpisodeApiResponse;
    if (!data.configured) {
      notConfiguredUntil = Date.now() + NOT_CONFIGURED_COOLDOWN_MS;
      return { aid: null, episodes: [], configured: false };
    }
    const episodes = Array.isArray(data.episodes) ? data.episodes : [];
    const aid = typeof data.aid === 'number' && data.aid > 0 ? data.aid : null;
    if (episodes.length > 0) {
      cache[key] = { ts: Date.now(), aid, episodes };
      writeCache(cache);
    }
    return { aid, episodes, configured: true };
  } catch {
    return { aid: null, episodes: [], configured: true };
  }
}

export async function findAniDbEpisodesForDate(
  input: AniDbLookupInput,
  targetYMD: string,
): Promise<{ aid: number | null; episodes: AniDbEpisode[]; configured: boolean }> {
  const res = await fetchAniDbEpisodes(input);
  return {
    aid: res.aid,
    configured: res.configured,
    episodes: res.episodes.filter((ep) => ep.airdate === targetYMD),
  };
}

export async function findAniDbEpisodeByNumber(
  input: AniDbLookupInput,
  epNum: number,
): Promise<string | null> {
  if (!Number.isInteger(epNum) || epNum < 1) return null;
  const res = await fetchAniDbEpisodes(input);
  const hit = res.episodes.find((ep) => ep.number === epNum);
  return hit?.airdate || null;
}
