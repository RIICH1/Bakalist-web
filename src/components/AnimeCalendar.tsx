import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  CalendarDays,
  ChevronLeft,
  ChevronRight,
  Disc3,
  Film,
  Globe,
  Loader2,
  Music,
  Star,
  Tv,
} from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { normalizeAnimeType } from '../utils/anime-type';
import { recordFromPartial, resolveAnime } from '../services/anime-resolver';
import { animeStore } from '../services/anime-store';
import { type AnnAnime } from '../services/ann-api';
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
import { anilistAddToList } from '../services/anilist-token';
import { getMalAuthStatus } from '../services/mal-auth';
import { malAddToList, resolveMalIdByTitle } from '../services/mal-list';
import { readStoredUserSettings } from '../services/user-settings-storage';
import { clearCache, getCached, setCache } from '../services/data-cache';
import { getMonthActivityDots } from '../services/month-dots';
import { seasonIndexStore } from '../services/season-index';
import { getConfiguredRegion, getTmdbKey } from '../services/tmdb-api';
import { UnifiedAnimeCard } from './AnimeCard';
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


function getWeekDays(anchor: Date): Date[] {
  const start = getWeekStart(anchor);
  return Array.from({ length: 7 }, (_, i) => {
    const d = new Date(start.getFullYear(), start.getMonth(), start.getDate() + i);
    return d;
  });
}

function normalizeGroupKey(rawType: string): TypeGroupKey {
  const t = (rawType || '').trim().toLowerCase();
  if (t.includes('music')) return 'Music';
  const canon = normalizeAnimeType(rawType);
  if (canon === 'TV_SHORT') return 'TV Short';
  if (canon === 'ONA') return 'ONA';
  if (canon === 'OVA') return 'OVA';
  if (canon === 'MOVIE') return 'Movie';
  if (canon === 'SPECIAL') return 'Special';
  return 'TV';
}

function matchesTypeFilter(rawType: string, filter: TypeFilter): boolean {
  if (filter === 'all') return true;
  return normalizeGroupKey(rawType) === filter;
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
  const [pastProgressText, setPastProgressText] = useState<string>('');
  const [loadingPast, setLoadingPast] = useState(false);
  const activePastKeyRef = useRef('');
  const [source, setSource] = useState<CalendarSource>('anilist');
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [diagnostic, setDiagnostic] = useState<string>('');
  const [showDatePicker, setShowDatePicker] = useState(false);
  const [typeFilter, setTypeFilter] = useState<TypeFilter>('all');
  const [selectedModal, setSelectedModal] = useState<{
    anime: AnnAnime;
    record: AnimeRecord;
    skipAnnFetch: boolean;
    externalUrl?: string;
  } | null>(null);
  const [pickerView, setPickerView] = useState<{ year: number; month: number }>(() => ({
    year: selectedDate.getFullYear(),
    month: selectedDate.getMonth(),
  }));
  const [indexDots, setIndexDots] = useState<Set<string>>(() => new Set());
  const [indexVersion, setIndexVersion] = useState(0);
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());
  const resolvedCacheKey = `calendar-resolved-v1:${region}`;
  const [resolvedMap, setResolvedMap] = useState<Map<string, AnimeRecord>>(
    () => getCached<Map<string, AnimeRecord>>(resolvedCacheKey) ?? new Map(),
  );
  const attemptedEnrichRef = useRef<Set<string>>(new Set());
  const [addedIds, setAddedIds] = useState<Set<string>>(
    () => new Set(animeStore.getAll().map((a) => a.id)),
  );
  const [addingId, setAddingId] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<{ ok: boolean; msg: string } | null>(null);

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

  const handleAddFromCalendar = useCallback(async (entry: CalendarEntry, rec: AnimeRecord) => {
    const rawLabelEp = /(\d+)/.exec(entry.label || '');
    const parsedAiredEp =
      typeof entry.episodeNumber === 'number' && Number.isFinite(entry.episodeNumber) && entry.episodeNumber >= 0
        ? Math.floor(entry.episodeNumber)
        : rawLabelEp
          ? Number(rawLabelEp[1])
          : 0;
    const airedEp = Math.max(0, parsedAiredEp);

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

    setAddingId(entry.animeId);
    setSyncNotice(null);
    try {
      const anilistToken = readStoredUserSettings().anilistToken?.trim() || '';
      const malStatus = await getMalAuthStatus();
      const tasks: Promise<void>[] = [];
      const okTargets: string[] = [];
      const failNotes: string[] = [];

      const aniListId =
        entry.source === 'anilist' && /^\d+$/.test(entry.animeId)
          ? Number(entry.animeId)
          : rec.aniListId || 0;

      if (anilistToken && aniListId > 0) {
        tasks.push(
          anilistAddToList(anilistToken, aniListId, {
            status: 'CURRENT',
            progress: airedEp,
          }).then((ok) => {
            if (ok) okTargets.push('AniList');
            else failNotes.push('AniList: no se pudo guardar');
          }),
        );
      }

      if (malStatus.connected) {
        tasks.push(
          (async () => {
            let resolvedMalId: number | null =
              (typeof entry.idMal === 'number' && entry.idMal > 0 ? entry.idMal : null) ??
              (typeof rec.malId === 'number' && rec.malId > 0 ? rec.malId : null);
            let usedTitleLookup = false;
            if (!resolvedMalId) {
              resolvedMalId = await resolveMalIdByTitle(rec.title || entry.title);
              usedTitleLookup = true;
            }
            if (!resolvedMalId) {
              console.warn('[MAL] No se encontró malId para:', rec.title || entry.title);
              failNotes.push('MAL: no se encontró el título');
              return;
            }

            let writeRes = await malAddToList(resolvedMalId, {
              status: 'watching',
              progress: airedEp,
            });
            if (!writeRes.ok && writeRes.status === 404 && !usedTitleLookup) {
              const fallbackId = await resolveMalIdByTitle(rec.title || entry.title);
              if (fallbackId && fallbackId !== resolvedMalId) {
                writeRes = await malAddToList(fallbackId, {
                  status: 'watching',
                  progress: airedEp,
                });
              }
            }

            if (writeRes.ok) {
              okTargets.push('MAL');
            } else if (writeRes.status === 403) {
              failNotes.push('MAL: token de solo lectura (reconectá en Settings)');
            } else {
              failNotes.push(`MAL: error HTTP ${writeRes.status || '?'}`);
            }
          })(),
        );
      }

      await Promise.all(tasks);
      if (okTargets.length > 0) {
        clearCache('added-merged-v1:');
      }
      if (failNotes.length > 0) {
        setSyncNotice({
          ok: false,
          msg: `${entry.title}: ${failNotes.join(' · ')}`,
        });
      } else if (okTargets.length > 0) {
        setSyncNotice({
          ok: true,
          msg: `${entry.title} agregado a ${okTargets.join(' + ')} (Ep ${airedEp})`,
        });
      }
    } finally {
      setAddingId(null);
    }
  }, []);

  const weekDays = useMemo(() => getWeekDays(selectedDate), [selectedDate]);
  const currentWeekKey = useMemo(() => toLocalDateKey(weekDays[0]), [weekDays]);
  const selectedKey = useMemo(() => toLocalDateKey(selectedDate), [selectedDate]);
  const todayKey = useMemo(() => toLocalDateKey(new Date()), []);
  const isPast = selectedKey < todayKey;

  const fetchWeek = useCallback(async (date: Date, forceRefresh = false) => {
    const wk = toLocalDateKey(getWeekStart(date));
    const memKey = `calendar-week-v1:${wk}`;
    if (!forceRefresh) {
      const hit = getCached<{
        entries: CalendarEntry[];
        weekKey: string;
        source: CalendarSource;
        diagnostic: string;
        error?: string;
      }>(memKey);
      if (hit) {
        setWeekEntries(hit.entries);
        setLoadedWeekKey(hit.weekKey);
        setSource(hit.source);
        setDiagnostic(hit.diagnostic);
        setError(hit.error ?? null);
        setLoading(false);
        return;
      }
    }

    if (forceRefresh) {
      setRefreshing(true);
      clearCache(memKey);
      clearGlobalWeekCache(date);
    } else {
      setLoading(true);
    }
    setError(null);
    try {
      const res = await loadGlobalWeekSchedule(date, forceRefresh);
      setCache(memKey, {
        entries: res.entries,
        weekKey: res.weekKey,
        source: res.source,
        diagnostic: res.diagnostic,
        error: res.error,
      });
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
    activePastKeyRef.current = key;
    const memKey = `calendar-past-v1:${key}`;
    if (!forceRefresh) {
      const hit = getCached<{ entries: CalendarEntry[]; info: string }>(memKey);
      if (hit) {
        setPastDayEntries(hit.entries);
        setPastLoadedKey(key);
        setPastInfo(hit.info);
        setPastProgressText('');
        setLoadingPast(false);
        return;
      }
    }

    if (forceRefresh) {
      clearCache(memKey);
      clearPastDayCache(date);
    }
    setLoadingPast(true);
    setPastInfo('');
    setPastProgressText('Buscando episodios en caché…');
    if (forceRefresh) {
      setPastDayEntries([]);
    }
    try {
      const res = await loadPastDayEpisodes(date, forceRefresh, {
        onProgress: ({ entries, stage, completed, total }) => {
          if (activePastKeyRef.current !== key) return;
          setPastDayEntries(entries);
          if (stage === 'cache') {
            setPastProgressText(`Mostrando caché (${entries.length}) · consultando restantes…`);
          } else if (stage === 'kitsu') {
            setPastProgressText(`Consultando Kitsu (${completed}/${total})…`);
          } else if (stage === 'jikan') {
            setPastProgressText(`Consultando Jikan (${completed}/${total})…`);
          } else if (stage === 'anidb') {
            setPastProgressText(`Consultando AniDB (${completed}/${total})…`);
          }
        },
      });
      if (activePastKeyRef.current !== key) return;
      const info = `${res.entries.length} ep. exactos (${res.candidatesChecked} series activas${res.fromCache ? ' · caché' : ''})`;
      setCache(memKey, { entries: res.entries, info });
      setPastDayEntries(res.entries);
      setPastLoadedKey(key);
      setPastInfo(info);
    } catch {
      if (activePastKeyRef.current !== key) return;
      setPastDayEntries([]);
      setPastLoadedKey(key);
    } finally {
      if (activePastKeyRef.current === key) {
        setLoadingPast(false);
        setPastProgressText('');
      }
    }
  }, []);

  useEffect(() => {
    if (loadedWeekKey === currentWeekKey) return;
    void fetchWeek(selectedDate, false);
  }, [currentWeekKey, loadedWeekKey, selectedDate, fetchWeek]);

  useEffect(() => {
    if (!isPast) {
      activePastKeyRef.current = '';
      setLoadingPast(false);
      setPastInfo('');
      setPastProgressText('');
      return;
    }
    if (pastLoadedKey === selectedKey) return;

    const memHit = getCached<{ entries: CalendarEntry[]; info: string }>(
      `calendar-past-v1:${selectedKey}`,
    );
    if (memHit) {
      activePastKeyRef.current = selectedKey;
      setPastDayEntries(memHit.entries);
      setPastLoadedKey(selectedKey);
      setPastInfo(memHit.info);
      setPastProgressText('');
      setLoadingPast(false);
      return;
    }

    let cancelled = false;
    activePastKeyRef.current = selectedKey;
    setLoadingPast(true);
    setPastInfo('');
    setPastProgressText('Buscando episodios en caché…');
    setPastDayEntries([]);
    void loadPastDayEpisodes(selectedDate, false, {
      onProgress: ({ entries, stage, completed, total }) => {
        if (cancelled || activePastKeyRef.current !== selectedKey) return;
        setPastDayEntries(entries);
        if (stage === 'cache') {
          setPastProgressText(`Mostrando caché (${entries.length}) · consultando restantes…`);
        } else if (stage === 'kitsu') {
          setPastProgressText(`Consultando Kitsu (${completed}/${total})…`);
        } else if (stage === 'jikan') {
          setPastProgressText(`Consultando Jikan (${completed}/${total})…`);
        } else if (stage === 'anidb') {
          setPastProgressText(`Consultando AniDB (${completed}/${total})…`);
        }
      },
    })
      .then((res) => {
        if (cancelled || activePastKeyRef.current !== selectedKey) return;
        const info = `${res.entries.length} ep. exactos (${res.candidatesChecked} series activas${res.fromCache ? ' · caché' : ''})`;
        setCache(`calendar-past-v1:${selectedKey}`, { entries: res.entries, info });
        setPastDayEntries(res.entries);
        setPastLoadedKey(selectedKey);
        setPastInfo(info);
      })
      .catch(() => {
        if (cancelled || activePastKeyRef.current !== selectedKey) return;
        setPastDayEntries([]);
        setPastLoadedKey(selectedKey);
      })
      .finally(() => {
        if (!cancelled && activePastKeyRef.current === selectedKey) {
          setLoadingPast(false);
          setPastProgressText('');
        }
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

  // Enrich visible calendar entries with canonical AniList + TMDB providers in background
  useEffect(() => {
    if (!hasTmdbKey || groupedDayEntries.total === 0) return;
    const flat = Object.values(groupedDayEntries.map).flat();
    const uniqueAniListIds = Array.from(
      new Set(
        flat
          .filter(
            (e) =>
              /^\d+$/.test(e.animeId) &&
              !resolvedMap.has(e.animeId) &&
              !attemptedEnrichRef.current.has(e.animeId),
          )
          .map((e) => e.animeId),
      ),
    ).slice(0, 20);
    if (uniqueAniListIds.length === 0) return;

    uniqueAniListIds.forEach((id) => attemptedEnrichRef.current.add(id));

    let cancelled = false;
    void (async () => {
      const updates = new Map<string, AnimeRecord>();
      for (let i = 0; i < uniqueAniListIds.length; i += 3) {
        if (cancelled) break;
        const slice = uniqueAniListIds.slice(i, i + 3);
        await Promise.all(
          slice.map(async (idStr) => {
            try {
              const rec = await resolveAnime(Number(idStr), region);
              if (rec) updates.set(idStr, rec);
            } catch {
              // Skip failed enrichment
            }
          }),
        );
      }
      if (!cancelled && updates.size > 0) {
        setResolvedMap((prev) => {
          const next = new Map(prev);
          updates.forEach((rec, key) => next.set(key, rec));
          setCache(resolvedCacheKey, next);
          return next;
        });
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [groupedDayEntries, hasTmdbKey, region, resolvedCacheKey, resolvedMap]);

  const weekStart = weekDays[0];
  const weekEnd = weekDays[6];
  const sourceLabel = isPast ? 'AniList + Kitsu/Jikan/AniDB' : source === 'anilist' ? 'AniList' : 'ANN';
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
          <span>{pastProgressText || 'Consultando fechas exactas de episodios históricos…'}</span>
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
                    const isAdded = addedIds.has(entry.animeId);
                    const isAniListId = /^\d+$/.test(entry.animeId);
                    const resolved = resolvedMap.get(entry.animeId);
                    const rec = resolved ?? recordFromPartial({
                      aniListId: isAniListId ? Number(entry.animeId) : 0,
                      malId: entry.idMal ?? undefined,
                      annId: isAniListId ? undefined : entry.animeId,
                      title: entry.title,
                      type: entry.type,
                      country: entry.country || 'JP',
                      cover: entry.imageUrl,
                      score: entry.rating,
                      synopsis: entry.synopsis,
                      genres: entry.genres,
                      startDate: entry.airDateKey,
                      episodes: entry.totalEpisodes,
                      externalUrl: entry.externalUrl,
                    });
                    const openModal = () =>
                      setSelectedModal({
                        anime: {
                          id: entry.animeId,
                          title: rec.title,
                          type: entry.type,
                          precision: '',
                          country: rec.country || 'JP',
                          vintage: entry.airDateKey,
                          coverUrl: rec.cover ?? entry.imageUrl,
                          rating: rec.score > 0 ? rec.score : (entry.rating ?? null),
                          genres: rec.genres?.length ? rec.genres : entry.genres,
                          synopsis: rec.synopsis || entry.synopsis,
                          episodes: rec.episodes ?? entry.totalEpisodes ?? null,
                        },
                        record: rec,
                        skipAnnFetch: entry.source !== 'ann',
                        externalUrl: rec.externalUrl || entry.externalUrl,
                      });
                    return (
                      <UnifiedAnimeCard
                        key={entry.key}
                        rec={rec}
                        region={region}
                        date={entry.airDateKey}
                        kind={entry.kind}
                        epLabel={entry.label}
                        epTitle={entry.episodeTitle}
                        time={entry.airTime}
                        added={isAdded}
                        adding={addingId === entry.animeId}
                        onAdd={isAdded ? undefined : () => void handleAddFromCalendar(entry, rec)}
                        onOpenDetails={openModal}
                      />
                    );
                  })}
                </div>
              </section>
            );
          })}
        </div>
      )}

      {syncNotice && (
        <div
          className={`fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-md rounded-xl border px-3.5 py-2.5 text-center text-xs font-semibold shadow-xl ${
            syncNotice.ok
              ? 'border-[#00D68F]/40 bg-[#111827] text-[#34D399]'
              : 'border-amber-500/40 bg-[#111827] text-amber-200'
          }`}
          onClick={() => setSyncNotice(null)}
        >
          {syncNotice.msg}
        </div>
      )}

      {selectedModal && (
        <AnimeDetailModal
          anime={selectedModal.anime}
          record={selectedModal.record}
          skipAnnFetch={selectedModal.skipAnnFetch}
          externalUrl={selectedModal.externalUrl}
          onClose={() => setSelectedModal(null)}
        />
      )}
    </div>
  );
}
