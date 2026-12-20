import { useEffect, useState } from 'react';
import { getEpisodeAirdate } from '../services/episode-airdate';

export interface EpisodeDateAnimeInput {
  aniListId?: number;
  idMal?: number;
  title: string;
  anidbId?: number;
}

/**
 * Resolves the air date of episode `epNum` lazily (only when `enabled` is true, e.g. visible in viewport),
 * falling back to `fallback` (series startDate) while loading or if no episode airdate is found.
 * Reacts immediately when `epNum` changes (e.g. clicking +1 in Added).
 */
export function useEpisodeDate(
  anime: EpisodeDateAnimeInput,
  epNum: number,
  fallback: string | undefined,
  enabled = true,
): string | undefined {
  const [date, setDate] = useState<string | undefined>(fallback);

  useEffect(() => {
    setDate(fallback);
    if (!enabled || !Number.isInteger(epNum) || epNum < 1) {
      return;
    }

    let alive = true;
    void getEpisodeAirdate(
      {
        aniListId: anime.aniListId,
        idMal: anime.idMal,
        title: anime.title,
        anidbId: anime.anidbId,
      },
      epNum,
    )
      .then((resolved) => {
        if (alive && resolved) {
          setDate(resolved);
        }
      })
      .catch(() => {
        // Keep fallback silently
      });

    return () => {
      alive = false;
    };
  }, [anime.aniListId, anime.idMal, anime.title, anime.anidbId, epNum, fallback, enabled]);

  return date;
}
