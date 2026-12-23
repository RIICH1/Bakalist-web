import { requestJson } from '../nativeHttp';
import type { AnimeRecord } from '../types/anime';
import { safeGetItem, safeSetItem } from '../utils/safeStorage';
import { fetchAniDbEpisodes } from './anidb-episodes';
import {
  anilistAddToList,
  getUserAnimeList,
  updateMediaProgress,
  type AniListMediaEntry,
} from './anilist-token';
import {
  getPreferredSequelTitle,
  getRelatedMedia,
  getSequels,
  resolveAniListMediaByTitle,
  type RelatedMedia,
} from './anime-relations';
import {
  getFranchiseRoot,
  getPreferredFranchiseTitle,
  type FranchiseNode,
} from './anime-franchise';
import {
  normalizeAnimeFormat,
  recordFromPartial,
  resolveAnime,
  resolveFribbIds,
  resolveMalIdByAniListId,
} from './anime-resolver';
import { addToLocalTracker, animeStore, type StoredEpisode } from './anime-store';
import { clearCache } from './data-cache';
import { getMalAuthStatus } from './mal-auth';
import { fetchMalEpisodeList } from './mal-episodes';
import {
  getMalUserList,
  malAddToList,
  resolveMalIdByTitle,
  updateMalProgress,
  type MalUserAnimeEntry,
} from './mal-list';
import { getUserListIdSets, isInUserList, isMalInUserList } from './tracker-check';
import { readStoredUserSettings } from './user-settings-storage';

const SEQUELS_STORAGE_KEY = 'bakalist-anime-sequels-v1';

export interface SavedSequelInfo {
  sequelId: number;
  sequelTitle: string;
  sequelCover?: string;
  sequelStatus?: string;
  sequelMalId?: number;
}

export interface AddSequelResult {
  sequel: RelatedMedia;
  sequelTitle: string;
  status: 'watching' | 'plan_to_watch';
  added: boolean;
  alreadyInList: boolean;
  anilist: boolean;
  mal: boolean;
  local: boolean;
}

function readSequelMap(): Record<string, SavedSequelInfo> {
  try {
    const raw = safeGetItem(SEQUELS_STORAGE_KEY);
    return raw ? (JSON.parse(raw) as Record<string, SavedSequelInfo>) : {};
  } catch {
    return {};
  }
}

export function saveSequelInfo(
  keys: { aniListId?: number; malId?: number },
  info: SavedSequelInfo,
): void {
  const map = readSequelMap();
  if (keys.aniListId && keys.aniListId > 0) map[`al:${keys.aniListId}`] = info;
  if (keys.malId && keys.malId > 0) map[`mal:${keys.malId}`] = info;
  safeSetItem(SEQUELS_STORAGE_KEY, JSON.stringify(map));

  // Mirror onto local animeStore entry if present
  const local = animeStore.getAll().find(
    (x) =>
      (keys.aniListId && x.aniListId === keys.aniListId) ||
      (keys.malId && x.malId === keys.malId) ||
      (keys.aniListId && x.id === String(keys.aniListId)),
  );
  if (local) {
    animeStore.updateMeta(local.id, {
      sequelId: info.sequelId,
      sequelTitle: info.sequelTitle,
    });
  }
}

export function getSavedSequelInfo(
  aniListId?: number,
  malId?: number,
): SavedSequelInfo | null {
  const map = readSequelMap();
  if (aniListId && aniListId > 0 && map[`al:${aniListId}`]) {
    return map[`al:${aniListId}`];
  }
  if (malId && malId > 0 && map[`mal:${malId}`]) {
    return map[`mal:${malId}`];
  }
  return null;
}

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
  airingAt?: number;
  nextAiringEpisode?: number;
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
      airingAt: e.airingAt,
      nextAiringEpisode: e.nextAiringEpisode,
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
  completed: boolean;
  sequelResult?: AddSequelResult | null;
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

  let sequelResult: AddSequelResult | null = null;
  if (reachedEnd && (anilistOk || malOk)) {
    // Also mark completed locally if tracked
    const localMatch = animeStore.getAll().find(
      (x) =>
        (item.aniListId && x.aniListId === item.aniListId) ||
        (item.malId && x.malId === item.malId) ||
        (item.aniListId && x.id === String(item.aniListId)),
    );
    if (localMatch) {
      animeStore.updateMeta(localMatch.id, { progress: safeNext, status: 'completed' });
    }

    try {
      let targetAlId = item.aniListId && item.aniListId > 0 ? item.aniListId : 0;
      if (!targetAlId && item.rec.title) {
        const resolved = await resolveAniListMediaByTitle(item.rec.title, 'ANIME');
        if (resolved) targetAlId = resolved;
      }
      if (targetAlId > 0) {
        sequelResult = await findAndAddSequel(targetAlId, 'ANIME', 'plan_to_watch');
        if (sequelResult) {
          saveSequelInfo(
            { aniListId: targetAlId, malId: item.malId },
            {
              sequelId: sequelResult.sequel.id,
              sequelTitle: sequelResult.sequelTitle,
              sequelCover: sequelResult.sequel.coverImage?.large,
              sequelStatus: sequelResult.sequel.status,
              sequelMalId: sequelResult.sequel.idMal,
            },
          );
        }
      }
    } catch (e) {
      console.error('[Final] Error buscando secuela:', e);
    }
  }

  return {
    anilistOk,
    malOk,
    nextProgress: safeNext,
    nextStatus,
    completed: reachedEnd,
    sequelResult,
    errors,
  };
}

/**
 * Checks whether a media entry already exists on the user's AniList list.
 */
export async function anilistCheckExists(
  mediaId: number,
  type: 'ANIME' | 'MANGA' = 'ANIME',
): Promise<boolean> {
  const token = readStoredUserSettings().anilistToken?.trim() || '';
  if (!token || !Number.isInteger(mediaId) || mediaId <= 0) return false;
  try {
    const res = await requestJson<{
      data?: { Media?: { mediaListEntry?: { id?: number } | null } | null };
    }>('https://graphql.anilist.co', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: {
        query: `query ($id: Int!, $type: MediaType!) { Media(id: $id, type: $type) { mediaListEntry { id } } }`,
        variables: { id: mediaId, type },
      },
      timeoutMs: 8000,
    });
    return Boolean(res?.data?.Media?.mediaListEntry?.id);
  } catch {
    return false;
  }
}

/**
 * Adds a direct sequel to AniList, MAL (for anime), and local backup (for anime),
 * preventing duplicates and forcing plan_to_watch when the sequel has not aired yet.
 */
export async function addSequelToList(
  sequel: RelatedMedia,
  preferredStatus?: 'watching' | 'plan_to_watch',
): Promise<AddSequelResult> {
  const sequelTitle = getPreferredSequelTitle(sequel);
  const targetStatus: 'watching' | 'plan_to_watch' =
    sequel.status === 'NOT_YET_RELEASED'
      ? 'plan_to_watch'
      : preferredStatus ?? 'plan_to_watch';

  const result: AddSequelResult = {
    sequel,
    sequelTitle,
    status: targetStatus,
    added: false,
    alreadyInList: false,
    anilist: false,
    mal: false,
    local: false,
  };

  const anilistToken = readStoredUserSettings().anilistToken?.trim() || '';
  const malStatus =
    sequel.type === 'ANIME'
      ? await getMalAuthStatus().catch(() => ({
          configured: false,
          connected: false,
          username: null,
          mode: 'web' as const,
        }))
      : { configured: false, connected: false, username: null, mode: 'web' as const };

  // Check if sequel is already in AniList (and MAL for anime)
  const existsOnAniList = anilistToken
    ? await anilistCheckExists(sequel.id, sequel.type)
    : false;

  let targetMalId = sequel.idMal;
  let existsOnMal = false;
  if (sequel.type === 'ANIME' && malStatus.connected) {
    if (!targetMalId) {
      targetMalId = (await resolveMalIdByTitle(sequel.title.romaji).catch(() => null)) ?? undefined;
    }
    if (targetMalId) {
      const malList = await getMalUserList().catch(() => null);
      if (malList?.entries.some((e) => e.malId === targetMalId)) {
        existsOnMal = true;
      }
    }
  }

  if (existsOnAniList && (sequel.type === 'MANGA' || !malStatus.connected || existsOnMal)) {
    console.log('[Sequel] Ya está en la lista, saltando:', sequelTitle);
    result.alreadyInList = true;
    return result;
  }

  // 1. AniList
  if (anilistToken && !existsOnAniList) {
    try {
      const ok = await anilistAddToList(anilistToken, sequel.id, {
        status: targetStatus === 'watching' ? 'CURRENT' : 'PLANNING',
        progress: 0,
      });
      if (ok) {
        result.anilist = true;
        console.log('[Sequel] AniList: agregado', sequelTitle, targetStatus);
      }
    } catch (e) {
      console.error('[Sequel] AniList falló:', e);
    }
  }

  // 2. MAL (anime only)
  if (sequel.type === 'ANIME' && malStatus.connected && !existsOnMal) {
    try {
      if (targetMalId) {
        const res = await malAddToList(targetMalId, { status: targetStatus, progress: 0 });
        if (res.ok) {
          result.mal = true;
          console.log('[Sequel] MAL: agregado', sequelTitle, 'malId=', targetMalId, targetStatus);
        }
      } else {
        console.warn('[Sequel] MAL: no se pudo resolver malId para', sequel.title.romaji);
      }
    } catch (e) {
      console.error('[Sequel] MAL falló:', e);
    }
  }

  // 3. Local backup (anime only, never pollute anime tracker with manga)
  if (sequel.type === 'ANIME') {
    try {
      addToLocalTracker({
        id: String(sequel.id),
        aniListId: sequel.id,
        malId: targetMalId,
        title: sequelTitle,
        progress: 0,
        status: targetStatus,
        cover: sequel.coverImage?.large,
        episodes: sequel.episodes,
      });
      result.local = true;
    } catch (e) {
      console.error('[Sequel] Local falló:', e);
    }
  }

  result.added = result.anilist || result.mal || result.local;
  if (result.anilist || result.mal) {
    clearCache('added-merged-v1:');
  }
  return result;
}

/**
 * Finds the FIRST direct sequel (SEQUEL / CONTINUATION) for a finished series and adds it.
 */
export async function findAndAddSequel(
  mediaId: number,
  type: 'ANIME' | 'MANGA',
  preferredStatus: 'watching' | 'plan_to_watch' = 'plan_to_watch',
): Promise<AddSequelResult | null> {
  if (!Number.isInteger(mediaId) || mediaId <= 0) return null;
  const related = await getRelatedMedia(mediaId, type);
  const sequels = getSequels(related, type);
  if (sequels.length === 0) return null;
  const firstSequel = sequels[0];
  console.log('[Final] Secuela detectada:', getPreferredSequelTitle(firstSequel), firstSequel.status);
  return addSequelToList(firstSequel, preferredStatus);
}

export interface AddToTrackersResult {
  anilist: boolean;
  mal: boolean;
  local: boolean;
  aniListId: number;
  malId?: number;
  anidbId?: number;
  episodeCount: number;
  errors: string[];
}

/**
 * Fetches available episode list (number, title, airDate) for a series via Jikan (MAL) or AniDB.
 */
export async function getEpisodesForSeries(
  aniListId?: number,
  malId?: number,
  anidbId?: number,
): Promise<StoredEpisode[]> {
  if (malId && malId > 0) {
    try {
      const malEps = await fetchMalEpisodeList(malId);
      if (malEps.length > 0) {
        return malEps.map((e) => ({
          number: e.number,
          title: e.title || `Episodio ${e.number}`,
          airDate: e.airdate,
        }));
      }
    } catch {
      // Fall through to AniDB
    }
  }

  if ((anidbId && anidbId > 0) || (aniListId && aniListId > 0) || (malId && malId > 0)) {
    try {
      const anidbRes = await fetchAniDbEpisodes({
        anidbId: anidbId && anidbId > 0 ? anidbId : undefined,
        anilistId: aniListId && aniListId > 0 ? aniListId : undefined,
        malId: malId && malId > 0 ? malId : undefined,
      });
      if (anidbRes.episodes.length > 0) {
        return anidbRes.episodes
          .map((e) => ({
            number: e.number,
            title: e.title || `Episodio ${e.number}`,
            airDate: e.airdate,
          }))
          .sort((a, b) => a.number - b.number);
      }
    } catch {
      // Ignore AniDB failure
    }
  }

  return [];
}

/**
 * Adds a series simultaneously to AniList, MyAnimeList, and the local tracker backup,
 * resolving and persisting malId, anidbId, and the episode list.
 */
export async function addSeriesToAllTrackers(
  rec: AnimeRecord,
  progress = 0,
  status: 'watching' | 'plan_to_watch' = 'watching',
): Promise<AddToTrackersResult> {
  const safeProgress = Math.max(0, Math.floor(progress || 0));
  const results: AddToTrackersResult = {
    anilist: false,
    mal: false,
    local: false,
    aniListId: rec.aniListId > 0 ? rec.aniListId : 0,
    malId: rec.malId && rec.malId > 0 ? rec.malId : undefined,
    anidbId: rec.anidbId && rec.anidbId > 0 ? rec.anidbId : undefined,
    episodeCount: 0,
    errors: [],
  };

  // Resolve missing malId / anidbId via AniList & Fribb map before writing
  if (results.aniListId > 0 && (!results.malId || !results.anidbId)) {
    const fribb = await resolveFribbIds(results.aniListId, results.malId);
    if (!results.malId && fribb.malId) results.malId = fribb.malId;
    if (!results.anidbId && fribb.anidbId) results.anidbId = fribb.anidbId;

    if (!results.malId) {
      const resolved = await resolveAnime(results.aniListId).catch(() => null);
      if (resolved?.malId) results.malId = resolved.malId;
      if (!results.anidbId && resolved?.anidbId) results.anidbId = resolved.anidbId;
    }
  }

  const anilistToken = readStoredUserSettings().anilistToken?.trim() || '';
  const malStatus = await getMalAuthStatus().catch(() => ({
    configured: false,
    connected: false,
    username: null,
    mode: 'web' as const,
  }));

  if (malStatus.connected && !results.malId && rec.title) {
    const foundMalId = await resolveMalIdByTitle(rec.title).catch(() => null);
    if (foundMalId) {
      results.malId = foundMalId;
      if (!results.anidbId) {
        const fribb = await resolveFribbIds(results.aniListId || undefined, foundMalId);
        if (fribb.anidbId) results.anidbId = fribb.anidbId;
      }
    }
  }

  const anilistWriteStatus = status === 'watching' ? 'CURRENT' : 'PLANNING';
  let episodeList: StoredEpisode[] = [];

  await Promise.all([
    // 1. AniList
    (async () => {
      if (!anilistToken) {
        console.warn('[Tracker] AniList: sin token');
        return;
      }
      if (results.aniListId <= 0) {
        console.warn('[Tracker] AniList: sin aniListId para', rec.title);
        return;
      }
      try {
        const ok = await anilistAddToList(anilistToken, results.aniListId, {
          status: anilistWriteStatus,
          progress: safeProgress,
        });
        if (ok) {
          results.anilist = true;
          console.log('[Tracker] AniList: agregado', rec.title, 'ep', safeProgress);
        } else {
          results.errors.push('AniList: no se pudo guardar');
        }
      } catch (e) {
        console.error('[Tracker] AniList falló:', e);
        results.errors.push('AniList: error al guardar');
      }
    })(),

    // 2. MyAnimeList
    (async () => {
      if (!malStatus.connected) {
        console.warn('[Tracker] MAL: sin token');
        return;
      }
      try {
        let targetMalId = results.malId ?? null;
        let usedTitleLookup = false;
        if (!targetMalId) {
          targetMalId = await resolveMalIdByTitle(rec.title);
          usedTitleLookup = true;
        }
        if (!targetMalId) {
          console.warn('[Tracker] MAL: no se pudo resolver malId para', rec.title);
          results.errors.push('MAL: no se encontró el título');
          return;
        }
        let writeRes = await malAddToList(targetMalId, {
          status,
          progress: safeProgress,
        });
        if (!writeRes.ok && writeRes.status === 404 && !usedTitleLookup) {
          const fallbackId = await resolveMalIdByTitle(rec.title);
          if (fallbackId && fallbackId !== targetMalId) {
            targetMalId = fallbackId;
            writeRes = await malAddToList(fallbackId, {
              status,
              progress: safeProgress,
            });
          }
        }
        if (writeRes.ok) {
          results.mal = true;
          results.malId = targetMalId;
          console.log(
            '[Tracker] MAL: agregado',
            rec.title,
            'ep',
            safeProgress,
            'malId=',
            targetMalId,
          );
        } else if (writeRes.status === 403) {
          results.errors.push('MAL: token de solo lectura (reconectá en Settings)');
        } else {
          results.errors.push(`MAL: error HTTP ${writeRes.status || '?'}`);
        }
      } catch (e) {
        console.error('[Tracker] MAL falló:', e);
        results.errors.push('MAL: error al guardar');
      }
    })(),

    // 3. Episode list for local tracker backup
    (async () => {
      try {
        episodeList = await getEpisodesForSeries(
          results.aniListId || undefined,
          results.malId,
          results.anidbId,
        );
      } catch {
        episodeList = [];
      }
    })(),
  ]);

  // 4. Local tracker backup (always saved with full IDs and episodeList)
  try {
    addToLocalTracker({
      id:
        results.aniListId > 0
          ? String(results.aniListId)
          : rec.annId || (results.malId ? `mal-${results.malId}` : rec.title),
      aniListId: results.aniListId,
      malId: results.malId,
      anidbId: results.anidbId,
      title: rec.title,
      progress: safeProgress,
      status,
      cover: rec.cover,
      country: rec.country,
      type: rec.type,
      episodes: rec.episodes,
      episodeList: episodeList.length > 0 ? episodeList : undefined,
      startDate: rec.startDate,
    });
    results.local = true;
    results.episodeCount = episodeList.length;
  } catch (e) {
    console.error('[Tracker] Local falló:', e);
  }

  if (results.anilist || results.mal) {
    clearCache('added-merged-v1:');
  }

  return results;
}

export interface AddSeriesSmartResult extends AddToTrackersResult {
  alreadyInList: boolean;
  isMainRoot: boolean;
  rootAdded?: FranchiseNode;
  rootAddedTitle?: string;
  rootAlreadyInList: boolean;
}

/**
 * Smart add (root-only, always starts at episode/chapter 1):
 * 1. Prevents duplicating the selected series if it is already in the user's AniList/MAL list.
 * 2. Finds ONLY the oldest ROOT node of the franchise (via PREQUEL/PARENT), skipping compilation movies.
 * 3. If the clicked series is NOT the root and the root is missing, adds ONLY the root to plan_to_watch (progress 0).
 * 4. Adds the clicked series to watching with progress 0 (never the calendar's aired episode).
 */
export async function addSeriesSmart(
  rec: AnimeRecord,
  type: 'ANIME' | 'MANGA' = 'ANIME',
): Promise<AddSeriesSmartResult> {
  const lists = await getUserListIdSets();
  const anilistToken = readStoredUserSettings().anilistToken?.trim() || '';

  // 1. Check if the main series is already in the user's connected list(s)
  let mainInAnilist = false;
  if (lists.anilistConnected && rec.aniListId > 0) {
    mainInAnilist = lists.anilistLoaded
      ? lists.anilistIds.has(rec.aniListId)
      : await isInUserList(rec.aniListId, type);
  }
  let mainInMal = false;
  if (type === 'ANIME' && lists.malConnected && rec.malId && rec.malId > 0) {
    mainInMal = lists.malLoaded
      ? lists.malIds.has(rec.malId)
      : await isMalInUserList(rec.malId);
  }

  const alreadyEverywhere =
    (lists.anilistConnected || (type === 'ANIME' && lists.malConnected)) &&
    (!lists.anilistConnected || mainInAnilist) &&
    (type !== 'ANIME' || !lists.malConnected || mainInMal);

  if (alreadyEverywhere) {
    console.log('[SmartAdd] Ya está en lista, no se duplica:', rec.title);
    return {
      anilist: false,
      mal: false,
      local: false,
      aniListId: rec.aniListId || 0,
      malId: rec.malId,
      anidbId: rec.anidbId,
      episodeCount: 0,
      errors: [],
      alreadyInList: true,
      isMainRoot: false,
      rootAlreadyInList: false,
    };
  }

  // 2. Find ONLY the franchise root (oldest season with no prequel)
  const root = rec.aniListId > 0 ? await getFranchiseRoot(rec.aniListId, type) : null;
  const isMainRoot = Boolean(root && root.id === rec.aniListId);
  let rootAdded: FranchiseNode | undefined;
  let rootAddedTitle: string | undefined;
  let rootAlreadyInList = false;

  // 3. If NOT the root, add ONLY the root to plan_to_watch with progress 0 (skip compilation movies)
  if (root && root.id !== rec.aniListId) {
    const isCompilation =
      root.format === 'MOVIE' && (rec.type === 'TV' || rec.type === 'TV_SHORT');
    if (isCompilation) {
      console.log('[SmartAdd] Película compilatoria ignorada:', getPreferredFranchiseTitle(root));
    } else {
      const rootTitle = getPreferredFranchiseTitle(root);
      const inAnilist = lists.anilistConnected
        ? lists.anilistLoaded
          ? lists.anilistIds.has(root.id)
          : await isInUserList(root.id, type)
        : false;

      let rootMalId = root.malId;
      if (type === 'ANIME' && !rootMalId && lists.malConnected) {
        rootMalId =
          (await resolveMalIdByTitle(root.title.romaji).catch(() => null)) ?? undefined;
      }
      const inMal =
        type === 'ANIME' && lists.malConnected && rootMalId
          ? lists.malLoaded
            ? lists.malIds.has(rootMalId)
            : await isMalInUserList(rootMalId)
          : false;

      if (inAnilist || inMal) {
        rootAlreadyInList = true;
        console.log('[SmartAdd] La raíz ya está en lista, saltando:', rootTitle);
      } else {
        let addedRoot = false;
        if (anilistToken) {
          try {
            const ok = await anilistAddToList(anilistToken, root.id, {
              status: 'PLANNING',
              progress: 0,
            });
            if (ok) {
              lists.anilistIds.add(root.id);
              addedRoot = true;
            }
          } catch (e) {
            console.error('[SmartAdd] Falló agregar raíz en AniList:', rootTitle, e);
          }
        }

        if (type === 'ANIME' && lists.malConnected && rootMalId) {
          try {
            const res = await malAddToList(rootMalId, {
              status: 'plan_to_watch',
              progress: 0,
            });
            if (res.ok) {
              lists.malIds.add(rootMalId);
              addedRoot = true;
            }
          } catch (e) {
            console.error('[SmartAdd] Falló agregar raíz en MAL:', rootTitle, e);
          }
        }

        if (type === 'ANIME') {
          try {
            addToLocalTracker({
              id: String(root.id),
              aniListId: root.id,
              malId: rootMalId,
              title: rootTitle,
              progress: 0,
              status: 'plan_to_watch',
              cover: root.coverImage?.large,
              episodes: root.episodes,
              startDate: root.startDateStr,
            });
            addedRoot = true;
          } catch (e) {
            console.error('[SmartAdd] Falló agregar raíz local:', rootTitle, e);
          }
        }

        if (addedRoot) {
          rootAdded = root;
          rootAddedTitle = rootTitle;
          console.log('[SmartAdd] Raíz agregada a pendientes:', rootTitle);
        }
      }
    }
  }

  // 4. Add the clicked series in watching with progress ALWAYS 0 (start from chapter/episode 1)
  const baseResults = await addSeriesToAllTrackers(rec, 0, 'watching');
  if (rootAdded) {
    clearCache('added-merged-v1:');
  }

  return {
    ...baseResults,
    alreadyInList: false,
    isMainRoot,
    rootAdded,
    rootAddedTitle,
    rootAlreadyInList,
  };
}

export interface AddBlockerOptions {
  malId?: number;
  title?: string;
  format?: string;
  cover?: string;
  episodes?: number;
  startDate?: string;
  skipDuplicateCheck?: boolean;
}

export interface AddBlockerResult extends AddToTrackersResult {
  title: string;
  added: boolean;
  alreadyInList: boolean;
}

/**
 * Adds a missing blocking prequel/parent series to AniList, MAL, and local tracker
 * in "watching" (progress 0) so the user can watch it and unlock dependent sequels.
 */
export async function addBlockerToList(
  seriesId: number,
  options: AddBlockerOptions = {},
): Promise<AddBlockerResult> {
  if (!Number.isInteger(seriesId) || seriesId <= 0) {
    return {
      title: options.title || '',
      added: false,
      alreadyInList: false,
      anilist: false,
      mal: false,
      local: false,
      aniListId: 0,
      episodeCount: 0,
      errors: ['ID de serie inválido'],
    };
  }

  let resolvedMalId = options.malId;
  let title = options.title?.trim() || '';
  let format = options.format;
  let cover = options.cover;
  let episodes = options.episodes && options.episodes > 0 ? options.episodes : undefined;
  let startDate = options.startDate;

  if (!title || !cover || !startDate || !resolvedMalId) {
    const details = await resolveAnime(seriesId).catch(() => null);
    if (details) {
      if (!title) title = details.title;
      if (!format) format = details.type;
      if (!cover) cover = details.cover || undefined;
      if (!episodes && details.episodes) episodes = details.episodes;
      if (!startDate) startDate = details.startDate;
      if (!resolvedMalId && details.malId) resolvedMalId = details.malId;
    }
  }

  if (!resolvedMalId) {
    resolvedMalId = (await resolveMalIdByAniListId(seriesId)) ?? undefined;
  }

  if (!options.skipDuplicateCheck) {
    const lists = await getUserListIdSets();
    const inAnilist = lists.anilistConnected
      ? lists.anilistLoaded
        ? lists.anilistIds.has(seriesId)
        : await isInUserList(seriesId, 'ANIME')
      : false;
    const inMal =
      lists.malConnected && resolvedMalId
        ? lists.malLoaded
          ? lists.malIds.has(resolvedMalId)
          : await isMalInUserList(resolvedMalId)
        : false;
    if (inAnilist || inMal) {
      return {
        title: title || `ID ${seriesId}`,
        added: false,
        alreadyInList: true,
        anilist: false,
        mal: false,
        local: false,
        aniListId: seriesId,
        malId: resolvedMalId,
        episodeCount: 0,
        errors: [],
      };
    }
  }

  const finalTitle = title || `ID ${seriesId}`;
  const rec = recordFromPartial({
    aniListId: seriesId,
    malId: resolvedMalId,
    title: finalTitle,
    type: normalizeAnimeFormat(format),
    country: 'JP',
    cover: cover || null,
    episodes: episodes ?? null,
    startDate,
    externalUrl: `https://anilist.co/anime/${seriesId}`,
  });

  const res = await addSeriesToAllTrackers(rec, 0, 'watching');
  const added = res.anilist || res.mal || res.local;
  return {
    ...res,
    title: finalTitle,
    added,
    alreadyInList: false,
  };
}
