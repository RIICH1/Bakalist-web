import React, { useCallback, useEffect, useRef, useState } from 'react';
import { Loader2 } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { resolveAnime } from '../services/anime-resolver';
import { animeStore } from '../services/anime-store';
import {
  clearUpcomingCache,
  getCachedUpcomingSeasons,
  loadUpcomingSeasons,
  type UpcomingItem,
  type UpcomingSeason,
} from '../services/anime-upcoming';
import { type AnnAnime } from '../services/ann-api';
import { clearCache, getCached, setCache } from '../services/data-cache';
import { getConfiguredRegion, getTmdbKey } from '../services/tmdb-api';
import { UnifiedAnimeCard } from './AnimeCard';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

function formatMonthHeading(monthKey: string): string {
  const match = /^(\d{4})-(\d{2})$/.exec(monthKey);
  if (!match) return 'Fecha por confirmar';
  const date = new Date(Number(match[1]), Number(match[2]) - 1, 1);
  if (Number.isNaN(date.getTime())) return 'Fecha por confirmar';
  const label = date.toLocaleDateString('es-ES', { month: 'long', year: 'numeric' });
  return label.charAt(0).toUpperCase() + label.slice(1);
}

function groupSeasonItemsByMonth(items: UpcomingItem[]): Array<[string, UpcomingItem[]]> {
  const map = new Map<string, UpcomingItem[]>();
  for (const it of items) {
    const monthKey = /^\d{4}-\d{2}/.test(it.startDate) ? it.startDate.slice(0, 7) : 'unknown';
    const bucket = map.get(monthKey);
    if (bucket) {
      bucket.push(it);
    } else {
      map.set(monthKey, [it]);
    }
  }
  return Array.from(map.entries()).sort(([a], [b]) => {
    const ka = a === 'unknown' ? '9999-99' : a;
    const kb = b === 'unknown' ? '9999-99' : b;
    return ka.localeCompare(kb);
  });
}

export function AnimeUpcoming() {
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());
  const resolvedCacheKey = `upcoming-resolved-v2:${region}`;

  const [seasons, setSeasons] = useState<UpcomingSeason[]>(
    () => getCachedUpcomingSeasons(region) ?? [],
  );
  const [resolvedMap, setResolvedMap] = useState<Map<number, AnimeRecord>>(
    () => getCached<Map<number, AnimeRecord>>(resolvedCacheKey) ?? new Map(),
  );
  const [loading, setLoading] = useState(() => !getCachedUpcomingSeasons(region));
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ anime: AnnAnime; rec: AnimeRecord } | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(
    () => new Set(animeStore.getAll().map((a) => a.id)),
  );
  const mountedRef = useRef(true);
  const attemptedEnrichRef = useRef<Set<number>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    return animeStore.subscribe(() => {
      setAddedIds(new Set(animeStore.getAll().map((a) => a.id)));
    });
  }, []);

  const loadData = useCallback(
    async (forceRefresh = false) => {
      if (!forceRefresh) {
        const cached = getCachedUpcomingSeasons(region);
        if (cached) {
          setSeasons(cached);
          setLoading(false);
          return;
        }
      }

      if (forceRefresh) {
        clearUpcomingCache();
        clearCache(resolvedCacheKey);
        attemptedEnrichRef.current.clear();
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      setError(null);
      try {
        const res = await loadUpcomingSeasons(region, forceRefresh);
        if (!mountedRef.current) return;
        setSeasons(res.seasons);
        if (res.error) setError(res.error);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudieron cargar los próximos estrenos desde AniList.',
        );
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [region, resolvedCacheKey],
  );

  useEffect(() => {
    void loadData(false);
  }, [loadData]);

  // Enrich top premieres per season in background for TMDB providers & latin dub signal
  useEffect(() => {
    if (!hasTmdbKey || seasons.length === 0) return;
    const toEnrich: number[] = [];
    for (const season of seasons) {
      for (const item of season.items.slice(0, 10)) {
        const id = item.rec.aniListId;
        if (id > 0 && !resolvedMap.has(id) && !attemptedEnrichRef.current.has(id)) {
          toEnrich.push(id);
          if (toEnrich.length >= 24) break;
        }
      }
      if (toEnrich.length >= 24) break;
    }
    if (toEnrich.length === 0) return;

    toEnrich.forEach((id) => attemptedEnrichRef.current.add(id));

    let cancelled = false;
    void (async () => {
      const updates = new Map<number, AnimeRecord>();
      for (let i = 0; i < toEnrich.length; i += 3) {
        if (cancelled) break;
        const slice = toEnrich.slice(i, i + 3);
        await Promise.all(
          slice.map(async (id) => {
            try {
              const rec = await resolveAnime(id, region);
              if (rec) updates.set(id, rec);
            } catch {
              // Skip failed enrichment silently
            }
          }),
        );
      }
      if (!cancelled && mountedRef.current && updates.size > 0) {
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
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [seasons, hasTmdbKey, region, resolvedCacheKey]);

  const handleToggleAdd = useCallback((rec: AnimeRecord) => {
    const id = String(rec.aniListId);
    if (animeStore.has(id)) {
      animeStore.remove(id);
      return;
    }
    animeStore.add({
      id,
      title: rec.title,
      posterUrl: rec.cover,
      country: rec.country || 'JP',
      type: rec.type,
    });
  }, []);

  const totalItems = seasons.reduce((acc, s) => acc + s.items.length, 0);

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Upcoming"
        subtitle="Próximos estrenos por temporada"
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
          <span>Cargando próximos estrenos por temporada...</span>
        </div>
      ) : totalItems === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center text-xs text-[#8A93A6]">
          No se encontraron estrenos futuros disponibles en este momento.
        </div>
      ) : (
        <div className="space-y-6">
          {seasons.map((season) => (
            <section key={`${season.season}-${season.year}`}>
              <h2 className="sticky top-0 z-10 mb-3 bg-[#0B0F1A]/95 py-2 text-base font-bold text-[#A78BFA] backdrop-blur">
                {season.label} ({season.items.length})
              </h2>

              {season.items.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-6 text-center text-xs text-[#8A93A6]">
                  Sin estrenos confirmados aún para {season.label}.
                </div>
              ) : (
                <div className="space-y-4">
                  {groupSeasonItemsByMonth(season.items).map(([monthKey, monthItems]) => (
                    <div key={`${season.season}-${season.year}-${monthKey}`}>
                      <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#8A93A6]">
                        {formatMonthHeading(monthKey)} ({monthItems.length})
                      </h3>
                      <div className="space-y-2.5">
                        {monthItems.map((item) => {
                          const enriched = resolvedMap.get(item.rec.aniListId);
                          const rec: AnimeRecord = enriched
                            ? {
                                ...item.rec,
                                ...enriched,
                                cover: item.rec.cover || enriched.cover,
                                startDate: item.startDate || enriched.startDate,
                                score: item.rec.score > 0 ? item.rec.score : enriched.score,
                              }
                            : item.rec;
                          const added = addedIds.has(String(rec.aniListId));
                          return (
                            <UnifiedAnimeCard
                              key={`${season.season}-${season.year}-${rec.aniListId}`}
                              rec={rec}
                              region={region}
                              kind="premiere"
                              epLabel="Estreno"
                              date={item.startDate}
                              added={added}
                              onAdd={() => handleToggleAdd(rec)}
                              onOpenDetails={() =>
                                setSelected({
                                  anime: {
                                    id: String(rec.aniListId),
                                    title: rec.title,
                                    type: rec.type,
                                    precision: '',
                                    country: rec.country,
                                    coverUrl: rec.cover,
                                    rating: rec.score || null,
                                    episodes: rec.episodes ?? null,
                                  },
                                  rec,
                                })
                              }
                            />
                          );
                        })}
                      </div>
                    </div>
                  ))}
                </div>
              )}
            </section>
          ))}
        </div>
      )}

      {selected && (
        <AnimeDetailModal
          anime={selected.anime}
          record={selected.rec}
          skipAnnFetch
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
