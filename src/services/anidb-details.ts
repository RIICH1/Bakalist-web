import { fetchAniDbEpisodes } from './anidb-episodes';

export interface AniDbDetailSummary {
  aid: string | null;
  recentEpisodes: Array<{ number: number; title: string; airdate: string }>;
}

/**
 * Fetches optional AniDB episode details via the existing backend proxy (`/api/anidb/episodes`).
 * Returns null gracefully when AniDB is not configured or has no match.
 */
export async function getAnidbDetails(params: {
  anilistId?: number | null;
  malId?: number | null;
  anidbId?: number | null;
}): Promise<AniDbDetailSummary | null> {
  const anidbId =
    params.anidbId && Number.isInteger(params.anidbId) && params.anidbId > 0
      ? params.anidbId
      : undefined;
  const anilistId =
    params.anilistId && Number.isInteger(params.anilistId) && params.anilistId > 0
      ? params.anilistId
      : undefined;
  const malId =
    params.malId && Number.isInteger(params.malId) && params.malId > 0
      ? params.malId
      : undefined;

  if (!anidbId && !anilistId && !malId) return null;

  try {
    const res = await fetchAniDbEpisodes({ anidbId, anilistId, malId });
    const resolvedAid = res.aid != null ? String(res.aid) : anidbId != null ? String(anidbId) : null;
    if (!res.episodes || res.episodes.length === 0) {
      return resolvedAid ? { aid: resolvedAid, recentEpisodes: [] } : null;
    }
    const sorted = [...res.episodes]
      .filter((ep) => ep.number > 0)
      .sort((a, b) => b.number - a.number)
      .slice(0, 8);
    return {
      aid: resolvedAid,
      recentEpisodes: sorted,
    };
  } catch {
    return null;
  }
}
