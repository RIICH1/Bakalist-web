import React, { useMemo, useState } from 'react';
import { AlertTriangle, ArrowDown, ArrowUp, Minus, RefreshCw, SlidersHorizontal, Star, Trophy, X } from 'lucide-react';
import type { AccountSettings, RankingItem, UserProfile, ViewMode } from '../types';
import { getOriginFlag } from '../origin';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import { AppHeader, FilterChip, MangaCover, OriginFlag, ViewToggle } from './Common';

const CATEGORY_GROUPS: Array<{ title: string; items: Array<{ id: string; label: string }> }> = [
  {
    title: 'ACTIVIDAD (STATS)',
    items: [
      { id: 'weekly', label: 'Weekly' },
      { id: 'monthly', label: 'Monthly' },
      { id: '3months', label: '3 Months' },
      { id: '6months', label: '6 Months' },
      { id: 'year', label: 'Year' },
    ],
  },
  {
    title: 'LISTAS',
    items: [
      { id: 'reading', label: 'Reading' },
      { id: 'wish', label: 'Wish' },
      { id: 'complete', label: 'Complete' },
      { id: 'unfinished', label: 'Unfinished' },
    ],
  },
  {
    title: 'MEJOR VALORADOS',
    items: [
      { id: 'bayesian', label: 'Bayesian' },
      { id: 'average', label: 'Average' },
      { id: 'votes', label: 'Más Votados' },
    ],
  },
];

const ORIGIN_FILTERS = ['Todos', 'Manga', 'Manhwa', 'Manhua', 'Novel'];
const DEMOGRAPHICS = ['Shounen', 'Seinen', 'Shoujo', 'Josei'];
const EXCLUDE_GENRES = ['Harem', 'Adult', 'Ecchi', 'Smut', 'Hentai', 'Tragedy', 'Yaoi'];

export function RankingScreen({
  items,
  loading,
  mode,
  error,
  settings,
  user,
  username,
  myListSeriesIds,
  onSelectMode,
  onRefresh,
  onViewModeChange,
  onOpenSeries,
}: {
  items: RankingItem[];
  loading: boolean;
  mode: string;
  error?: string | null;
  settings: AccountSettings;
  user?: UserProfile | null;
  username: string;
  myListSeriesIds: Set<number>;
  onSelectMode: (mode: string) => void;
  onRefresh: () => void;
  onViewModeChange: (m: ViewMode) => void;
  onOpenSeries: (seriesId: number) => void;
}) {
  const [originFilter, setOriginFilter] = useState('Todos');
  const [showFilters, setShowFilters] = useState(false);
  const [demographics, setDemographics] = useState<string[]>([]);
  const [excludeGenres, setExcludeGenres] = useState<string[]>([]);

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const visibleExcludeGenres = useMemo(
    () =>
      sensitivePolicy.mustBlockAllSensitive
        ? EXCLUDE_GENRES.filter((g) => !['Adult', 'Ecchi', 'Smut', 'Hentai'].includes(g))
        : EXCLUDE_GENRES,
    [sensitivePolicy.mustBlockAllSensitive],
  );

  const filtered = useMemo(() => {
    return items.filter((item) => {
      if (isSeriesBlockedByPolicy(item, sensitivePolicy)) return false;
      if (originFilter !== 'Todos' && item.type.toLowerCase() !== originFilter.toLowerCase()) return false;
      if (demographics.length > 0 && !demographics.some((d) => item.genres.includes(d))) return false;
      if (excludeGenres.some((g) => item.genres.includes(g))) return false;
      if (item.genres.some((g) => settings.genrePrefs[g] === 'HIDDEN')) return false;
      return true;
    });
  }, [items, sensitivePolicy, originFilter, demographics, excludeGenres, settings.genrePrefs]);

  const activeCategoryLabel =
    CATEGORY_GROUPS.flatMap((g) => g.items).find((c) => c.id === mode)?.label ?? 'Weekly';

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="Ranking"
        subtitle="Estadísticas oficiales de MangaUpdates: actividad, listas, mejores valorados y más votados"
        username={username}
        icon={<Trophy className="h-6 w-6 text-[#2D5BFF]" />}
      />

      <div className="flex items-center gap-2 px-4 py-1.5">
        <button
          type="button"
          onClick={() => setShowFilters((v) => !v)}
          className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#2D5BFF] px-3.5 py-2 text-xs font-semibold text-white"
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filtros
        </button>
        <ViewToggle viewMode={settings.viewMode} onChange={onViewModeChange} />
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refrescar"
          className="ml-auto rounded-[10px] border border-white/[0.06] bg-[#1A2233] p-2 text-white"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="mt-2 space-y-2">
        {CATEGORY_GROUPS.map((group) => (
          <div key={group.title}>
            <p className="px-4 text-[10px] font-bold tracking-wider text-[#8A93A6]">{group.title}</p>
            <div className="mt-1 flex gap-2 overflow-x-auto px-4 no-scrollbar">
              {group.items.map((cat) => (
                <FilterChip
                  key={cat.id}
                  label={cat.label}
                  selected={mode === cat.id}
                  onClick={() => onSelectMode(cat.id)}
                />
              ))}
            </div>
          </div>
        ))}
      </div>

      <div className="mt-2 flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar">
        {ORIGIN_FILTERS.map((o) => (
          <FilterChip key={o} label={o} selected={originFilter === o} onClick={() => setOriginFilter(o)} />
        ))}
      </div>

      <div className="mx-4 mt-2 flex items-center justify-between rounded-xl border border-white/[0.06] bg-[#1A2233] px-3.5 py-2.5 text-xs">
        <span className="font-semibold text-white">
          Ranking General · {activeCategoryLabel} · 1-{filtered.length}
        </span>
        <span className="text-[#8A93A6]">{filtered.length} títulos</span>
      </div>

      {showFilters && (
        <div className="mx-4 mt-2 space-y-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="flex items-center justify-between">
            <span className="text-xs font-bold text-white">Filtros rápidos</span>
            <button type="button" onClick={() => setShowFilters(false)} className="text-[#8A93A6]">
              <X className="h-4 w-4" />
            </button>
          </div>
          <div>
            <p className="mb-1.5 text-xs text-[#8A93A6]">Demografía</p>
            <div className="flex flex-wrap gap-2">
              {DEMOGRAPHICS.map((d) => (
                <FilterChip
                  key={d}
                  label={d}
                  selected={demographics.includes(d)}
                  onClick={() =>
                    setDemographics((prev) => (prev.includes(d) ? prev.filter((x) => x !== d) : [...prev, d]))
                  }
                />
              ))}
            </div>
          </div>
          <div>
            <p className="mb-1.5 text-xs text-[#8A93A6]">Excluir géneros</p>
            <div className="flex flex-wrap gap-2">
              {visibleExcludeGenres.map((g) => (
                <FilterChip
                  key={g}
                  label={g}
                  excluded
                  selected={excludeGenres.includes(g)}
                  onClick={() =>
                    setExcludeGenres((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]))
                  }
                />
              ))}
            </div>
          </div>
        </div>
      )}

      {error && (
        <div className="mx-4 mt-2 flex items-center justify-between gap-3 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={onRefresh}
            className="shrink-0 rounded-lg bg-[#2D5BFF] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#254CE0]"
          >
            Reintentar
          </button>
        </div>
      )}

      <div className="mt-3 px-3">
        {loading && filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#8A93A6]">Cargando ranking...</div>
        ) : filtered.length === 0 ? (
          <div className="py-12 text-center">
            <p className="text-sm text-[#8A93A6]">
              {error ? 'No se pudo cargar el ranking desde MangaUpdates.' : 'Sin títulos en este ranking.'}
            </p>
            <button
              type="button"
              onClick={onRefresh}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#254CE0]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Reintentar
            </button>
          </div>
        ) : settings.viewMode === 'GRID' ? (
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
            {filtered.map((item) => (
              <button
                key={item.seriesId}
                type="button"
                onClick={() => onOpenSeries(item.seriesId)}
                className="flex flex-col items-center text-left"
              >
                <MangaCover url={item.coverUrl} title={item.title} className="aspect-[3/4] w-full" />
                <span className="mt-1 line-clamp-1 w-full text-center text-xs font-medium text-white">
                  #{item.rank} {item.title}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((item) => {
              const delta = item.previousRank != null ? item.previousRank - item.rank : 0;
              const inList = myListSeriesIds.has(item.seriesId) || item.inMyList;
              const isFav = item.genres.some((g) => settings.genrePrefs[g] === 'FAVORITE');
              return (
                <div
                  key={item.seriesId}
                  onClick={() => onOpenSeries(item.seriesId)}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border bg-[#1A2233] p-2.5 transition hover:border-[#2D5BFF]/60 ${
                    isFav ? 'border-[#2D5BFF]' : 'border-white/[0.06]'
                  }`}
                >
                  <div className="flex w-8 shrink-0 flex-col items-center justify-center text-xs">
                    <span className="font-extrabold text-white">#{item.rank}</span>
                    {delta > 0 ? (
                      <span className="inline-flex items-center text-[10px] text-[#00D68F]">
                        <ArrowUp className="h-3 w-3" />
                        {delta}
                      </span>
                    ) : delta < 0 ? (
                      <span className="inline-flex items-center text-[10px] text-[#EF4444]">
                        <ArrowDown className="h-3 w-3" />
                        {Math.abs(delta)}
                      </span>
                    ) : (
                      <Minus className="h-3 w-3 text-[#5F6B80]" />
                    )}
                  </div>

                  <MangaCover url={item.coverUrl} title={item.title} className="h-20 w-14" />

                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <OriginFlag origin={getOriginFlag(item)} series={item} />
                      <h3 className="truncate text-[15px] font-bold text-white">{item.title}</h3>
                    </div>
                    <p className="mt-0.5 truncate text-xs text-[#8A93A6]">{item.genres.slice(0, 4).join(', ')}</p>
                    <p className="mt-0.5 truncate text-[11px] text-[#5F6B80]">
                      {item.type}
                      {item.publishers.length > 0 ? ` · ${item.publishers[0]}` : ''}
                    </p>
                    <div className="mt-1 flex flex-wrap items-center gap-2 text-xs">
                      {item.rating != null && (
                        <span className="inline-flex items-center gap-0.5 font-bold text-[#FFB800]">
                          <Star className="h-3 w-3 fill-[#FFB800]" />
                          {item.rating.toFixed(2)}
                          {item.votes ? ` (${item.votes})` : ''}
                        </span>
                      )}
                      {item.readingCount != null && (
                        <span className="text-[11px] text-[#8A93A6]">Leyendo: {item.readingCount}</span>
                      )}
                      {inList && (
                        <span className="rounded bg-[#2D5BFF]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#6EA8FF]">
                          Ya en tu lista
                        </span>
                      )}
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>
    </div>
  );
}
