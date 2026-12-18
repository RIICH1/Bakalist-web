import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Film,
  Globe,
  Loader2,
  Music,
  Plus,
  Star,
  Tv,
} from 'lucide-react';
import { animeStore } from '../services/anime-store';
import { animeTypeBadgeClass, type AnnAnime } from '../services/ann-api';
import {
  clearGlobalWeekCache,
  clearPastDayCache,
  getWeekStart,
  loadGlobalWeekSchedule,
  loadPastDayEpisodes,
  toLocalDateKey,
  type CalendarEntry,
  type CalendarSource,
} from '../services/ann-calendar';
import { getMonthActivityDots } from '../services/month-dots';
import { seasonIndexStore } from '../services/season-index';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';
import {
  CALENDAR_MIN_YEAR,
  DatePickerWithDots,
  getCalendarMaxYear,
} from './DatePickerWithDots';

type TypeGroupKey = 'TV' | 'TV Short' | 'ONA' | 'OVA' | 'Movie' | 'Special' | 'Music';
type TypeFilter = 'all' | 'TV' | 'TV Short' | 'ONA' | 'OVA' | 'Movie' | 'Special';

const TYPE_ORDER: TypeGroupKey[] = ['TV', 'TV Short', 'ONA', 'OVA', 'Movie', 'Special', 'Music'];

const TYPE_META: Record<
  TypeGroupKey,
  { label: string; icon: React.ComponentType<{ className?: string }> }
> = {
  TV: { label: 'Series TV', icon: Tv },
  'TV Short': { label: 'TV Short (episodios cortos)', icon: Tv },
  ONA: { label: 'ONA (Online)', icon: Globe },
  OVA: { label: 'OVA', icon: Disc3 },
  Movie: { label: 'Películas', icon: Film },
  Special: { label: 'Especiales', icon: Star },
  Music: { label: 'Música', icon: Music },
};

function parseLocalDateKey(value: string): Date | null {
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(value.trim());
  if (!match) return null;
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed;
}

function getWeekDays(anchor: Date): Date[] {
  const start = getWeekStart(anchor);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    return d;
  });
}

function normalizeGroupKey(rawType: string): TypeGroupKey {
  const t = (rawType || '').trim().toLowerCase();
  if (t.includes('tv short') || t === 'tv_short') return 'TV Short';
  if (t.includes('ona')) return 'ONA';
  if (t.includes('ova') || t.includes('oav')) return 'OVA';
  if (t.includes('movie') || t.includes('film')) return 'Movie';
  if (t.includes('special')) return 'Special';
  if (t.includes('music')) return 'Music';
  return 'TV';
}

function matchesTypeFilter(rawType: string, filter: TypeFilter): boolean {
  if (filter === 'all') return true;
  return normalizeGroupKey(rawType) === filter;
}

function formatEventDate(dateKey: string): string {
  const parsed = parseLocalDateKey(dateKey);
  if (!parsed) return '';
  return parsed.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

function eventBadgeClass(kind: CalendarEntry['kind']): string {
  if (kind === 'premiere') return 'bg-[#00D68F]/20 text-[#34D399]';
  if (kind === 'finale') return 'bg-[#EF4444]/20 text-[#FCA5A5]';
  return 'bg-[#2D5BFF]/20 text-[#6EA8FF]';
}

export function AnimeCalendar() {
  const [selectedDate, setSelectedDate] = useState<Date>(() => {
    const now = new Date();
    return new Date(now.getFullYear(), now.getMonth(), now.getDate());
  });
  const [weekEntries, setWeekEntries] = useState<CalendarEntry[]>([]);
  const [loadedWeekKey, setLoadedWeekKey] = useState<string>('');
  const [pastDayEntries, setPastDayEntries] = useState<CalendarEntry[]>([]);
  const [pastLoadedKey, setPastLoadedKey] = useState<string>('');
  const [pastInfo, setPastInfo] = useState<string>('');
  const [loadingPast, setLoadingPast] = useState(false);
  const [source, setSource] = useState<CalendarSource>('anilist');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<string>('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [selectedModal, setSelectedModal] = useState<{
    anime: AnnAnime;
    skipAnnFetch: boolean;
    externalUrl?: string;
  } | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());
  const [pickerView, setPickerView] = useState<{ year: number; month: number }>(() => ({
    year: selectedDate.getFullYear(),
    month: selectedDate.getMonth(),
  }));
  const [indexDots, setIndexDots] = useState<Set<string>>(() => new Set());
  const [indexVersion, setIndexVersion] = useState(0);
  const [addedIds, setAddedIds] = useState<Set<string>>(
    () => new Set(animeStore.getAll().map((a) => a.id)),
  );

  useEffect(() => {
    return seasonIndexStore.subscribe(() => {
      setIndexVersion((v) => v + 1);
    });
  }, []);

  useEffect(() => {
    return animeStore.subscribe(() => {
      setAddedIds(new Set(animeStore.getAll().map((a) => a.id)));
    });
  }, []);

  const handlePickerMonthChange = useCallback((year: number, month: number) => {
    setPickerView((prev) => (prev.year === year && prev.month === month ? prev : { year, month }));
  }, []);

  useEffect(() => {
    let cancelled = false;
    const targetYear = showDatePicker ? pickerView.year : selectedDate.getFullYear();
    const targetMonth = showDatePicker ? pickerView.month : selectedDate.getMonth();
    void getMonthActivityDots(targetYear, targetMonth, typeFilter).then((dots) => {
      if (!cancelled) setIndexDots(dots);
    });
    return () => {
      cancelled = true;
    };
  }, [showDatePicker, pickerView.year, pickerView.month, selectedDate, typeFilter, indexVersion]);

  const handleAddFromCalendar = useCallback((entry: CalendarEntry) => {
    animeStore.add({
      id: entry.animeId,
      title: entry.title,
      posterUrl: entry.imageUrl,
      country: entry.country || 'JP',
      type: entry.type,
    });
    setAddedIds((prev) => {
      if (prev.has(entry.animeId)) return prev;
      const next = new Set(prev);
      next.add(entry.animeId);
      return next;
    });
  }, []);

  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const currentWeekKey = useMemo(() => toLocalDateKey(weekDays[0]), [weekDays]);
  const selectedKey = useMemo(() => toLocalDateKey(selectedDate), [selectedDate]);
  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);
  const isPast = selectedKey < todayKey;

  const fetchWeek = useCallback(async (date: Date, forceRefresh = false) => {
    if (forceRefresh) {
      setRefreshing(true);
      clearGlobalWeekCache(date);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await loadGlobalWeekSchedule(date, forceRefresh);
      setWeekEntries(res.entries);
      setLoadedWeekKey(res.weekKey);
      setSource(res.source);
      setDiagnostic(res.diagnostic);
      if (res.error) setError(res.error);
    } catch (err) {
      setWeekEntries([]);
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar el calendario global de anime.',
      );
    } finally {
      setLoading(false);
      setRefreshing(false);
    }
  }, []);

  const fetchPastDay = useCallback(async (date: Date, forceRefresh = false) => {
    const key = toLocalDateKey(date);
    if (forceRefresh) {
      clearPastDayCache(date);
    }
    setLoadingPast(true);
    setPastInfo('');
    try {
      const res = await loadPastDayEpisodes(date, forceRefresh);
      setPastDayEntries(res.entries);
      setPastLoadedKey(key);
      setPastInfo(
        `${res.entries.length} ep. exactos (${res.candidatesChecked} series activas${res.fromCache ? ' · caché' : ''})`,
      );
    } catch {
      setPastDayEntries([]);
      setPastLoadedKey(key);
    } finally {
      setLoadingPast(false);
    }
  }, []);

  useEffect(() => {
    if (loadedWeekKey === currentWeekKey) return;
    void fetchWeek(selectedDate, false);
  }, [currentWeekKey, loadedWeekKey, selectedDate, fetchWeek]);

  useEffect(() => {
    if (!isPast) {
      setLoadingPast(false);
      setPastInfo('');
      return;
    }
    if (pastLoadedKey === selectedKey) return;
    let cancelled = false;
    setLoadingPast(true);
    setPastInfo('');
    setPastDayEntries([]);
    void loadPastDayEpisodes(selectedDate, false)
      .then((res) => {
        if (cancelled) return;
        setPastDayEntries(res.entries);
        setPastLoadedKey(selectedKey);
        setPastInfo(
          `${res.entries.length} ep. exactos (${res.candidatesChecked} series activas${res.fromCache ? ' · caché' : ''})`,
        );
      })
      .catch(() => {
        if (cancelled) return;
        setPastDayEntries([]);
        setPastLoadedKey(selectedKey);
      })
      .finally(() => {
        if (!cancelled) setLoadingPast(false);
      });
    return () => {
      cancelled = true;
    };
  }, [isPast, selectedKey, selectedDate, pastLoadedKey]);

  const countsByDay = useMemo(() => {
    const counts = new Map<string, number>();
    for (const entry of weekEntries) {
      if (!matchesTypeFilter(entry.type, typeFilter)) continue;
      counts.set(entry.airDateKey, (counts.get(entry.airDateKey) ?? 0) + 1);
    }
    return counts;
  }, [weekEntries, typeFilter]);

  const eventDates = useMemo(() => {
    const set = new Set<string>(indexDots);
    for (const entry of weekEntries) {
      if (entry.airDateKey && matchesTypeFilter(entry.type, typeFilter)) {
        set.add(entry.airDateKey);
      }
    }
    for (const entry of pastDayEntries) {
      if (entry.airDateKey && matchesTypeFilter(entry.type, typeFilter)) {
        set.add(entry.airDateKey);
      }
    }
    return set;
  }, [indexDots, weekEntries, pastDayEntries, typeFilter]);

  const groupedDayEntries = useMemo(() => {
    const map: Partial<Record<TypeGroupKey, CalendarEntry[]>> = {};
    const weekDayItems = weekEntries.filter((entry) => entry.airDateKey === selectedKey);

    let combined: CalendarEntry[];
    if (isPast && pastLoadedKey === selectedKey) {
      const coveredAnimeIds = new Set(pastDayEntries.map((e) => e.animeId));
      const extras = weekDayItems.filter((e) => !coveredAnimeIds.has(e.animeId));
      combined = [...pastDayEntries, ...extras];
    } else {
      combined = weekDayItems;
    }

    const filtered = combined
      .filter((entry) => matchesTypeFilter(entry.type, typeFilter))
      .sort((a, b) => {
        const tCmp = (a.airTime || '99:99').localeCompare(b.airTime || '99:99');
        if (tCmp !== 0) return tCmp;
        const titleCmp = a.title.localeCompare(b.title);
        if (titleCmp !== 0) return titleCmp;
        return a.key.localeCompare(b.key);
      });

    for (const entry of filtered) {
      const key = normalizeGroupKey(entry.type);
      if (!map[key]) map[key] = [];
      map[key]!.push(entry);
    }
    return { map, total: filtered.length };
  }, [weekEntries, pastDayEntries, pastLoadedKey, isPast, selectedKey, typeFilter]);

  const weekStart = weekDays[0];
  const weekEnd = weekDays[6];
  const sourceLabel = isPast ? 'AniList + Kitsu' : source === 'anilist' ? 'AniList' : 'ANN';
  const weekLabel = `Semana del ${weekStart.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
  })} – ${weekEnd.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  })} · Global (${sourceLabel})`;

  const maxYear = getCalendarMaxYear();

  function shiftDays(delta: number) {
    setSelectedDate((prev) => {
      const next = new Date(prev.getFullYear(), prev.getMonth(), prev.getDate());
      next.setDate(next.getDate() + delta);
      if (next.getFullYear() < CALENDAR_MIN_YEAR) {
        return new Date(CALENDAR_MIN_YEAR, 0, 1);
      }
      if (next.getFullYear() > maxYear) {
        return new Date(maxYear, 11, 31);
      }
      return next;
    });
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Calendar"
        subtitle={weekLabel}
        onRefresh={() => {
          void fetchWeek(selectedDate, true);
          if (isPast) void fetchPastDay(selectedDate, true);
        }}
        refreshing={refreshing || loading || loadingPast}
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
        <DatePickerWithDots
          selectedDate={selectedDate}
          onChange={setSelectedDate}
          onClose={() => setShowDatePicker(false)}
          eventDates={eventDates}
          onViewMonthChange={handlePickerMonthChange}
          minYear={CALENDAR_MIN_YEAR}
          maxYear={maxYear}
        />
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
        {(['all', 'TV', 'TV Short', 'ONA', 'OVA', 'Movie', 'Special'] as const).map((type) => (
          <button
            key={type}
            type="button"
            onClick={() => setTypeFilter(type)}
            className={`shrink-0 rounded-xl px-3.5 py-2 text-xs font-bold transition ${
              typeFilter === type
                ? 'bg-[#8B5CF6] text-white'
                : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
            }`}
          >
            {type === 'all' ? 'Todos' : type}
          </button>
        ))}
      </div>

      {error && (
        <div className="mb-4 rounded-xl border border-amber-500/30 bg-amber-500/10 px-4 py-3 text-xs text-amber-200">
          {error}
        </div>
      )}

      {!loading && (
        <p className="mb-3 text-[11px] text-[#8A93A6]">
          {diagnostic ? `${diagnostic} · ` : ''}
          {groupedDayEntries.total} {groupedDayEntries.total === 1 ? 'evento' : 'eventos'} este día
          {isPast && pastInfo ? ` · ${pastInfo}` : ''}
        </p>
      )}

      {isPast && loadingPast && (
        <div className="mb-3 flex items-center gap-2 rounded-xl border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-3 py-2 text-xs text-[#C4B5FD]">
          <Loader2 className="h-3.5 w-3.5 shrink-0 animate-spin" />
          <span>Consultando fechas exactas de episodios históricos…</span>
        </div>
      )}

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
          <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
          <span>Cargando calendario global de la semana...</span>
        </div>
      ) : groupedDayEntries.total === 0 && !loadingPast ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
          <CalendarDays className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
          <p className="text-sm font-semibold text-white">Sin estrenos para este día</p>
          <p className="mt-1 text-xs text-[#8A93A6]">
            Prueba otro día de la semana o cambia el filtro de tipo.
          </p>
        </div>
      ) : groupedDayEntries.total === 0 ? null : (
        <div className="space-y-6">
          {TYPE_ORDER.map((groupKey) => {
            const typeEntries = groupedDayEntries.map[groupKey];
            if (!typeEntries || typeEntries.length === 0) return null;
            const meta = TYPE_META[groupKey];
            const Icon = meta.icon;
            return (
              <section key={groupKey}>
                <h2 className="mb-3 flex items-center gap-2 text-sm font-bold text-[#A78BFA]">
                  <Icon className="h-4 w-4 shrink-0" />
                  <span>{meta.label}</span>
                  <span className="text-xs font-medium text-[#8A93A6]">
                    ({typeEntries.length})
                  </span>
                </h2>
                <div className="space-y-2.5">
                  {typeEntries.map((entry) => {
                    const imgFailed = failedImages.has(entry.key);
                    const formattedDate = entry.airDateKey ? formatEventDate(entry.airDateKey) : '';
                    const isAdded = addedIds.has(entry.animeId);
                    const openModal = () =>
                      setSelectedModal({
                        anime: {
                          id: entry.animeId,
                          title: entry.title,
                          type: entry.type,
                          precision: '',
                          country: entry.country || 'JP',
                          vintage: entry.airDateKey,
                          coverUrl: entry.imageUrl,
                          rating: entry.rating ?? null,
                          genres: entry.genres,
                          synopsis: entry.synopsis,
                          episodes: entry.totalEpisodes ?? null,
                        },
                        skipAnnFetch: entry.source !== 'ann',
                        externalUrl: entry.externalUrl,
                      });
                    return (
                      <div
                        key={entry.key}
                        role="button"
                        tabIndex={0}
                        onClick={openModal}
                        onKeyDown={(e) => {
                          if (e.key === 'Enter' || e.key === ' ') {
                            e.preventDefault();
                            openModal();
                          }
                        }}
                        className="flex w-full cursor-pointer items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3 text-left transition hover:border-[#8B5CF6]/40"
                      >
                        {entry.imageUrl && !imgFailed ? (
                          <img
                            src={entry.imageUrl}
                            alt={entry.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedImages((prev) => new Set(prev).add(entry.key))
                            }
                            className="h-24 w-16 shrink-0 rounded-lg bg-[#0B0F1A] object-cover"
                          />
                        ) : (
                          <div className="flex h-24 w-16 shrink-0 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#8B5CF6]">
                            <Tv className="h-6 w-6 opacity-60" />
                          </div>
                        )}

                        <div className="min-w-0 flex-1">
                          <div className="mb-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${animeTypeBadgeClass(
                                entry.type,
                              )}`}
                            >
                              {groupKey}
                            </span>
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${eventBadgeClass(
                                entry.kind,
                              )}`}
                            >
                              {entry.label}
                            </span>
                          </div>
                          <p className="truncate text-sm font-bold text-white">{entry.title}</p>
                          {entry.episodeTitle && (
                            <p className="mt-0.5 truncate text-xs text-[#A78BFA]">
                              {entry.episodeTitle}
                            </p>
                          )}
                          {formattedDate && (
                            <p className="mt-1 flex items-center gap-1 text-[11px] text-[#A3AFC4]">
                              <CalendarDays className="h-3 w-3 shrink-0 text-[#8A93A6]" />
                              <span>{formattedDate}</span>
                            </p>
                          )}
                          {(entry.airTime || entry.rating != null) && (
                            <div className="mt-0.5 flex flex-wrap items-center gap-x-2.5 text-[11px] text-[#8A93A6]">
                              {entry.airTime && <span>{entry.airTime}</span>}
                              {entry.rating != null && (
                                <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                                  {entry.rating.toFixed(1)}
                                </span>
                              )}
                            </div>
                          )}
                        </div>

                        <button
                          type="button"
                          disabled={isAdded}
                          aria-label={isAdded ? 'Ya añadido' : 'Añadir a Added'}
                          onClick={(e) => {
                            e.stopPropagation();
                            handleAddFromCalendar(entry);
                          }}
                          className={`flex h-9 w-9 shrink-0 items-center justify-center rounded-xl transition ${
                            isAdded
                              ? 'cursor-default bg-white/[0.06] text-[#8A93A6]'
                              : 'bg-[#8B5CF6] text-white hover:bg-[#7C3AED]'
                          }`}
                        >
                          {isAdded ? <Check className="h-4 w-4" /> : <Plus className="h-4 w-4" />}
                        </button>
                      </div>
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {selectedModal && (
        <AnimeDetailModal
          anime={selectedModal.anime}
          skipAnnFetch={selectedModal.skipAnnFetch}
          externalUrl={selectedModal.externalUrl}
          onClose={() => setSelectedModal(null)}
        />
      )}
    </div>
  );
}
