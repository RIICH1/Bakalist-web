import React, { useMemo, useState } from 'react';
import { AlertTriangle, Bookmark, RefreshCw, Search, SlidersHorizontal, Star, X } from 'lucide-react';
import type { AccountSettings, ReleaseItem, UserProfile, ViewMode } from '../types';
import { getOriginFlag } from '../origin';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import { AppHeader, FilterChip, MangaCover, OriginFlag, ViewToggle } from './Common';

const TYPE_FILTERS = ['Todos', 'Manga', 'Manhwa', 'Manhua', 'Novel'];
const TIME_FILTERS: Array<{ id: 'RECENT' | 'TODAY' | 'WEEK' | 'MY_LIST'; label: string }> = [
  { id: 'RECENT', label: 'Recientes' },
  { id: 'TODAY', label: 'Hoy' },
  { id: 'WEEK', label: 'Esta semana' },
  { id: 'MY_LIST', label: 'Solo Mi Lista' },
];
const DEMOGRAPHICS = ['Shounen', 'Seinen', 'Shoujo', 'Josei'];
const EXCLUDE_GENRES = ['Harem', 'Adult', 'Ecchi', 'Smut', 'Hentai', 'Yaoi', 'Yuri', 'Tragedy'];

function formatDayLabel(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return 'Recientes';
  const now = new Date();
  const todayStr = now.toDateString();
  const yest = new Date(now.getTime() - 86400_000).toDateString();
  const formatted = d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
  if (d.toDateString() === todayStr) return `Hoy · ${formatted}`;
  if (d.toDateString() === yest) return `Ayer · ${formatted}`;
  return formatted;
}

function formatTime(iso: string): string {
  const d = new Date(iso);
  if (Number.isNaN(d.getTime())) return '';
  return d.toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });
}

export function ReleasesScreen({
  releases,
  myListSeriesIds,
  loading,
  loadingMore,
  hasMore,
  isOfflineFallback,
  error,
  settings,
  user,
  username,
  onRefresh,
  onLoadMore,
  onViewModeChange,
  onOpenSeries,
  onQuickAdd,
}: {
  releases: ReleaseItem[];
  myListSeriesIds: Set<number>;
  loading: boolean;
  loadingMore?: boolean;
  hasMore?: boolean;
  isOfflineFallback?: boolean;
  error?: string | null;
  settings: AccountSettings;
  user?: UserProfile | null;
  username: string;
  onRefresh: () => void;
  onLoadMore?: () => void;
  onViewModeChange: (m: ViewMode) => void;
  onOpenSeries: (seriesId: number, release?: ReleaseItem) => void;
  onQuickAdd: (seriesId: number) => void;
}) {
  const [searchInput, setSearchInput] = useState('');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('Todos');
  const [timeFilter, setTimeFilter] = useState<'RECENT' | 'TODAY' | 'WEEK' | 'MY_LIST'>('RECENT');
  const [showFilters, setShowFilters] = useState(false);
  const [demographics, setDemographics] = useState<string[]>([]);
  const [excludeGenres, setExcludeGenres] = useState<string[]>([]);
  const [hideCompleted, setHideCompleted] = useState(false);

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const allowedReleases = useMemo(
    () => releases.filter((r) => !isSeriesBlockedByPolicy(r, sensitivePolicy)),
    [releases, sensitivePolicy],
  );

  const visibleExcludeGenres = useMemo(
    () =>
      sensitivePolicy.mustBlockAllSensitive
        ? EXCLUDE_GENRES.filter((g) => !['Adult', 'Ecchi', 'Smut', 'Hentai'].includes(g))
        : EXCLUDE_GENRES,
    [sensitivePolicy.mustBlockAllSensitive],
  );

  const filtered = useMemo(() => {
    const now = Date.now();
    const norm = (s: string) => s.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
    const q = norm(query.trim());
    return allowedReleases.filter((r) => {
      if (q && !norm(`${r.title} ${r.seriesTitle} ${r.groupName ?? ''}`).includes(q)) {
        return false;
      }
      if (typeFilter !== 'Todos' && r.type.toLowerCase() !== typeFilter.toLowerCase()) {
        return false;
      }
      if (timeFilter === 'TODAY') {
        if (now - new Date(r.publishedAt).getTime() > 24 * 3600_000) return false;
      } else if (timeFilter === 'WEEK') {
        if (now - new Date(r.publishedAt).getTime() > 7 * 24 * 3600_000) return false;
      } else if (timeFilter === 'MY_LIST') {
        if (!myListSeriesIds.has(r.seriesId) && !r.inMyList) return false;
      }
      if (hideCompleted && r.completed) return false;
      if (demographics.length > 0 && !demographics.some((d) => r.genres.includes(d))) return false;
      if (excludeGenres.some((g) => r.genres.includes(g))) return false;
      const hiddenByPref = r.genres.some((g) => settings.genrePrefs[g] === 'HIDDEN');
      if (hiddenByPref) return false;
      return true;
    });
  }, [allowedReleases, query, typeFilter, timeFilter, hideCompleted, demographics, excludeGenres, settings.genrePrefs, myListSeriesIds]);

  const groups = useMemo(() => {
    const map = new Map<string, ReleaseItem[]>();
    for (const item of filtered) {
      const label = formatDayLabel(item.publishedAt);
      const list = map.get(label) ?? [];
      list.push(item);
      map.set(label, list);
    }
    return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
  }, [filtered]);

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="New Releases"
        subtitle="Últimos capítulos registrados en Baka-Updates con portada de serie"
        username={username}
      />

      <div className="flex items-center gap-2 px-4 py-1.5">
        <button
          type="button"
          onClick={() => setShowFilters(true)}
          className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#2D5BFF] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#254CE0]"
        >
          <SlidersHorizontal className="h-4 w-4" />
          Filtros
        </button>
        <ViewToggle viewMode={settings.viewMode} onChange={onViewModeChange} />
        <button
          type="button"
          onClick={onRefresh}
          aria-label="Refrescar"
          className="ml-auto rounded-[10px] border border-white/[0.06] bg-[#1A2233] p-2 text-white transition hover:bg-[#243047]"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          setQuery(searchInput);
        }}
        className="flex items-center gap-2 px-4 py-2"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8A93A6]" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => {
              setSearchInput(e.target.value);
              if (!e.target.value) setQuery('');
            }}
            placeholder="Buscar en Releases..."
            className="w-full rounded-xl border border-white/10 bg-[#1A2233] py-2 pr-3 pl-9 text-sm text-white placeholder-[#5F6B80] outline-none focus:border-[#2D5BFF]"
          />
        </div>
        <button
          type="submit"
          className="rounded-xl bg-[#2D5BFF] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#254CE0]"
        >
          Buscar
        </button>
      </form>

      <div className="flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar">
        {TYPE_FILTERS.map((t) => (
          <FilterChip key={t} label={t} selected={typeFilter === t} onClick={() => setTypeFilter(t)} />
        ))}
      </div>

      <div className="flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar">
        {TIME_FILTERS.map((t) => (
          <FilterChip key={t.id} label={t.label} selected={timeFilter === t.id} onClick={() => setTimeFilter(t.id)} />
        ))}
      </div>

      <div className="flex items-center justify-between px-4 pt-2 text-[11px] text-[#8A93A6]">
        <span>{filtered.length} lanzamientos mostrados ({allowedReleases.length} disponibles)</span>
        {isOfflineFallback && (
          <span className="rounded bg-[#FFB800]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FFB800]">
            {allowedReleases.length > 0 ? 'Caché local' : 'Sin conexión'}
          </span>
        )}
      </div>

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

      <div className="mt-2 px-3">
        {loading && filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-[#8A93A6]">Cargando lanzamientos...</div>
        ) : filtered.length === 0 ? (
          <div className="py-14 text-center">
            <p className="text-sm text-[#8A93A6]">
              {error ? 'No se pudieron obtener lanzamientos desde MangaUpdates.' : 'Sin novedades para los filtros activos'}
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
                key={item.id}
                type="button"
                onClick={() => onOpenSeries(item.seriesId, item)}
                className="flex flex-col items-center text-left transition hover:opacity-90"
              >
                <MangaCover url={item.coverUrl} title={item.seriesTitle} className="aspect-[3/4] w-full" />
                <span className="mt-1.5 line-clamp-1 w-full text-center text-xs font-medium text-white">
                  {item.seriesTitle}
                </span>
                <span className="text-[11px] text-[#6EA8FF]">Cap. {item.chapter ?? '-'}</span>
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-3">
            {groups.map((group) => (
              <section key={group.label}>
                <h2 className="sticky top-0 z-10 bg-[#0B0F1A]/95 px-1 py-1.5 text-xs font-semibold text-[#8A93A6]">
                  {group.label}
                </h2>
                <div className="space-y-2">
                  {group.items.map((release) => {
                    const isFavorite = release.genres.some((g) => settings.genrePrefs[g] === 'FAVORITE');
                    const inList = myListSeriesIds.has(release.seriesId) || release.inMyList;
                    return (
                      <div
                        key={release.id}
                        onClick={() => onOpenSeries(release.seriesId, release)}
                        className={`flex cursor-pointer items-center gap-3 rounded-xl border bg-[#1A2233] p-2.5 transition hover:border-[#2D5BFF]/60 ${
                          isFavorite ? 'border-[#2D5BFF]' : 'border-white/[0.06]'
                        }`}
                      >
                        <MangaCover url={release.coverUrl} title={release.seriesTitle} className="h-20 w-14" />
                        <div className="min-w-0 flex-1">
                          <div className="flex items-center justify-between gap-2">
                            <div className="flex min-w-0 items-center gap-1.5">
                              <OriginFlag origin={getOriginFlag(release)} series={release} />
                              <h3 className="truncate text-[15px] font-bold text-white">{release.seriesTitle}</h3>
                            </div>
                            <span className="shrink-0 text-xs font-semibold text-[#6EA8FF]">
                              {formatTime(release.publishedAt)} · Cap. {release.chapter ?? '-'}
                            </span>
                          </div>
                          <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#8A93A6]">
                            <span>{release.groupName ?? 'Sin grupo'}</span>
                            <span>·</span>
                            <span>{release.type}</span>
                            {release.rating != null && (
                              <>
                                <span>·</span>
                                <span className="inline-flex items-center gap-0.5 text-[#FFB800]">
                                  <Star className="h-3 w-3 fill-[#FFB800]" />
                                  {release.rating.toFixed(1)}
                                </span>
                              </>
                            )}
                          </div>
                          <div className="mt-1.5 flex items-center justify-between gap-2">
                            <span className="truncate text-[11px] text-[#5F6B80]">
                              {release.publisher ?? 'Baka-Updates'} · {release.genres.slice(0, 3).join(', ')}
                            </span>
                            <button
                              type="button"
                              onClick={(e) => {
                                e.stopPropagation();
                                onQuickAdd(release.seriesId);
                              }}
                              aria-label="Guardar en Mi Lista"
                              className={`rounded-lg p-1.5 transition ${
                                inList ? 'bg-[#2D5BFF]/20 text-[#6EA8FF]' : 'bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
                              }`}
                            >
                              <Bookmark className={`h-3.5 w-3.5 ${inList ? 'fill-[#6EA8FF]' : ''}`} />
                            </button>
                          </div>
                        </div>
                      </div>
                    );
                  })}
                </div>
              </section>
            ))}
          </div>
        )}

        {hasMore && onLoadMore && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              disabled={loadingMore}
              onClick={onLoadMore}
              className="inline-flex items-center gap-1.5 rounded-xl border border-white/10 bg-[#1A2233] px-5 py-2 text-xs font-semibold text-[#6EA8FF] hover:border-[#2D5BFF] hover:text-white disabled:opacity-50"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loadingMore ? 'animate-spin' : ''}`} />
              {loadingMore ? 'Cargando más...' : 'Cargar más lanzamientos'}
            </button>
          </div>
        )}
      </div>

      {showFilters && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 p-0 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl border border-white/10 bg-[#1A2233] p-5 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Filtros de Releases</h3>
              <button type="button" onClick={() => setShowFilters(false)} className="text-[#8A93A6] hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-4">
              <div>
                <p className="mb-2 text-xs font-semibold text-[#8A93A6]">Demografía</p>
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
              <label className="flex cursor-pointer items-center gap-2 text-sm text-white">
                <input
                  type="checkbox"
                  checked={hideCompleted}
                  onChange={(e) => setHideCompleted(e.target.checked)}
                  className="h-4 w-4 accent-[#2D5BFF]"
                />
                Ocultar Completados y Abandonados
              </label>
              <div>
                <p className="mb-2 text-xs font-semibold text-[#8A93A6]">Excluir géneros</p>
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
          </div>
        </div>
      )}
    </div>
  );
}
