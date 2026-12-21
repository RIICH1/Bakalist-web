import { getStoredToken } from '../api';
import { isNativeRuntime } from '../nativeHttp';

const BAKA_UPDATES_API = 'https://api.mangaupdates.com/v1';
const BAKA_UPDATES_ID_CACHE_KEY = 'bakalist-mu-id-cache-v1';

const memoryIdCache = new Map<string, string | null>();
let cacheLoaded = false;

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

/**
 * Updates reading progress in Baka-Updates (MangaUpdates API v1).
 * Uses `POST /v1/lists/series/update` with the array payload format expected by MU v1.
 * On web, falls back to `/api/lists/series/update` if direct CORS fetch fails.
 */
export async function updateBakaUpdatesProgress(
  token: string | null | undefined,
  seriesId: string | number,
  chapterNumber: string | number,
  listId?: number,
): Promise<boolean> {
  const cleanToken = (token?.trim() || getStoredToken()?.trim() || '').trim();
  if (!cleanToken) return false;

  const numericSeriesId = parsePositiveInt(seriesId);
  const numericChapter = parsePositiveInt(chapterNumber);
  if (!numericSeriesId || numericChapter === null) return false;

  const itemPayload: {
    series: { id: number };
    list_id?: number;
    status: { chapter: number };
  } = {
    series: { id: numericSeriesId },
    status: { chapter: numericChapter },
  };
  if (typeof listId === 'number' && Number.isFinite(listId)) {
    itemPayload.list_id = listId;
  }
  const body = JSON.stringify([itemPayload]);

  try {
    const res = await fetch(`${BAKA_UPDATES_API}/lists/series/update`, {
      method: 'POST',
      headers: {
        Authorization: `Bearer ${cleanToken}`,
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body,
    });
    if (res.ok) return true;
  } catch {
    // Retry via local backend proxy on web
  }

  if (!isNativeRuntime()) {
    try {
      const proxyRes = await fetch('/api/lists/series/update', {
        method: 'POST',
        headers: {
          Authorization: `Bearer ${cleanToken}`,
          'Content-Type': 'application/json',
          Accept: 'application/json',
        },
        body,
      });
      return proxyRes.ok;
    } catch {
      return false;
    }
  }

  return false;
}
