import { requestJson } from '../nativeHttp';

const ANILIST_URL = 'https://graphql.anilist.co';
const FRANCHISE_CACHE_KEY = 'bakalist-franchise-chain-v1';
const FRANCHISE_TTL_MS = 24 * 60 * 60 * 1000;
const MAX_FRANCHISE_DEPTH = 10;

export interface FranchiseDate {
  year?: number | null;
  month?: number | null;
  day?: number | null;
}

export interface FranchiseNode {
  id: number;
  malId?: number;
  title: { romaji: string; english?: string };
  type: 'ANIME' | 'MANGA';
  format?: string;
  episodes?: number;
  status: string;
  coverImage?: { large: string };
  startDate?: FranchiseDate;
  startDateStr?: string;
  relationType?: string;
}

interface AniListFranchiseMedia {
  id?: number;
  idMal?: number | null;
  title?: { romaji?: string | null; english?: string | null } | null;
  type?: string;
  format?: string | null;
  episodes?: number | null;
  status?: string | null;
  coverImage?: { large?: string | null } | null;
  startDate?: FranchiseDate | null;
  relations?: {
    edges?: Array<{
      relationType?: string;
      node?: {
        id?: number;
        idMal?: number | null;
        title?: { romaji?: string | null; english?: string | null } | null;
        type?: string;
        format?: string | null;
        episodes?: number | null;
        status?: string | null;
        coverImage?: { large?: string | null } | null;
        startDate?: FranchiseDate | null;
      } | null;
    }>;
  } | null;
}

interface AniListFranchiseResponse {
  data?: {
    Media?: AniListFranchiseMedia | null;
  };
}

interface CachedRoot {
  ts: number;
  node: FranchiseNode | null;
}

const rootMemCache = new Map<string, CachedRoot>();

function formatStartDate(d?: FranchiseDate | null): string | undefined {
  if (!d?.year) return undefined;
  const y = String(d.year).padStart(4, '0');
  const m = String(d.month || 1).padStart(2, '0');
  const day = String(d.day || 1).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function compareStartDate(a?: FranchiseDate | null, b?: FranchiseDate | null): number {
  const ya = a?.year || 9999;
  const yb = b?.year || 9999;
  if (ya !== yb) return ya - yb;
  const ma = a?.month || 12;
  const mb = b?.month || 12;
  if (ma !== mb) return ma - mb;
  const da = a?.day || 31;
  const db = b?.day || 31;
  return da - db;
}

function readRootCache(key: string): CachedRoot | null {
  const mem = rootMemCache.get(key);
  if (mem && Date.now() - mem.ts < FRANCHISE_TTL_MS) return mem;
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(FRANCHISE_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, CachedRoot>;
    const hit = map[key];
    if (hit && Date.now() - hit.ts < FRANCHISE_TTL_MS) {
      rootMemCache.set(key, hit);
      return hit;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeRootCache(key: string, node: FranchiseNode | null): void {
  const entry: CachedRoot = { ts: Date.now(), node };
  rootMemCache.set(key, entry);
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(FRANCHISE_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, CachedRoot>) : {};
    map[key] = entry;
    const keys = Object.keys(map);
    if (keys.length > 150) {
      keys
        .sort((a, b) => (map[a]?.ts || 0) - (map[b]?.ts || 0))
        .slice(0, 50)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(FRANCHISE_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

const FRANCHISE_QUERY = `
  query ($id: Int!, $type: MediaType!) {
    Media(id: $id, type: $type) {
      id
      idMal
      title { romaji english }
      type
      format
      episodes
      status
      coverImage { large }
      startDate { year month day }
      relations {
        edges {
          relationType
          node {
            id
            idMal
            title { romaji english }
            type
            format
            episodes
            status
            coverImage { large }
            startDate { year month day }
          }
        }
      }
    }
  }
`;

export function getPreferredFranchiseTitle(node: FranchiseNode): string {
  return node.title.english?.trim() || node.title.romaji.trim() || `ID ${node.id}`;
}

/**
 * Walks backwards along PREQUEL and PARENT relations (same media type) picking the oldest
 * entry by startDate at each step, and returns ONLY the root node of the franchise.
 * If the series itself has no prequel, returns that series node (root.id === mediaId).
 */
export async function getFranchiseRoot(
  mediaId: number,
  type: 'ANIME' | 'MANGA' = 'ANIME',
  maxDepth = MAX_FRANCHISE_DEPTH,
): Promise<FranchiseNode | null> {
  if (!Number.isInteger(mediaId) || mediaId <= 0) return null;
  const cacheKey = `root:${type}:${mediaId}`;
  const cached = readRootCache(cacheKey);
  if (cached) return cached.node;

  let currentId = mediaId;
  let root: FranchiseNode | null = null;
  const visited = new Set<number>();
  const validRelations = new Set(['PREQUEL', 'PARENT']);

  for (let depth = 0; depth < maxDepth; depth++) {
    if (visited.has(currentId)) break;
    visited.add(currentId);

    let data: AniListFranchiseResponse | null = null;
    try {
      data = await requestJson<AniListFranchiseResponse>(ANILIST_URL, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
        body: { query: FRANCHISE_QUERY, variables: { id: currentId, type } },
        timeoutMs: 8000,
      });
    } catch (err) {
      console.warn('[Franchise] Error buscando raíz desde', currentId, err);
      break;
    }

    const media = data?.data?.Media;
    if (!media?.id) break;

    const currentNode: FranchiseNode = {
      id: media.id,
      malId: typeof media.idMal === 'number' && media.idMal > 0 ? media.idMal : undefined,
      title: {
        romaji: media.title?.romaji?.trim() || media.title?.english?.trim() || `ID ${media.id}`,
        english: media.title?.english?.trim() || undefined,
      },
      type,
      format: media.format || undefined,
      episodes: typeof media.episodes === 'number' ? media.episodes : undefined,
      status: media.status || 'UNKNOWN',
      coverImage: media.coverImage?.large ? { large: media.coverImage.large } : undefined,
      startDate: media.startDate ?? undefined,
      startDateStr: formatStartDate(media.startDate),
    };

    const prequelEdges = (media.relations?.edges ?? []).filter(
      (e) =>
        Boolean(e?.relationType && validRelations.has(e.relationType)) &&
        Boolean(e?.node?.id) &&
        e?.node?.type === type &&
        !visited.has(e.node!.id!),
    );

    if (prequelEdges.length === 0) {
      root = currentNode;
      break;
    }

    // Pick the oldest prequel by startDate
    prequelEdges.sort((a, b) => compareStartDate(a.node?.startDate, b.node?.startDate));
    const oldest = prequelEdges[0].node!;
    root = {
      id: oldest.id!,
      malId: typeof oldest.idMal === 'number' && oldest.idMal > 0 ? oldest.idMal : undefined,
      title: {
        romaji: oldest.title?.romaji?.trim() || oldest.title?.english?.trim() || `ID ${oldest.id}`,
        english: oldest.title?.english?.trim() || undefined,
      },
      type,
      format: oldest.format || undefined,
      episodes: typeof oldest.episodes === 'number' ? oldest.episodes : undefined,
      status: oldest.status || 'UNKNOWN',
      coverImage: oldest.coverImage?.large ? { large: oldest.coverImage.large } : undefined,
      startDate: oldest.startDate ?? undefined,
      startDateStr: formatStartDate(oldest.startDate),
      relationType: prequelEdges[0].relationType,
    };
    currentId = oldest.id!;
  }

  writeRootCache(cacheKey, root);
  return root;
}

export async function isFranchiseRoot(
  mediaId: number,
  type: 'ANIME' | 'MANGA' = 'ANIME',
): Promise<boolean> {
  const root = await getFranchiseRoot(mediaId, type);
  return root?.id === mediaId;
}
