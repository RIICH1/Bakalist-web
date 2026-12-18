import React, { useCallback, useEffect, useState } from 'react';
import { Clock, Loader2, Tv } from 'lucide-react';
import {
  computeAiringState,
  formatEpisodeKey,
  getAnimeEpisodes,
  getUpcomingAnime,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore } from '../services/anime-store';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

interface RecentRow {
  anime: AnnAnime;
  epKey: string;
  label: string;
  date: string;
  timestamp: number;
}

export function AnimeRecent({
  onSwitchToManga,
  onOpenSettings,
}: {
  onSwitchToManga: () => void;
  onOpenSettings?: () => void;
}) {
  const [recentTracked, setRecentTracked] = useState<RecentRow[]>([]);
  const [recentAnn, setRecentAnn] = useState<AnnAnime[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);

  const loadData = useCallback(async (forceRefresh = false) => {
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
                type: t.type || 'Anime',
                precision: '',
                country: t.country,
                coverUrl: t.posterUrl,
              },
              epKey: formatEpisodeKey(ep.season, ep.number),
              label: `${ep.season}x${String(ep.number).padStart(2, '0')} ${ep.title}`.trim(),
              date: ep.airdate
                ? new Date(ep.airdate).toLocaleDateString('es-ES', {
                    day: 'numeric',
                    month: 'short',
                  })
                : '',
              timestamp: Number.isFinite(ts) ? ts : 0,
            }));
          }),
        ),
      ]);
      setRecentTracked(
        trackedGroups
          .flat()
          .sort((a, b) => b.timestamp - a.timestamp)
          .slice(0, 20),
      );
      setRecentAnn(annRes.items.slice(0, 20));
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Recent"
        subtitle="Emitidos en los últimos 7 días y actualizaciones ANN"
        onSwitchToManga={onSwitchToManga}
        onOpenSettings={onOpenSettings}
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
            <section className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
                De tus series seguidas
              </h2>
              {recentTracked.map((row) => (
                <button
                  key={`${row.anime.id}-${row.epKey}`}
                  type="button"
                  onClick={() => setSelectedAnime(row.anime)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3 text-left transition hover:border-[#8B5CF6]/50"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA]">
                    <Clock className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-bold text-white">{row.anime.title}</h3>
                    <p className="truncate text-xs text-[#E2E8F0]">{row.label}</p>
                    {row.date && <p className="text-[11px] text-[#8A93A6]">{row.date}</p>}
                  </div>
                </button>
              ))}
            </section>
          )}

          <section className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#8A93A6]">
              Actualizados en ANN
            </h2>
            {recentAnn.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-10 text-center text-xs text-[#8A93A6]">
                Sin elementos recientes por ahora.
              </div>
            ) : (
              recentAnn.map((anime) => (
                <button
                  key={anime.id}
                  type="button"
                  onClick={() => setSelectedAnime(anime)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3 text-left transition hover:border-[#8B5CF6]/50"
                >
                  <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA]">
                    <Tv className="h-4.5 w-4.5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 text-sm font-bold text-white">{anime.title}</h3>
                    <p className="mt-0.5 text-xs text-[#8A93A6]">
                      {anime.type}
                      {anime.precision ? ` · ${anime.precision}` : ''}
                    </p>
                  </div>
                </button>
              ))
            )}
          </section>
        </div>
      )}

      {selectedAnime && (
        <AnimeDetailModal anime={selectedAnime} onClose={() => setSelectedAnime(null)} />
      )}
    </div>
  );
}
