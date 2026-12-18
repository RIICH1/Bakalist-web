import React, { useCallback, useEffect, useState } from 'react';
import { CalendarDays, Loader2, Tv } from 'lucide-react';
import {
  computeAiringState,
  getAnimeEpisodes,
  getCurrentSeasonLabel,
  getUpcomingAnime,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore } from '../services/anime-store';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

interface UpcomingRow {
  anime: AnnAnime;
  label: string;
  date: string;
  daysUntil: number;
}

export function AnimeUpcoming({
  onSwitchToManga,
  onOpenSettings,
}: {
  onSwitchToManga: () => void;
  onOpenSettings?: () => void;
}) {
  const [trackedUpcoming, setTrackedUpcoming] = useState<UpcomingRow[]>([]);
  const [seasonal, setSeasonal] = useState<AnnAnime[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);

  const loadData = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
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
                type: t.type || 'Anime',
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

      setTrackedUpcoming(
        trackedRows
          .filter((x): x is UpcomingRow => x !== null)
          .sort((a, b) => a.daysUntil - b.daysUntil),
      );
      setSeasonal(upcomingRes.items);
      if (upcomingRes.error) setError(upcomingRes.error);
    } catch (err) {
      setError(
        err instanceof Error ? err.message : 'No se pudo cargar Upcoming desde ANN.',
      );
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
        title="Upcoming"
        subtitle={`Temporada actual: ${getCurrentSeasonLabel()}`}
        onSwitchToManga={onSwitchToManga}
        onOpenSettings={onOpenSettings}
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
            <section className="space-y-2">
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
                Tus series seguidas
              </h2>
              {trackedUpcoming.map((row) => (
                <button
                  key={`${row.anime.id}-${row.label}`}
                  type="button"
                  onClick={() => setSelectedAnime(row.anime)}
                  className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3 text-left transition hover:border-[#8B5CF6]/50"
                >
                  <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA]">
                    <CalendarDays className="h-5 w-5" />
                  </div>
                  <div className="min-w-0 flex-1">
                    <h3 className="truncate text-sm font-bold text-white">{row.anime.title}</h3>
                    <p className="truncate text-xs text-[#E2E8F0]">{row.label}</p>
                    <p className="text-[11px] text-[#8A93A6]">
                      {row.date
                        ? new Date(row.date).toLocaleDateString('es-ES', {
                            day: 'numeric',
                            month: 'long',
                          })
                        : 'Próximamente'}
                    </p>
                  </div>
                  {row.daysUntil < Number.MAX_SAFE_INTEGER && (
                    <span className="shrink-0 rounded-lg bg-[#8B5CF6] px-2 py-1 text-xs font-bold tabular-nums text-white">
                      {row.daysUntil}d
                    </span>
                  )}
                </button>
              ))}
            </section>
          )}

          <section className="space-y-2">
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#8A93A6]">
              Calendario ANN ({seasonal.length})
            </h2>
            {seasonal.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-10 text-center text-xs text-[#8A93A6]">
                Sin datos disponibles por ahora.
              </div>
            ) : (
              seasonal.map((anime) => (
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
