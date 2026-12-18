import type { DayRelease } from '../types/anime';
import { recordFromPartial, resolveAnime } from './anime-resolver';
import {
  getWeekStart,
  loadGlobalWeekSchedule,
  loadPastDayEpisodes,
  toLocalDateKey,
  type CalendarEntry,
} from './ann-calendar';
import { idbGet, idbSet } from './idb';
import { getConfiguredRegion } from './tmdb-api';

const DAY_RELEASE_CACHE_PREFIX = 'day-releases:v1:';
const PAST_TTL_MS = 30 * 86400 * 1000;
const PRESENT_TTL_MS = 6 * 3600 * 1000;

interface CachedDayReleases {
  ts: number;
  items: DayRelease[];
}

interface AniDbEpisodeResponse {
  configured: boolean;
  episodes: Array<{ number: number; title: string; airdate: string }>;
}

function parseEpNum(label: string): number | undefined {
  const m = label.match(/(\d+)/);
  if (!m) return undefined;
  const n = Number(m[1]);
  return Number.isFinite(n) && n > 0 ? n : undefined;
}

function entryToDayRelease(entry: CalendarEntry, dateKey: string): DayRelease {
  const isAniListId = /^\d+$/.test(entry.animeId);
  const rec = recordFromPartial({
    aniListId: isAniListId ? Number(entry.animeId) : 0,
    annId: isAniListId ? undefined : entry.animeId,
    title: entry.title,
    type: entry.type,
    country: entry.country || 'JP',
    cover: entry.imageUrl,
    score: entry.rating,
    synopsis: entry.synopsis,
    genres: entry.genres,
    startDate: entry.airDateKey,
    episodes: entry.totalEpisodes,
    externalUrl: entry.externalUrl,
  });

  const epNum = entry.kind === 'episode' ? parseEpNum(entry.label) : entry.kind === 'premiere' ? 1 : entry.totalEpisodes ?? undefined;
  const source: DayRelease['source'] = entry.key.startsWith('jikan-')
    ? 'jikan'
    : entry.key.startsWith('kitsu-')
      ? 'kitsu'
      : entry.source === 'kitsu'
        ? 'kitsu'
        : entry.source === 'ann'
          ? 'ann'
          : 'anilist';

  return {
    key: entry.key,
    rec,
    date: dateKey,
    epNum,
    epTitle: entry.episodeTitle,
    label: entry.label,
    kind: entry.kind,
    time: entry.airTime,
    confidence: entry.source === 'ann' ? 'inferred' : 'exact',
    source,
  };
}

/**
 * Optional on-demand lookup against the backend AniDB proxy.
 * Returns [] if ANIDB_CLIENT is not configured on the server.
 */
export async function fetchOptionalAniDbEpisodesForDate(
  anidbId: number,
  dateKey: string,
): Promise<Array<{ number: number; title: string; airdate: string }>> {
  if (!Number.isInteger(anidbId) || anidbId <= 0) return [];
  try {
    const res = await fetch(`/api/anidb/episodes?id=${encodeURIComponent(String(anidbId))}`, {
      credentials: 'include',
    });
    if (!res.ok) return [];
    const data = (await res.json()) as AniDbEpisodeResponse;
    if (!data.configured || !Array.isArray(data.episodes)) return [];
    return data.episodes.filter((ep) => ep.airdate === dateKey);
  } catch {
    return [];
  }
}

/**
 * Unified day-release loader with caching in IndexedDB.
 * - Present / future (>= today): AniList airingSchedules + premieres + finales.
 * - Past (< today): AniList premieres/finales + Kitsu -> Jikan v4 cascade.
 */
export async function getDayReleases(
  date: Date,
  region = getConfiguredRegion(),
  forceRefresh = false,
): Promise<DayRelease[]> {
  const dateKey = toLocalDateKey(date);
  const todayKey = toLocalDateKey(new Date());
  const isPast = dateKey < todayKey;
  const cacheKey = `${DAY_RELEASE_CACHE_PREFIX}${dateKey}`;
  const ttl = isPast ? PAST_TTL_MS : PRESENT_TTL_MS;

  if (!forceRefresh) {
    const cached = await idbGet<CachedDayReleases>(cacheKey);
    if (cached && Array.isArray(cached.items) && Date.now() - cached.ts < ttl) {
      return cached.items;
    }
  }

  const weekStart = getWeekStart(date);
  const weekSchedule = await loadGlobalWeekSchedule(weekStart, forceRefresh);
  const dayWeekEntries = weekSchedule.entries.filter((e) => e.airDateKey === dateKey);

  let combined: CalendarEntry[] = dayWeekEntries;
  if (isPast) {
    const past = await loadPastDayEpisodes(date, forceRefresh);
    const seen = new Set(dayWeekEntries.map((e) => `${e.animeId}-${e.kind}-${e.label}`));
    const merged = [...dayWeekEntries];
    for (const ep of past.entries) {
      const k = `${ep.animeId}-${ep.kind}-${ep.label}`;
      if (!seen.has(k)) {
        seen.add(k);
        merged.push(ep);
      }
    }
    combined = merged;
  }

  const items = combined.map((entry) => entryToDayRelease(entry, dateKey));

  // Flag simple duplicate-title conflicts (e.g. JST midnight vs local date)
  const dateTitleMap = new Map<string, number>();
  for (const item of items) {
    const norm = item.rec.title.toLowerCase();
    dateTitleMap.set(norm, (dateTitleMap.get(norm) ?? 0) + 1);
  }
  for (const item of items) {
    if ((dateTitleMap.get(item.rec.title.toLowerCase()) ?? 0) > 1 && item.kind === 'episode') {
      item.conflict = true;
    }
  }

  try {
    await idbSet(cacheKey, { ts: Date.now(), items });
  } catch {
    // Ignore IDB quota errors
  }

  // Soft background TMDB enrichment for the top items is handled by callers as needed
  void region;
  return items;
}

/**
 * Enriches a DayRelease record with canonical AniList + TMDB provider data.
 */
export async function enrichDayRelease(
  release: DayRelease,
  region = getConfiguredRegion(),
): Promise<DayRelease> {
  if (!release.rec.aniListId) return release;
  const full = await resolveAnime(release.rec.aniListId, region);
  if (!full) return release;
  return {
    ...release,
    rec: full,
  };
}
