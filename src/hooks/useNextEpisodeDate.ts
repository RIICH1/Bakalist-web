import { useEffect, useState } from 'react';
import { getEpisodeAirdate } from '../services/episode-airdate';

export interface NextEpisodeAnimeInput {
  aniListId?: number;
  idMal?: number;
  title: string;
  anidbId?: number;
}

export interface NextEpisodeInfo {
  nextEp: number;
  date?: string; // YYYY-MM-DD in local timezone
  time?: string; // HH:MM when AniList airingAt matches progress + 1
  isFuture: boolean;
  daysUntil?: number; // Calendar day offset when future (0 = today, 1 = tomorrow, N = in N days)
  isFinal: boolean; // progress >= total (when total > 0)
}

function toLocalIsoDate(d: Date): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

function diffCalendarDays(target: Date, now: Date): number {
  const tMidnight = new Date(target.getFullYear(), target.getMonth(), target.getDate()).getTime();
  const nMidnight = new Date(now.getFullYear(), now.getMonth(), now.getDate()).getTime();
  return Math.round((tMidnight - nMidnight) / 86400000);
}

/**
 * Resolves the air date (and exact time when airing on AniList) of the NEXT unwatched episode (`progress + 1`).
 * - Respects viewport laziness via `enabled`.
 * - Uses AniList `airingAt` only when `nextAiringEpisode` matches `progress + 1`.
 * - Otherwise falls back to the cached Kitsu -> Jikan -> AniDB cascade in `getEpisodeAirdate`.
 */
export function useNextEpisodeDate(
  anime: NextEpisodeAnimeInput,
  progress: number,
  total: number,
  airingAt?: number,
  nextAiringEpisode?: number,
  enabled = true,
): NextEpisodeInfo {
  const safeProgress = Math.max(0, Math.floor(progress || 0));
  const safeTotal = Math.max(0, Math.floor(total || 0));
  const nextEp = safeProgress + 1;
  const isFinal = safeTotal > 0 && safeProgress >= safeTotal;

  const [info, setInfo] = useState<NextEpisodeInfo>({
    nextEp,
    isFuture: false,
    isFinal,
  });

  useEffect(() => {
    if (isFinal) {
      setInfo({ nextEp, isFuture: false, isFinal: true });
      return;
    }

    if (!enabled) {
      setInfo({ nextEp, isFuture: false, isFinal: false });
      return;
    }

    let alive = true;

    // Case 1: Currently airing — use AniList nextAiringEpisode ONLY when it matches progress + 1
    const airingMatchesNext =
      typeof airingAt === 'number' &&
      airingAt > 0 &&
      typeof nextAiringEpisode === 'number' &&
      nextAiringEpisode === nextEp;

    if (airingMatchesNext) {
      const target = new Date(airingAt * 1000);
      const now = new Date();
      const days = diffCalendarDays(target, now);
      const isFuture = target.getTime() > now.getTime();
      setInfo({
        nextEp,
        date: toLocalIsoDate(target),
        time: target.toLocaleTimeString('es-ES', {
          hour: '2-digit',
          minute: '2-digit',
          hour12: false,
        }),
        isFuture,
        daysUntil: isFuture ? Math.max(0, days) : undefined,
        isFinal: false,
      });
      return () => {
        alive = false;
      };
    }

    // Reset previous episode date while resolving the new nextEp
    setInfo({ nextEp, isFuture: false, isFinal: false });

    // Case 2: Finished or airingAt does not match progress + 1 -> cached cascade
    void getEpisodeAirdate(
      {
        aniListId: anime.aniListId,
        idMal: anime.idMal,
        title: anime.title,
        anidbId: anime.anidbId,
      },
      nextEp,
    )
      .then((d) => {
        if (!alive) return;
        if (!d) {
          setInfo({ nextEp, isFuture: false, isFinal: false });
          return;
        }
        const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(d.trim());
        const target = match
          ? new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]))
          : new Date(d);
        if (Number.isNaN(target.getTime())) {
          setInfo({ nextEp, isFuture: false, isFinal: false });
          return;
        }
        const now = new Date();
        const days = diffCalendarDays(target, now);
        const isFuture = days >= 0;
        setInfo({
          nextEp,
          date: d.trim(),
          isFuture,
          daysUntil: isFuture ? days : undefined,
          isFinal: false,
        });
      })
      .catch(() => {
        // Keep date-less fallback silently
      });

    return () => {
      alive = false;
    };
  }, [
    anime.aniListId,
    anime.idMal,
    anime.title,
    anime.anidbId,
    nextEp,
    isFinal,
    airingAt,
    nextAiringEpisode,
    enabled,
  ]);

  return info;
}
