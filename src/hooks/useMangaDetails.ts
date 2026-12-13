import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { fetchSeriesDetail, getCachedCover, normalizeCoverUrl } from '../api';
import { BAKAUPDATES_GC_TIME_MS, BAKAUPDATES_STALE_TIME_MS, queryClient } from '../lib/queryClient';
import { getOriginFlag } from '../origin';
import type { SeriesDetail } from '../types';

const DETAIL_CACHE_PREFIX = 'bakalist_cache_detail_';

function readStoredOfflineDetail(seriesId: number): {
  data: SeriesDetail;
  savedAt: number;
} | null {
  if (!seriesId || seriesId <= 0 || typeof localStorage === 'undefined') return null;
  try {
    const raw = localStorage.getItem(`${DETAIL_CACHE_PREFIX}${seriesId}`);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: SeriesDetail };
    if (!parsed?.data || !parsed.data.seriesId) return null;
    const detail: SeriesDetail = {
      ...parsed.data,
      origin: getOriginFlag(parsed.data),
      coverUrl:
        normalizeCoverUrl(parsed.data.coverUrl) ??
        getCachedCover(parsed.data.seriesId) ??
        null,
    };
    return {
      data: detail,
      savedAt: typeof parsed.savedAt === 'number' ? parsed.savedAt : Date.now(),
    };
  } catch {
    return null;
  }
}

export function getBakaUpdatesSeriesQueryKey(seriesId: number, titleHint?: string) {
  const cleanHint = (titleHint ?? '').trim();
  if (seriesId > 0) {
    return ['bakaupdates', 'series', seriesId] as const;
  }
  return ['bakaupdates', 'series', 'hint', cleanHint.toLowerCase()] as const;
}

export function useMangaDetails({
  seriesId,
  titleHint,
  enabled = true,
}: {
  seriesId: number;
  titleHint?: string;
  enabled?: boolean;
}) {
  const cleanHint = (titleHint ?? '').trim();
  const queryKey = useMemo(
    () => getBakaUpdatesSeriesQueryKey(seriesId, cleanHint),
    [seriesId, cleanHint],
  );

  const initialEntry = useMemo(() => {
    if (!enabled) return undefined;
    const inCache = queryClient.getQueryData<SeriesDetail>(queryKey);
    if (inCache) return undefined;
    if (seriesId > 0) {
      return readStoredOfflineDetail(seriesId) ?? undefined;
    }
    return undefined;
  }, [enabled, queryKey, seriesId]);

  const canQuery = Boolean(enabled && (seriesId > 0 || (cleanHint && !/^Serie #\d+$/i.test(cleanHint))));

  return useQuery<SeriesDetail, Error>({
    queryKey,
    queryFn: () => fetchSeriesDetail(seriesId, cleanHint || undefined),
    enabled: canQuery,
    initialData: initialEntry?.data,
    initialDataUpdatedAt: initialEntry?.savedAt,
    staleTime: BAKAUPDATES_STALE_TIME_MS,
    gcTime: BAKAUPDATES_GC_TIME_MS,
    refetchOnWindowFocus: false,
    refetchOnReconnect: false,
    refetchOnMount: false,
    retry: 2,
  });
}
