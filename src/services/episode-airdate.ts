import { findKitsuEpisodeByNumber, resolveKitsuAnimeId } from './ann-calendar';
import { getCached, setCache } from './data-cache';
import { findMalEpisodeByNumber } from './mal-episodes';

interface EpisodeAirLookupInput {
  idMal?: number;
  title: string;
  anidbId?: number;
}

interface AniDbEpisodeListResponse {
  configured: boolean;
  episodes: Array<{ number: number; title: string; airdate: string }>;
}

const MEMORY_TTL_MS = 30 * 60 * 1000;

async function findAniDbEpisodeByNumber(
  anidbId: number,
  epNum: number,
): Promise<string | null> {
  if (!Number.isInteger(anidbId) || anidbId <= 0) return null;
  try {
    const res = await fetch(`/api/anidb/episodes?id=${encodeURIComponent(String(anidbId))}`, {
      credentials: 'include',
    });
    if (!res.ok) return null;
    const data = (await res.json()) as AniDbEpisodeListResponse;
    if (!data.configured || !Array.isArray(data.episodes)) return null;
    const hit = data.episodes.find((ep) => ep.number === epNum);
    return hit?.airdate || null;
  } catch {
    return null;
  }
}

/**
 * Returns the YYYY-MM-DD air date for episode `epNum` of an anime,
 * reusing the Calendar's cached Kitsu -> Jikan v4 -> optional AniDB proxy cascade.
 */
export async function getEpisodeAirdate(
  anime: EpisodeAirLookupInput,
  epNum: number,
): Promise<string | null> {
  if (!Number.isInteger(epNum) || epNum < 1) return null;

  const memKey = `ep-airdate:v1:${anime.idMal || anime.title.toLowerCase().trim()}:${epNum}`;
  const cached = getCached<string>(memKey, MEMORY_TTL_MS);
  if (cached !== null) {
    return cached || null;
  }

  let airdate: string | null = null;

  // 1) Kitsu (reuses Calendar's cached ID mapping + episode cache)
  try {
    const kitsuId = await resolveKitsuAnimeId(anime.title, anime.idMal);
    if (kitsuId) {
      airdate = await findKitsuEpisodeByNumber(kitsuId, epNum);
    }
  } catch {
    // Fall through to Jikan
  }

  // 2) Jikan v4 / MAL (reuses Calendar's 30-day episode cache)
  if (!airdate && anime.idMal) {
    try {
      airdate = await findMalEpisodeByNumber(anime.idMal, epNum);
    } catch {
      // Fall through to optional AniDB proxy
    }
  }

  // 3) Optional AniDB backend proxy (only if anidbId is present and server configured)
  if (!airdate && anime.anidbId) {
    airdate = await findAniDbEpisodeByNumber(anime.anidbId, epNum);
  }

  // Cache result in memory (including empty string miss so we don't spam requests)
  setCache(memKey, airdate || '');
  return airdate;
}
