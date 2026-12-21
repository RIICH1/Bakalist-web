import { getStoredToken } from '../api';
import { isNativeRuntime } from '../nativeHttp';

const BAKA_UPDATES_API = 'https://api.mangaupdates.com/v1';
const BAKA_UPDATES_ID_CACHE_KEY = 'bakalist-mu-id-cache-v1';

const memoryIdCache = new Map<string, string | null>();
let cacheLoaded = false;

export interface BakaUpdatesSyncResult {
  ok: boolean;
  status: number;
  authError?: boolean;
  addedToList?: boolean;
  error?: string;
}

function loadIdCache(): void {
  if (cacheLoaded) return;
  cacheLoaded = true;
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = JSON.parse(localStorage.getItem(BAKA_UPDATES_ID_CACHE_KEY) || '{}') as Record<
      string,
      string | null
    >;
    if (!raw || typeof raw !== 'object') return;
    for (const [k, v] of Object.entries(raw)) {
      if (v === null || typeof v === 'string') {
        memoryIdCache.set(k, v);
      }
    }
  } catch {
    // Ignore malformed cache
  }
}

function saveIdCache(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const out: Record<string, string | null> = {};
    const entries = Array.from(memoryIdCache.entries()).slice(-200);
    for (const [k, v] of entries) {
      out[k] = v;
    }
    localStorage.setItem(BAKA_UPDATES_ID_CACHE_KEY, JSON.stringify(out));
  } catch {
    // Ignore storage quota errors
  }
}

function parsePositiveInt(raw: string | number): number | null {
  const n = typeof raw === 'number' ? raw : Number.parseFloat(String(raw).trim());
  if (!Number.isFinite(n) || n <= 0) return null;
  return Math.floor(n);
}

/**
 * Extracts a numeric MangaUpdates series ID from a URL like
 * `https://www.mangaupdates.com/series/1234567/title` or a raw ID string.
 */
export function extractBakaUpdatesId(input?: string | number | null): string | null {
  if (input === null || input === undefined) return null;
  const raw = String(input).trim();
  if (!raw) return null;
  if (/^\d+$/.test(raw) && Number(raw) > 0) return raw;
  const urlMatch = raw.match(/mangaupdates\.com\/series\/(\d+)/i);
  if (urlMatch?.[1]) return urlMatch[1];
  return null;
}

/**
 * Resolves a MangaUpdates / Baka-Updates numeric series ID by title.
 * Uses the real `/v1/series/search` endpoint (field `series_id`) and caches results locally.
 */
export async function findBakaUpdatesId(title: string): Promise<string | null> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const cacheKey = cleanTitle.toLowerCase();
  loadIdCache();
  if (memoryIdCache.has(cacheKey)) {
    return memoryIdCache.get(cacheKey) ?? null;
  }

  try {
    const res = await fetch(`${BAKA_UPDATES_API}/series/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ search: cleanTitle, perpage: 1 }),
    });
    if (!res.ok) {
      return null;
    }
    const json = (await res.json()) as {
      results?: Array<{ record?: { series_id?: number; id?: number } }>;
    };
    const record = json.results?.[0]?.record;
    const rawId = record?.series_id ?? record?.id ?? null;
    const resolved = rawId ? String(rawId) : null;
    memoryIdCache.set(cacheKey, resolved);
    saveIdCache();
    return resolved;
  } catch {
    return null;
  }
}

async function postMuEndpoint(
  directPath: '/lists/series/update' | '/lists/series',
  proxyPath: '/api/lists/series/update' | '/api/lists/series',
  token: string,
  body: string,
): Promise<{ ok: boolean; status: number; error?: string }> {
  try {
    const res = await fetch(`${BAKA_UPDATES_API}${directPath}`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
    });
    if (res.ok) {
      return { ok: true, status: res.status };
    }
    // Auth errors or bad payload are authoritative from MU directly
    if (res.status === 401 || res.status === 403 || res.status === 400 || res.status === 404) {
      return { ok: false, status: res.status, error: `HTTP ${res.status}` };
    }
  } catch {
    // Fall back to local backend proxy on web if CORS/network blocks direct fetch
  }

  if (!isNativeRuntime()) {
    try {
      const proxyRes = await fetch(proxyPath, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body,
      });
      return {
        ok: proxyRes.ok,
        status: proxyRes.status,
        error: proxyRes.ok ? undefined : `HTTP ${proxyRes.status}`,
      };
    } catch (err) {
      return {
        ok: false,
        status: 0,
        error: err instanceof Error ? err.message : 'Network error',
      };
    }
  }

  return { ok: false, status: 0, error: 'Network error' };
}

/**
 * Updates reading progress in Baka-Updates (MangaUpdates API v1).
 * 1. Tries `POST /v1/lists/series/update` with the array payload expected by MU v1.
 * 2. If MU replies 400/404 (series not on user list yet), automatically adds it
 *    to Reading List (`list_id: 0`) via `POST /v1/lists/series`.
 * 3. Returns explicit HTTP status & authError flag so callers never swallow 401/403 silently.
 */
export async function updateBakaUpdatesProgress(
  token: string | null | undefined,
  seriesId: string | number,
  chapterNumber: string | number,
  listId?: number,
): Promise<BakaUpdatesSyncResult> {
  const cleanToken = (token?.trim() || getStoredToken()?.trim() || '').trim();
  if (!cleanToken) {
    return { ok: false, status: 401, authError: true, error: 'Sin token de MangaUpdates' };
  }

  const numericSeriesId = parsePositiveInt(seriesId);
  const numericChapter = parsePositiveInt(chapterNumber);
  if (!numericSeriesId || numericChapter === null) {
    return { ok: false, status: 0, error: 'ID de serie o capítulo inválido' };
  }

  const resolvedListId =
    typeof listId === 'number' && Number.isFinite(listId) ? listId : 0;

  const updateBody = JSON.stringify([
    {
      series: { id: numericSeriesId },
      ...(typeof listId === 'number' && Number.isFinite(listId) ? { list_id: listId } : {}),
      status: { chapter: numericChapter },
    },
  ]);

  const updateRes = await postMuEndpoint(
    '/lists/series/update',
    '/api/lists/series/update',
    cleanToken,
    updateBody,
  );

  if (updateRes.ok) {
    console.log('[MU] subido cap', numericChapter, 'status=', updateRes.status);
    return { ok: true, status: updateRes.status };
  }

  if (updateRes.status === 401 || updateRes.status === 403) {
    console.warn('[MU] error de autenticación', updateRes.status);
    return { ok: false, status: updateRes.status, authError: true, error: updateRes.error };
  }

  // Series may not exist on the user's MU list yet — add it to Reading List automatically
  if (updateRes.status === 400 || updateRes.status === 404) {
    const addBody = JSON.stringify([
      {
        series: { id: numericSeriesId },
        list_id: resolvedListId,
        status: { chapter: numericChapter },
      },
    ]);
    const addRes = await postMuEndpoint(
      '/lists/series',
      '/api/lists/series',
      cleanToken,
      addBody,
    );
    console.log('[MU] alta en lista cap', numericChapter, 'status=', addRes.status);
    if (addRes.ok) {
      return { ok: true, status: addRes.status, addedToList: true };
    }
    return {
      ok: false,
      status: addRes.status,
      authError: addRes.status === 401 || addRes.status === 403,
      error: addRes.error,
    };
  }

  return { ok: false, status: updateRes.status, error: updateRes.error };
}
