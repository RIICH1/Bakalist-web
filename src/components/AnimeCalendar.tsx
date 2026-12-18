import React, { useCallback, useEffect, useMemo, useState } from 'react';
import { CalendarDays, ChevronLeft, ChevronRight, Loader2, Tv } from 'lucide-react';
import {
  animeTypeBadgeClass,
  getAnimeDetailsBatch,
  getAnimeEpisodes,
  normalizeAnimeType,
  type AnnAnime,
  type AnnEpisode,
} from '../services/ann-api';
import { animeStore, type TrackedAnime } from '../services/anime-store';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

type TypeFilter = 'all' | 'TV' | 'OAV' | 'Movie';

interface CalendarEntry {
  key: string;
  anime: TrackedAnime;
  animeType: string;
  episodeTitle: string;
  airdate: string;
  posterUrl: string | null;
}

function toLocalDateKey(date: Date): string {
  const y = date.getFullYear();
  const m = String(date.getMonth() + 1).padStart(2, '0');
  const d = String(date.getDate()).padStart(2, '0');
  return `${y}-${m}-${d}`;
}

function parseLocalDateKey(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const y = Number(match[1]);
  const m = Number(match[2]);
  const d = Number(match[3]);
  const parsed = new Date(y, m - 1, d);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function getWeekDays(anchor: Date): Date[] {
  const start = new Date(anchor.getFullYear(), anchor.getMonth(), anchor.getDate());
  start.setDate(start.getDate() - start.getDay());
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate());
    d.setDate(start.getDate() + i);
    return d;
  });
}

export function AnimeCalendar() {
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const [trackedData, setTrackedData] = useState<
    Array<{ anime: TrackedAnime; episodes: AnnEpisode[] }>
  >([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());

  const loadEpisodes = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const tracked = animeStore.getAll();
      const missingPosterIds = tracked.filter((a) => !a.posterUrl).map((a) => a.id);
      const detailsMap =
        missingPosterIds.length > 0 ? await getAnimeDetailsBatch(missingPosterIds) : {};

      const rows = await Promise.all(
        tracked.map(async (anime) => {
          const enrichedPoster = anime.posterUrl || detailsMap[anime.id]?.posterUrl || null;
          if (!anime.posterUrl && enrichedPoster) {
            animeStore.updatePoster(anime.id, enrichedPoster);
          }
          const enrichedType = anime.type || detailsMap[anime.id]?.type;
          if (!anime.type && enrichedType) {
            animeStore.updateType(anime.id, enrichedType);
          }
          try {
            const episodes = await getAnimeEpisodes(anime.id);
            return {
              anime: { ...anime, posterUrl: enrichedPoster, type: enrichedType },
              episodes,
            };
          } catch {
            return {
              anime: { ...anime, posterUrl: enrichedPoster, type: enrichedType },
              episodes: [],
            };
          }
        }),
      );
      setTrackedData(rows);
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  useEffect(() => {
    void loadEpisodes(false);
    return animeStore.subscribe(() => {
      void loadEpisodes(true);
    });
  }, [loadEpisodes]);

  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const selectedKey = useMemo(() => toLocalDateKey(selectedDate), [selectedDate]);

  const countsByDay = useMemo(() => {
    const counts = new Map<string, number>();
    for (const row of trackedData) {
      if (typeFilter !== 'all' && normalizeAnimeType(row.anime.type) !== typeFilter) continue;
      for (const ep of row.episodes) {
        if (!ep.airdate) continue;
        const dayKey = ep.airdate.slice(0, 10);
        counts.set(dayKey, (counts.get(dayKey) ?? 0) + 1);
      }
    }
    return counts;
  }, [trackedData, typeFilter]);

  const entries = useMemo<CalendarEntry[]>(() => {
    const out: CalendarEntry[] = [];
    for (const row of trackedData) {
      if (typeFilter !== 'all' && normalizeAnimeType(row.anime.type) !== typeFilter) continue;
      for (const ep of row.episodes) {
        if (!ep.airdate || ep.airdate.slice(0, 10) !== selectedKey) continue;
        out.push({
          key: `${row.anime.id}-${ep.season}-${ep.number}-${ep.airdate}`,
          anime: row.anime,
          animeType: normalizeAnimeType(row.anime.type),
          episodeTitle: `${ep.season}x${String(ep.number).padStart(2, '0')} ${ep.title}`.trim(),
          airdate: ep.airdate,
          posterUrl: row.anime.posterUrl,
        });
      }
    }
    return out;
  }, [trackedData, typeFilter, selectedKey]);

  const weekStart = weekDays[0];
  const weekEnd = weekDays[6];
  const weekLabel = `Semana del ${weekStart.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
  })} – ${weekEnd.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })}`;

  function shiftDays(delta: number) {
    setSelectedDate((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth(), prev.getDate());
      next.setDate(next.getDate() + delta);
      return next;
    });
  }

  function handleToday() {
    const now = new Date();
    setSelectedDate(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
    setShowDatePicker(false);
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Calendar"
        subtitle={weekLabel}
        onRefresh={() => void loadEpisodes(true)}
        refreshing={refreshing}
      />

      <div className="mb-3 flex items-center justify-between gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-2">
        <button
          type="button"
          onClick={() => shiftDays(-7)}
          aria-label="Semana anterior"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA] transition hover:bg-[#243047]"
        >
          <ChevronLeft className="h-5 w-5" />
        </button>

        <button
          type="button"
          onClick={() => setShowDatePicker((v) => !v)}
          className="flex min-w-0 flex-1 items-center justify-center gap-2 rounded-xl px-3 py-2 text-center text-sm font-bold text-white transition hover:bg-white/5"
        >
          <CalendarDays className="h-4 w-4 shrink-0 text-[#A78BFA]" />
          <span className="truncate capitalize">
            {selectedDate.toLocaleDateString('es-ES', {
              weekday: 'short',
              day: 'numeric',
              month: 'short',
              year: 'numeric',
            })}
          </span>
        </button>

        <button
          type="button"
          onClick={() => shiftDays(7)}
          aria-label="Semana siguiente"
          className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA] transition hover:bg-[#243047]"
        >
          <ChevronRight className="h-5 w-5" />
        </button>
      </div>

      {showDatePicker && (
        <div className="mb-3 flex flex-wrap items-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3">
          <input
            type="date"
            value={selectedKey}
            onChange={(e) => {
              const parsed = parseLocalDateKey(e.target.value);
              if (parsed) {
                setSelectedDate(parsed);
                setShowDatePicker(false);
              }
            }}
            className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 text-sm text-white focus:border-[#8B5CF6] focus:outline-none"
          />
          <button
            type="button"
            onClick={handleToday}
            className="shrink-0 rounded-xl bg-[#8B5CF6] px-4 py-2.5 text-xs font-bold text-white hover:bg-[#7C3AED]"
          >
            Hoy
          </button>
        </div>
      )}

      <div className="mb-3 grid grid-cols-7 gap-1.5">
        {weekDays.map((day) => {
          const dayKey = toLocalDateKey(day);
          const isSelected = dayKey === selectedKey;
          const isToday = dayKey === toLocalDateKey(new Date());
          const count = countsByDay.get(dayKey) ?? 0;
          return (
            <button
              key={dayKey}
              type="button"
              onClick={() => setSelectedDate(day)}
              className={`flex flex-col items-center rounded-xl py-2 transition ${
                isSelected
                  ? 'bg-[#8B5CF6] text-white'
                  : isToday
                    ? 'border border-[#8B5CF6]/50 bg-[#1A2233] text-white'
                    : 'bg-[#1A2233]/80 text-[#8A93A6] hover:bg-[#243047] hover:text-white'
              }`}
            >
              <span className="text-[10px] font-semibold uppercase">
                {day.toLocaleDateString('es-ES', { weekday: 'narrow' })}
              </span>
              <span className="mt-0.5 text-sm font-bold">{day.getDate()}</span>
              <span
                className={`mt-1 h-1.5 w-1.5 rounded-full ${
                  count > 0 ? (isSelected ? 'bg-white' : 'bg-[#A78BFA]') : 'bg-transparent'
                }`}
              />
            </button>
          );
        })}
      </div>

      <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
        {(['all', 'TV', 'OAV', 'Movie'] as const).map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => setTypeFilter(type)}
            className={`shrink-0 rounded-xl px-4 py-2 text-xs font-bold transition ${
              typeFilter === type
                ? 'bg-[#8B5CF6] text-white'
                : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
            }`}
          >
            {type === 'all' ? 'Todos' : type}
          </button>
        ))}
      </div>

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
          <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
          <span>Cargando calendario de estrenos...</span>
        </div>
      ) : entries.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
          <CalendarDays className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
          <p className="text-sm font-semibold text-white">Sin estrenos para este día</p>
          <p className="mt-1 text-xs text-[#8A93A6]">
            {trackedData.length === 0
              ? 'Añade series desde Discover para ver sus fechas de emisión aquí.'
              : `No hay episodios programados para el ${selectedDate.toLocaleDateString('es-ES', {
                  weekday: 'long',
                  day: 'numeric',
                  month: 'long',
                })}.`}
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {entries.map((entry) => {
            const imgFailed = failedImages.has(entry.anime.id);
            return (
              <button
                key={entry.key}
                type="button"
                onClick={() =>
                  setSelectedAnime({
                    id: entry.anime.id,
                    title: entry.anime.title,
                    type: entry.anime.type || 'TV',
                    precision: '',
                    country: entry.anime.country,
                    coverUrl: entry.posterUrl,
                  })
                }
                className="flex w-full items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3 text-left transition hover:border-[#8B5CF6]/40"
              >
                {entry.posterUrl && !imgFailed ? (
                  <img
                    src={entry.posterUrl}
                    alt={entry.anime.title}
                    referrerPolicy="no-referrer"
                    onError={() =>
                      setFailedImages((prev) => new Set(prev).add(entry.anime.id))
                    }
                    className="h-24 w-16 shrink-0 rounded-lg bg-[#0B0F1A] object-cover"
                  />
                ) : (
                  <div className="flex h-24 w-16 shrink-0 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#8B5CF6]">
                    <Tv className="h-6 w-6 opacity-60" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <div className="mb-1 flex items-center gap-2">
                    <span
                      className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${animeTypeBadgeClass(
                        entry.animeType,
                      )}`}
                    >
                      {entry.animeType}
                    </span>
                    <span className="text-[11px] text-[#8A93A6]">{entry.airdate}</span>
                  </div>
                  <p className="truncate text-sm font-bold text-white">{entry.anime.title}</p>
                  <p className="mt-0.5 truncate text-xs text-[#A78BFA]">{entry.episodeTitle}</p>
                </div>
              </button>
            );
          })}
        </div>
      )}

      {selectedAnime && (
        <AnimeDetailModal anime={selectedAnime} onClose={() => setSelectedAnime(null)} />
      )}
    </div>
  );
}
