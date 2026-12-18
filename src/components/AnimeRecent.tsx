import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { recordFromPartial, resolveAnimeBatch } from '../services/anime-resolver';
import {
  computeAiringState,
  formatEpisodeKey,
  getAnimeEpisodes,
  getUpcomingAnime,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore } from '../services/anime-store';
import { getConfiguredRegion } from '../services/tmdb-api';
import { UnifiedAnimeCard } from './AnimeCard';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

interface RecentRow {
  anime: AnnAnime;
  epKey: string;
  label: string;
  date: string;
  timestamp: number;
}

export function AnimeRecent() {
  const [recentTracked, setRecentTracked] = useState<RecentRow[]>([]);
  const [recentAnn, setRecentAnn] = useState<AnnAnime[]>([]);
  const [resolvedMap, setResolvedMap] = useState<Map<string, AnimeRecord>>(() => new Map());
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<{ anime: AnnAnime; rec: AnimeRecord } | null>(null);
  const mountedRef = useRef(true);
  const region = getConfiguredRegion();

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const enrichItems = useCallback(
    async (items: AnnAnime[]) => {
      if (items.length === 0) return;
      const map = await resolveAnimeBatch(
        items.map((a) => ({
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
        const next = new Map(prev);
        map.forEach((rec, key) => next.set(key, rec));
        return next;
      });
    },
    [region],
  );

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (forceRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const tracked = animeStore.getAll();
        const now = Date.now();
        const sevenDaysAgo = now - 7 * 86400000;
        const [annRes, trackedGroups] = await Promise.all([
          getUpcomingAnime(forceRefresh),
          Promise.all(
            tracked.map(async (t) => {
              const eps = await getAnimeEpisodes(t.id);
              const lastWeek = eps
                .map((ep) => {
                  const ts = ep.airdate ? new Date(ep.airdate).getTime() : NaN;
                  return { ep, ts };
                })
                .filter(({ ts }) => Number.isFinite(ts) && ts >= sevenDaysAgo && ts <= now)
                .sort((a, b) => b.ts - a.ts);

              const picked =
                lastWeek.length > 0
                  ? lastWeek
                  : computeAiringState(eps, undefined, t.watchedEpisodes)
                      .recentEpisodes.slice(0, 2)
                      .map((ep) => ({
                        ep,
                        ts: ep.airdate ? new Date(ep.airdate).getTime() : 0,
                      }));

              return picked.map(({ ep, ts }) => ({
                anime: {
                  id: t.id,
                  title: t.title,
                  type: t.type || 'TV',
                  precision: '',
                  country: t.country,
                  coverUrl: t.posterUrl,
                },
                epKey: formatEpisodeKey(ep.season, ep.number),
                label: `${ep.season}x${String(ep.number).padStart(2, '0')} ${ep.title}`.trim(),
                date: ep.airdate || '',
                timestamp: Number.isFinite(ts) ? ts : 0,
              }));
            }),
          ),
        ]);
        const trackedFlat = trackedGroups
          .flat()
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 20);
        const annSlice = annRes.items.slice(0, 20);

        setRecentTracked(trackedFlat);
        setRecentAnn(annSlice);

        const uniqueToResolve = new Map<string, AnnAnime>();
        for (const r of trackedFlat) uniqueToResolve.set(r.anime.id, r.anime);
        for (const a of annSlice) uniqueToResolve.set(a.id, a);
        void enrichItems(Array.from(uniqueToResolve.values()));
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [enrichItems],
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
        title="Recent"
        subtitle="Emitidos en los últimos 7 días y actualizaciones ANN"
        onRefresh={() => void loadData(true)}
        refreshing={refreshing}
      />

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
          <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
          <span>Cargando actividad reciente...</span>
        </div>
      ) : (
        <div className="space-y-5">
          {recentTracked.length > 0 && (
            <section className="space-y-2.5">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
                De tus series seguidas
              </h2>
              {recentTracked.map((row) => {
                const rec = toRecord(row.anime);
                return (
                  <UnifiedAnimeCard
                    key={`${row.anime.id}-${row.epKey}`}
                    rec={rec}
                    epLabel={row.epKey}
                    epTitle={row.label}
                    date={row.date}
                    onOpenDetails={() => setSelected({ anime: row.anime, rec })}
                  />
                );
              })}
            </section>
          )}

          <section className="space-y-2.5">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#8A93A6]">
              Actualizados en ANN
            </h2>
            {recentAnn.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-10 text-center text-xs text-[#8A93A6]">
                Sin elementos recientes por ahora.
              </div>
            ) : (
              recentAnn.map((anime) => {
                const rec = toRecord(anime);
                return (
                  <UnifiedAnimeCard
                    key={anime.id}
                    rec={rec}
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
