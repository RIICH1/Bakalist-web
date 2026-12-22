import { requestJson } from '../nativeHttp';
import { buildAnimeEpisodeCacheKey, setCachedEpisodes } from './episode-cache';

const JIKAN_EPS_CACHE_KEY = 'bakalist-jikan-eps-v1';
const JIKAN_CACHE_TTL_MS = 30 * 86400 * 1000;
const MAX_JIKAN_PAGES = 4; // up to 400 episodes (covers Hamtaro's 296 eps)

export interface MalEpisode {
  number: number;
  title: string;
  airdate: string; // YYYY-MM-DD
}

interface JikanEpisodesResponse {
  pagination?: {
    has_next_page?: boolean;
    last_visible_page?: number;
  };
  data?: Array<{
    mal_id?: number;
    title?: string | null;
    aired?: string | null;
  }>;
}

interface CachedJikanEntry {
  ts: number;
  eps: MalEpisode[];
  complete?: boolean;
}

function readCache(): Record<string, CachedJikanEntry> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(JIKAN_EPS_CACHE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, CachedJikanEntry>) : {};
  } catch {
    return {};
  }
}

function writeCache(cache: Record<string, CachedJikanEntry>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const keys = Object.keys(cache);
    if (keys.length > 60) {
      keys
        .sort((a, b) => (cache[a]?.ts || 0) - (cache[b]?.ts || 0))
        .slice(0, 20)
        .forEach((k) => delete cache[k]);
    }
    localStorage.setItem(JIKAN_EPS_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore quota errors
  }
}

function parseJikanPage(res: JikanEpisodesResponse): MalEpisode[] {
  const out: MalEpisode[] = [];
  for (const item of res?.data ?? []) {
    const number = Number(item.mal_id ?? 0);
    const airdate = (item.aired || '').slice(0, 10);
    if (!number || !/^\d{4}-\d{2}-\d{2}$/.test(airdate)) continue;
    out.push({
      number,
      title: (item.title || '').trim(),
      airdate,
    });
  }
  return out;
}

/**
 * Fetches historical episode air dates from MyAnimeList via Jikan v4
 * (free open-source MAL parser, no API key required) as a secondary fallback
 * when Kitsu lacks air dates (e.g., Hamtaro and older long-running TV series).
 */
export async function findMalEpisodesForDate(
  idMal: number | null | undefined,
  targetYMD: string,
  startYMD?: string,
): Promise<MalEpisode[]> {
  if (!idMal || idMal <= 0) return [];
  const cacheKey = String(idMal);
  const cache = readCache();
  const hit = cache[cacheKey];

  if (hit && Date.now() - hit.ts < JIKAN_CACHE_TTL_MS && hit.eps.length > 0) {
    const cMin = hit.eps[0].airdate;
    const cMax = hit.eps[hit.eps.length - 1].airdate;
    if (hit.complete || (cMin <= targetYMD && cMax >= targetYMD)) {
      return hit.eps.filter((e) => e.airdate === targetYMD);
    }
  }

  // Estimate starting page (100 episodes per page)
  let page = 1;
  if (startYMD) {
    const s = new Date(`${startYMD}T00:00:00`).getTime();
    const t = new Date(`${targetYMD}T00:00:00`).getTime();
    if (!Number.isNaN(s) && !Number.isNaN(t) && t > s) {
      const estEp = Math.floor((t - s) / (7 * 86400 * 1000)) + 1;
      page = Math.max(1, Math.floor((estEp - 1) / 100) + 1);
    }
  }

  const initialPage = page;
  const visitedPages = new Set<number>();
  const collected: MalEpisode[] = hit?.eps ? [...hit.eps] : [];
  const seen = new Set<number>(collected.map((e) => e.number));
  let complete = Boolean(hit?.complete);

  try {
    for (let i = 0; i < MAX_JIKAN_PAGES; i++) {
      if (page < 1 || visitedPages.has(page)) break;
      visitedPages.add(page);

      const url = `https://api.jikan.moe/v4/anime/${encodeURIComponent(cacheKey)}/episodes?page=${page}`;
      const res = await requestJson<JikanEpisodesResponse>(url, {
        method: 'GET',
        headers: { Accept: 'application/json' },
        timeoutMs: 8000,
      });
      const parsed = parseJikanPage(res);
      for (const ep of parsed) {
        if (!seen.has(ep.number)) {
          seen.add(ep.number);
          collected.push(ep);
        }
      }

      const maxDate = parsed.reduce((m, e) => (e.airdate > m ? e.airdate : m), '');
      const minDate = parsed.reduce((m, e) => (!m || e.airdate < m ? e.airdate : m), '');

      if (minDate && maxDate && minDate <= targetYMD && maxDate >= targetYMD) {
        break;
      }
      if (minDate && minDate > targetYMD && page > 1) {
        page -= 1;
      } else if (maxDate && maxDate < targetYMD && res?.pagination?.has_next_page) {
        page += 1;
      } else {
        if (!res?.pagination?.has_next_page && initialPage === 1) {
          complete = true;
        }
        break;
      }

      // Small delay to stay polite with Jikan's 3 req/s rate limit
      await new Promise((r) => setTimeout(r, 400));
    }
  } catch {
    // Graceful fallback if Jikan is rate-limited or unreachable
  }

  if (collected.length > 0) {
    collected.sort((a, b) => a.number - b.number);
    cache[cacheKey] = { ts: Date.now(), eps: collected, complete };
    writeCache(cache);
    setCachedEpisodes(
      buildAnimeEpisodeCacheKey(0, idMal),
      collected.map((e) => ({ n: e.number, t: e.title, d: e.airdate })),
      'jikan',
      complete,
    );
  }

  return collected.filter((e) => e.airdate === targetYMD);
}

/**
 * Resolves the YYYY-MM-DD air date for a specific episode number from Jikan v4 (MAL),
 * reusing the exact same 30-day cache populated by the Calendar.
 */
export async function findMalEpisodeByNumber(
  idMal: number | null | undefined,
  epNum: number,
): Promise<string | null> {
  if (!idMal || idMal <= 0 || !Number.isInteger(epNum) || epNum < 1) return null;
  const cacheKey = String(idMal);
  const cache = readCache();
  const hit = cache[cacheKey];

  if (hit && Date.now() - hit.ts < JIKAN_CACHE_TTL_MS && hit.eps.length > 0) {
    const cachedEp = hit.eps.find((e) => e.number === epNum);
    if (cachedEp?.airdate) return cachedEp.airdate;
    if (hit.complete) return null;
  }

  const page = Math.max(1, Math.floor((epNum - 1) / 100) + 1);
  try {
    const url = `https://api.jikan.moe/v4/anime/${encodeURIComponent(cacheKey)}/episodes?page=${page}`;
    const res = await requestJson<JikanEpisodesResponse>(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 8000,
    });
    const parsed = parseJikanPage(res);
    if (parsed.length > 0) {
      const collected: MalEpisode[] = hit?.eps ? [...hit.eps] : [];
      const seen = new Set<number>(collected.map((e) => e.number));
      for (const ep of parsed) {
        if (!seen.has(ep.number)) {
          seen.add(ep.number);
          collected.push(ep);
        }
      }
      collected.sort((a, b) => a.number - b.number);
      const complete = Boolean(hit?.complete) || (page === 1 && !res?.pagination?.has_next_page);
      cache[cacheKey] = { ts: Date.now(), eps: collected, complete };
      writeCache(cache);
      setCachedEpisodes(
        buildAnimeEpisodeCacheKey(0, idMal),
        collected.map((e) => ({ n: e.number, t: e.title, d: e.airdate })),
        'jikan',
        complete,
      );
      const found = collected.find((e) => e.number === epNum);
      return found?.airdate || null;
    }
  } catch {
    // Graceful fallback if Jikan is rate-limited or unreachable
  }

  return null;
}

/**
 * Fetches the episode list (number, title, airdate) for a MAL series via Jikan v4,
 * reusing the 30-day cache populated by Calendar lookups.
 */
export async function fetchMalEpisodeList(
  idMal: number | null | undefined,
): Promise<MalEpisode[]> {
  if (!idMal || idMal <= 0) return [];
  const cacheKey = String(idMal);
  const cache = readCache();
  const hit = cache[cacheKey];
  if (hit && Date.now() - hit.ts < JIKAN_CACHE_TTL_MS && hit.eps.length > 0) {
    return hit.eps;
  }

  try {
    const url = `https://api.jikan.moe/v4/anime/${encodeURIComponent(cacheKey)}/episodes?page=1`;
    const res = await requestJson<JikanEpisodesResponse>(url, {
      method: 'GET',
      headers: { Accept: 'application/json' },
      timeoutMs: 8000,
    });
    const parsed = parseJikanPage(res);
    if (parsed.length > 0) {
      parsed.sort((a, b) => a.number - b.number);
      const complete = !res?.pagination?.has_next_page;
      cache[cacheKey] = { ts: Date.now(), eps: parsed, complete };
      writeCache(cache);
      setCachedEpisodes(
        buildAnimeEpisodeCacheKey(0, idMal),
        parsed.map((e) => ({ n: e.number, t: e.title, d: e.airdate })),
        'jikan',
        complete,
      );
      return parsed;
    }
  } catch {
    // Graceful fallback if Jikan is rate-limited or unreachable
  }

  return hit?.eps ?? [];
}
