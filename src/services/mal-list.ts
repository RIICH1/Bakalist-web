import { requestJson } from '../nativeHttp';
import { getStoredMalToken, setMalReadOnlyFlag } from './mal-auth';

export type MalWriteStatus =
  | 'watching'
  | 'completed'
  | 'on_hold'
  | 'dropped'
  | 'plan_to_watch';

export interface MalWriteResult {
  ok: boolean;
  status: number;
  error?: string;
}

export class MalWriteError extends Error {
  status: number;
  constructor(status: number, message: string) {
    super(message);
    this.name = 'MalWriteError';
    this.status = status;
  }
}

export interface MalUserAnimeEntry {
  malId: number;
  title: string;
  cover: string | null;
  type: string;
  episodes: number | null;
  mean: number;
  startDate?: string;
  endDate?: string;
  status: string;
  progress: number;
  score: number;
}

interface MalListNodePayload {
  data?: Array<{
    node?: {
      id?: number;
      title?: string;
      main_picture?: { large?: string; medium?: string };
      media_type?: string;
      num_episodes?: number;
      mean?: number;
      start_date?: string;
      end_date?: string;
    };
    list_status?: {
      status?: string;
      score?: number;
      num_episodes_watched?: number;
    };
  }>;
}

interface MalListApiResponse {
  username?: string | null;
  data?: MalListNodePayload;
  error?: string;
}

function mapMalEntries(payload?: MalListNodePayload): MalUserAnimeEntry[] {
  const raw = Array.isArray(payload?.data) ? payload.data : [];
  const entries: MalUserAnimeEntry[] = [];

  for (const item of raw) {
    const node = item.node;
    if (!node?.id) continue;
    entries.push({
      malId: node.id,
      title: node.title || `MAL #${node.id}`,
      cover: node.main_picture?.large || node.main_picture?.medium || null,
      type: (node.media_type || 'tv').toUpperCase(),
      episodes:
        typeof node.num_episodes === 'number' && node.num_episodes > 0 ? node.num_episodes : null,
      mean: typeof node.mean === 'number' ? node.mean : 0,
      startDate: node.start_date,
      endDate: node.end_date,
      status: item.list_status?.status || 'watching',
      progress: item.list_status?.num_episodes_watched ?? 0,
      score: item.list_status?.score ?? 0,
    });
  }

  return entries;
}

export async function getMalUserList(): Promise<{
  username: string | null;
  entries: MalUserAnimeEntry[];
}> {
  const localToken = getStoredMalToken();
  if (localToken) {
    const data = await requestJson<MalListNodePayload>(
      'https://api.myanimelist.net/v2/users/@me/animelist?fields=list_status,num_episodes,media_type,mean,start_date,end_date&limit=500&nsfw=true',
      {
        method: 'GET',
        headers: {
          Authorization: `Bearer ${localToken.access_token}`,
          Accept: 'application/json',
        },
        timeoutMs: 15000,
      },
    );
    return {
      username: localToken.username ?? null,
      entries: mapMalEntries(data),
    };
  }

  const res = await fetch('/api/mal/list', { credentials: 'include' });
  const payload = (await res.json().catch(() => ({}))) as MalListApiResponse;
  if (!res.ok) {
    throw new Error(payload.error || `Error al leer lista de MAL (HTTP ${res.status})`);
  }

  return {
    username: payload.username ?? null,
    entries: mapMalEntries(payload.data),
  };
}

function extractHttpStatus(err: unknown): number {
  const msg = err instanceof Error ? err.message : String(err ?? '');
  const match = /\b(400|401|403|404|429|500|502|503)\b/.exec(msg);
  return match ? Number(match[1]) : 0;
}

/**
 * Adds or updates an anime entry on MyAnimeList API v2 via PUT /v2/anime/{malId}/my_list_status.
 * Logs every non-OK HTTP status and flags read-only tokens (403) so Settings can warn the user.
 */
export async function malAddToList(
  malId: number,
  opts: { status?: MalWriteStatus; progress?: number },
): Promise<MalWriteResult> {
  if (!Number.isInteger(malId) || malId <= 0) {
    console.warn('[MAL] add skip: malId inválido', malId);
    return { ok: false, status: 400, error: 'malId inválido' };
  }

  const safeProgress =
    opts.progress !== undefined ? Math.max(0, Math.floor(opts.progress)) : undefined;
  const localToken = getStoredMalToken();

  if (localToken) {
    const form = new URLSearchParams();
    if (opts.status) form.set('status', opts.status);
    if (safeProgress !== undefined) form.set('num_watched_episodes', String(safeProgress));
    try {
      await requestJson(
        `https://api.myanimelist.net/v2/anime/${encodeURIComponent(String(malId))}/my_list_status`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${localToken.access_token}`,
            'Content-Type': 'application/x-www-form-urlencoded',
            Accept: 'application/json',
          },
          body: form.toString(),
          timeoutMs: 15000,
        },
      );
      setMalReadOnlyFlag(false);
      return { ok: true, status: 200 };
    } catch (err) {
      const status = extractHttpStatus(err);
      const message = err instanceof Error ? err.message : `MAL HTTP ${status || 'error'}`;
      console.error('[MAL] write status', status, malId, message);
      if (status === 403) setMalReadOnlyFlag(true);
      return { ok: false, status, error: message };
    }
  }

  try {
    const res = await fetch('/api/mal/progress', {
      method: 'PUT',
      credentials: 'include',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        malId,
        status: opts.status,
        progress: safeProgress,
      }),
    });
    if (!res.ok) {
      const payload = (await res.json().catch(() => ({}))) as { error?: string };
      const message = payload.error || `Error al actualizar MAL (HTTP ${res.status})`;
      console.error('[MAL] write status', res.status, malId, message);
      if (res.status === 403) setMalReadOnlyFlag(true);
      return { ok: false, status: res.status, error: message };
    }
    setMalReadOnlyFlag(false);
    return { ok: true, status: res.status };
  } catch (err) {
    const message = err instanceof Error ? err.message : 'Error de red al escribir en MAL';
    console.error('[MAL] write network error', malId, message);
    return { ok: false, status: 0, error: message };
  }
}

export async function updateMalProgress(
  malId: number,
  progress: number,
  status?: MalWriteStatus,
): Promise<void> {
  const safeProgress = Math.max(0, Math.floor(progress));
  const result = await malAddToList(malId, { status, progress: safeProgress });
  if (!result.ok) {
    if (result.status === 403) {
      throw new MalWriteError(
        403,
        'Tu token MAL es de solo lectura. Reconectá MAL en Settings para permitir escritura.',
      );
    }
    throw new MalWriteError(
      result.status,
      result.error || `Error al actualizar MAL (HTTP ${result.status || 'error'})`,
    );
  }
}

/**
 * Resolves a MyAnimeList ID by title using MAL API v2 search (native direct or web proxy).
 */
export async function resolveMalIdByTitle(title: string): Promise<number | null> {
  const clean = title.trim();
  if (!clean) return null;

  const localToken = getStoredMalToken();
  if (localToken) {
    try {
      const data = await requestJson<{ data?: Array<{ node?: { id?: number } }> }>(
        `https://api.myanimelist.net/v2/anime?q=${encodeURIComponent(clean)}&limit=1&fields=id,title`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${localToken.access_token}`,
            Accept: 'application/json',
          },
          timeoutMs: 12000,
        },
      );
      const id = data?.data?.[0]?.node?.id;
      return typeof id === 'number' && id > 0 ? id : null;
    } catch (err) {
      console.warn('[MAL] resolveMalIdByTitle failed:', clean, err);
      return null;
    }
  }

  try {
    const res = await fetch(`/api/mal/search?q=${encodeURIComponent(clean)}`, {
      credentials: 'include',
    });
    if (!res.ok) {
      console.warn('[MAL] resolveMalIdByTitle proxy status', res.status, clean);
      return null;
    }
    const data = (await res.json().catch(() => null)) as {
      data?: Array<{ node?: { id?: number } }>;
    } | null;
    const id = data?.data?.[0]?.node?.id;
    return typeof id === 'number' && id > 0 ? id : null;
  } catch (err) {
    console.warn('[MAL] resolveMalIdByTitle proxy error:', clean, err);
    return null;
  }
}
