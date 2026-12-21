import { resolveApiUrl } from '../api';

export interface MalAnimeStats {
  malId: number;
  rank: number | null;
  popularity: number | null;
  mean: number | null;
  scoredBy: number | null;
  numListUsers: number | null;
  broadcast: string | null;
  rating: string | null;
  source: string | null;
  duration: string | null;
  studios: string[];
  producers: string[];
  lastUpdated: string | null;
  stats: {
    watching: number;
    completed: number;
    onHold: number;
    dropped: number;
    planToWatch: number;
    total: number;
  } | null;
}

const malStatsCache = new Map<number, { ts: number; data: MalAnimeStats | null }>();
const MAL_STATS_TTL_MS = 60 * 60 * 1000;

function formatBroadcast(raw?: { day?: string | null; time?: string | null; string?: string | null } | null): string | null {
  if (!raw) return null;
  if (raw.string && raw.string.trim()) return raw.string.trim();
  const parts = [raw.day, raw.time].filter(Boolean).join(' ');
  return parts || null;
}

/**
 * Fetches MAL anime rankings, broadcast, metadata, and list statistics.
 * Prefers the backend `/api/mal/anime/:malId` proxy when MAL OAuth is connected,
 * and falls back to public Jikan v4 endpoints so stats work even without MAL login.
 */
export async function getMalStats(malId?: number | null): Promise<MalAnimeStats | null> {
  if (!malId || !Number.isInteger(malId) || malId <= 0) return null;

  const hit = malStatsCache.get(malId);
  if (hit && Date.now() - hit.ts < MAL_STATS_TTL_MS) {
    return hit.data;
  }

  // 1) Try backend MAL v2 proxy (if user has MAL session)
  try {
    const res = await fetch(resolveApiUrl(`/api/mal/anime/${malId}`), {
      credentials: 'include',
    });
    if (res.ok) {
      const j = (await res.json()) as {
        id?: number;
        rank?: number | null;
        popularity?: number | null;
        mean?: number | null;
        num_scoring_users?: number | null;
        num_list_users?: number | null;
        average_episode_duration?: number | null;
        rating?: string | null;
        source?: string | null;
        updated_at?: string | null;
        broadcast?: { day_of_the_week?: string; start_time?: string } | null;
        studios?: Array<{ name?: string }>;
        statistics?: {
          num_list_users?: number;
          status?: {
            watching?: string | number;
            completed?: string | number;
            on_hold?: string | number;
            dropped?: string | number;
            plan_to_watch?: string | number;
          };
        };
      };
      const st = j.statistics?.status;
      const watching = Number(st?.watching ?? 0) || 0;
      const completed = Number(st?.completed ?? 0) || 0;
      const onHold = Number(st?.on_hold ?? 0) || 0;
      const dropped = Number(st?.dropped ?? 0) || 0;
      const planToWatch = Number(st?.plan_to_watch ?? 0) || 0;
      const total = j.statistics?.num_list_users ?? (watching + completed + onHold + dropped + planToWatch);
      const durationMin =
        typeof j.average_episode_duration === 'number' && j.average_episode_duration > 0
          ? `${Math.round(j.average_episode_duration / 60)} min`
          : null;
      const result: MalAnimeStats = {
        malId,
        rank: typeof j.rank === 'number' ? j.rank : null,
        popularity: typeof j.popularity === 'number' ? j.popularity : null,
        mean: typeof j.mean === 'number' ? j.mean : null,
        scoredBy: typeof j.num_scoring_users === 'number' ? j.num_scoring_users : null,
        numListUsers: typeof j.num_list_users === 'number' ? j.num_list_users : null,
        broadcast: j.broadcast?.day_of_the_week
          ? `${j.broadcast.day_of_the_week}${j.broadcast.start_time ? ` ${j.broadcast.start_time}` : ''}`
          : null,
        rating: j.rating ? j.rating.toUpperCase() : null,
        source: j.source ? j.source.replace(/_/g, ' ') : null,
        duration: durationMin,
        studios: Array.isArray(j.studios)
          ? j.studios.map((s) => s.name || '').filter(Boolean)
          : [],
        producers: [],
        lastUpdated: j.updated_at || null,
        stats: st
          ? { watching, completed, onHold, dropped, planToWatch, total }
          : null,
      };
      malStatsCache.set(malId, { ts: Date.now(), data: result });
      return result;
    }
  } catch {
    // Fallback to public Jikan v4 below
  }

  // 2) Public Jikan v4 fallback (works for everyone without MAL login)
  try {
    const [fullRes, statsRes] = await Promise.all([
      fetch(`https://api.jikan.moe/v4/anime/${malId}/full`, {
        signal: AbortSignal.timeout(8000),
      }).catch(() => null),
      fetch(`https://api.jikan.moe/v4/anime/${malId}/statistics`, {
        signal: AbortSignal.timeout(8000),
      }).catch(() => null),
    ]);

    if (!fullRes?.ok && !statsRes?.ok) {
      malStatsCache.set(malId, { ts: Date.now(), data: null });
      return null;
    }

    const fullJson = fullRes?.ok
      ? ((await fullRes.json().catch(() => null)) as {
          data?: {
            rank?: number | null;
            popularity?: number | null;
            score?: number | null;
            scored_by?: number | null;
            members?: number | null;
            broadcast?: { day?: string | null; time?: string | null; string?: string | null } | null;
            rating?: string | null;
            source?: string | null;
            duration?: string | null;
            studios?: Array<{ name?: string }>;
            producers?: Array<{ name?: string }>;
          };
        } | null)
      : null;

    const statsJson = statsRes?.ok
      ? ((await statsRes.json().catch(() => null)) as {
          data?: {
            watching?: number;
            completed?: number;
            on_hold?: number;
            dropped?: number;
            plan_to_watch?: number;
            total?: number;
          };
        } | null)
      : null;

    const d = fullJson?.data;
    const s = statsJson?.data;
    const result: MalAnimeStats = {
      malId,
      rank: typeof d?.rank === 'number' ? d.rank : null,
      popularity: typeof d?.popularity === 'number' ? d.popularity : null,
      mean: typeof d?.score === 'number' ? d.score : null,
      scoredBy: typeof d?.scored_by === 'number' ? d.scored_by : null,
      numListUsers: typeof d?.members === 'number' ? d.members : null,
      broadcast: formatBroadcast(d?.broadcast),
      rating: d?.rating || null,
      source: d?.source || null,
      duration: d?.duration || null,
      studios: Array.isArray(d?.studios)
        ? d.studios.map((x) => x.name || '').filter(Boolean)
        : [],
      producers: Array.isArray(d?.producers)
        ? d.producers.map((x) => x.name || '').filter(Boolean)
        : [],
      lastUpdated: null,
      stats: s
        ? {
            watching: Number(s.watching ?? 0) || 0,
            completed: Number(s.completed ?? 0) || 0,
            onHold: Number(s.on_hold ?? 0) || 0,
            dropped: Number(s.dropped ?? 0) || 0,
            planToWatch: Number(s.plan_to_watch ?? 0) || 0,
            total: Number(s.total ?? 0) || 0,
          }
        : null,
    };

    malStatsCache.set(malId, { ts: Date.now(), data: result });
    return result;
  } catch {
    return null;
  }
}
