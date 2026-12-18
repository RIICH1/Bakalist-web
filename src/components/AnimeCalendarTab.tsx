import React, { useCallback, useEffect, useState } from 'react';
import { BookOpen, CalendarDays, Loader2, RefreshCw, Settings, Tv } from 'lucide-react';
import {
  getCurrentSeasonLabel,
  getUpcomingAnime,
  type AnnAnime,
} from '../services/ann-api';
import { AnimeDetailModal } from './AnimeDetailModal';

export function AnimeCalendarTab({
  onSwitchToManga,
  onOpenSettings,
}: {
  onSwitchToManga: () => void;
  onOpenSettings?: () => void;
}) {
  const [upcoming, setUpcoming] = useState<AnnAnime[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [fromCache, setFromCache] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);

  const loadSchedule = useCallback(async (forceRefresh = false) => {
    if (forceRefresh) setRefreshing(true);
    else setLoading(true);
    setError(null);
    try {
      const res = await getUpcomingAnime(forceRefresh);
      setUpcoming(res.items);
      setFromCache(res.fromCache);
      if (res.error) {
        setError(res.error);
      }
    } catch (err) {
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el calendario desde Anime News Network.',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadSchedule(false);
  }, [loadSchedule]);

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-white sm:text-2xl">Calendario de Anime</h1>
          <p className="text-xs text-[#8A93A6]">
            Temporada actual: {getCurrentSeasonLabel()}
            {fromCache ? ' · En caché' : ''}
          </p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          <button
            type="button"
            disabled={loading || refreshing}
            onClick={() => void loadSchedule(true)}
            aria-label="Actualizar calendario"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#A78BFA] transition hover:bg-[#243047] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Settings"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#CBD5E1] transition hover:bg-[#243047]"
            >
              <Settings className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onSwitchToManga}
            className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#1A2233] px-3 py-2 text-xs font-semibold text-[#6EA8FF] transition hover:bg-[#243047]"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Manga
          </button>
        </div>
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
          <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
          <span>Cargando lanzamientos desde Anime News Network...</span>
        </div>
      ) : upcoming.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
          <CalendarDays className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
          <p className="text-sm font-semibold text-white">Sin datos disponibles por ahora</p>
          <p className="mt-1 text-xs text-[#8A93A6]">
            Pulsa el botón de recargar para volver a consultar Anime News Network.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {upcoming.map((anime) => (
            <button
              key={anime.id}
              type="button"
              onClick={() => setSelectedAnime(anime)}
              className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3.5 text-left transition hover:border-[#8B5CF6]/50"
            >
              <div className="flex h-11 w-11 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA]">
                <Tv className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <h3 className="line-clamp-2 text-sm font-bold text-white">{anime.title}</h3>
                <p className="mt-0.5 text-xs text-[#8A93A6]">
                  {anime.type}
                  {anime.precision ? ` · ${anime.precision}` : ''}
                  {anime.vintage ? ` · ${anime.vintage}` : ''}
                </p>
              </div>
            </button>
          ))}
        </div>
      )}

      {selectedAnime && (
        <AnimeDetailModal anime={selectedAnime} onClose={() => setSelectedAnime(null)} />
      )}
    </div>
  );
}
