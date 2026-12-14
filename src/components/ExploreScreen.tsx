import React, { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, Loader2, Puzzle, RefreshCw, Search, SlidersHorizontal, Star, X } from 'lucide-react';
import type { AccountSettings, SeriesItem, UserProfile, ViewMode } from '../types';
import { getOriginFlag } from '../origin';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import { AppHeader, FilterChip, MangaCover, OriginFlag, ViewToggle } from './Common';

const TYPE_FILTERS = ['Todos', 'Solo Manga', 'Solo Manhwa', 'Solo Manhua', 'Solo OEL / Novel'];
const DEMOGRAPHICS = ['Todas', 'Shounen', 'Seinen', 'Shoujo', 'Josei'];
const MIN_RATINGS = ['Cualquiera', '6.0+', '7.0+', '8.0+', '9.0+'];
const DECADES = ['Cualquiera', '2020s', '2010s', '2000s', '90s', '80s'];
const STATUSES = ['Todo estado', 'En curso', 'Completado', 'Abandonado', 'Hiatus'];
const LICENSE_OPTIONS = ['Todos', 'Licenciado', 'Sin Licencia'];
const ORDER_OPTIONS = ['Relevancia', 'Mejor valorados', 'Más recientes', 'Más capítulos', 'A-Z'];
const CATEGORIES = [
  'Reincarnation',
  'Dungeon/s',
  'System',
  'Time Travel',
  'Overpowered Protagonist',
  'Adapted to Anime',
  'Virtual Reality',
  'Magic',
];
const LENGTHS = ['Cualquiera', 'Corto (<50 caps)', 'Medio (50-300)', 'Largo (+300 caps)'];
const INCLUDE_GENRES = [
  'Action',
  'Adventure',
  'Comedy',
  'Drama',
  'Fantasy',
  'Romance',
  'Sci-fi',
  'Horror',
  'Sports',
  'Mystery',
  'Slice of Life',
  'Psychological',
];
const EXCLUDE_GENRES = ['Harem', 'Gore', 'Adult', 'Ecchi', 'Smut', 'Hentai', 'Tragedy', 'Yaoi'];

function normalizeSearchText(input: string): string {
  return input
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .trim();
}

export function ExploreScreen({
  series,
  activeRemoteQuery,
  loading,
  hasMore,
  isOfflineFallback,
  error,
  settings,
  user,
  username,
  pendingExtUpdatesCount = 0,
  onSearchRemote,
  onLoadMore,
  onViewModeChange,
  onOpenSeries,
  onOpenExtensions,
}: {
  series: SeriesItem[];
  activeRemoteQuery: string;
  loading: boolean;
  hasMore: boolean;
  isOfflineFallback?: boolean;
  error?: string | null;
  settings: AccountSettings;
  user?: UserProfile | null;
  username: string;
  pendingExtUpdatesCount?: number;
  onSearchRemote: (query: string) => void;
  onLoadMore: () => void;
  onViewModeChange: (m: ViewMode) => void;
  onOpenSeries: (seriesId: number) => void;
  onOpenExtensions?: () => void;
}) {
  const [searchInput, setSearchInput] = useState(activeRemoteQuery);
  const [showFilters, setShowFilters] = useState(false);
  const [typeFilter, setTypeFilter] = useState('Todos');
  const [demographic, setDemographic] = useState('Todas');
  const [minRating, setMinRating] = useState('Cualquiera');
  const [decade, setDecade] = useState('Cualquiera');
  const [status, setStatus] = useState('Todo estado');
  const [license, setLicense] = useState('Todos');
  const [order, setOrder] = useState('Mejor valorados');
  const [categories, setCategories] = useState<string[]>([]);
  const [lengthFilter, setLengthFilter] = useState('Cualquiera');
  const [includeGenres, setIncludeGenres] = useState<string[]>([]);
  const [excludeGenres, setExcludeGenres] = useState<string[]>([]);

  useEffect(() => {
    const trimmed = searchInput.trim();
    if (trimmed === activeRemoteQuery.trim()) return;
    const timer = setTimeout(() => {
      onSearchRemote(trimmed);
    }, 450);
    return () => clearTimeout(timer);
  }, [searchInput, activeRemoteQuery, onSearchRemote]);

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const allowedSeries = useMemo(
    () => series.filter((s) => !isSeriesBlockedByPolicy(s, sensitivePolicy)),
    [series, sensitivePolicy],
  );

  const visibleExcludeGenres = useMemo(
    () =>
      sensitivePolicy.mustBlockAllSensitive
        ? EXCLUDE_GENRES.filter((g) => !['Gore', 'Adult', 'Ecchi', 'Smut', 'Hentai'].includes(g))
        : EXCLUDE_GENRES,
    [sensitivePolicy.mustBlockAllSensitive],
  );

  const hasLicenseData = useMemo(() => allowedSeries.some((s) => s.licensed), [allowedSeries]);

  const filtered = useMemo(() => {
    const pendingLocalQuery =
      searchInput.trim() && normalizeSearchText(searchInput) !== normalizeSearchText(activeRemoteQuery)
        ? normalizeSearchText(searchInput)
        : '';

    const out = allowedSeries.filter((s) => {
      const genres = Array.isArray(s.genres) ? s.genres : [];
      const categoriesList = Array.isArray(s.categories) ? s.categories : [];
      const alts = Array.isArray(s.alternativeTitles) ? s.alternativeTitles : [];
      if (pendingLocalQuery) {
        const haystack = normalizeSearchText(
          [s.title || '', ...alts, ...genres, s.description ?? ''].join(' '),
        );
        if (!haystack.includes(pendingLocalQuery)) return false;
      }
      if (typeFilter === 'Solo Manga' && s.type !== 'Manga') return false;
      if (typeFilter === 'Solo Manhwa' && s.type !== 'Manhwa') return false;
      if (typeFilter === 'Solo Manhua' && s.type !== 'Manhua') return false;
      if (typeFilter === 'Solo OEL / Novel' && s.type !== 'Novel' && s.type !== 'OEL') return false;
      if (demographic !== 'Todas' && !genres.includes(demographic)) return false;
      if (minRating !== 'Cualquiera') {
        const min = Number.parseFloat(minRating);
        if ((s.bayesianRating ?? 0) < min) return false;
      }
      if (decade !== 'Cualquiera') {
        const y = Number.parseInt(s.year ?? '', 10);
        if (Number.isNaN(y)) return false;
        if (decade === '2020s' && y < 2020) return false;
        if (decade === '2010s' && (y < 2010 || y > 2019)) return false;
        if (decade === '2000s' && (y < 2000 || y > 2009)) return false;
        if (decade === '90s' && (y < 1990 || y > 1999)) return false;
        if (decade === '80s' && (y < 1980 || y > 1989)) return false;
      }
      if (status === 'En curso' && s.status !== 'ONGOING') return false;
      if (status === 'Completado' && s.status !== 'COMPLETED') return false;
      if (status === 'Abandonado' && s.status !== 'DROPPED') return false;
      if (status === 'Hiatus' && s.status !== 'HIATUS') return false;
      if (license === 'Licenciado' && !s.licensed) return false;
      if (license === 'Sin Licencia' && s.licensed) return false;
      if (categories.length > 0 && !categories.every((c) => categoriesList.includes(c))) return false;
      if (lengthFilter !== 'Cualquiera') {
        const ch = Number.parseInt(s.latestChapter ?? '0', 10) || 0;
        if (lengthFilter.startsWith('Corto') && ch >= 50) return false;
        if (lengthFilter.startsWith('Medio') && (ch < 50 || ch > 300)) return false;
        if (lengthFilter.startsWith('Largo') && ch <= 300) return false;
      }
      if (includeGenres.length > 0 && !includeGenres.every((g) => genres.includes(g))) return false;
      if (excludeGenres.some((g) => genres.includes(g))) return false;
      if (settings.genrePrefs && genres.some((g) => settings.genrePrefs[g] === 'HIDDEN')) return false;
      return true;
    });

    const effectiveOrder = activeRemoteQuery.trim() && order === 'Mejor valorados' ? 'Relevancia' : order;
    if (effectiveOrder === 'A-Z') {
      out.sort((a, b) => (a.title || '').localeCompare(b.title || ''));
    } else if (effectiveOrder === 'Más recientes') {
      out.sort((a, b) => (Number(b.year ?? 0) || 0) - (Number(a.year ?? 0) || 0));
    } else if (effectiveOrder === 'Más capítulos') {
      out.sort((a, b) => (Number(b.latestChapter ?? 0) || 0) - (Number(a.latestChapter ?? 0) || 0));
    } else if (effectiveOrder === 'Mejor valorados') {
      out.sort((a, b) => (b.bayesianRating ?? 0) - (a.bayesianRating ?? 0));
    }
    return out;
  }, [
    allowedSeries,
    searchInput,
    activeRemoteQuery,
    typeFilter,
    demographic,
    minRating,
    decade,
    status,
    license,
    categories,
    lengthFilter,
    includeGenres,
    excludeGenres,
    order,
    settings.genrePrefs,
  ]);

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="Base de Datos"
        subtitle="Explora series, calificaciones, géneros y estado en MangaUpdates"
        username={username}
      />

      <div className="flex flex-wrap items-center justify-between gap-2 px-4 py-1.5">
        <ViewToggle viewMode={settings.viewMode} onChange={onViewModeChange} />
        <div className="flex items-center gap-2">
          {onOpenExtensions && (
            <button
              type="button"
              onClick={onOpenExtensions}
              className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-[10px] border border-white/10 bg-[#1A2233] px-3 py-2 text-xs font-semibold text-white transition hover:border-[#2D5BFF]"
            >
              <Puzzle className="h-3.5 w-3.5 text-[#6EA8FF]" />
              Extensiones
              {pendingExtUpdatesCount > 0 && (
                <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#EF4444] px-1.5 text-[10px] font-bold tabular-nums text-white">
                  {pendingExtUpdatesCount}
                </span>
              )}
            </button>
          )}
          <button
            type="button"
            onClick={() => setShowFilters((v) => !v)}
            className="inline-flex min-h-[40px] items-center gap-1.5 whitespace-nowrap rounded-[10px] bg-[#2D5BFF] px-3.5 py-2 text-xs font-semibold text-white transition hover:bg-[#254CE0]"
          >
            <SlidersHorizontal className="h-4 w-4" />
            Filtros
          </button>
        </div>
      </div>

      <form
        onSubmit={(e) => {
          e.preventDefault();
          onSearchRemote(searchInput.trim());
        }}
        className="flex items-center gap-2 px-4 py-2"
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8A93A6]" />
          <input
            type="text"
            value={searchInput}
            onChange={(e) => setSearchInput(e.target.value)}
            placeholder="Buscar en MangaUpdates (título, sinónimo, autor)..."
            className="w-full rounded-xl border border-white/10 bg-[#1A2233] py-2 pr-9 pl-9 text-sm text-white placeholder-[#5F6B80] outline-none focus:border-[#2D5BFF]"
          />
          {searchInput && (
            <button
              type="button"
              onClick={() => {
                setSearchInput('');
                onSearchRemote('');
              }}
              aria-label="Limpiar búsqueda"
              className="absolute top-1/2 right-2.5 -translate-y-1/2 rounded p-0.5 text-[#8A93A6] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          )}
        </div>
        <button
          type="submit"
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2 text-sm font-semibold text-white transition hover:bg-[#254CE0] disabled:opacity-60"
        >
          {loading && <Loader2 className="h-3.5 w-3.5 animate-spin" />}
          Buscar
        </button>
      </form>

      <div className="flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar">
        {TYPE_FILTERS.map((t) => (
          <FilterChip key={t} label={t} selected={typeFilter === t} onClick={() => setTypeFilter(t)} />
        ))}
      </div>

      {showFilters && (
        <div className="mx-4 mt-2 space-y-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="grid grid-cols-2 gap-3 sm:grid-cols-3">
            <SelectField label="Demografía" value={demographic} options={DEMOGRAPHICS} onChange={setDemographic} />
            <SelectField label="Nota mínima" value={minRating} options={MIN_RATINGS} onChange={setMinRating} />
            <SelectField label="Año / Década" value={decade} options={DECADES} onChange={setDecade} />
            <SelectField label="Estado" value={status} options={STATUSES} onChange={setStatus} />
            {hasLicenseData && (
              <SelectField label="Licencia" value={license} options={LICENSE_OPTIONS} onChange={setLicense} />
            )}
            <SelectField label="Orden" value={order} options={ORDER_OPTIONS} onChange={setOrder} />
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-[#8A93A6]">Categorías populares</p>
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {CATEGORIES.map((c) => (
                <FilterChip
                  key={c}
                  label={c}
                  selected={categories.includes(c)}
                  onClick={() =>
                    setCategories((prev) => (prev.includes(c) ? prev.filter((x) => x !== c) : [...prev, c]))
                  }
                />
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-[#8A93A6]">Longitud</p>
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {LENGTHS.map((l) => (
                <FilterChip key={l} label={l} selected={lengthFilter === l} onClick={() => setLengthFilter(l)} />
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-[#8A93A6]">Incluir géneros</p>
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
              {INCLUDE_GENRES.map((g) => (
                <FilterChip
                  key={g}
                  label={g}
                  selected={includeGenres.includes(g)}
                  onClick={() =>
                    setIncludeGenres((prev) => (prev.includes(g) ? prev.filter((x) => x !== g) : [...prev, g]))
                  }
                />
              ))}
            </div>
          </div>

          <div>
            <p className="mb-1.5 text-xs font-medium text-[#8A93A6]">Excluir géneros (no mostrar)</p>
            <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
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

      <div className="flex items-center justify-between px-4 py-1.5 text-xs text-[#8A93A6]">
        <span>
          {loading
            ? 'Consultando MangaUpdates...'
            : `${filtered.length} resultados${activeRemoteQuery ? ` para "${activeRemoteQuery}"` : ''}`}
        </span>
        {isOfflineFallback && (
          <span className="rounded bg-[#FFB800]/15 px-2 py-0.5 text-[10px] font-semibold text-[#FFB800]">
            {allowedSeries.length > 0 ? 'Caché local' : 'Sin conexión'}
          </span>
        )}
      </div>

      {error && (
        <div className="mx-4 mb-2 flex items-center justify-between gap-3 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => onSearchRemote(searchInput.trim())}
            className="shrink-0 rounded-lg bg-[#2D5BFF] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#254CE0]"
          >
            Reintentar
          </button>
        </div>
      )}

      <div className="px-3">
        {loading && filtered.length === 0 ? (
          <div className="py-16 text-center text-sm text-[#8A93A6]">Consultando MangaUpdates...</div>
        ) : filtered.length === 0 ? (
          <div className="py-14 text-center">
            <p className="text-sm text-[#8A93A6]">
              {error ? 'No se pudo cargar el catálogo desde MangaUpdates.' : 'Sin resultados'}
            </p>
            <button
              type="button"
              onClick={() => onSearchRemote(searchInput.trim())}
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-semibold text-white hover:bg-[#254CE0]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              Reintentar
            </button>
          </div>
        ) : settings.viewMode === 'GRID' ? (
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
            {filtered.map((s) => (
              <button
                key={s.seriesId}
                type="button"
                onClick={() => onOpenSeries(s.seriesId)}
                className="flex flex-col items-center text-left transition hover:opacity-90"
              >
                <MangaCover url={s.coverUrl} title={s.title} className="aspect-[3/4] w-full" />
                <span className="mt-1.5 line-clamp-1 w-full text-center text-xs font-medium text-white">
                  {s.title}
                </span>
              </button>
            ))}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((s) => {
              const genres = Array.isArray(s.genres) ? s.genres : [];
              const isFav = genres.some((g) => settings.genrePrefs?.[g] === 'FAVORITE');
              return (
                <div
                  key={s.seriesId}
                  onClick={() => onOpenSeries(s.seriesId)}
                  className={`flex cursor-pointer items-center gap-3 rounded-xl border bg-[#1A2233] p-2.5 transition hover:border-[#2D5BFF]/60 ${
                    isFav ? 'border-[#2D5BFF]' : 'border-white/[0.06]'
                  }`}
                >
                  <MangaCover url={s.coverUrl} title={s.title} className="h-20 w-14" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <OriginFlag origin={getOriginFlag(s)} series={s} />
                        <h3 className="truncate text-[15px] font-bold text-white">{s.title}</h3>
                      </div>
                      {s.bayesianRating != null && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-[#FFB800]">
                          <Star className="h-3.5 w-3.5 fill-[#FFB800]" />
                          {s.bayesianRating.toFixed(2)}
                        </span>
                      )}
                    </div>
                    <p className="mt-1 truncate text-xs text-[#8A93A6]">
                      {s.type} · {s.year ?? '—'} · {genres.slice(0, 4).join(', ')}
                    </p>
                    <p className="mt-1 truncate text-[11px] text-[#5F6B80]">
                      {s.publisher ?? 'MangaUpdates'} · {s.completed ? 'Completado' : 'En curso'}
                      {s.latestChapter ? ` · Cap. ${s.latestChapter}` : ''}
                    </p>
                  </div>
                </div>
              );
            })}
          </div>
        )}

        {hasMore && !loading && (
          <div className="mt-4 flex justify-center">
            <button
              type="button"
              onClick={onLoadMore}
              className="rounded-xl border border-white/10 bg-[#1A2233] px-5 py-2 text-xs font-semibold text-[#6EA8FF] hover:border-[#2D5BFF] hover:text-white"
            >
              Cargar más series de MangaUpdates
            </button>
          </div>
        )}
      </div>
    </div>
  );
}

function SelectField({
  label,
  value,
  options,
  onChange,
}: {
  label: string;
  value: string;
  options: string[];
  onChange: (v: string) => void;
}) {
  return (
    <div>
      <label className="block text-[11px] text-[#8A93A6]">{label}</label>
      <select
        value={value}
        onChange={(e) => onChange(e.target.value)}
        className="mt-1 w-full rounded-lg border border-white/[0.06] bg-[#0B0F1A] px-2.5 py-1.5 text-xs text-white outline-none focus:border-[#2D5BFF]"
      >
        {options.map((opt) => (
          <option key={opt} value={opt}>
            {opt}
          </option>
        ))}
      </select>
    </div>
  );
}
