import type { AnimeRecord } from '../types/anime';
import { getUserAnimeList, updateMediaProgress, type AniListMediaEntry } from './anilist-token';
import { normalizeAnimeFormat, recordFromPartial } from './anime-resolver';
import { getMalUserList, updateMalProgress, type MalUserAnimeEntry } from './mal-list';

export type TrackerSource = 'anilist' | 'mal';

export interface MergedAddedItem {
  key: string;
  rec: AnimeRecord;
  aniListId?: number;
  malId?: number;
  progress: number;
  episodes: number | null;
  status: 'CURRENT' | 'PLANNING' | 'COMPLETED' | 'PAUSED' | 'DROPPED' | 'OTHER';
  userScore: number;
  sources: TrackerSource[];
}

export interface MergedAddedResult {
  items: MergedAddedItem[];
  anilistName: string | null;
  malName: string | null;
  anilistError: string | null;
  malError: string | null;
}

function normalizeMalStatus(raw: string): MergedAddedItem['status'] {
  switch (raw.toLowerCase()) {
    case 'watching':
      return 'CURRENT';
    case 'plan_to_watch':
      return 'PLANNING';
    case 'completed':
      return 'COMPLETED';
    case 'on_hold':
      return 'PAUSED';
    case 'dropped':
      return 'DROPPED';
    default:
      return 'OTHER';
  }
}

function normalizeAniListStatus(raw: string): MergedAddedItem['status'] {
  switch (raw.toUpperCase()) {
    case 'CURRENT':
    case 'REPEATING':
      return 'CURRENT';
    case 'PLANNING':
      return 'PLANNING';
    case 'COMPLETED':
      return 'COMPLETED';
    case 'PAUSED':
      return 'PAUSED';
    case 'DROPPED':
      return 'DROPPED';
    default:
      return 'OTHER';
  }
}

function scoreToTen(raw: number): number {
  if (!Number.isFinite(raw) || raw <= 0) return 0;
  return raw > 10 ? Math.round((raw / 10) * 10) / 10 : Math.round(raw * 10) / 10;
}

/**
 * Fetches and merges personal anime lists from AniList (personal token) and MAL (server OAuth session).
 * Deduplicates by malId (or normalized title fallback), keeping the max progress across accounts.
 */
export async function getMergedAdded(
  anilistToken: string | null,
  malConnected: boolean,
): Promise<MergedAddedResult> {
  let anilistName: string | null = null;
  let malName: string | null = null;
  let anilistError: string | null = null;
  let malError: string | null = null;

  let anilistEntries: AniListMediaEntry[] = [];
  let malEntries: MalUserAnimeEntry[] = [];

  await Promise.all([
    anilistToken?.trim()
      ? getUserAnimeList(anilistToken.trim())
          .then((res) => {
            anilistName = res.name;
            anilistEntries = res.lists.flatMap((g) => g.entries);
          })
          .catch((err) => {
            anilistError = err instanceof Error ? err.message : 'Error al cargar AniList';
          })
      : Promise.resolve(),
    malConnected
      ? getMalUserList()
          .then((res) => {
            malName = res.username;
            malEntries = res.entries;
          })
          .catch((err) => {
            malError = err instanceof Error ? err.message : 'Error al cargar MAL';
          })
      : Promise.resolve(),
  ]);

  const byMalId = new Map<number, MergedAddedItem>();
  const byTitle = new Map<string, MergedAddedItem>();
  const items: MergedAddedItem[] = [];

  const normTitle = (t: string) =>
    t
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, ' ')
      .trim();

  for (const e of anilistEntries) {
    const rec = recordFromPartial({
      aniListId: e.mediaId,
      malId: e.idMal,
      title: e.title,
      type: normalizeAnimeFormat(e.format),
      country: 'JP',
      cover: e.coverUrl,
      score: scoreToTen(e.score),
      startDate: e.startDate,
      episodes: e.episodes,
      externalUrl: `https://anilist.co/anime/${e.mediaId}`,
    });
    const item: MergedAddedItem = {
      key: e.idMal ? `mal-${e.idMal}` : `al-${e.mediaId}`,
      rec,
      aniListId: e.mediaId,
      malId: e.idMal,
      progress: e.progress,
      episodes: e.episodes,
      status: normalizeAniListStatus(e.status),
      userScore: scoreToTen(e.score),
      sources: ['anilist'],
    };
    items.push(item);
    if (e.idMal) byMalId.set(e.idMal, item);
    const tk = normTitle(e.title);
    if (tk) byTitle.set(tk, item);
  }

  for (const m of malEntries) {
    const existing = byMalId.get(m.malId) ?? byTitle.get(normTitle(m.title));
    if (existing) {
      if (!existing.sources.includes('mal')) existing.sources.push('mal');
      existing.malId = existing.malId ?? m.malId;
      existing.rec.malId = existing.rec.malId ?? m.malId;
      existing.progress = Math.max(existing.progress, m.progress);
      if (!existing.episodes && m.episodes) existing.episodes = m.episodes;
      if (!existing.rec.cover && m.cover) existing.rec.cover = m.cover;
      if (!existing.rec.startDate && m.startDate) existing.rec.startDate = m.startDate;
      if (!existing.rec.score && m.mean) existing.rec.score = scoreToTen(m.mean);
      if (!existing.userScore && m.score) existing.userScore = scoreToTen(m.score);
      continue;
    }

    const rec = recordFromPartial({
      aniListId: 0,
      malId: m.malId,
      title: m.title,
      type: normalizeAnimeFormat(m.type),
      country: 'JP',
      cover: m.cover,
      score: scoreToTen(m.mean || m.score),
      startDate: m.startDate,
      episodes: m.episodes,
      externalUrl: `https://myanimelist.net/anime/${m.malId}`,
    });
    const item: MergedAddedItem = {
      key: `mal-${m.malId}`,
      rec,
      malId: m.malId,
      progress: m.progress,
      episodes: m.episodes,
      status: normalizeMalStatus(m.status),
      userScore: scoreToTen(m.score),
      sources: ['mal'],
    };
    items.push(item);
    byMalId.set(m.malId, item);
  }

  const order: Record<MergedAddedItem['status'], number> = {
    CURRENT: 0,
    PLANNING: 1,
    PAUSED: 2,
    COMPLETED: 3,
    DROPPED: 4,
    OTHER: 5,
  };

  items.sort((a, b) => {
    const diff = order[a.status] - order[b.status];
    if (diff !== 0) return diff;
    return a.rec.title.localeCompare(b.rec.title);
  });

  return { items, anilistName, malName, anilistError, malError };
}

/**
 * Computes the strict next episode progress: always current + 1, clamped to total when known.
 * Never jumps straight to totalEpisodes.
 */
export function computeNextEpisode(current: number, total: number | null): {
  next: number;
  reachedEnd: boolean;
} {
  const safeCurrent = Math.max(0, Math.floor(current || 0));
  const safeTotal = typeof total === 'number' && Number.isFinite(total) && total > 0 ? Math.floor(total) : 0;
  const next = safeTotal > 0 ? Math.min(safeCurrent + 1, safeTotal) : safeCurrent + 1;
  return {
    next,
    reachedEnd: safeTotal > 0 && next >= safeTotal,
  };
}

/**
 * Increments progress by exactly 1 on every connected tracker owning this entry without throwing if one fails.
 * Marks COMPLETED only when next reaches total episodes (> 0).
 */
export async function incrementMergedProgress(
  item: MergedAddedItem,
  requestedNext: number | undefined,
  anilistToken: string | null,
  malConnected: boolean,
): Promise<{
  anilistOk: boolean;
  malOk: boolean;
  nextProgress: number;
  nextStatus: MergedAddedItem['status'];
  errors: string[];
}> {
  const errors: string[] = [];
  let anilistOk = false;
  let malOk = false;

  const { next, reachedEnd } = computeNextEpisode(item.progress, item.episodes);
  const safeNext =
    typeof requestedNext === 'number' && requestedNext === next ? requestedNext : next;
  const alStatus = reachedEnd ? 'COMPLETED' : 'CURRENT';
  const malStatus = reachedEnd ? 'completed' : 'watching';
  const nextStatus: MergedAddedItem['status'] = reachedEnd ? 'COMPLETED' : 'CURRENT';

  const tasks: Promise<void>[] = [];

  if (anilistToken?.trim() && item.aniListId && item.sources.includes('anilist')) {
    tasks.push(
      updateMediaProgress(anilistToken.trim(), item.aniListId, safeNext, alStatus)
        .then(() => {
          anilistOk = true;
        })
        .catch((err) => {
          errors.push(`AniList: ${err instanceof Error ? err.message : 'Error'}`);
        }),
    );
  }

  if (malConnected && item.malId && item.sources.includes('mal')) {
    tasks.push(
      updateMalProgress(item.malId, safeNext, malStatus)
        .then(() => {
          malOk = true;
        })
        .catch((err) => {
          errors.push(`MAL: ${err instanceof Error ? err.message : 'Error'}`);
        }),
    );
  }

  await Promise.all(tasks);
  return { anilistOk, malOk, nextProgress: safeNext, nextStatus, errors };
}
