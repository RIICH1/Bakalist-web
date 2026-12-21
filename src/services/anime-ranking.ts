import { requestJson } from '../nativeHttp';
import type { AnimeRecord } from '../types/anime';
import { stripHtml } from '../utils/text';
import { normalizeAnimeFormat } from './anime-resolver';
import { clearCache, getCached, RANKING_CACHE_TTL, setCache } from './data-cache';

export type RankingType = 'score' | 'popular' | 'trending' | 'favorites';

export const ANIME_RANKING_PER_PAGE = 25;

export interface AnimeRankingItem {
  rank: number;
  rec: AnimeRecord;
  popularity: number;
  favourites: number;
  trending: number;
  status: string | null;
  seasonYear: number | null;
}

export interface AnimeRankingPage {
  items: AnimeRankingItem[];
  page: number;
  hasNextPage: boolean;
  lastPage: number;
}

const ANILIST_URL = 'https://graphql.anilist.co';
const STORAGE_PREFIX = 'bakalist-anime-ranking-v1:';

const SORT_MAP: Record<RankingType, string> = {
  score: 'SCORE_DESC',
  popular: 'POPULARITY_DESC',
  trending: 'TRENDING_DESC',
  favorites: 'FAVOURITES_DESC',
};

const RANKING_QUERY = `
query ($page: Int, $perPage: Int, $sort: [MediaSort]) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      currentPage
      hasNextPage
      lastPage
    }
    media(type: ANIME, sort: $sort, isAdult: false) {
      id
      idMal
      title { romaji english native }
      format
      status
      episodes
      averageScore
      popularity
      favourites
      trending
      seasonYear
      coverImage { large medium }
      countryOfOrigin
      startDate { year month day }
      endDate { year month day }
      genres
      description(asHtml: false)
    }
  }
}
`;

interface AniListRankingMedia {
  id: number;
  idMal?: number | null;
  title?: { romaji?: string | null; english?: string | null; native?: string | null } | null;
  format?: string | null;
  status?: string | null;
  episodes?: number | null;
  averageScore?: number | null;
  popularity?: number | null;
  favourites?: number | null;
  trending?: number | null;
  seasonYear?: number | null;
  coverImage?: { large?: string | null; medium?: string | null } | null;
  countryOfOrigin?: string | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  endDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  genres?: string[] | null;
  description?: string | null;
}

interface AniListRankingResponse {
  data?: {
    Page?: {
      pageInfo?: {
        currentPage?: number;
        hasNextPage?: boolean;
        lastPage?: number;
      };
      media?: AniListRankingMedia[];
    };
  };
  errors?: Array<{ message?: string }>;
}

function formatFuzzyDate(
  d?: { year?: number | null; month?: number | null; day?: number | null } | null,
): string | undefined {
  if (!d?.year) return undefined;
  const y = String(d.year);
  if (!d.month) return `${y}-01-01`;
  const m = String(d.month).padStart(2, '0');
  const day = String(d.day ?? 1).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function getCacheKey(type: RankingType, page: number, perPage: number): string {
  return `anime-ranking:${type}:${page}:${perPage}`;
}

function readPersistentCache(key: string): AnimeRankingPage | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(`${STORAGE_PREFIX}${key}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { ts?: number; data?: AnimeRankingPage };
    if (!parsed?.ts || !parsed?.data) return null;
    if (Date.now() - parsed.ts >= RANKING_CACHE_TTL) {
      localStorage.removeItem(`${STORAGE_PREFIX}${key}`);
      return null;
    }
    return parsed.data;
  } catch {
    return null;
  }
}

function writePersistentCache(key: string, data: AnimeRankingPage): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(
      `${STORAGE_PREFIX}${key}`,
      JSON.stringify({ ts: Date.now(), data }),
    );
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedAnimeRanking(
  type: RankingType,
  page = 1,
  perPage = ANIME_RANKING_PER_PAGE,
): AnimeRankingPage | null {
  const key = getCacheKey(type, page, perPage);
  const mem = getCached<AnimeRankingPage>(key, RANKING_CACHE_TTL);
  if (mem) return mem;
  const stored = readPersistentCache(key);
  if (stored) {
    setCache(key, stored);
    return stored;
  }
  return null;
}

export function clearAnimeRankingCache(type?: RankingType): void {
  const prefix = type ? `anime-ranking:${type}:` : 'anime-ranking:';
  clearCache(prefix);
  try {
    if (typeof localStorage === 'undefined') return;
    const targetPrefix = `${STORAGE_PREFIX}${prefix}`;
    const keys: string[] = [];
    for (let i = 0; i < localStorage.length; i++) {
      const k = localStorage.key(i);
      if (k && k.startsWith(targetPrefix)) keys.push(k);
    }
    for (const k of keys) localStorage.removeItem(k);
  } catch {
    // Ignore storage errors
  }
}

export async function getAnimeRanking(
  type: RankingType,
  page = 1,
  perPage = ANIME_RANKING_PER_PAGE,
  opts?: { forceRefresh?: boolean },
): Promise<AnimeRankingPage> {
  const safePage = Math.max(1, Math.floor(page));
  const safePerPage = Math.min(50, Math.max(1, Math.floor(perPage)));
  const cacheKey = getCacheKey(type, safePage, safePerPage);

  if (!opts?.forceRefresh) {
    const cached = getCachedAnimeRanking(type, safePage, safePerPage);
    if (cached) return cached;
  }

  const res = await requestJson<AniListRankingResponse>(ANILIST_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: {
      query: RANKING_QUERY,
      variables: {
        page: safePage,
        perPage: safePerPage,
        sort: [SORT_MAP[type]],
      },
    },
    timeoutMs: 12000,
  });

  if (res?.errors?.length && !res?.data?.Page?.media) {
    throw new Error(res.errors[0]?.message || 'Error al consultar el ranking de AniList.');
  }

  const mediaList = res?.data?.Page?.media ?? [];
  const pageInfo = res?.data?.Page?.pageInfo;

  const items: AnimeRankingItem[] = mediaList.map((m, idx) => {
    const title =
      m.title?.english?.trim() ||
      m.title?.romaji?.trim() ||
      m.title?.native?.trim() ||
      `Anime #${m.id}`;
    const rec: AnimeRecord = {
      aniListId: m.id,
      malId: m.idMal ?? undefined,
      title,
      titleEnglish: m.title?.english?.trim() || undefined,
      type: normalizeAnimeFormat(m.format),
      country: (m.countryOfOrigin || 'JP').toUpperCase(),
      cover: m.coverImage?.large || m.coverImage?.medium || null,
      score: typeof m.averageScore === 'number' && m.averageScore > 0 ? m.averageScore / 10 : 0,
      synopsis: stripHtml(m.description) || undefined,
      genres: Array.isArray(m.genres) ? m.genres.filter(Boolean) : [],
      startDate: formatFuzzyDate(m.startDate),
      endDate: formatFuzzyDate(m.endDate),
      episodes: typeof m.episodes === 'number' && m.episodes > 0 ? m.episodes : undefined,
      externalUrl: `https://anilist.co/anime/${m.id}`,
    };

    return {
      rank: (safePage - 1) * safePerPage + idx + 1,
      rec,
      popularity: typeof m.popularity === 'number' ? m.popularity : 0,
      favourites: typeof m.favourites === 'number' ? m.favourites : 0,
      trending: typeof m.trending === 'number' ? m.trending : 0,
      status: m.status ?? null,
      seasonYear: typeof m.seasonYear === 'number' ? m.seasonYear : m.startDate?.year ?? null,
    };
  });

  const result: AnimeRankingPage = {
    items,
    page: pageInfo?.currentPage ?? safePage,
    hasNextPage: Boolean(pageInfo?.hasNextPage),
    lastPage: pageInfo?.lastPage ?? safePage,
  };

  setCache(cacheKey, result);
  writePersistentCache(cacheKey, result);
  return result;
}
