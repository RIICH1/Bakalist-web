import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { recordFromPartial, resolveAnimeBatch } from '../services/anime-resolver';
import {
  computeAiringState,
  getAnimeEpisodes,
  getCurrentSeasonLabel,
  getUpcomingAnime,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore } from '../services/anime-store';
import { clearCache, getCached, setCache } from '../services/data-cache';
import { getConfiguredRegion } from '../services/tmdb-api';
import { UnifiedAnimeCard } from './AnimeCard';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

interface UpcomingRow {
  anime: AnnAnime;
  label: string;
  date: string;
  daysUntil: number;
}

interface UpcomingCachedPayload {
  tracked: UpcomingRow[];
  seasonal: AnnAnime[];
}

const UPCOMING_DATA_CACHE_KEY = 'upcoming-data-v1';

export function AnimeUpcoming() {
  const region = getConfiguredRegion();
  const resolvedCacheKey = `upcoming-resolved-v1:${region}`;
  const initialData = getCached<UpcomingCachedPayload>(UPCOMING_DATA_CACHE_KEY);

  const [trackedUpcoming, setTrackedUpcoming] = useState<UpcomingRow[]>(
    initialData?.tracked ?? [],
  );
  const [seasonal, setSeasonal] = useState<AnnAnime[]>(initialData?.seasonal ?? []);
  const [resolvedMap, setResolvedMap] = useState<Map<string, AnimeRecord>>(
    () => getCached<Map<string, AnimeRecord>>(resolvedCacheKey) ?? new Map(),
  );
  const [loading, setLoading] = useState(!initialData);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ anime: AnnAnime; rec: AnimeRecord } | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const enrichItems = useCallback(
    async (items: AnnAnime[], force = false) => {
      const existing = force
        ? new Map<string, AnimeRecord>()
        : (getCached<Map<string, AnimeRecord>>(resolvedCacheKey) ?? new Map<string, AnimeRecord>());
      const missing = force ? items : items.filter((a) => !existing.has(a.id));
      if (missing.length === 0) return;

      const map = await resolveAnimeBatch(
        missing.map((a) => ({
          annId: a.id,
          title: a.title,
          type: a.type,
          country: a.country || 'JP',
          cover: a.coverUrl ?? null,
          score: a.rating ?? null,
          startDate: a.vintage,
        })),
        region,
        4,
      );
      if (!mountedRef.current || map.size === 0) return;
      setResolvedMap((prev) => {
        const next = force ? new Map<string, AnimeRecord>() : new Map(prev);
        map.forEach((rec, key) => next.set(key, rec));
        setCache(resolvedCacheKey, next);
        return next;
      });
    },
    [region, resolvedCacheKey],
  );

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (!forceRefresh) {
        const cached = getCached<UpcomingCachedPayload>(UPCOMING_DATA_CACHE_KEY);
        if (cached) {
          setTrackedUpcoming(cached.tracked);
          setSeasonal(cached.seasonal);
          setLoading(false);
          const unique = new Map<string, AnnAnime>();
          for (const r of cached.tracked) unique.set(r.anime.id, r.anime);
          for (const a of cached.seasonal.slice(0, 30)) unique.set(a.id, a);
          void enrichItems(Array.from(unique.values()), false);
          return;
        }
      }

      if (forceRefresh) {
        clearCache(UPCOMING_DATA_CACHE_KEY);
        clearCache(resolvedCacheKey);
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setError(null);
      try {
        const tracked = animeStore.getAll();
        const [upcomingRes, trackedRows] = await Promise.all([
          getUpcomingAnime(forceRefresh),
          Promise.all(
            tracked.map(async (t): Promise<UpcomingRow | null> => {
              const eps = await getAnimeEpisodes(t.id);
              const state = computeAiringState(eps, undefined, t.watchedEpisodes);
              if (!state.nextEpisode) return null;
              const airTs = state.nextEpisode.airdate
                ? new Date(state.nextEpisode.airdate).getTime()
                : NaN;
              const daysUntil = Number.isFinite(airTs)
                ? Math.max(0, Math.ceil((airTs - Date.now()) / 86400000))
                : Number.MAX_SAFE_INTEGER;
              return {
                anime: {
                  id: t.id,
                  title: t.title,
                  type: t.type || 'TV',
                  precision: '',
                  country: t.country,
                  coverUrl: t.posterUrl,
                },
                label: `${state.nextEpisode.season}x${String(state.nextEpisode.number).padStart(2, '0')} ${state.nextEpisode.title}`.trim(),
                date: state.nextEpisode.airdate,
                daysUntil,
              };
            }),
          ),
        ]);

        const sortedTracked = trackedRows
          .filter((x): x is UpcomingRow => x !== null)
          .sort((a, b) => a.daysUntil - b.daysUntil);

        setCache(UPCOMING_DATA_CACHE_KEY, {
          tracked: sortedTracked,
          seasonal: upcomingRes.items,
        });
        setTrackedUpcoming(sortedTracked);
        setSeasonal(upcomingRes.items);
        if (upcomingRes.error) setError(upcomingRes.error);

        const uniqueToResolve = new Map<string, AnnAnime>();
        for (const r of sortedTracked) uniqueToResolve.set(r.anime.id, r.anime);
        for (const a of upcomingRes.items.slice(0, 30)) uniqueToResolve.set(a.id, a);
        void enrichItems(Array.from(uniqueToResolve.values()), forceRefresh);
      } catch (err) {
        setError(
          err instanceof Error ? err.message : 'No se pudo cargar Upcoming desde ANN.',
        );
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [enrichItems, resolvedCacheKey],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  const toRecord = (anime: AnnAnime): AnimeRecord =>
    resolvedMap.get(anime.id) ??
    recordFromPartial({
      annId: anime.id,
      title: anime.title,
      type: anime.type,
      country: anime.country || 'JP',
      cover: anime.coverUrl ?? null,
      score: anime.rating ?? null,
      startDate: anime.vintage,
    });

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Upcoming"
        subtitle={`Temporada actual: ${getCurrentSeasonLabel()}`}
        onRefresh={() => void loadData(true)}
        refreshing={refreshing}
      />

      {error && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
          <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
          <span>Cargando próximos episodios...</span>
        </div>
      ) : (
        <div className="space-y-5">
          {trackedUpcoming.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
                Tus series seguidas
              </h2>
              {trackedUpcoming.map((row) => {
                const rec = toRecord(row.anime);
                return (
                  <UnifiedAnimeCard
                    key={`${row.anime.id}-${row.label}`}
                    rec={rec}
                    region={region}
                    epTitle={row.label}
                    date={row.date}
                    daysUntil={row.daysUntil}
                    onOpenDetails={() => setSelected({ anime: row.anime, rec })}
                  />
                );
              })}
            </section>
          )}

          <section className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#8A93A6]">
              Calendario ANN ({seasonal.length})
            </h2>
            {seasonal.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-10 text-center text-xs text-[#8A93A6]">
                Sin datos disponibles por ahora.
              </div>
            ) : (
              seasonal.map((anime) => {
                const rec = toRecord(anime);
                return (
                  <UnifiedAnimeCard
                    key={anime.id}
                    rec={rec}
                    region={region}
                    onOpenDetails={() => setSelected({ anime, rec })}
                  />
                );
              })
            )}
          </section>
        </div>
      )}

      {selected && (
        <AnimeDetailModal
          anime={selected.anime}
          record={selected.rec}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
