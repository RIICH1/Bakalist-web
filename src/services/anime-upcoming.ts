import { requestJson } from '../nativeHttp';
import type { AnimeRecord } from '../types/anime';
import { recordFromPartial } from './anime-resolver';
import { clearCache, getCached, setCache } from './data-cache';
import { getConfiguredRegion } from './tmdb-api';

const ANILIST_URL = 'https://graphql.anilist.co';
const UPCOMING_CACHE_PREFIX = 'anime-upcoming-v1:';
const MAX_PAGES_PER_SEASON = 4;
const PER_PAGE = 50;

export interface UpcomingItem {
  rec: AnimeRecord;
  kind: 'premiere';
  startDate: string; // YYYY-MM-DD, YYYY-MM, YYYY, or ''
}

export interface UpcomingSeason {
  season: 'WINTER' | 'SPRING' | 'SUMMER' | 'FALL';
  year: number;
  label: string; // "Invierno 2027", "Primavera 2027", etc.
  items: UpcomingItem[];
}

export interface UpcomingSeasonsResult {
  seasons: UpcomingSeason[];
  error?: string;
}

interface AniListDate {
  year?: number | null;
  month?: number | null;
  day?: number | null;
}

interface AniListUpcomingMedia {
  id: number;
  idMal?: number | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  format?: string | null;
  coverImage?: { large?: string | null; medium?: string | null } | null;
  averageScore?: number | null;
  description?: string | null;
  genres?: string[] | null;
  startDate?: AniListDate | null;
  episodes?: number | null;
  countryOfOrigin?: string | null;
}

interface AniListPageResponse {
  data?: {
    Page?: {
      pageInfo?: { hasNextPage?: boolean };
      media?: AniListUpcomingMedia[];
    };
  };
  errors?: Array<{ message?: string }>;
}

const SEASON_LABELS: Record<UpcomingSeason['season'], string> = {
  WINTER: 'Invierno',
  SPRING: 'Primavera',
  SUMMER: 'Verano',
  FALL: 'Otoño',
};

const UPCOMING_QUERY = `
query ($page: Int, $perPage: Int, $season: MediaSeason, $year: Int) {
  Page(page: $page, perPage: $perPage) {
    pageInfo { hasNextPage }
    media(
      season: $season
      seasonYear: $year
      type: ANIME
      sort: POPULARITY_DESC
      status: NOT_YET_RELEASED
    ) {
      id
      idMal
      title { romaji english native }
      format
      coverImage { large medium }
      averageScore
      description(asHtml: false)
      genres
      startDate { year month day }
      episodes
      countryOfOrigin
    }
  }
}
`;

export function getSeasonLabel(season: UpcomingSeason['season'], year: number): string {
  return `${SEASON_LABELS[season]} ${year}`;
}

export function getNextUpcomingSeasons(
  count = 4,
): Array<{ season: UpcomingSeason['season']; year: number }> {
  const now = new Date();
  const y = now.getFullYear();
  const m = now.getMonth() + 1;
  const seasons: UpcomingSeason['season'][] = ['WINTER', 'SPRING', 'SUMMER', 'FALL'];
  const currentIdx = m <= 3 ? 0 : m <= 6 ? 1 : m <= 9 ? 2 : 3;

  const out: Array<{ season: UpcomingSeason['season']; year: number }> = [];
  // Start from the next future season (e.g. from Fall 2026 -> Winter/Spring/Summer/Fall 2027)
  for (let i = 1; i <= count; i++) {
    const sIdx = (currentIdx + i) % 4;
    const yOff = Math.floor((currentIdx + i) / 4);
    out.push({ season: seasons[sIdx], year: y + yOff });
  }
  return out;
}

function formatAniListDate(d?: AniListDate | null): string {
  if (!d?.year) return '';
  if (d.month && d.day) {
    return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
  }
  if (d.month) {
    return `${d.year}-${String(d.month).padStart(2, '0')}`;
  }
  return String(d.year);
}

function stripHtml(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  const cleaned = raw
    .replace(/<br\s*\/?>/gi, '\n')
    .replace(/<[^>]+>/g, '')
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .trim();
  return cleaned || undefined;
}

export function clearUpcomingCache(): void {
  clearCache(UPCOMING_CACHE_PREFIX);
}

export function getCachedUpcomingSeasons(
  region = getConfiguredRegion(),
): UpcomingSeason[] | null {
  return getCached<UpcomingSeason[]>(`${UPCOMING_CACHE_PREFIX}${region}`);
}

export async function loadUpcomingSeasons(
  region = getConfiguredRegion(),
  forceRefresh = false,
): Promise<UpcomingSeasonsResult> {
  const cacheKey = `${UPCOMING_CACHE_PREFIX}${region}`;
  if (!forceRefresh) {
    const cached = getCached<UpcomingSeason[]>(cacheKey);
    if (cached) return { seasons: cached };
  }

  const nextSeasons = getNextUpcomingSeasons(4);
  const result: UpcomingSeason[] = [];
  let lastError: string | undefined;

  for (const { season, year } of nextSeasons) {
    const seenIds = new Set<number>();
    const items: UpcomingItem[] = [];
    let page = 1;
    let hasMore = true;

    while (hasMore && page <= MAX_PAGES_PER_SEASON) {
      try {
        const res = await requestJson<AniListPageResponse>(ANILIST_URL, {
          method: 'POST',
          headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
          body: {
            query: UPCOMING_QUERY,
            variables: { page, perPage: PER_PAGE, season, year },
          },
          timeoutMs: 12000,
        });

        const pageData = res?.data?.Page;
        const list = pageData?.media ?? [];
        for (const m of list) {
          if (!m?.id || seenIds.has(m.id)) continue;
          seenIds.add(m.id);

          const startDate = formatAniListDate(m.startDate);
          const title =
            m.title?.english?.trim() ||
            m.title?.romaji?.trim() ||
            m.title?.native?.trim() ||
            'Sin título';

          const rec = recordFromPartial({
            aniListId: m.id,
            malId: m.idMal ?? undefined,
            title,
            type: m.format || 'TV',
            country: (m.countryOfOrigin || 'JP').toUpperCase(),
            cover: m.coverImage?.large || m.coverImage?.medium || null,
            score: m.averageScore ?? null,
            synopsis: stripHtml(m.description),
            genres: Array.isArray(m.genres) ? m.genres : [],
            startDate: startDate || undefined,
            episodes: m.episodes ?? undefined,
            externalUrl: `https://anilist.co/anime/${m.id}`,
          });

          items.push({ rec, kind: 'premiere', startDate });
        }

        hasMore = Boolean(pageData?.pageInfo?.hasNextPage) && list.length > 0;
        page += 1;
      } catch (err) {
        lastError =
          err instanceof Error
            ? err.message
            : 'No se pudieron cargar algunos estrenos desde AniList.';
        break;
      }
    }

    items.sort((a, b) => {
      const toSortKey = (d: string) => {
        if (!d) return '9999-99-99';
        if (/^\d{4}-\d{2}-\d{2}$/.test(d)) return d;
        if (/^\d{4}-\d{2}$/.test(d)) return `${d}-99`;
        if (/^\d{4}$/.test(d)) return `${d}-99-99`;
        return d;
      };
      const cmp = toSortKey(a.startDate).localeCompare(toSortKey(b.startDate));
      if (cmp !== 0) return cmp;
      return a.rec.title.localeCompare(b.rec.title);
    });

    result.push({
      season,
      year,
      label: getSeasonLabel(season, year),
      items,
    });
  }

  if (result.some((s) => s.items.length > 0)) {
    setCache(cacheKey, result);
  }

  return { seasons: result, error: lastError };
}
