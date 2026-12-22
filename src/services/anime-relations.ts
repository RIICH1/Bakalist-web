import { requestJson } from '../nativeHttp';

const ANILIST_URL = 'https://graphql.anilist.co';
const RELATIONS_CACHE_KEY = 'bakalist-anilist-relations-v1';
const RELATIONS_TTL_MS = 24 * 60 * 60 * 1000;

export interface RelatedMedia {
  id: number;
  idMal?: number;
  title: { romaji: string; english?: string };
  type: 'ANIME' | 'MANGA';
  format?: string;
  episodes?: number;
  chapters?: number;
  status: string;
  coverImage?: { large: string };
  relationType: string;
}

interface AniListRelationsResponse {
  data?: {
    Media?: {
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
            chapters?: number | null;
            status?: string | null;
            coverImage?: { large?: string | null } | null;
          } | null;
        }>;
      } | null;
    } | null;
  };
}

interface CachedRelations {
  ts: number;
  items: RelatedMedia[];
}

const memCache = new Map<string, CachedRelations>();

function readCache(key: string): RelatedMedia[] | null {
  const mem = memCache.get(key);
  if (mem && Date.now() - mem.ts < RELATIONS_TTL_MS) return mem.items;
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(RELATIONS_CACHE_KEY);
    if (!raw) return null;
    const map = JSON.parse(raw) as Record<string, CachedRelations>;
    const hit = map[key];
    if (hit && Date.now() - hit.ts < RELATIONS_TTL_MS && Array.isArray(hit.items)) {
      memCache.set(key, hit);
      return hit.items;
    }
  } catch {
    // Ignore storage read errors
  }
  return null;
}

function writeCache(key: string, items: RelatedMedia[]): void {
  const entry: CachedRelations = { ts: Date.now(), items };
  memCache.set(key, entry);
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(RELATIONS_CACHE_KEY);
    const map = raw ? (JSON.parse(raw) as Record<string, CachedRelations>) : {};
    map[key] = entry;
    const keys = Object.keys(map);
    if (keys.length > 150) {
      keys
        .sort((a, b) => (map[a]?.ts || 0) - (map[b]?.ts || 0))
        .slice(0, 50)
        .forEach((k) => delete map[k]);
    }
    localStorage.setItem(RELATIONS_CACHE_KEY, JSON.stringify(map));
  } catch {
    // Ignore quota errors
  }
}

const RELATIONS_QUERY = `
  query ($id: Int!, $type: MediaType!) {
    Media(id: $id, type: $type) {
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
            chapters
            status
            coverImage { large }
          }
        }
      }
    }
  }
`;

const SEARCH_ID_QUERY = `
  query ($search: String!, $type: MediaType!) {
    Media(search: $search, type: $type) {
      id
    }
  }
`;

export function getPreferredSequelTitle(media: RelatedMedia): string {
  return media.title.english?.trim() || media.title.romaji.trim() || `ID ${media.id}`;
}

export async function getRelatedMedia(
  mediaId: number,
  type: 'ANIME' | 'MANGA',
): Promise<RelatedMedia[]> {
  if (!Number.isInteger(mediaId) || mediaId <= 0) return [];
  const cacheKey = `${type}:${mediaId}`;
  const cached = readCache(cacheKey);
  if (cached) return cached;

  try {
    const res = await requestJson<AniListRelationsResponse>(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: { query: RELATIONS_QUERY, variables: { id: mediaId, type } },
      timeoutMs: 10000,
    });

    const edges = res?.data?.Media?.relations?.edges ?? [];
    const items: RelatedMedia[] = [];
    for (const edge of edges) {
      const node = edge?.node;
      if (!node?.id || !edge?.relationType) continue;
      const nodeType = node.type === 'MANGA' ? 'MANGA' : 'ANIME';
      items.push({
        id: node.id,
        idMal: typeof node.idMal === 'number' && node.idMal > 0 ? node.idMal : undefined,
        title: {
          romaji: node.title?.romaji?.trim() || node.title?.english?.trim() || `ID ${node.id}`,
          english: node.title?.english?.trim() || undefined,
        },
        type: nodeType,
        format: node.format || undefined,
        episodes: typeof node.episodes === 'number' ? node.episodes : undefined,
        chapters: typeof node.chapters === 'number' ? node.chapters : undefined,
        status: node.status || 'UNKNOWN',
        coverImage: node.coverImage?.large ? { large: node.coverImage.large } : undefined,
        relationType: edge.relationType,
      });
    }

    writeCache(cacheKey, items);
    return items;
  } catch (err) {
    console.warn('[Relations] Error consultando AniList relations:', mediaId, type, err);
    return [];
  }
}

/**
 * Filters ONLY direct sequels (SEQUEL or CONTINUATION), ignoring spin-offs, side stories, etc.
 * Optionally restricts to the same media type (ANIME -> ANIME, MANGA -> MANGA).
 */
export function getSequels(
  related: RelatedMedia[],
  expectedType?: 'ANIME' | 'MANGA',
): RelatedMedia[] {
  const validTypes = new Set(['SEQUEL', 'CONTINUATION']);
  return related.filter(
    (r) =>
      validTypes.has(r.relationType) &&
      (!expectedType || r.type === expectedType),
  );
}

/**
 * Resolves an AniList media ID by title (used when the manga reader doesn't already know aniListId).
 */
export async function resolveAniListMediaByTitle(
  title: string,
  type: 'ANIME' | 'MANGA',
): Promise<number | null> {
  const clean = title.trim();
  if (!clean) return null;
  try {
    const res = await requestJson<{ data?: { Media?: { id?: number } | null } }>(ANILIST_URL, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json', Accept: 'application/json' },
      body: { query: SEARCH_ID_QUERY, variables: { search: clean, type } },
      timeoutMs: 8000,
    });
    const id = res?.data?.Media?.id;
    return typeof id === 'number' && id > 0 ? id : null;
  } catch {
    return null;
  }
}
