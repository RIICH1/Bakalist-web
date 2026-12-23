import { requestJson } from '../nativeHttp';
import { getUserAnimeList } from './anilist-token';
import { readStoredUserSettings } from './user-settings-storage';

const ANILIST_URL = 'https://graphql.anilist.co';
const DIRECT_PREQUEL_CACHE_KEY = 'bakalist-direct-prequel-v2';
const CACHE_TTL_MS = 30 * 24 * 60 * 60 * 1000;

export interface DirectPrequelInfo {
  id: number;
  malId?: number;
  title: string;
  format?: string;
  episodes: number;
  chapters: number;
  coverImage?: string;
  startDate?: string;
}

export interface FranchiseBlock {
  seriesId: number;
  title: string;
  isBlocked: boolean;
  blockedBy: {
    seriesId: number;
    malId?: number;
    title: string;
    format?: string;
    progress: number;
    total: number;
    inList: boolean;
    coverImage?: string;
    startDate?: string;
  } | null;
}

interface ListEntrySnapshot {
  progress: number;
  episodes?: number | null;
  status: 'CURRENT' | 'PLANNING' | 'COMPLETED' | 'PAUSED' | 'DROPPED' | 'OTHER';
}

interface CachedPrequel {
  ts: number;
  prequel: DirectPrequelInfo | null;
  title: string;
  format?: string;
}

const memCache = new Map<string, CachedPrequel>();

function readCache(key: string): CachedPrequel | null {
  const mem = memCache.get(key);
  if (mem && Date.now() - mem.ts < CACHE_TTL_MS) return mem;
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(DIRECT_PREQUEL_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, CachedPrequel>;
    const hit = map[key];
    if (hit && Date.now() - hit.ts < CACHE_TTL_MS) {
      memCache.set(key, hit);
      return hit;
    }
  } catch {
    // Ignore storage errors
  }
  return null;
}

function writeCache(key: string, entry: CachedPrequel): void {
  memCache.set(key, entry);
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(DIRECT_PREQUEL_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, CachedPrequel>) : {};
    map[key] = entry;
    const keys = Object.keys(map);
    if (keys.length > 500) {
      keys
        .sort((a, b) => (map[a]?.ts || 0) - (map[b]?.ts || 0))
        .slice(0, 150)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(DIRECT_PREQUEL_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

const PREQUEL_QUERY = `
  query ($id: Int!, $type: MediaType!) {
    Media(id: $id, type: $type) {
      id
      format
      title { romaji english }
      relations {
        edges {
          relationType
          node {
            id
            idMal
            type
            format
            episodes
            chapters
            title { romaji english }
            coverImage { large }
            startDate { year month day }
          }
        }
      }
    }
  }
`;

interface PrequelResponse {
  data?: {
    Media?: {
      id?: number;
      format?: string | null;
      title?: { romaji?: string | null; english?: string | null } | null;
      relations?: {
        edges?: Array<{
          relationType?: string;
          node?: {
            id?: number;
            idMal?: number | null;
            type?: string;
            format?: string | null;
            episodes?: number | null;
            chapters?: number | null;
            title?: { romaji?: string | null; english?: string | null } | null;
            coverImage?: { large?: string | null } | null;
            startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
          } | null;
        }>;
      } | null;
    } | null;
  };
}

function formatPrequelStartDate(
  d?: { year?: number | null; month?: number | null; day?: number | null } | null,
): string | undefined {
  if (!d?.year) return undefined;
  const y = String(d.year);
  if (!d.month) return y;
  const m = String(d.month).padStart(2, '0');
  if (!d.day) return `${y}-${m}`;
  return `${y}-${m}-${String(d.day).padStart(2, '0')}`;
}

/**
 * Fetches and caches (30d) the direct PREQUEL/PARENT of a media entry (same type only).
 * Skips compilation movies when the current entry is a TV/TV_SHORT series.
 */
export async function getDirectPrequel(
  seriesId: number,
  type: 'ANIME' | 'MANGA' = 'ANIME',
): Promise<{ title: string; prequel: DirectPrequelInfo | null }> {
  if (!Number.isInteger(seriesId) || seriesId <= 0) {
    return { title: '', prequel: null };
  }
  const key = `${type}:${seriesId}`;
  const cached = readCache(key);
  if (cached) {
    return { title: cached.title, prequel: cached.prequel };
  }

  try {
    const res = await requestJson<PrequelResponse>(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: { query: PREQUEL_QUERY, variables: { id: seriesId, type } },
      timeoutMs: 8000,
    });
    const media = res?.data?.Media;
    if (!media?.id) return { title: '', prequel: null };

    const title = media.title?.english?.trim() || media.title?.romaji?.trim() || '';
    const mediaFormat = media.format || undefined;
    const validRel = new Set(['PREQUEL', 'PARENT']);

    const prequelEdge = (media.relations?.edges ?? []).find((e) => {
      if (!e?.relationType || !validRel.has(e.relationType)) return false;
      const node = e.node;
      if (!node?.id || node.type !== type) return false;
      // Ignore compilation movies when evaluating a TV season
      if (node.format === 'MOVIE' && (mediaFormat === 'TV' || mediaFormat === 'TV_SHORT')) {
        return false;
      }
      return true;
    });

    const prequel: DirectPrequelInfo | null = prequelEdge?.node?.id
      ? {
          id: prequelEdge.node.id,
          malId:
            typeof prequelEdge.node.idMal === 'number' && prequelEdge.node.idMal > 0
              ? prequelEdge.node.idMal
              : undefined,
          title:
            prequelEdge.node.title?.english?.trim() ||
            prequelEdge.node.title?.romaji?.trim() ||
            `ID ${prequelEdge.node.id}`,
          format: prequelEdge.node.format || undefined,
          episodes: prequelEdge.node.episodes ?? 0,
          chapters: prequelEdge.node.chapters ?? 0,
          coverImage: prequelEdge.node.coverImage?.large || undefined,
          startDate: formatPrequelStartDate(prequelEdge.node.startDate),
        }
      : null;

    writeCache(key, { ts: Date.now(), title, format: mediaFormat, prequel });
    return { title, prequel };
  } catch {
    return { title: '', prequel: null };
  }
}

/**
 * Evaluates a FranchiseBlock synchronously against already-loaded user list maps.
 * Zero extra API calls when the user advances S1 -> S2 unlocks immediately.
 */
export function evaluateFranchiseBlock(
  seriesId: number,
  title: string,
  prequel: DirectPrequelInfo | null,
  byAniListId: Map<number, ListEntrySnapshot>,
  byMalId: Map<number, ListEntrySnapshot>,
  type: 'ANIME' | 'MANGA' = 'ANIME',
): FranchiseBlock {
  if (!prequel) {
    return { seriesId, title, isBlocked: false, blockedBy: null };
  }

  const entry =
    byAniListId.get(prequel.id) ??
    (prequel.malId ? byMalId.get(prequel.malId) : undefined);
  const total =
    (type === 'ANIME' ? entry?.episodes || prequel.episodes : prequel.chapters) || 0;

  if (!entry) {
    return {
      seriesId,
      title,
      isBlocked: true,
      blockedBy: {
        seriesId: prequel.id,
        malId: prequel.malId,
        title: prequel.title,
        format: prequel.format,
        progress: 0,
        total,
        inList: false,
        coverImage: prequel.coverImage,
        startDate: prequel.startDate,
      },
    };
  }

  if (entry.status !== 'COMPLETED') {
    return {
      seriesId,
      title,
      isBlocked: true,
      blockedBy: {
        seriesId: prequel.id,
        malId: prequel.malId,
        title: prequel.title,
        format: prequel.format,
        progress: entry.progress,
        total,
        inList: true,
        coverImage: prequel.coverImage,
        startDate: prequel.startDate,
      },
    };
  }

  return { seriesId, title, isBlocked: false, blockedBy: null };
}

/**
 * Standalone helper checking if a series is blocked by an incomplete direct prequel on AniList.
 */
export async function checkFranchiseBlock(
  seriesId: number,
  type: 'ANIME' | 'MANGA' = 'ANIME',
): Promise<FranchiseBlock> {
  const { title, prequel } = await getDirectPrequel(seriesId, type);
  if (!prequel) {
    return { seriesId, title, isBlocked: false, blockedBy: null };
  }

  const token = readStoredUserSettings().anilistToken?.trim() || '';
  if (!token) {
    return { seriesId, title, isBlocked: false, blockedBy: null };
  }

  try {
    const res = await getUserAnimeList(token);
    const byAl = new Map<number, ListEntrySnapshot>();
    const byMal = new Map<number, ListEntrySnapshot>();
    for (const g of res.lists) {
      for (const e of g.entries) {
        const snap: ListEntrySnapshot = {
          progress: e.progress,
          episodes: e.episodes,
          status:
            e.status === 'COMPLETED'
              ? 'COMPLETED'
              : e.status === 'CURRENT' || e.status === 'REPEATING'
                ? 'CURRENT'
                : e.status === 'PLANNING'
                  ? 'PLANNING'
                  : e.status === 'PAUSED'
                    ? 'PAUSED'
                    : e.status === 'DROPPED'
                      ? 'DROPPED'
                      : 'OTHER',
        };
        byAl.set(e.mediaId, snap);
        if (e.idMal) byMal.set(e.idMal, snap);
      }
    }
    return evaluateFranchiseBlock(seriesId, title, prequel, byAl, byMal, type);
  } catch {
    return { seriesId, title, isBlocked: false, blockedBy: null };
  }
}
