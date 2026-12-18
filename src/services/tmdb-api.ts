import { requestJson } from '../nativeHttp';
import { getStoredRegion, getStoredTmdbKey } from './user-settings-storage';

export interface StreamProvider {
  providerId: number;
  name: string;
  logoUrl: string;
  type: 'stream' | 'rent' | 'buy';
}

interface TmdbSearchTvResponse {
  results?: Array<{ id?: number; name?: string; poster_path?: string | null }>;
}

interface TmdbProviderEntry {
  provider_id?: number;
  provider_name?: string;
  logo_path?: string | null;
}

interface TmdbWatchProvidersResponse {
  results?: Record<
    string,
    {
      flatrate?: TmdbProviderEntry[];
      rent?: TmdbProviderEntry[];
      buy?: TmdbProviderEntry[];
    }
  >;
}

const TMDB_BASE = 'https://api.themoviedb.org/3';
const TMDB_IMG_BASE = 'https://image.tmdb.org/t/p/w92';
const TMDB_POSTER_BASE = 'https://image.tmdb.org/t/p/w342';

let cachedKey: string | null | undefined;
const tvMatchCache = new Map<string, { id: number; posterUrl: string | null } | null>();

export function clearTmdbKeyCache(): void {
  cachedKey = undefined;
  tvMatchCache.clear();
}

export function getTmdbKey(): string | null {
  if (cachedKey !== undefined) return cachedKey;
  cachedKey = getStoredTmdbKey();
  return cachedKey;
}

export function getConfiguredRegion(): string {
  return getStoredRegion();
}

export async function findTmdbShow(
  title: string,
  signal?: AbortSignal,
): Promise<{ id: number; posterUrl: string | null } | null> {
  const key = getTmdbKey();
  const cleanTitle = title.trim();
  if (!key || !cleanTitle) return null;

  const cacheKey = cleanTitle.toLowerCase();
  if (tvMatchCache.has(cacheKey)) {
    return tvMatchCache.get(cacheKey) ?? null;
  }

  try {
    const url = `${TMDB_BASE}/search/tv?api_key=${encodeURIComponent(key)}&language=es-AR&query=${encodeURIComponent(cleanTitle)}`;
    const data = await requestJson<TmdbSearchTvResponse>(url, {
      timeoutMs: 10000,
      signal,
    });
    const first = data?.results?.[0];
    const validId = typeof first?.id === 'number' && Number.isFinite(first.id) ? first.id : null;
    if (!validId) {
      tvMatchCache.set(cacheKey, null);
      return null;
    }
    const match = {
      id: validId,
      posterUrl: first?.poster_path ? `${TMDB_POSTER_BASE}${first.poster_path}` : null,
    };
    tvMatchCache.set(cacheKey, match);
    return match;
  } catch {
    return null;
  }
}

export async function searchTmdbTvId(
  title: string,
  signal?: AbortSignal,
): Promise<number | null> {
  const match = await findTmdbShow(title, signal);
  return match?.id ?? null;
}

export const findTmdbId = searchTmdbTvId;

export async function getStreamsInRegion(
  tmdbId: number,
  region = getConfiguredRegion(),
  signal?: AbortSignal,
): Promise<StreamProvider[]> {
  const key = getTmdbKey();
  if (!key || !tmdbId) return [];

  try {
    const url = `${TMDB_BASE}/tv/${encodeURIComponent(String(tmdbId))}/watch/providers?api_key=${encodeURIComponent(key)}`;
    const data = await requestJson<TmdbWatchProvidersResponse>(url, {
      timeoutMs: 10000,
      signal,
    });
    const regionData = data?.results?.[region.toUpperCase()];
    if (!regionData) return [];

    const out: StreamProvider[] = [];
    const seen = new Set<number>();

    const appendGroup = (entries: TmdbProviderEntry[] | undefined, type: StreamProvider['type']) => {
      if (!Array.isArray(entries)) return;
      for (const p of entries) {
        const providerId = p.provider_id;
        const name = p.provider_name?.trim();
        if (typeof providerId !== 'number' || !name || seen.has(providerId)) continue;
        seen.add(providerId);
        out.push({
          providerId,
          name,
          logoUrl: p.logo_path ? `${TMDB_IMG_BASE}${p.logo_path}` : '',
          type,
        });
      }
    };

    appendGroup(regionData.flatrate, 'stream');
    appendGroup(regionData.rent, 'rent');
    appendGroup(regionData.buy, 'buy');
    return out;
  } catch {
    return [];
  }
}

export const getStreamsByRegion = getStreamsInRegion;
export const getStreamsInArgentina = getStreamsInRegion;

