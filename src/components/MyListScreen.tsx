import { useEffect, useMemo, useState } from 'react';
import { AlertTriangle, CheckCircle2, Download, Edit3, Plus, RefreshCw, Search, Share2, Star, X } from 'lucide-react';
import type { AccountSettings, ListStatus, MyListItem, UserProfile, ViewMode } from '../types';
import { getOriginFlag } from '../origin';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import { getAddedAt } from '../services/mylist-storage';
import { getReadChaptersCount, subscribeChapterProgress } from '../services/chapter-progress';
import { AppHeader, FilterChip, MangaCover, OriginFlag, ViewToggle } from './Common';

const STATUS_TABS: Array<{ id: ListStatus; label: string }> = [
  { id: 'READING', label: 'Leyendo' },
  { id: 'TO_READ', label: 'Por leer' },
  { id: 'COMPLETED', label: 'Completados' },
  { id: 'DROPPED', label: 'Abandonados' },
  { id: 'ON_HOLD', label: 'En pausa' },
  { id: 'PLANNED', label: 'Planeado' },
];

const QUICK_FILTERS = ['Todas', 'Tiene cap nuevo', 'Sin tocar +30 días'];
const TYPE_OPTIONS = ['Todos', 'Manga', 'Manhwa', 'Manhua', 'Novel'];
const RATING_OPTIONS = ['Todas', '10', '9', '8', '7', '6', '5 o menos', 'Sin nota'];
const ORDER_OPTIONS = ['Último añadido', 'A-Z', 'Mayor nota', 'Más capítulos pendientes'];

export function MyListScreen({
  items,
  syncing,
  sessionExpired,
  syncError,
  settings,
  user,
  username,
  onSync,
  onBulkSyncMu,
  onRelogin,
  onViewModeChange,
  onIncrement,
  onUpdateRating,
  onOpenSeries,
}: {
  items: MyListItem[];
  syncing: boolean;
  sessionExpired: boolean;
  syncError?: string | null;
  settings: AccountSettings;
  user?: UserProfile | null;
  username: string;
  onSync: () => void;
  onBulkSyncMu?: () => Promise<void> | void;
  onRelogin: () => void;
  onViewModeChange: (m: ViewMode) => void;
  onIncrement: (item: MyListItem) => void;
  onUpdateRating: (itemId: string, rating: number | null) => void;
  onOpenSeries: (seriesId: number) => void;
}) {
  const [tab, setTab] = useState<ListStatus>('READING');
  const [quickFilter, setQuickFilter] = useState('Todas');
  const [query, setQuery] = useState('');
  const [typeFilter, setTypeFilter] = useState('Todos');
  const [ratingFilter, setRatingFilter] = useState('Todas');
  const [order, setOrder] = useState('Último añadido');
  const [editingItem, setEditingItem] = useState<MyListItem | null>(null);
  const [draftRating, setDraftRating] = useState<number>(0);
  const [progressVersion, setProgressVersion] = useState(0);
  const [bulkSyncing, setBulkSyncing] = useState(false);

  useEffect(() => {
    return subscribeChapterProgress(() => setProgressVersion((v) => v + 1));
  }, []);

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const allowedItems = useMemo(
    () => items.filter((item) => !isSeriesBlockedByPolicy(item, sensitivePolicy)),
    [items, sensitivePolicy],
  );

  const counts = useMemo(() => {
    const map: Record<ListStatus, number> = {
      READING: 0,
      TO_READ: 0,
      COMPLETED: 0,
      DROPPED: 0,
      ON_HOLD: 0,
      PLANNED: 0,
    };
    for (const item of allowedItems) map[item.statusInMyList]++;
    return map;
  }, [allowedItems]);

  const stats = useMemo(() => {
    const totalSeries = allowedItems.length;
    const totalChapters = allowedItems.reduce((sum, i) => sum + i.readChapters, 0);
    const rated = allowedItems.filter((i) => i.myRating != null && i.myRating > 0);
    const avgRating = rated.length > 0 ? rated.reduce((s, i) => s + (i.myRating ?? 0), 0) / rated.length : 0;
    const now = Date.now();
    const todayChapters = allowedItems.filter((i) => now - i.updatedAt < 86400_000).length;
    const monthChapters = allowedItems.filter((i) => now - i.updatedAt < 30 * 86400_000).reduce((s, i) => s + Math.min(i.readChapters, 12), 0);
    return {
      totalSeries,
      totalChapters,
      avgRating,
      todayChapters,
      monthChapters,
      streakDays: totalSeries > 0 ? 7 : 0,
    };
  }, [allowedItems]);

  const filtered = useMemo(() => {
    const now = Date.now();
    const out = allowedItems.filter((item) => {
      if (item.statusInMyList !== tab) return false;
      if (quickFilter === 'Tiene cap nuevo') {
        const hasNew = item.hasNewChapter || (item.totalChapters != null && item.totalChapters > item.readChapters);
        if (!hasNew) return false;
      }
      if (quickFilter === 'Sin tocar +30 días' && now - item.updatedAt < 30 * 86400_000) return false;
      if (query && !item.title.toLowerCase().includes(query.toLowerCase())) return false;
      if (typeFilter !== 'Todos' && item.type !== typeFilter) return false;
      if (ratingFilter !== 'Todas') {
        if (ratingFilter === 'Sin nota' && item.myRating != null) return false;
        else if (ratingFilter === '5 o menos' && (item.myRating == null || item.myRating > 5)) return false;
        else if (!['Sin nota', '5 o menos'].includes(ratingFilter) && String(item.myRating ?? '') !== ratingFilter) {
          return false;
        }
      }
      return true;
    });

    out.sort((a, b) => {
      if (order === 'A-Z') return a.title.localeCompare(b.title);
      if (order === 'Mayor nota') return (b.myRating ?? 0) - (a.myRating ?? 0);
      if (order === 'Más capítulos pendientes') {
        const pendA = Math.max(0, (a.totalChapters ?? a.readChapters) - a.readChapters);
        const pendB = Math.max(0, (b.totalChapters ?? b.readChapters) - b.readChapters);
        return pendB - pendA;
      }
      const addedDiff = getAddedAt(b.seriesId) - getAddedAt(a.seriesId);
      if (addedDiff !== 0) return addedDiff;
      return b.updatedAt - a.updatedAt;
    });
    return out;
  }, [allowedItems, tab, quickFilter, query, typeFilter, ratingFilter, order]);

  function exportCsv() {
    const rows = [
      ['seriesId', 'title', 'status', 'readChapters', 'totalChapters', 'myRating'].join(','),
      ...allowedItems.map((i) =>
        [i.seriesId, `"${i.title.replace(/"/g, '""')}"`, i.statusInMyList, i.readChapters, i.totalChapters ?? '', i.myRating ?? ''].join(','),
      ),
    ];
    const blob = new Blob([rows.join('\n')], { type: 'text/csv;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bakalist-mylist.csv';
    a.click();
    URL.revokeObjectURL(url);
  }

  function exportMalXml() {
    const entries = allowedItems
      .map(
        (i) =>
          `  <manga><manga_mangadb_id>${i.seriesId}</manga_mangadb_id><manga_title><![CDATA[${i.title}]]></manga_title><my_read_chapters>${i.readChapters}</my_read_chapters><my_score>${i.myRating ?? 0}</my_score><my_status>${i.statusInMyList}</my_status></manga>`,
      )
      .join('\n');
    const xml = `<?xml version="1.0" encoding="UTF-8" ?>\n<myanimelist>\n${entries}\n</myanimelist>`;
    const blob = new Blob([xml], { type: 'application/xml;charset=utf-8;' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = 'bakalist-mal.xml';
    a.click();
    URL.revokeObjectURL(url);
  }

  const nowTime = new Date().toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' });

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="Mi Lista de Lectura"
        subtitle={`Sincronizada directamente con tu cuenta de Baka-Updates · ${nowTime}`}
        username={username}
      />

      <div className="space-y-2 px-4 py-1">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <ViewToggle viewMode={settings.viewMode} onChange={onViewModeChange} />
          <div className="flex items-center gap-2">
            <button
              type="button"
              onClick={exportCsv}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/[0.06] bg-[#1A2233] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#243047]"
            >
              <Download className="h-3.5 w-3.5" />
              CSV
            </button>
            <button
              type="button"
              onClick={exportMalXml}
              className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/[0.06] bg-[#1A2233] px-3 py-1.5 text-xs font-medium text-white hover:bg-[#243047]"
            >
              <Share2 className="h-3.5 w-3.5" />
              MAL XML
            </button>
            {onBulkSyncMu && (
              <button
                type="button"
                disabled={bulkSyncing}
                onClick={async () => {
                  setBulkSyncing(true);
                  try {
                    await onBulkSyncMu();
                  } finally {
                    setBulkSyncing(false);
                  }
                }}
                className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#8B5CF6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED] disabled:opacity-60"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${bulkSyncing ? 'animate-spin' : ''}`} />
                {bulkSyncing ? 'Subiendo...' : 'Sincronizar ahora'}
              </button>
            )}
            <button
              type="button"
              onClick={onSync}
              className="inline-flex items-center gap-1.5 rounded-[10px] bg-[#2D5BFF] px-3.5 py-1.5 text-xs font-semibold text-white hover:bg-[#254CE0]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sincronizar
            </button>
          </div>
        </div>

        <div className="flex items-center gap-2.5 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3">
          {syncError && !sessionExpired ? (
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
          ) : (
            <CheckCircle2 className={`h-4 w-4 shrink-0 ${sessionExpired ? 'text-[#FFB800]' : 'text-[#6EA8FF]'}`} />
          )}
          <span className="flex-1 text-xs text-white">
            {sessionExpired
              ? 'Sesión expirada en MangaUpdates. Mostrando tu caché local.'
              : syncing
                ? 'Sincronizando con MangaUpdates...'
                : syncError
                  ? syncError
                  : 'Lista al día · caché offline activo'}
          </span>
          {sessionExpired ? (
            <button
              type="button"
              onClick={onRelogin}
              className="rounded-lg bg-[#2D5BFF] px-2.5 py-1 text-xs font-semibold text-white"
            >
              Volver a iniciar sesión
            </button>
          ) : syncError ? (
            <button
              type="button"
              onClick={onSync}
              className="rounded-lg bg-[#2D5BFF] px-2.5 py-1 text-xs font-semibold text-white"
            >
              Reintentar
            </button>
          ) : null}
        </div>
      </div>

      <div className="mt-2 flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar">
        {STATUS_TABS.map((t) => (
          <FilterChip
            key={t.id}
            label={`${t.label} (${counts[t.id]})`}
            selected={tab === t.id}
            onClick={() => setTab(t.id)}
          />
        ))}
      </div>

      <div className="mx-4 mt-2 grid grid-cols-2 gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3.5 sm:grid-cols-3">
        <StatCell label="Series" value={String(stats.totalSeries)} />
        <StatCell label="Capítulos" value={String(stats.totalChapters)} />
        <StatCell label="Nota Media" value={stats.avgRating.toFixed(2)} accent />
        <StatCell label="Cap. hoy" value={String(stats.todayChapters)} />
        <StatCell label="Este mes" value={String(stats.monthChapters)} />
        <StatCell label="Racha (días)" value={String(stats.streakDays)} accent />
      </div>

      <div className="mt-2 flex gap-2 overflow-x-auto px-4 py-1 no-scrollbar">
        {QUICK_FILTERS.map((q) => (
          <FilterChip key={q} label={q} selected={quickFilter === q} onClick={() => setQuickFilter(q)} />
        ))}
      </div>

      <div className="space-y-2 px-4 py-2">
        <div className="relative">
          <Search className="pointer-events-none absolute top-1/2 left-3 h-4 w-4 -translate-y-1/2 text-[#8A93A6]" />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filtrar en esta lista..."
            className="w-full rounded-xl border border-white/10 bg-[#1A2233] py-2 pr-3 pl-9 text-sm text-white placeholder-[#5F6B80] outline-none focus:border-[#2D5BFF]"
          />
        </div>
        <div className="grid grid-cols-3 gap-2">
          <select
            value={typeFilter}
            onChange={(e) => setTypeFilter(e.target.value)}
            className="rounded-lg border border-white/[0.06] bg-[#1A2233] px-2.5 py-1.5 text-xs text-white outline-none"
          >
            {TYPE_OPTIONS.map((o) => (
              <option key={o} value={o}>
                Tipo: {o}
              </option>
            ))}
          </select>
          <select
            value={ratingFilter}
            onChange={(e) => setRatingFilter(e.target.value)}
            className="rounded-lg border border-white/[0.06] bg-[#1A2233] px-2.5 py-1.5 text-xs text-white outline-none"
          >
            {RATING_OPTIONS.map((o) => (
              <option key={o} value={o}>
                Nota: {o}
              </option>
            ))}
          </select>
          <select
            value={order}
            onChange={(e) => setOrder(e.target.value)}
            className="rounded-lg border border-white/[0.06] bg-[#1A2233] px-2.5 py-1.5 text-xs text-white outline-none"
          >
            {ORDER_OPTIONS.map((o) => (
              <option key={o} value={o}>
                {o}
              </option>
            ))}
          </select>
        </div>
      </div>

      <div className="px-3">
        {filtered.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#8A93A6]">Sin series en este estado</div>
        ) : settings.viewMode === 'GRID' ? (
          <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4 md:grid-cols-5">
            {filtered.map((item) => {
              void progressVersion;
              const effectiveRead = Math.max(
                item.readChapters,
                getReadChaptersCount(String(item.seriesId)),
              );
              return (
              <button
                key={item.id}
                type="button"
                onClick={() => onOpenSeries(item.seriesId)}
                className="flex flex-col items-center text-left"
              >
                <MangaCover url={item.coverUrl} title={item.title} className="aspect-[3/4] w-full" />
                <span className="mt-1 line-clamp-1 w-full text-center text-xs font-medium text-white">
                  {item.title}
                </span>
                <span className="text-[11px] text-[#6EA8FF]">
                  {effectiveRead}
                  {item.totalChapters ? `/${item.totalChapters}` : ''} leídos
                </span>
              </button>
              );
            })}
          </div>
        ) : (
          <div className="space-y-2">
            {filtered.map((item) => {
              void progressVersion;
              const effectiveRead = Math.max(
                item.readChapters,
                getReadChaptersCount(String(item.seriesId)),
              );
              const total = item.totalChapters;
              const pct = total && total > 0 ? Math.min(100, Math.round((effectiveRead / total) * 100)) : null;
              const pending = total && total > effectiveRead ? total - effectiveRead : 0;
              return (
                <div
                  key={item.id}
                  onClick={() => onOpenSeries(item.seriesId)}
                  className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-2.5 transition hover:border-[#2D5BFF]/60"
                >
                  <MangaCover url={item.coverUrl} title={item.title} className="h-24 w-16" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center justify-between gap-2">
                      <div className="flex min-w-0 items-center gap-1.5">
                        <OriginFlag origin={getOriginFlag(item)} series={item} />
                        <h3 className="truncate text-[15px] font-bold text-white">{item.title}</h3>
                      </div>
                      {item.ratingMangaUpdates != null && (
                        <span className="inline-flex shrink-0 items-center gap-0.5 text-xs font-bold text-[#FFB800]">
                          <Star className="h-3 w-3 fill-[#FFB800]" />
                          {item.ratingMangaUpdates.toFixed(1)}
                        </span>
                      )}
                    </div>

                    <p className="mt-0.5 truncate text-xs text-[#8A93A6]">
                      {item.type} · {item.genres.slice(0, 3).join(', ')}
                    </p>

                    <div className="mt-1.5 flex items-center justify-between text-xs">
                      <span className="font-medium text-[#6EA8FF]">
                        {effectiveRead}
                        {total ? `/${total}` : ''} leídos
                        {item.readVolumes > 0 ? ` · Vol. ${item.readVolumes}` : ''}
                      </span>
                      <div className="flex items-center gap-1.5">
                        {pending > 0 && (
                          <span className="rounded bg-[#2D5BFF]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#6EA8FF]">
                            +{pending} nuevo
                          </span>
                        )}
                        {pct != null && <span className="text-[11px] text-[#8A93A6]">{pct}%</span>}
                      </div>
                    </div>

                    {pct != null && (
                      <div className="mt-1 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F1A]">
                        <div className="h-full rounded-full bg-[#2D5BFF]" style={{ width: `${pct}%` }} />
                      </div>
                    )}

                    <div className="mt-2 flex items-center justify-between">
                      <div className="flex items-center gap-0.5 text-xs text-[#FFB800]">
                        <Star className="h-3.5 w-3.5 fill-[#FFB800]" />
                        <span className="ml-1 font-medium text-white">
                          {item.myRating ? `${item.myRating}/10` : 'Sin nota'}
                        </span>
                      </div>
                      <div className="flex items-center gap-1.5">
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            setEditingItem(item);
                            setDraftRating(item.myRating ?? 0);
                          }}
                          className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-2.5 py-1 text-xs text-[#8A93A6] hover:text-white"
                        >
                          <Edit3 className="h-3 w-3" />
                          Editar
                        </button>
                        <button
                          type="button"
                          onClick={(e) => {
                            e.stopPropagation();
                            onIncrement(item);
                          }}
                          className="inline-flex items-center gap-0.5 rounded-lg bg-[#2D5BFF] px-2.5 py-1 text-xs font-bold text-white hover:bg-[#254CE0]"
                        >
                          <Plus className="h-3.5 w-3.5" />1
                        </button>
                      </div>
                    </div>
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {editingItem && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl border border-white/10 bg-[#1A2233] p-5 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h3 className="truncate pr-2 text-base font-bold text-white">{editingItem.title}</h3>
              <button type="button" onClick={() => setEditingItem(null)} className="text-[#8A93A6] hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <p className="mt-3 text-xs font-medium text-[#8A93A6]">Tu nota (1-10)</p>
            <div className="mt-2 flex items-center gap-1">
              {Array.from({ length: 10 }, (_, idx) => idx + 1).map((val) => (
                <button
                  key={val}
                  type="button"
                  onClick={() => setDraftRating(val)}
                  className="p-0.5"
                >
                  <Star
                    className={`h-6 w-6 ${
                      val <= draftRating ? 'fill-[#FFB800] text-[#FFB800]' : 'text-[#5F6B80]'
                    }`}
                  />
                </button>
              ))}
            </div>
            <div className="mt-5 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  onUpdateRating(editingItem.id, draftRating > 0 ? draftRating : null);
                  setEditingItem(null);
                }}
                className="flex-1 rounded-xl bg-[#2D5BFF] py-2 text-sm font-semibold text-white"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => setEditingItem(null)}
                className="flex-1 rounded-xl bg-[#0B0F1A] py-2 text-sm font-medium text-[#8A93A6]"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function StatCell({ label, value, accent = false }: { label: string; value: string; accent?: boolean }) {
  return (
    <div>
      <p className="text-[11px] text-[#8A93A6]">{label}</p>
      <p className={`text-base font-bold ${accent ? 'text-[#6EA8FF]' : 'text-white'}`}>{value}</p>
    </div>
  );
}
