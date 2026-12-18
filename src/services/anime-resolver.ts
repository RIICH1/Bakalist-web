import { requestJson } from '../nativeHttp';
import type { AnimeFormat, AnimeRecord, StreamProvider } from '../types/anime';
import { idbGet, idbSet } from './idb';
import { latinDubSignal } from './latin-dub';
import {
  findTmdbShow,
  getConfiguredRegion,
  getStreamsByRegion,
  getTmdbKey,
} from './tmdb-api';

const ANIME_CACHE_PREFIX = 'anime:v1:';
const TITLE_MAP_PREFIX = 'anilist-map:v1:';
const CACHE_TTL_MS = 30 * 86400 * 1000;
const ANILIST_URL = 'https://graphql.anilist.co';

interface CachedValue<T> {
  ts: number;
  data: T;
}

interface AniListMediaPayload {
  id: number;
  idMal?: number | null;
  title?: {
    romaji?: string | null;
    english?: string | null;
    native?: string | null;
  } | null;
  format?: string | null;
  countryOfOrigin?: string | null;
  coverImage?: { large?: string | null; medium?: string | null } | null;
  averageScore?: number | null;
  description?: string | null;
  genres?: string[] | null;
  startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  endDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
  episodes?: number | null;
}

interface AniListSingleResponse {
  data?: {
    Media?: AniListMediaPayload | null;
  };
  errors?: Array<{ message?: string }>;
}

const RESOLVE_BY_ID_QUERY = `
query ($id: Int!) {
  Media(id: $id, type: ANIME) {
    id
    idMal
    title { romaji english native }
    format
    countryOfOrigin
    coverImage { large medium }
    averageScore
    description(asHtml: false)
    genres
    startDate { year month day }
    endDate { year month day }
    episodes
  }
}
`;

const RESOLVE_BY_SEARCH_QUERY = `
query ($search: String!) {
  Media(search: $search, type: ANIME) {
    id
    idMal
    title { romaji english native }
    format
    countryOfOrigin
    coverImage { large medium }
    averageScore
    description(asHtml: false)
    genres
    startDate { year month day }
    endDate { year month day }
    episodes
  }
}
`;

export function normalizeAnimeFormat(raw?: string | null): AnimeFormat {
  const u = (raw || '').trim().toUpperCase();
  if (u.includes('MOVIE') || u.includes('FILM')) return 'MOVIE';
  if (u.includes('OVA') || u.includes('OAV')) return 'OVA';
  if (u.includes('ONA') || u.includes('WEB')) return 'ONA';
  if (u.includes('SPECIAL')) return 'SPECIAL';
  if (u.includes('SHORT')) return 'TV_SHORT';
  return 'TV';
}

export function formatTypeLabel(format: AnimeFormat | string): string {
  const norm = normalizeAnimeFormat(format);
  switch (norm) {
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
    default:
      return 'TV';
  }
}

export function formatTypeBadgeClass(format: AnimeFormat | string): string {
  const norm = normalizeAnimeFormat(format);
  switch (norm) {
    case 'MOVIE':
      return 'bg-red-600 text-white';
    case 'OVA':
      return 'bg-amber-400 text-[#0B0F1A]';
    case 'ONA':
      return 'bg-teal-500 text-[#0B0F1A]';
    case 'SPECIAL':
      return 'bg-[#8B5CF6] text-white';
    case 'TV_SHORT':
      return 'bg-indigo-500 text-white';
    default:
      return 'bg-blue-600 text-white';
  }
}

function fmtDate(d?: { year?: number | null; month?: number | null; day?: number | null } | null): string | undefined {
  if (!d?.year || !d?.month || !d?.day) return undefined;
  return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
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

function normalizeTitleKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/\((?:tv|movie|ova|oav|ona|special)[^)]*\)/gi, '')
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

function cleanSearchTitle(raw: string): string {
  return raw
    .replace(/\((?:tv|movie|ova|oav|ona|special)[^)]*\)/gi, '')
    .replace(/\s+/g, ' ')
    .trim();
}

async function fetchStreamsForTitle(
  titles: Array<string | undefined>,
  region: string,
): Promise<{ providers: StreamProvider[]; latinDub: 'likely' | 'unknown'; tmdbPoster: string | null }> {
  if (!getTmdbKey()) {
    return { providers: [], latinDub: 'unknown', tmdbPoster: null };
  }
  for (const t of titles) {
    if (!t?.trim()) continue;
    try {
      const match = await findTmdbShow(t);
      if (match?.id) {
        const providers = await getStreamsByRegion(match.id, region);
        return {
          providers,
          latinDub: latinDubSignal(providers),
          tmdbPoster: match.posterUrl,
        };
      }
    } catch {
      // Try next title alias
    }
  }
  return { providers: [], latinDub: 'unknown', tmdbPoster: null };
}

function normalizeScore(averageScore?: number | null): number {
  if (typeof averageScore !== 'number' || !Number.isFinite(averageScore) || averageScore <= 0) {
    return 0;
  }
  return Math.round((averageScore / 10) * 10) / 10;
}

async function buildRecordFromAniList(
  m: AniListMediaPayload,
  region: string,
  extra?: { annId?: string },
): Promise<AnimeRecord> {
  const title =
    m.title?.english?.trim() || m.title?.romaji?.trim() || m.title?.native?.trim() || 'Sin título';
  const titleRomaji = m.title?.romaji?.trim() || undefined;
  const streamInfo = await fetchStreamsForTitle([m.title?.english || undefined, titleRomaji], region);

  const rec: AnimeRecord = {
    aniListId: m.id,
    malId: m.idMal ?? undefined,
    annId: extra?.annId,
    title,
    titleEnglish: m.title?.english?.trim() || undefined,
    type: normalizeAnimeFormat(m.format),
    country: (m.countryOfOrigin || 'JP').toUpperCase(),
    cover: m.coverImage?.large || m.coverImage?.medium || streamInfo.tmdbPoster || null,
    score: normalizeScore(m.averageScore),
    synopsis: stripHtml(m.description),
    genres: Array.isArray(m.genres) ? m.genres : [],
    startDate: fmtDate(m.startDate),
    endDate: fmtDate(m.endDate),
    episodes: m.episodes ?? undefined,
    providers: streamInfo.providers,
    latinDub: streamInfo.latinDub,
    externalUrl: `https://anilist.co/anime/${m.id}`,
  };

  try {
    await idbSet(`${ANIME_CACHE_PREFIX}${region}:${m.id}`, { ts: Date.now(), data: rec });
  } catch {
    // Ignore IDB quota errors
  }

  return rec;
}

/**
 * Resolves a canonical AnimeRecord from AniList + TMDB (cached 30d in IndexedDB).
 */
export async function resolveAnime(
  aniListId: number,
  region = getConfiguredRegion(),
): Promise<AnimeRecord | null> {
  if (!Number.isFinite(aniListId) || aniListId <= 0) return null;
  const cacheKey = `${ANIME_CACHE_PREFIX}${region}:${aniListId}`;
  const cached = await idbGet<CachedValue<AnimeRecord>>(cacheKey);
  if (cached?.data && Date.now() - cached.ts < CACHE_TTL_MS) {
    return cached.data;
  }

  try {
    const res = await requestJson<AniListSingleResponse>(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: { query: RESOLVE_BY_ID_QUERY, variables: { id: aniListId } },
      timeoutMs: 10000,
    });
    const m = res?.data?.Media;
    if (!m?.id) return null;
    return await buildRecordFromAniList(m, region);
  } catch {
    return cached?.data ?? null;
  }
}

export interface AnimeResolveFallback {
  annId?: string;
  title: string;
  type?: string;
  country?: string;
  cover?: string | null;
  score?: number | null;
  synopsis?: string;
  startDate?: string;
  episodes?: number | null;
}

/**
 * Resolves an ANN / local title to a canonical AnimeRecord via AniList search + TMDB,
 * falling back cleanly without crashing or duplicating type strings.
 */
export async function resolveAnimeByTitle(
  fallback: AnimeResolveFallback,
  region = getConfiguredRegion(),
): Promise<AnimeRecord> {
  const cleanTitle = cleanSearchTitle(fallback.title);
  const titleKey = normalizeTitleKey(cleanTitle);

  if (titleKey) {
    const mapped = await idbGet<CachedValue<number>>(`${TITLE_MAP_PREFIX}${titleKey}`);
    if (mapped && Date.now() - mapped.ts < CACHE_TTL_MS) {
      if (mapped.data > 0) {
        const rec = await resolveAnime(mapped.data, region);
        if (rec) {
          return fallback.annId ? { ...rec, annId: fallback.annId } : rec;
        }
      } else {
        return makeFallbackRecord(fallback);
      }
    }
  }

  if (cleanTitle) {
    try {
      const res = await requestJson<AniListSingleResponse>(ANILIST_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: { query: RESOLVE_BY_SEARCH_QUERY, variables: { search: cleanTitle } },
        timeoutMs: 10000,
      });
      const m = res?.data?.Media;
      if (m?.id) {
        if (titleKey) {
          try {
            await idbSet(`${TITLE_MAP_PREFIX}${titleKey}`, { ts: Date.now(), data: m.id });
          } catch {
            // Ignore IDB errors
          }
        }
        return await buildRecordFromAniList(m, region, { annId: fallback.annId });
      }
      if (titleKey) {
        try {
          await idbSet(`${TITLE_MAP_PREFIX}${titleKey}`, { ts: Date.now(), data: 0 });
        } catch {
          // Ignore IDB errors
        }
      }
    } catch {
      // Fall through to clean fallback
    }
  }

  return makeFallbackRecord(fallback);
}

export function makeFallbackRecord(fallback: AnimeResolveFallback): AnimeRecord {
  const rawScore = fallback.score ?? 0;
  const normalizedScore =
    rawScore > 10 ? Math.round((rawScore / 10) * 10) / 10 : Math.round(rawScore * 10) / 10;

  return {
    aniListId: 0,
    annId: fallback.annId,
    title: fallback.title,
    type: normalizeAnimeFormat(fallback.type),
    country: (fallback.country || 'JP').toUpperCase(),
    cover: fallback.cover ?? null,
    score: Number.isFinite(normalizedScore) && normalizedScore > 0 ? normalizedScore : 0,
    synopsis: fallback.synopsis,
    startDate: fallback.startDate,
    episodes: fallback.episodes ?? undefined,
    providers: [],
    latinDub: 'unknown',
    externalUrl: fallback.annId
      ? `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${encodeURIComponent(fallback.annId)}`
      : undefined,
  };
}

/**
 * Resolves a list of fallback items with gentle concurrency to avoid rate limits.
 */
export async function resolveAnimeBatch(
  items: AnimeResolveFallback[],
  region = getConfiguredRegion(),
  concurrency = 4,
): Promise<Map<string, AnimeRecord>> {
  const out = new Map<string, AnimeRecord>();
  for (let i = 0; i < items.length; i += concurrency) {
    const slice = items.slice(i, i + concurrency);
    await Promise.all(
      slice.map(async (item) => {
        const key = item.annId || item.title;
        const rec = await resolveAnimeByTitle(item, region);
        out.set(key, rec);
      }),
    );
  }
  return out;
}

/**
 * Converts a CalendarEntry (or partial metadata) into a canonical AnimeRecord synchronously,
 * while screens can enrich TMDB streams in background via resolveAnime.
 */
export function recordFromPartial(partial: {
  aniListId?: number;
  malId?: number;
  annId?: string;
  title: string;
  type?: string;
  country?: string;
  cover?: string | null;
  score?: number | null;
  synopsis?: string;
  genres?: string[];
  startDate?: string;
  episodes?: number | null;
  externalUrl?: string;
  providers?: StreamProvider[];
  latinDub?: 'likely' | 'unknown';
}): AnimeRecord {
  const rawScore = partial.score ?? 0;
  const score =
    rawScore > 10 ? Math.round((rawScore / 10) * 10) / 10 : Math.round(rawScore * 10) / 10;
  return {
    aniListId: partial.aniListId ?? 0,
    malId: partial.malId,
    annId: partial.annId,
    title: partial.title,
    type: normalizeAnimeFormat(partial.type),
    country: (partial.country || 'JP').toUpperCase(),
    cover: partial.cover ?? null,
    score: Number.isFinite(score) && score > 0 ? score : 0,
    synopsis: partial.synopsis,
    genres: partial.genres,
    startDate: partial.startDate,
    episodes: partial.episodes ?? undefined,
    providers: partial.providers ?? [],
    latinDub: partial.latinDub ?? 'unknown',
    externalUrl: partial.externalUrl,
  };
}
