import { requestJson } from '../nativeHttp';
import { formatDateIntFromDate, stripHtml } from '../utils/text';
import { getAnimeDetailsBatch, getUpcomingAnime } from './ann-api';
import { fetchAniDbEpisodes } from './anidb-episodes';
import {
  buildAnimeEpisodeCacheKey,
  getCachedEpisodesForDate,
  setCachedEpisodes,
} from './episode-cache';
import { findMalEpisodesForDate } from './mal-episodes';
import { parallelMap } from './parallel';

export type CalendarSource = 'anilist' | 'ann' | 'kitsu' | 'jikan' | 'anidb';

export interface SeasonAnime {
  id: string;
  idMal?: number | null;
  title: string;
  type: string;
  premiered: string;
  released: string;
  episodes: number;
  day: string;
  imageUrl: string | null;
  country?: string;
  genres?: string[];
  rating?: number | null;
  synopsis?: string;
}

export interface CalendarEntry {
  key: string;
  animeId: string;
  idMal?: number | null;
  title: string;
  type: string;
  kind: 'premiere' | 'episode' | 'finale';
  label: string;
  episodeNumber?: number;
  episodeTitle?: string;
  airDateKey: string;
  airTime?: string;
  imageUrl: string | null;
  country?: string;
  genres?: string[];
  rating?: number | null;
  synopsis?: string;
  totalEpisodes?: number | null;
  source: CalendarSource;
  externalUrl?: string;
}

export interface PastCandidate {
  id: string;
  idMal?: number | null;
  title: string;
  type: string;
  episodes: number;
  startDateKey: string;
  endDateKey: string;
  imageUrl: string | null;
  country?: string;
  genres?: string[];
  rating?: number | null;
  synopsis?: string;
  popularity: number;
}

export interface GlobalWeekSchedule {
  weekKey: string;
  entries: CalendarEntry[];
  source: CalendarSource;
  fromCache: boolean;
  diagnostic: string;
  error?: string;
}

const WEEK_CACHE_PREFIX = 'bakalist-global-week-v4-';
const SEASON_CACHE_PREFIX = 'bakalist-season-v1-';
const CACHE_TTL_MS = 12 * 3600 * 1000;
const DAY_NAMES = ['Sun', 'Mon', 'Tue', 'Wed', 'Thu', 'Fri', 'Sat'] as const;
const DAY_INDEX: Record<string, number> = {
  Sun: 0,
  Mon: 1,
  Tue: 2,
  Wed: 3,
  Thu: 4,
  Fri: 5,
  Sat: 6,
};

export function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

export function getWeekStart(date: Date): Date {
  const d = new Date(date.getFullYear(), date.getMonth(), date.getDate());
  d.setDate(d.getDate() - d.getDay());
  return d;
}

function seasonCode(date: Date): string {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const start = m <= 3 ? '01' : m <= 6 ? '04' : m <= 9 ? '07' : '10';
  return `${y}-${start}`;
}

function mapAniListFormat(format?: string | null): string {
  switch ((format || '').toUpperCase()) {
    case 'TV':
      return 'TV';
    case 'TV_SHORT':
      return 'TV Short';
    case 'MOVIE':
      return 'Movie';
    case 'SPECIAL':
      return 'Special';
    case 'OVA':
      return 'OVA';
    case 'ONA':
      return 'ONA';
    case 'MUSIC':
      return 'Music';
    default:
      return 'TV';
  }
}

interface GraphQlErrorItem {
  message?: string;
}

interface AniListMediaNode {
  id: number;
  idMal?: number | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  format?: string | null;
  episodes?: number | null;
  popularity?: number | null;
  countryOfOrigin?: string | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  endDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  coverImage?: { large?: string | null; medium?: string | null } | null;
  genres?: string[] | null;
  averageScore?: number | null;
  description?: string | null;
}

interface AniListAiringResponse {
  data?: {
    Page?: {
      pageInfo?: { hasNextPage?: boolean };
      airingSchedules?: Array<{
        airingAt: number;
        episode: number;
        media?: AniListMediaNode | null;
      }>;
    };
  };
  errors?: GraphQlErrorItem[];
}

interface AniListPremieresResponse {
  data?: {
    Page?: {
      media?: AniListMediaNode[];
    };
  };
  errors?: GraphQlErrorItem[];
}

const ANILIST_AIRING_QUERY = `
query ($page: Int!, $perPage: Int!, $start: Int!, $end: Int!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      hasNextPage
    }
    airingSchedules(airingAt_greater: $start, airingAt_lesser: $end, sort: TIME) {
      airingAt
      episode
      media {
        id
        idMal
        title { romaji english native }
        type
        format
        episodes
        countryOfOrigin
        coverImage { large medium }
        genres
        averageScore
        description(asHtml: false)
      }
    }
  }
}
`;

const ANILIST_PREMIERES_QUERY = `
query ($page: Int!, $perPage: Int!, $startInt: FuzzyDateInt!, $endInt: FuzzyDateInt!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      hasNextPage
    }
    media(type: ANIME, format_in: [TV, TV_SHORT, ONA, OVA, MOVIE, SPECIAL, MUSIC], startDate_greater: $startInt, startDate_lesser: $endInt, sort: POPULARITY_DESC) {
      id
      idMal
      title { romaji english native }
      format
      episodes
      countryOfOrigin
      startDate { year month day }
      endDate { year month day }
      coverImage { large medium }
      genres
      averageScore
      description(asHtml: false)
    }
  }
}
`;

const ANILIST_FINALES_QUERY = `
query ($page: Int!, $perPage: Int!, $startInt: FuzzyDateInt!, $endInt: FuzzyDateInt!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      hasNextPage
    }
    media(type: ANIME, format_in: [TV, TV_SHORT, ONA], endDate_greater: $startInt, endDate_lesser: $endInt, sort: POPULARITY_DESC) {
      id
      idMal
      title { romaji english native }
      format
      episodes
      countryOfOrigin
      startDate { year month day }
      endDate { year month day }
      coverImage { large medium }
      genres
      averageScore
      description(asHtml: false)
    }
  }
}
`;

const ANILIST_PAST_ACTIVE_QUERY = `
query ($page: Int!, $perPage: Int!, $startLess: FuzzyDateInt!, $endGreater: FuzzyDateInt!) {
  Page(page: $page, perPage: $perPage) {
    media(
      type: ANIME
      format_in: [TV, TV_SHORT, ONA, OVA]
      startDate_lesser: $startLess
      endDate_greater: $endGreater
      sort: POPULARITY_DESC
    ) {
      id
      idMal
      title { romaji english native }
      format
      episodes
      popularity
      countryOfOrigin
      startDate { year month day }
      endDate { year month day }
      coverImage { large medium }
      genres
      averageScore
      description(asHtml: false)
    }
  }
}
`;

const ANILIST_PAST_ONGOING_QUERY = `
query ($perPage: Int!, $startLess: FuzzyDateInt!) {
  Page(page: 1, perPage: $perPage) {
    media(
      type: ANIME
      format_in: [TV, TV_SHORT, ONA]
      status: RELEASING
      startDate_lesser: $startLess
      sort: POPULARITY_DESC
    ) {
      id
      idMal
      title { romaji english native }
      format
      episodes
      popularity
      countryOfOrigin
      startDate { year month day }
      endDate { year month day }
      coverImage { large medium }
      genres
      averageScore
      description(asHtml: false)
    }
  }
}
`;

async function fetchAniListWeek(weekStart: Date): Promise<{ entries: CalendarEntry[]; diagnostic: string }> {
  const startDate = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate(), 0, 0, 0);
  const endDate = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + 7, 0, 0, 0);
  const startSec = Math.floor(startDate.getTime() / 1000);
  const endSec = Math.floor(endDate.getTime() / 1000) - 1;
  const code = seasonCode(weekStart);

  console.log('[AniList] Loading global week schedule:', {
    weekKey: toLocalDateKey(weekStart),
    seasonCode: code,
    startSec,
    endSec,
  });

  const entries: CalendarEntry[] = [];
  const seen = new Set<string>();
  const maxPages = 10;

  for (let page = 1; page <= maxPages; page++) {
    const res = await requestJson<AniListAiringResponse>('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: {
        query: ANILIST_AIRING_QUERY,
        variables: { page, perPage: 50, start: startSec, end: endSec },
      },
      timeoutMs: 12000,
    });

    if (res?.errors?.length) {
      console.error('[AniList] GraphQL errors on page', page, res.errors);
      throw new Error(res.errors.map((e) => e.message || 'GraphQL error').join(' · '));
    }

    const schedules = res?.data?.Page?.airingSchedules ?? [];
    console.log(`[AniList] Page ${page} received ${schedules.length} airingSchedules`);

    for (const s of schedules) {
      const media = s.media;
      if (!media?.id) continue;
      const dt = new Date(s.airingAt * 1000);
      const airDateKey = toLocalDateKey(dt);
      const dedupeKey = `${media.id}-${airDateKey}-${s.episode}`;
      if (seen.has(dedupeKey)) continue;
      seen.add(dedupeKey);

      const type = mapAniListFormat(media.format);
      const isOneOff = /movie|special|ova/i.test(type);
      const totalEps = media.episodes ?? null;
      const isFinale = !isOneOff && totalEps !== null && totalEps > 0 && s.episode === totalEps;
      const isPremiere = s.episode <= 1 || isOneOff;
      const kind: CalendarEntry['kind'] = isPremiere ? 'premiere' : isFinale ? 'finale' : 'episode';
      const label =
        kind === 'premiere'
          ? 'Estreno'
          : kind === 'finale'
            ? 'Final'
            : `Episodio ${s.episode}`;
      const title =
        media.title?.english?.trim() ||
        media.title?.romaji?.trim() ||
        media.title?.native?.trim() ||
        'Sin título';

      entries.push({
        key: `anilist-${dedupeKey}`,
        animeId: String(media.id),
        idMal: media.idMal ?? null,
        title,
        type,
        kind,
        label,
        episodeNumber: s.episode,
        airDateKey,
        airTime: dt.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' }),
        imageUrl: media.coverImage?.large || media.coverImage?.medium || null,
        country: media.countryOfOrigin || 'JP',
        genres: Array.isArray(media.genres) ? media.genres : [],
        rating:
          typeof media.averageScore === 'number'
            ? Math.round((media.averageScore / 10) * 100) / 100
            : null,
        synopsis: stripHtml(media.description),
        totalEpisodes: totalEps,
        source: 'anilist',
        externalUrl: `https://anilist.co/anime/${media.id}`,
      });
    }

    if (!res?.data?.Page?.pageInfo?.hasNextPage) break;
  }

  // Secondary isolated query for startDate premieres across ALL formats (TV, TV_SHORT, ONA, OVA, MOVIE, SPECIAL, MUSIC)
  let premieresAdded = 0;
  let finalesAdded = 0;
  const prevDay = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - 1);
  const startInt = formatDateIntFromDate(prevDay);
  const endInt = formatDateIntFromDate(endDate);

  try {
    for (let page = 1; page <= 4; page++) {
      const premRes = await requestJson<AniListPremieresResponse & {
        data?: { Page?: { pageInfo?: { hasNextPage?: boolean } } };
      }>('https://graphql.anilist.co', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: {
          query: ANILIST_PREMIERES_QUERY,
          variables: { page, perPage: 50, startInt, endInt },
        },
        timeoutMs: 12000,
      });
      if (premRes?.errors?.length) {
        console.warn('[AniList] Premieres query errors (non-fatal):', premRes.errors);
        break;
      }
      const premieres = premRes?.data?.Page?.media ?? [];
      for (const media of premieres) {
        if (!media?.id || !media.startDate?.year || !media.startDate?.month || !media.startDate?.day) {
          continue;
        }
        const y = media.startDate.year;
        const m = String(media.startDate.month).padStart(2, '0');
        const d = String(media.startDate.day).padStart(2, '0');
        const airDateKey = `${y}-${m}-${d}`;
        if (entries.some((e) => e.animeId === String(media.id) && e.airDateKey === airDateKey)) {
          continue;
        }
        const type = mapAniListFormat(media.format);
        const title =
          media.title?.english?.trim() ||
          media.title?.romaji?.trim() ||
          media.title?.native?.trim() ||
          'Sin título';
        entries.push({
          key: `anilist-prem-${media.id}-${airDateKey}`,
          animeId: String(media.id),
          idMal: media.idMal ?? null,
          title,
          type,
          kind: 'premiere',
          label: 'Estreno',
          episodeNumber: 0,
          airDateKey,
          imageUrl: media.coverImage?.large || media.coverImage?.medium || null,
          country: media.countryOfOrigin || 'JP',
          genres: Array.isArray(media.genres) ? media.genres : [],
          rating:
            typeof media.averageScore === 'number'
              ? Math.round((media.averageScore / 10) * 100) / 100
              : null,
          synopsis: stripHtml(media.description),
          totalEpisodes: media.episodes ?? null,
          source: 'anilist',
          externalUrl: `https://anilist.co/anime/${media.id}`,
        });
        premieresAdded += 1;
      }
      if (!premRes?.data?.Page?.pageInfo?.hasNextPage) break;
    }
    console.log(`[AniList] startDate premieres added: ${premieresAdded}`);
  } catch (err) {
    console.warn('[AniList] Premieres query failed (non-fatal):', err);
  }

  // Tertiary isolated query for endDate finales (TV, TV_SHORT, ONA)
  try {
    for (let page = 1; page <= 2; page++) {
      const finRes = await requestJson<AniListPremieresResponse & {
        data?: { Page?: { pageInfo?: { hasNextPage?: boolean } } };
      }>('https://graphql.anilist.co', {
        method: 'POST',
        headers: {
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body: {
          query: ANILIST_FINALES_QUERY,
          variables: { page, perPage: 50, startInt, endInt },
        },
        timeoutMs: 12000,
      });
      if (finRes?.errors?.length) {
        console.warn('[AniList] Finales query errors (non-fatal):', finRes.errors);
        break;
      }
      const finales = finRes?.data?.Page?.media ?? [];
      for (const media of finales) {
        if (!media?.id || !media.endDate?.year || !media.endDate?.month || !media.endDate?.day) {
          continue;
        }
        const y = media.endDate.year;
        const m = String(media.endDate.month).padStart(2, '0');
        const d = String(media.endDate.day).padStart(2, '0');
        const airDateKey = `${y}-${m}-${d}`;
        if (entries.some((e) => e.animeId === String(media.id) && e.airDateKey === airDateKey)) {
          continue;
        }
        const type = mapAniListFormat(media.format);
        const title =
          media.title?.english?.trim() ||
          media.title?.romaji?.trim() ||
          media.title?.native?.trim() ||
          'Sin título';
        entries.push({
          key: `anilist-fin-${media.id}-${airDateKey}`,
          animeId: String(media.id),
          idMal: media.idMal ?? null,
          title,
          type,
          kind: 'finale',
          label: 'Final',
          episodeNumber: media.episodes ?? undefined,
          airDateKey,
          imageUrl: media.coverImage?.large || media.coverImage?.medium || null,
          country: media.countryOfOrigin || 'JP',
          genres: Array.isArray(media.genres) ? media.genres : [],
          rating:
            typeof media.averageScore === 'number'
              ? Math.round((media.averageScore / 10) * 100) / 100
              : null,
          synopsis: stripHtml(media.description),
          totalEpisodes: media.episodes ?? null,
          source: 'anilist',
          externalUrl: `https://anilist.co/anime/${media.id}`,
        });
        finalesAdded += 1;
      }
      if (!finRes?.data?.Page?.pageInfo?.hasNextPage) break;
    }
    console.log(`[AniList] endDate finales added: ${finalesAdded}`);
  } catch (err) {
    console.warn('[AniList] Finales query failed (non-fatal):', err);
  }

  return {
    entries,
    diagnostic: `${entries.length} eventos en la semana (${premieresAdded} estrenos · ${finalesAdded} finales)`,
  };
}

function parseVintageDates(raw?: string): { premiered: string; released: string; day: string } {
  if (!raw) return { premiered: '', released: '', day: '' };
  const matches = raw.match(/\d{4}-\d{2}-\d{2}/g);
  if (!matches || matches.length === 0) return { premiered: '', released: '', day: '' };
  const premiered = matches[0];
  const released = matches.length > 1 ? matches[1] : '';
  const [y, m, d] = premiered.split('-').map(Number);
  const startDt = new Date(y, m - 1, d);
  const day = Number.isNaN(startDt.getTime()) ? '' : DAY_NAMES[startDt.getDay()];
  return { premiered, released, day };
}

async function loadSeason(date: Date, forceRefresh = false): Promise<SeasonAnime[]> {
  const code = seasonCode(date);
  const cacheKey = `${SEASON_CACHE_PREFIX}${code}`;

  if (!forceRefresh) {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw) as { data: SeasonAnime[]; ts: number };
          if (Array.isArray(parsed?.data) && Date.now() - parsed.ts < CACHE_TTL_MS) {
            console.log(`[ANN Fallback] Loaded ${parsed.data.length} cached entries for ${code}`);
            return parsed.data;
          }
        }
      }
    } catch {
      // Ignore malformed cache
    }
  }

  console.log(`[ANN Fallback] Loading reports.xml?id=155 for ${code}...`);
  const report = await getUpcomingAnime(forceRefresh);
  const ids = report.items.slice(0, 40).map((item) => item.id);
  const detailsMap = ids.length > 0 ? await getAnimeDetailsBatch(ids, 10) : {};

  const list: SeasonAnime[] = report.items.slice(0, 40).map((item) => {
    const det = detailsMap[item.id];
    const vintage = det?.releaseDate || det?.vintage || item.vintage;
    const { premiered, released, day } = parseVintageDates(vintage);
    return {
      id: item.id,
      title: det?.title || item.title,
      type: det?.type || item.type || 'TV',
      premiered,
      released,
      episodes: det?.episodes ?? 0,
      day,
      imageUrl: det?.posterUrl ?? det?.coverUrl ?? item.coverUrl ?? null,
      country: det?.country || item.country || 'JP',
      genres: det?.genres,
      rating: det?.rating ?? item.rating ?? null,
      synopsis: det?.synopsis,
    };
  });

  console.log(`[ANN Fallback] Parsed ${list.length} entries (${list.filter((x) => x.premiered).length} with exact dates)`);

  try {
    if (typeof localStorage !== 'undefined' && list.length > 0) {
      localStorage.setItem(cacheKey, JSON.stringify({ data: list, ts: Date.now() }));
    }
  } catch {
    // Ignore quota errors
  }
  return list;
}

function getReleasesForDate(season: SeasonAnime[], targetDate: Date): CalendarEntry[] {
  const target = toLocalDateKey(targetDate);
  const targetMid = new Date(targetDate.getFullYear(), targetDate.getMonth(), targetDate.getDate());
  const targetDow = targetMid.getDay();
  const out: CalendarEntry[] = [];

  for (const a of season) {
    if (!a.premiered) continue;
    const isOneOff = /movie|special|ova|oav|ona/i.test(a.type);

    if (a.premiered === target) {
      out.push({
        key: `ann-prem-${a.id}-${target}`,
        animeId: a.id,
        title: a.title,
        type: a.type,
        kind: 'premiere',
        label: 'Estreno',
        airDateKey: target,
        imageUrl: a.imageUrl,
        country: a.country,
        genres: a.genres,
        rating: a.rating,
        synopsis: a.synopsis,
        totalEpisodes: a.episodes || null,
        source: 'ann',
        externalUrl: `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${encodeURIComponent(a.id)}`,
      });
      continue;
    }

    if (isOneOff) continue;

    if (a.day) {
      const dow = DAY_INDEX[a.day];
      const [sy, sm, sd] = a.premiered.split('-').map(Number);
      const start = new Date(sy, sm - 1, sd);
      let end: Date | null = null;
      if (a.released) {
        const [ey, em, ed] = a.released.split('-').map(Number);
        end = new Date(ey, em - 1, ed);
      }

      if (dow === targetDow && start <= targetMid && (!end || end >= targetMid)) {
        const diffDays = Math.floor((targetMid.getTime() - start.getTime()) / 86400000);
        const epNum = Math.floor(diffDays / 7) + 1;
        if (epNum >= 1 && (a.episodes === 0 || epNum <= a.episodes)) {
          const isFinale = a.episodes > 0 && epNum === a.episodes;
          out.push({
            key: `ann-ep-${a.id}-${target}-${epNum}`,
            animeId: a.id,
            title: a.title,
            type: a.type,
            kind: isFinale ? 'finale' : 'episode',
            label: isFinale ? 'Final' : `Episodio ${epNum}`,
            episodeNumber: epNum,
            airDateKey: target,
            imageUrl: a.imageUrl,
            country: a.country,
            genres: a.genres,
            rating: a.rating,
            synopsis: a.synopsis,
            totalEpisodes: a.episodes || null,
            source: 'ann',
            externalUrl: `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${encodeURIComponent(a.id)}`,
          });
        }
      }
    }
  }
  return out;
}

export function clearGlobalWeekCache(date: Date): void {
  const weekStart = getWeekStart(date);
  const weekKey = toLocalDateKey(weekStart);
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${WEEK_CACHE_PREFIX}${weekKey}`);
      localStorage.removeItem(`${SEASON_CACHE_PREFIX}${seasonCode(date)}`);
    }
  } catch {
    // Ignore storage errors
  }
}

export async function loadGlobalWeekSchedule(
  anchorDate: Date,
  forceRefresh = false,
): Promise<GlobalWeekSchedule> {
  const weekStart = getWeekStart(anchorDate);
  const weekKey = toLocalDateKey(weekStart);
  const cacheKey = `${WEEK_CACHE_PREFIX}${weekKey}`;

  if (forceRefresh) {
    clearGlobalWeekCache(anchorDate);
  } else {
    try {
      if (typeof localStorage !== 'undefined') {
        const raw = localStorage.getItem(cacheKey);
        if (raw) {
          const parsed = JSON.parse(raw) as {
            ts: number;
            entries: CalendarEntry[];
            source: CalendarSource;
            diagnostic?: string;
          };
          if (Array.isArray(parsed?.entries) && Date.now() - parsed.ts < CACHE_TTL_MS) {
            console.log(`[Calendar] Loaded ${parsed.entries.length} cached entries for week ${weekKey} (${parsed.source})`);
            return {
              weekKey,
              entries: parsed.entries,
              source: parsed.source || 'anilist',
              fromCache: true,
              diagnostic:
                parsed.diagnostic ||
                `Caché (${parsed.source === 'anilist' ? 'AniList' : 'ANN'}): ${parsed.entries.length} eventos.`,
            };
          }
        }
      }
    } catch {
      // Ignore malformed cache
    }
  }

  let anilistError: string | null = null;
  try {
    const { entries, diagnostic } = await fetchAniListWeek(weekStart);
    if (entries.length > 0) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(
            cacheKey,
            JSON.stringify({ ts: Date.now(), entries, source: 'anilist' as const, diagnostic }),
          );
        }
      } catch {
        // Ignore quota errors
      }
      return { weekKey, entries, source: 'anilist', fromCache: false, diagnostic };
    }
    anilistError = `AniList respondió 0 eventos para la semana del ${weekKey}.`;
    console.warn('[AniList]', anilistError);
  } catch (err) {
    anilistError = err instanceof Error ? err.message : 'Error al consultar AniList';
    console.error('[AniList] Fetch failed:', err);
  }

  try {
    const season = await loadSeason(anchorDate, forceRefresh);
    const entries: CalendarEntry[] = [];
    for (let i = 0; i < 7; i++) {
      const d = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() + i);
      entries.push(...getReleasesForDate(season, d));
    }
    const diagnostic = `Respaldo ANN: ${entries.length} eventos (${anilistError ? `AniList: ${anilistError}` : 'sin datos AniList'}).`;
    return {
      weekKey,
      entries,
      source: 'ann',
      fromCache: false,
      diagnostic,
      error: anilistError ? `AniList no disponible (${anilistError}). Mostrando respaldo ANN.` : undefined,
    };
  } catch (err) {
    const annErr = err instanceof Error ? err.message : 'Error al consultar ANN';
    return {
      weekKey,
      entries: [],
      source: 'ann',
      fromCache: false,
      diagnostic: `Sin datos (AniList: ${anilistError || 'error'} · ANN: ${annErr})`,
      error: `No se pudo cargar el calendario (${anilistError || annErr}).`,
    };
  }
}

// ============================================================================
// Historical exact-episode lookup (Past dates < today)
// AniList airingSchedules does not retain old broadcasts (e.g. 2007 returns []),
// and ANN api.xml does not expose a per-episode airdate XML endpoint.
// Strategy: AniList active candidates (with idMal + cover + score) -> Kitsu API
// exact episode airdate lookup with 7-day caching and window-offset probing.
// ============================================================================

const KITSU_ID_CACHE_KEY = 'bakalist-kitsu-id-v1';
const KITSU_EPS_CACHE_KEY = 'bakalist-kitsu-eps-v1';
const PAST_DAY_CACHE_PREFIX = 'bakalist-past-day-v3-';
const PAST_CACHE_TTL_MS = 30 * 86400 * 1000;
const MAX_PAST_CANDIDATES = 40;
const KITSU_PAGE_LIMIT = 20;

interface CachedKitsuEp {
  n: number;
  d: string;
  t: string;
}

interface CachedKitsuAnimeEps {
  ts: number;
  count: number;
  complete?: boolean;
  eps: CachedKitsuEp[];
  ranges: Array<[string, string]>;
}

interface KitsuMappingsResponse {
  data?: Array<{
    relationships?: {
      item?: {
        data?: { id?: string } | null;
      };
    };
  }>;
}

interface KitsuAnimeSearchResponse {
  data?: Array<{
    id?: string;
    attributes?: {
      canonicalTitle?: string;
      slug?: string;
    };
  }>;
}

interface KitsuEpisodesResponse {
  meta?: { count?: number };
  data?: Array<{
    attributes?: {
      number?: number | null;
      airdate?: string | null;
      canonicalTitle?: string | null;
      titles?: {
        en_us?: string | null;
        en?: string | null;
        en_jp?: string | null;
      } | null;
    };
  }>;
}

function readJsonStorage<T>(key: string, fallback: T): T {
  try {
    if (typeof localStorage === 'undefined') return fallback;
    const raw = localStorage.getItem(key);
    if (!raw) return fallback;
    return JSON.parse(raw) as T;
  } catch {
    return fallback;
  }
}

function writeJsonStorage(key: string, value: unknown): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(key, JSON.stringify(value));
    }
  } catch {
    // Ignore quota errors
  }
}

function normalizeTitleForMatch(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function parseLocalYMD(ymd: string): Date | null {
  const m = /^(\d{4})-(\d{2})-(\d{2})$/.exec(ymd);
  if (!m) return null;
  const d = new Date(Number(m[1]), Number(m[2]) - 1, Number(m[3]));
  return Number.isNaN(d.getTime()) ? null : d;
}

function fuzzyDateToKey(fd?: { year?: number | null; month?: number | null; day?: number | null } | null): string {
  if (!fd?.year || !fd?.month || !fd?.day) return '';
  return `${fd.year}-${String(fd.month).padStart(2, '0')}-${String(fd.day).padStart(2, '0')}`;
}

export async function resolveKitsuAnimeId(
  title: string,
  idMal?: number | null,
): Promise<string | null> {
  const cache = readJsonStorage<Record<string, string>>(KITSU_ID_CACHE_KEY, {});
  const malKey = idMal && idMal > 0 ? `mal:${idMal}` : '';
  const titleKey = `title:${normalizeTitleForMatch(title)}`;

  if (malKey && cache[malKey] !== undefined) {
    return cache[malKey] || null;
  }
  if (!malKey && cache[titleKey] !== undefined) {
    return cache[titleKey] || null;
  }

  let resolved: string | null = null;

  if (idMal && idMal > 0) {
    try {
      const url = `https://kitsu.io/api/edge/mappings?filter[externalSite]=myanimelist/anime&filter[externalId]=${encodeURIComponent(String(idMal))}&include=item&fields[anime]=slug`;
      const res = await requestJson<KitsuMappingsResponse>(url, {
        method: 'GET',
        headers: { Accept: 'application/vnd.api+json' },
        timeoutMs: 9000,
      });
      const id = res?.data?.[0]?.relationships?.item?.data?.id;
      if (id) resolved = String(id);
    } catch {
      // Fall through to title lookup
    }
  }

  if (!resolved && title.trim()) {
    try {
      const url = `https://kitsu.io/api/edge/anime?filter[text]=${encodeURIComponent(title.trim())}&page[limit]=3&fields[anime]=canonicalTitle,slug`;
      const res = await requestJson<KitsuAnimeSearchResponse>(url, {
        method: 'GET',
        headers: { Accept: 'application/vnd.api+json' },
        timeoutMs: 9000,
      });
      const targetNorm = normalizeTitleForMatch(title);
      const candidates = res?.data ?? [];
      const exact = candidates.find((c) => {
        const cn = normalizeTitleForMatch(c.attributes?.canonicalTitle || '');
        return cn && (cn === targetNorm || cn.includes(targetNorm) || targetNorm.includes(cn));
      });
      const picked = exact || candidates[0];
      if (picked?.id) resolved = String(picked.id);
    } catch {
      // Omit gracefully
    }
  }

  if (malKey) cache[malKey] = resolved || '';
  if (titleKey !== 'title:') cache[titleKey] = resolved || '';
  writeJsonStorage(KITSU_ID_CACHE_KEY, cache);
  return resolved;
}

function mergeKitsuEps(existing: CachedKitsuEp[], incoming: CachedKitsuEp[]): CachedKitsuEp[] {
  const byNum = new Map<number, CachedKitsuEp>();
  for (const e of existing) byNum.set(e.n, e);
  for (const e of incoming) byNum.set(e.n, e);
  return Array.from(byNum.values()).sort((a, b) => a.n - b.n);
}

function parseKitsuPage(res: KitsuEpisodesResponse): {
  eps: CachedKitsuEp[];
  count: number;
  minDate: string;
  maxDate: string;
} {
  const count = Number(res?.meta?.count ?? 0) || 0;
  const eps: CachedKitsuEp[] = [];
  for (const item of res?.data ?? []) {
    const attrs = item.attributes;
    if (!attrs) continue;
    const d = (attrs.airdate || '').slice(0, 10);
    const n = Number(attrs.number ?? 0) || 0;
    if (!d || n <= 0) continue;
    const t = (
      attrs.titles?.en_us ||
      attrs.titles?.en ||
      attrs.canonicalTitle ||
      attrs.titles?.en_jp ||
      ''
    ).trim();
    eps.push({ n, d, t });
  }
  const dates = eps.map((e) => e.d).sort();
  return {
    eps,
    count,
    minDate: dates[0] || '',
    maxDate: dates[dates.length - 1] || '',
  };
}

async function fetchKitsuEpisodePage(kitsuId: string, offset: number): Promise<KitsuEpisodesResponse> {
  const url = `https://kitsu.io/api/edge/anime/${encodeURIComponent(kitsuId)}/episodes?page[limit]=${KITSU_PAGE_LIMIT}&page[offset]=${offset}&sort=number&fields[episodes]=number,airdate,canonicalTitle,titles`;
  return requestJson<KitsuEpisodesResponse>(url, {
    method: 'GET',
    headers: { Accept: 'application/vnd.api+json' },
    timeoutMs: 9000,
  });
}

function saveKitsuEpsCacheEntry(kitsuId: string, entry: CachedKitsuAnimeEps): void {
  const all = readJsonStorage<Record<string, CachedKitsuAnimeEps>>(KITSU_EPS_CACHE_KEY, {});
  const keys = Object.keys(all);
  if (keys.length > 120) {
    keys
      .sort((a, b) => (all[a]?.ts || 0) - (all[b]?.ts || 0))
      .slice(0, 40)
      .forEach((k) => delete all[k]);
  }
  all[kitsuId] = entry;
  writeJsonStorage(KITSU_EPS_CACHE_KEY, all);
}

async function findKitsuEpisodesForDate(
  kitsuId: string,
  targetYMD: string,
  startYMD: string,
  totalEpisodes: number,
): Promise<CachedKitsuEp[]> {
  const allCache = readJsonStorage<Record<string, CachedKitsuAnimeEps>>(KITSU_EPS_CACHE_KEY, {});
  const hit = allCache[kitsuId];
  const isFresh = hit && Date.now() - hit.ts < PAST_CACHE_TTL_MS;

  let entry: CachedKitsuAnimeEps = isFresh
    ? hit
    : { ts: Date.now(), count: 0, eps: [], ranges: [] };

  // Fast cache hit: whole series cached or date falls strictly inside a fetched range
  if (
    isFresh &&
    (entry.complete || entry.ranges.some(([minD, maxD]) => minD < targetYMD && maxD > targetYMD))
  ) {
    return entry.eps.filter((e) => e.d === targetYMD);
  }

  // Estimate starting offset from weeks elapsed since start date
  let offset = 0;
  const targetDt = parseLocalYMD(targetYMD);
  const startDt = parseLocalYMD(startYMD);
  if (targetDt && startDt && targetDt >= startDt) {
    const estWeeks = Math.floor((targetDt.getTime() - startDt.getTime()) / (7 * 86400 * 1000));
    offset = Math.max(0, estWeeks - 8);
  }
  if (totalEpisodes > 0) {
    offset = Math.min(offset, Math.max(0, totalEpisodes - KITSU_PAGE_LIMIT));
  }

  const visitedOffsets = new Set<number>();
  let totalCount = entry.count;
  let dirty = false;

  const probe = async (off: number) => {
    const safeOff = Math.max(0, totalCount > 0 ? Math.min(off, Math.max(0, totalCount - 1)) : off);
    if (visitedOffsets.has(safeOff)) return null;
    visitedOffsets.add(safeOff);
    const raw = await fetchKitsuEpisodePage(kitsuId, safeOff);
    const parsed = parseKitsuPage(raw);
    if (parsed.count > 0) totalCount = parsed.count;
    if (parsed.eps.length > 0) {
      entry.eps = mergeKitsuEps(entry.eps, parsed.eps);
      entry.count = totalCount;
      if (parsed.minDate && parsed.maxDate) {
        entry.ranges.push([parsed.minDate, parsed.maxDate]);
      }
      if (totalCount > 0 && totalCount <= KITSU_PAGE_LIMIT && safeOff === 0) {
        entry.complete = true;
      }
      dirty = true;
    }
    return { safeOff, ...parsed };
  };

  try {
    let cur = await probe(offset);
    for (let step = 0; step < 5 && cur; step++) {
      if (cur.eps.length === 0) break;

      // Handle double-header broadcasts straddling a page boundary
      if (cur.maxDate === targetYMD && totalCount > cur.safeOff + KITSU_PAGE_LIMIT) {
        await probe(cur.safeOff + KITSU_PAGE_LIMIT);
      }
      if (cur.minDate === targetYMD && cur.safeOff > 0) {
        await probe(Math.max(0, cur.safeOff - KITSU_PAGE_LIMIT));
      }

      if (cur.minDate <= targetYMD && cur.maxDate >= targetYMD) {
        break;
      }
      if (cur.maxDate < targetYMD) {
        if (totalCount > 0 && cur.safeOff + KITSU_PAGE_LIMIT >= totalCount) break;
        const nextOff = cur.safeOff + KITSU_PAGE_LIMIT;
        const prevMax = cur.maxDate;
        cur = await probe(nextOff);
        // Jump larger if very far away (e.g. recap breaks/hiatuses)
        if (cur && cur.minDate > targetYMD && prevMax < targetYMD) break;
      } else if (cur.minDate > targetYMD) {
        if (cur.safeOff === 0) break;
        const nextOff = Math.max(0, cur.safeOff - KITSU_PAGE_LIMIT);
        const prevMin = cur.minDate;
        cur = await probe(nextOff);
        if (cur && cur.maxDate < targetYMD && prevMin > targetYMD) break;
      }
    }
  } catch {
    // Keep any partial episodes already collected
  }

  if (dirty) {
    entry.ts = Date.now();
    saveKitsuEpsCacheEntry(kitsuId, entry);
  }

  return entry.eps.filter((e) => e.d === targetYMD);
}

const EP_NUMBER_CACHE_TTL_MS = 30 * 86400 * 1000;

/**
 * Resolves the YYYY-MM-DD air date for a specific episode number from Kitsu,
 * reusing the same localStorage cache populated by the Calendar.
 */
export async function findKitsuEpisodeByNumber(
  kitsuId: string,
  epNum: number,
): Promise<string | null> {
  if (!kitsuId || !Number.isInteger(epNum) || epNum < 1) return null;

  const allCache = readJsonStorage<Record<string, CachedKitsuAnimeEps>>(KITSU_EPS_CACHE_KEY, {});
  const hit = allCache[kitsuId];
  const isFresh = hit && Date.now() - hit.ts < EP_NUMBER_CACHE_TTL_MS;

  if (isFresh) {
    const cachedEp = hit.eps.find((e) => e.n === epNum);
    if (cachedEp?.d) return cachedEp.d;
    if (hit.complete) return null;
  }

  const offset = Math.floor((epNum - 1) / KITSU_PAGE_LIMIT) * KITSU_PAGE_LIMIT;
  try {
    const raw = await fetchKitsuEpisodePage(kitsuId, offset);
    const parsed = parseKitsuPage(raw);
    if (parsed.eps.length > 0) {
      const entry: CachedKitsuAnimeEps = isFresh
        ? { ...hit }
        : { ts: Date.now(), count: parsed.count, eps: [], ranges: [] };
      entry.eps = mergeKitsuEps(entry.eps, parsed.eps);
      if (parsed.count > 0) entry.count = parsed.count;
      if (parsed.minDate && parsed.maxDate) {
        entry.ranges.push([parsed.minDate, parsed.maxDate]);
      }
      if (parsed.count > 0 && parsed.count <= KITSU_PAGE_LIMIT && offset === 0) {
        entry.complete = true;
      }
      entry.ts = Date.now();
      saveKitsuEpsCacheEntry(kitsuId, entry);
      const found = entry.eps.find((e) => e.n === epNum);
      return found?.d || null;
    }
  } catch {
    // Graceful fallback to next cascade source
  }

  return null;
}

async function fetchPastCandidatesForDate(targetYMD: string): Promise<PastCandidate[]> {
  const targetDt = parseLocalYMD(targetYMD);
  if (!targetDt) return [];
  const startLess = formatDateIntFromDate(
    new Date(targetDt.getFullYear(), targetDt.getMonth(), targetDt.getDate() + 1),
  );
  const endGreater = formatDateIntFromDate(
    new Date(targetDt.getFullYear(), targetDt.getMonth(), targetDt.getDate() - 1),
  );

  const byId = new Map<string, PastCandidate>();

  const ingest = (nodes: AniListMediaNode[] = []) => {
    for (const media of nodes) {
      if (!media?.id) continue;
      const startDateKey = fuzzyDateToKey(media.startDate);
      if (!startDateKey || startDateKey > targetYMD) continue;
      const endDateKey = fuzzyDateToKey(media.endDate);
      if (endDateKey && endDateKey < targetYMD) continue;

      const totalEps = media.episodes ?? 0;
      // Single-episode movies/specials/OVAs are already emitted via startDate premieres
      if (totalEps === 1) continue;

      const id = String(media.id);
      if (byId.has(id)) continue;

      const title =
        media.title?.english?.trim() ||
        media.title?.romaji?.trim() ||
        media.title?.native?.trim() ||
        'Sin título';

      byId.set(id, {
        id,
        idMal: media.idMal ?? null,
        title,
        type: mapAniListFormat(media.format),
        episodes: totalEps,
        startDateKey,
        endDateKey,
        imageUrl: media.coverImage?.large || media.coverImage?.medium || null,
        country: media.countryOfOrigin || 'JP',
        genres: Array.isArray(media.genres) ? media.genres : [],
        rating:
          typeof media.averageScore === 'number'
            ? Math.round((media.averageScore / 10) * 100) / 100
            : null,
        synopsis: stripHtml(media.description),
        popularity: media.popularity ?? 0,
      });
    }
  };

  try {
    const activeRes = await requestJson<AniListPremieresResponse>('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: {
        query: ANILIST_PAST_ACTIVE_QUERY,
        variables: { page: 1, perPage: 45, startLess, endGreater },
      },
      timeoutMs: 12000,
    });
    if (!activeRes?.errors?.length) {
      ingest(activeRes?.data?.Page?.media ?? []);
    }
  } catch (err) {
    console.warn('[PastCalendar] AniList active candidates query failed:', err);
  }

  try {
    const ongoingRes = await requestJson<AniListPremieresResponse>('https://graphql.anilist.co', {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: {
        query: ANILIST_PAST_ONGOING_QUERY,
        variables: { perPage: 15, startLess },
      },
      timeoutMs: 12000,
    });
    if (!ongoingRes?.errors?.length) {
      ingest(ongoingRes?.data?.Page?.media ?? []);
    }
  } catch (err) {
    console.warn('[PastCalendar] AniList ongoing candidates query failed:', err);
  }

  return Array.from(byId.values())
    .sort((a, b) => b.popularity - a.popularity)
    .slice(0, MAX_PAST_CANDIDATES);
}

export function clearPastDayCache(date: Date): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(`${PAST_DAY_CACHE_PREFIX}${toLocalDateKey(date)}`);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface PastDayProgressPayload {
  entries: CalendarEntry[];
  stage: 'cache' | 'kitsu' | 'jikan' | 'anidb' | 'done';
  completed: number;
  total: number;
}

export interface LoadPastDayOptions {
  onProgress?: (payload: PastDayProgressPayload) => void;
}

function buildPastCalendarEntries(
  a: PastCandidate,
  targetYMD: string,
  matched: Array<{ n: number; t: string; source: 'kitsu' | 'jikan' | 'anidb' }>,
): CalendarEntry[] {
  return matched.map((ep) => {
    const isPremiere = ep.n === 1;
    const isFinale = a.episodes > 0 && ep.n === a.episodes;
    const kind: CalendarEntry['kind'] = isPremiere
      ? 'premiere'
      : isFinale
        ? 'finale'
        : 'episode';
    const label = isPremiere
      ? 'Estreno'
      : isFinale
        ? 'Final'
        : `Episodio ${ep.n}`;
    return {
      key: `${ep.source}-${a.id}-${targetYMD}-${ep.n}`,
      animeId: a.id,
      title: a.title,
      type: a.type,
      kind,
      label,
      episodeTitle: ep.t || undefined,
      airDateKey: targetYMD,
      imageUrl: a.imageUrl,
      country: a.country,
      genres: a.genres,
      rating: a.rating,
      synopsis: a.synopsis,
      totalEpisodes: a.episodes || null,
      source: ep.source,
      externalUrl: `https://anilist.co/anime/${a.id}`,
    };
  });
}

export async function loadPastDayEpisodes(
  targetDate: Date,
  forceRefresh = false,
  options?: LoadPastDayOptions,
): Promise<{ entries: CalendarEntry[]; fromCache: boolean; candidatesChecked: number }> {
  const targetYMD = toLocalDateKey(targetDate);
  const cacheKey = `${PAST_DAY_CACHE_PREFIX}${targetYMD}`;
  const onProgress = options?.onProgress;

  if (forceRefresh) {
    clearPastDayCache(targetDate);
  } else {
    const cached = readJsonStorage<{
      ts: number;
      entries: CalendarEntry[];
      candidatesChecked: number;
    } | null>(cacheKey, null);
    if (cached && Array.isArray(cached.entries) && Date.now() - cached.ts < PAST_CACHE_TTL_MS) {
      onProgress?.({
        entries: cached.entries,
        stage: 'done',
        completed: cached.candidatesChecked ?? 0,
        total: cached.candidatesChecked ?? 0,
      });
      return {
        entries: cached.entries,
        fromCache: true,
        candidatesChecked: cached.candidatesChecked ?? 0,
      };
    }
  }

  const candidates = await fetchPastCandidatesForDate(targetYMD);
  const total = candidates.length;
  const collected = new Map<string, CalendarEntry>();
  const stats = new Map<
    string,
    { kitsu: number; jikan: number; anidb: number; aid: number | null; src: string }
  >();

  const snapshot = () =>
    Array.from(collected.values()).sort((a, b) => a.title.localeCompare(b.title));

  const addMatches = (
    a: PastCandidate,
    matched: Array<{ n: number; t: string; source: 'kitsu' | 'jikan' | 'anidb' }>,
  ) => {
    for (const entry of buildPastCalendarEntries(a, targetYMD, matched)) {
      collected.set(entry.key, entry);
    }
  };

  // Pass 0: instant per-anime 30-day episode cache hits
  const needsKitsu: PastCandidate[] = [];
  let cachedHits = 0;

  for (const a of candidates) {
    const epKey = buildAnimeEpisodeCacheKey(a.id, a.idMal);
    if (!forceRefresh) {
      const hit = getCachedEpisodesForDate(epKey, targetYMD);
      if (hit) {
        cachedHits += 1;
        stats.set(a.id, {
          kitsu: hit.source === 'kitsu' ? hit.matches.length : 0,
          jikan: hit.source === 'jikan' ? hit.matches.length : 0,
          anidb: hit.source === 'anidb' ? hit.matches.length : 0,
          aid: null,
          src: hit.matches.length > 0 ? `${hit.source}-cache` : 'cache-miss',
        });
        if (hit.matches.length > 0) {
          addMatches(
            a,
            hit.matches.map((ep) => ({ n: ep.n, t: ep.t, source: hit.source })),
          );
        }
        continue;
      }
    }
    needsKitsu.push(a);
  }

  if (cachedHits > 0) {
    onProgress?.({
      entries: snapshot(),
      stage: 'cache',
      completed: cachedHits,
      total,
    });
  }

  // Stage 1: Kitsu (concurrency 3) — fast hits stream immediately
  const needsJikan: PastCandidate[] = [];
  const needsAniDbDirect: PastCandidate[] = [];
  let completed = cachedHits;

  await parallelMap(
    needsKitsu,
    async (a) => {
      const kitsuId = await resolveKitsuAnimeId(a.title, a.idMal);
      let eps: CachedKitsuEp[] = [];
      if (kitsuId) {
        eps = await findKitsuEpisodesForDate(kitsuId, targetYMD, a.startDateKey, a.episodes);
        if (eps.length > 0) {
          const allCache = readJsonStorage<Record<string, CachedKitsuAnimeEps>>(
            KITSU_EPS_CACHE_KEY,
            {},
          );
          const kEntry = allCache[kitsuId];
          if (kEntry && kEntry.eps.length > 0) {
            setCachedEpisodes(
              buildAnimeEpisodeCacheKey(a.id, a.idMal),
              kEntry.eps,
              'kitsu',
              Boolean(kEntry.complete),
            );
          }
        }
      }

      if (eps.length > 0) {
        completed += 1;
        stats.set(a.id, { kitsu: eps.length, jikan: 0, anidb: 0, aid: null, src: 'kitsu' });
        addMatches(
          a,
          eps.map((ep) => ({ n: ep.n, t: ep.t, source: 'kitsu' as const })),
        );
        onProgress?.({ entries: snapshot(), stage: 'kitsu', completed, total });
      } else if (a.idMal) {
        needsJikan.push(a);
      } else {
        needsAniDbDirect.push(a);
      }
    },
    3,
  );

  // Stage 2: Jikan v4 / MAL (concurrency 2) — only for candidates Kitsu missed
  const needsAniDb: PastCandidate[] = [...needsAniDbDirect];

  await parallelMap(
    needsJikan,
    async (a) => {
      const malEps = await findMalEpisodesForDate(a.idMal, targetYMD, a.startDateKey);
      if (malEps.length > 0) {
        completed += 1;
        stats.set(a.id, { kitsu: 0, jikan: malEps.length, anidb: 0, aid: null, src: 'jikan' });
        addMatches(
          a,
          malEps.map((ep) => ({ n: ep.number, t: ep.title, source: 'jikan' as const })),
        );
        onProgress?.({ entries: snapshot(), stage: 'jikan', completed, total });
      } else {
        needsAniDb.push(a);
      }
    },
    2,
  );

  // Stage 3: AniDB backend proxy (concurrency 1) — only for candidates both Kitsu & Jikan missed
  let anidbConfigured = true;
  await parallelMap(
    needsAniDb,
    async (a) => {
      if (!anidbConfigured) {
        completed += 1;
        return;
      }
      const an = await fetchAniDbEpisodes({
        anilistId: /^\d+$/.test(a.id) ? Number(a.id) : undefined,
        malId: a.idMal ?? undefined,
      });
      if (!an.configured) {
        anidbConfigured = false;
        completed += 1;
        stats.set(a.id, { kitsu: 0, jikan: 0, anidb: 0, aid: null, src: 'none' });
        return;
      }
      const matched = an.episodes.filter((ep) => ep.airdate === targetYMD);
      if (an.episodes.length > 0) {
        setCachedEpisodes(
          buildAnimeEpisodeCacheKey(a.id, a.idMal),
          an.episodes.map((ep) => ({ n: ep.number, t: ep.title, d: ep.airdate })),
          'anidb',
          true,
        );
      }
      completed += 1;
      stats.set(a.id, {
        kitsu: 0,
        jikan: 0,
        anidb: matched.length,
        aid: an.aid,
        src: matched.length > 0 ? 'anidb' : 'none',
      });
      if (matched.length > 0) {
        addMatches(
          a,
          matched.map((ep) => ({ n: ep.number, t: ep.title, source: 'anidb' as const })),
        );
      }
      onProgress?.({ entries: snapshot(), stage: 'anidb', completed, total });
    },
    1,
  );

  for (const a of candidates) {
    const s = stats.get(a.id);
    if (s) {
      console.log(
        '[cal-past]',
        a.title,
        `date=${targetYMD}`,
        `kitsu=${s.kitsu}`,
        `jikan=${s.jikan}`,
        `anidb=${s.anidb}`,
        `aid=${s.aid ?? 'none'}`,
        `src=${s.src}`,
      );
    }
  }

  const out = snapshot();
  if (candidates.length > 0) {
    writeJsonStorage(cacheKey, {
      ts: Date.now(),
      entries: out,
      candidatesChecked: candidates.length,
    });
  }

  onProgress?.({ entries: out, stage: 'done', completed: total, total });
  return {
    entries: out,
    fromCache: false,
    candidatesChecked: candidates.length,
  };
}


