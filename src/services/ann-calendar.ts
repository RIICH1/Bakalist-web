import { requestJson } from '../nativeHttp';
import { getAnimeDetailsBatch, getUpcomingAnime } from './ann-api';

export type CalendarSource = 'anilist' | 'ann';

export interface SeasonAnime {
  id: string;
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
  title: string;
  type: string;
  kind: 'premiere' | 'episode' | 'finale';
  label: string;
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

export interface GlobalWeekSchedule {
  weekKey: string;
  entries: CalendarEntry[];
  source: CalendarSource;
  fromCache: boolean;
  diagnostic: string;
  error?: string;
}

const WEEK_CACHE_PREFIX = 'bakalist-global-week-v3-';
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

export function seasonCode(date: Date): string {
  const y = date.getFullYear();
  const m = date.getMonth() + 1;
  const start = m <= 3 ? '01' : m <= 6 ? '04' : m <= 9 ? '07' : '10';
  return `${y}-${start}`;
}

function formatDateInt(date: Date): number {
  return date.getFullYear() * 10000 + (date.getMonth() + 1) * 100 + date.getDate();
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
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  format?: string | null;
  episodes?: number | null;
  countryOfOrigin?: string | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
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
    media(type: ANIME, format_in: [TV, TV_SHORT, ONA, OVA, MOVIE, SPECIAL], startDate_greater: $startInt, startDate_lesser: $endInt, sort: POPULARITY_DESC) {
      id
      title { romaji english native }
      format
      episodes
      countryOfOrigin
      startDate { year month day }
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
        title,
        type,
        kind,
        label,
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

  // Secondary isolated query for startDate releases across ALL formats
  // (ensures historical weeks like 2003 and Movie/OVA/Special premieres without airingSchedules appear)
  let premieresAdded = 0;
  try {
    const prevDay = new Date(weekStart.getFullYear(), weekStart.getMonth(), weekStart.getDate() - 1);
    const startInt = formatDateInt(prevDay);
    const endInt = formatDateInt(endDate);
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
          title,
          type,
          kind: 'premiere',
          label: 'Estreno',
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
    console.log(`[AniList] startDate releases added: ${premieresAdded}`);
  } catch (err) {
    console.warn('[AniList] Premieres query failed (non-fatal):', err);
  }

  return {
    entries,
    diagnostic: `AniList cargó ${entries.length} eventos para la semana (${premieresAdded} estrenos por fecha).`,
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

export async function loadSeason(date: Date, forceRefresh = false): Promise<SeasonAnime[]> {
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

export function getReleasesForDate(season: SeasonAnime[], targetDate: Date): CalendarEntry[] {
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
