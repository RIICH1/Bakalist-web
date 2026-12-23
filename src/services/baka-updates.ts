import { getStoredToken } from '../api';
import { isNativeRuntime } from '../nativeHttp';

const BAKA_UPDATES_API = 'https://api.mangaupdates.com/v1';
const BAKA_UPDATES_ID_CACHE_KEY = 'bakalist-mu-id-cache-v1';

const memoryIdCache = new Map<string, string>();
let cacheLoaded = false;

export interface BakaUpdatesSyncResult {
  ok: boolean;
  status: number;
  authError?: boolean;
  addedToList?: boolean;
  error?: string;
  responseBody?: string;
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
      if (typeof v === 'string' && /^\d+$/.test(v.trim()) && Number(v) > 0) {
        memoryIdCache.set(k, v.trim());
      }
    }
  } catch {
    // Ignore malformed cache
  }
}

function saveIdCache(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const out: Record<string, string> = {};
    const entries = Array.from(memoryIdCache.entries()).slice(-400);
    for (const [k, v] of entries) {
      out[k] = v;
    }
    localStorage.setItem(BAKA_UPDATES_ID_CACHE_KEY, JSON.stringify(out));
  } catch {
    // Ignore storage quota errors
  }
}

export function saveBakaUpdatesId(key: string, buId: string | number): void {
  const cleanKey = key.trim().toLowerCase();
  const cleanId = extractBakaUpdatesId(buId);
  if (!cleanKey || !cleanId) return;
  loadIdCache();
  memoryIdCache.set(cleanKey, cleanId);
  saveIdCache();
}

export function getSavedBakaUpdatesId(key: string): string | null {
  const cleanKey = key.trim().toLowerCase();
  if (!cleanKey) return null;
  loadIdCache();
  return memoryIdCache.get(cleanKey) ?? null;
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
 * Searches top 5 results preferring an exact title match (never caches transient misses).
 */
export async function findBakaUpdatesId(title: string): Promise<string | null> {
  const cleanTitle = title.trim();
  if (!cleanTitle) return null;
  const cacheKey = cleanTitle.toLowerCase();
  const cached = getSavedBakaUpdatesId(cacheKey);
  if (cached) {
    return cached;
  }

  try {
    const res = await fetch(`${BAKA_UPDATES_API}/series/search`, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: JSON.stringify({ search: cleanTitle, perpage: 5 }),
    });
    if (!res.ok) {
      console.warn('[BU-resolve] Search failed:', res.status, 'for', cleanTitle);
      return null;
    }
    const json = (await res.json()) as {
      results?: Array<{ record?: { series_id?: number; id?: number; title?: string } }>;
    };
    const results = json.results || [];
    const exact = results.find(
      (r) => r.record?.title?.trim().toLowerCase() === cacheKey,
    );
    const picked = exact?.record ?? results[0]?.record;
    const rawId = picked?.series_id ?? picked?.id ?? null;
    const resolved = rawId ? String(rawId) : null;
    if (resolved) {
      console.log(
        '[BU-resolve]',
        exact ? 'Match exacto:' : 'Mejor match:',
        picked?.title || cleanTitle,
        'id=',
        resolved,
      );
      saveBakaUpdatesId(cacheKey, resolved);
    } else {
      console.warn('[BU-resolve] No se encontró:', cleanTitle);
    }
    return resolved;
  } catch (e) {
    console.error('[BU-resolve] Excepción:', e);
    return null;
  }
}

async function postMuEndpoint(
  directPath: '/lists/series/update' | '/lists/series',
  proxyPath: '/api/lists/series/update' | '/api/lists/series',
  token: string,
  body: string,
): Promise<{ ok: boolean; status: number; error?: string; responseBody?: string }> {
  const directUrl = `${BAKA_UPDATES_API}${directPath}`;
  console.log('[MU:4] POST', directUrl, body);

  try {
    const res = await fetch(directUrl, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${token}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
    });
    const resText = await res.text().catch(() => '');
    console.log('[MU:5] Direct response status:', res.status, 'body:', resText);

    if (res.ok) {
      return { ok: true, status: res.status, responseBody: resText };
    }
    // Auth errors or bad payload are authoritative from MU directly
    if (res.status === 401 || res.status === 403 || res.status === 400 || res.status === 404) {
      return {
        ok: false,
        status: res.status,
        error: resText ? `HTTP ${res.status}: ${resText.slice(0, 140)}` : `HTTP ${res.status}`,
        responseBody: resText,
      };
    }
  } catch (err) {
    console.warn('[MU:5] Direct fetch exception, trying proxy:', err);
  }

  if (!isNativeRuntime()) {
    try {
      console.log('[MU:4] POST proxy', proxyPath, body);
      const proxyRes = await fetch(proxyPath, {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${token}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body,
      });
      const resText = await proxyRes.text().catch(() => '');
      console.log('[MU:5] Proxy response status:', proxyRes.status, 'body:', resText);
      return {
        ok: proxyRes.ok,
        status: proxyRes.status,
        error: proxyRes.ok
          ? undefined
          : resText
            ? `HTTP ${proxyRes.status}: ${resText.slice(0, 140)}`
            : `HTTP ${proxyRes.status}`,
        responseBody: resText,
      };
    } catch (err) {
      console.error('[MU:5] Proxy fetch exception:', err);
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
 * 1. Tries `POST /v1/lists/series/update` with official MU v1 array payload (`series.id` + `status.chapter`).
 * 2. If rejected with 400/404 and a `listId` was provided, retries without `list_id`.
 * 3. If still 400/404 (not in list yet), adds to Reading List (`list_id: 0`) via `POST /v1/lists/series`.
 */
export async function updateBakaUpdatesProgress(
  token: string | null | undefined,
  seriesId: string | number,
  chapterNumber: string | number,
  listId?: number,
): Promise<BakaUpdatesSyncResult> {
  const cleanToken = (token?.trim() || getStoredToken()?.trim() || '').trim();
  if (!cleanToken) {
    console.error('[MU:3] ❌ Sin token MU');
    return { ok: false, status: 401, authError: true, error: 'Sin token de MangaUpdates' };
  }

  const numericSeriesId = parsePositiveInt(seriesId);
  const numericChapter = parsePositiveInt(chapterNumber);
  if (!numericSeriesId || numericChapter === null) {
    console.error('[MU:2] ❌ ID de serie o capítulo inválido:', { seriesId, chapterNumber });
    return { ok: false, status: 0, error: 'ID de serie o capítulo inválido' };
  }

  const hasValidListId = typeof listId === 'number' && Number.isFinite(listId);
  const updateBody = JSON.stringify([
    {
      series: { id: numericSeriesId },
      ...(hasValidListId ? { list_id: listId } : {}),
      status: { chapter: numericChapter },
    },
  ]);

  let updateRes = await postMuEndpoint(
    '/lists/series/update',
    '/api/lists/series/update',
    cleanToken,
    updateBody,
  );

  if (updateRes.ok) {
    console.log('[MU:6] ✅ Capítulo', numericChapter, 'subido a MU (status=', updateRes.status, ')');
    return { ok: true, status: updateRes.status, responseBody: updateRes.responseBody };
  }

  if (updateRes.status === 401 || updateRes.status === 403) {
    console.error('[MU:6] ❌ Token inválido/expirado:', updateRes.status, updateRes.responseBody);
    return {
      ok: false,
      status: updateRes.status,
      authError: true,
      error: updateRes.error,
      responseBody: updateRes.responseBody,
    };
  }

  // Retry without list_id in case stored list_id didn't match the user's actual MU list
  if ((updateRes.status === 400 || updateRes.status === 404) && hasValidListId) {
    console.log('[MU:5] Reintentando /lists/series/update sin list_id...');
    const noListBody = JSON.stringify([
      {
        series: { id: numericSeriesId },
        status: { chapter: numericChapter },
      },
    ]);
    updateRes = await postMuEndpoint(
      '/lists/series/update',
      '/api/lists/series/update',
      cleanToken,
      noListBody,
    );
    if (updateRes.ok) {
      console.log('[MU:6] ✅ Capítulo', numericChapter, 'subido sin list_id');
      return { ok: true, status: updateRes.status, responseBody: updateRes.responseBody };
    }
  }

  // Series may not exist on the user's MU list yet — add it to Reading List (list_id: 0)
  if (updateRes.status === 400 || updateRes.status === 404) {
    const addBody = JSON.stringify([
      {
        series: { id: numericSeriesId },
        list_id: 0,
        status: { chapter: numericChapter },
      },
    ]);
    console.log('[MU:5] /update falló, probando alta en /lists/series (list_id: 0)...');
    const addRes = await postMuEndpoint(
      '/lists/series',
      '/api/lists/series',
      cleanToken,
      addBody,
    );
    if (addRes.ok) {
      console.log('[MU:6] ✅ Serie agregada en MU con cap', numericChapter);
      return {
        ok: true,
        status: addRes.status,
        addedToList: true,
        responseBody: addRes.responseBody,
      };
    }
    console.error('[MU:6] ❌ Falló alta en lista:', addRes.status, addRes.responseBody);
    return {
      ok: false,
      status: addRes.status,
      authError: addRes.status === 401 || addRes.status === 403,
      error: addRes.error,
      responseBody: addRes.responseBody,
    };
  }

  console.error('[MU:6] ❌ Error desconocido:', updateRes.status, updateRes.responseBody);
  return {
    ok: false,
    status: updateRes.status,
    error: updateRes.error,
    responseBody: updateRes.responseBody,
  };
}
