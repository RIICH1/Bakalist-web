import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw, Trophy } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import type { AnnAnime } from '../services/ann-api';
import {
  ANIME_RANKING_PER_PAGE,
  clearAnimeRankingCache,
  getAnimeRanking,
  getCachedAnimeRanking,
  type AnimeRankingItem,
  type RankingType,
} from '../services/anime-ranking';
import { formatTypeLabel } from '../services/anime-resolver';
import { animeStore } from '../services/anime-store';
import { anilistAddToList } from '../services/anilist-token';
import { getMalAuthStatus } from '../services/mal-auth';
import { malAddToList, resolveMalIdByTitle } from '../services/mal-list';
import { getConfiguredRegion } from '../services/tmdb-api';
import { readStoredUserSettings } from '../services/user-settings-storage';
import { UnifiedAnimeCard } from './AnimeCard';
import { AnimeDetailModal } from './AnimeDetailModal';

const RANKING_OPTIONS: Array<{ id: RankingType; label: string }> = [
  { id: 'score', label: 'Mejor Puntuación' },
  { id: 'popular', label: 'Más Popular' },
  { id: 'trending', label: 'Tendencia' },
  { id: 'favorites', label: 'Favoritos' },
];

const FORMAT_FILTERS = ['Todos', 'TV', 'Movie', 'OVA', 'ONA', 'Special'];

function toAnnAnime(rec: AnimeRecord): AnnAnime {
  return {
    id: String(rec.aniListId),
    title: rec.title,
    type: rec.type,
    precision: rec.type,
    country: rec.country,
    vintage: rec.startDate,
    coverUrl: rec.cover,
    rating: rec.score > 0 ? rec.score : null,
    genres: rec.genres,
    synopsis: rec.synopsis,
    episodes: rec.episodes ?? null,
  };
}

function formatMetricBadge(type: RankingType, item: AnimeRankingItem): string | undefined {
  if (type === 'favorites' && item.favourites > 0) {
    return `${item.favourites.toLocaleString()} favs`;
  }
  if (type === 'popular' && item.popularity > 0) {
    return `${item.popularity.toLocaleString()} usuarios`;
  }
  if (type === 'trending' && item.trending > 0) {
    return `Tendencia ${item.trending}`;
  }
  return undefined;
}

export function AnimeRanking() {
  const region = getConfiguredRegion();
  const [type, setType] = useState<RankingType>('score');
  const [formatFilter, setFormatFilter] = useState('Todos');
  const [page, setPage] = useState(1);

  const [items, setItems] = useState<AnimeRankingItem[]>(
    () => getCachedAnimeRanking('score', 1, ANIME_RANKING_PER_PAGE)?.items ?? [],
  );
  const [hasNextPage, setHasNextPage] = useState<boolean>(
    () => getCachedAnimeRanking('score', 1, ANIME_RANKING_PER_PAGE)?.hasNextPage ?? true,
  );
  const [loading, setLoading] = useState<boolean>(
    () => !getCachedAnimeRanking('score', 1, ANIME_RANKING_PER_PAGE),
  );
  const [refreshing, setRefreshing] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const [selected, setSelected] = useState<AnimeRecord | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(
    () => new Set(animeStore.getAll().map((a) => a.id)),
  );
  const [addingId, setAddingId] = useState<string | null>(null);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);

  const mountedRef = useRef(true);
  const topRef = useRef<HTMLDivElement | null>(null);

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

  const loadRanking = useCallback(
    async (targetType: RankingType, targetPage: number, forceRefresh = false) => {
      if (!forceRefresh) {
        const cached = getCachedAnimeRanking(targetType, targetPage, ANIME_RANKING_PER_PAGE);
        if (cached) {
          setItems(cached.items);
          setHasNextPage(cached.hasNextPage);
          setLoading(false);
          setError(null);
          return;
        }
        setLoading(true);
      } else {
        clearAnimeRankingCache(targetType);
        setRefreshing(true);
      }

      setError(null);
      try {
        const data = await getAnimeRanking(targetType, targetPage, ANIME_RANKING_PER_PAGE, {
          forceRefresh,
        });
        if (!mountedRef.current) return;
        setItems(data.items);
        setHasNextPage(data.hasNextPage);
      } catch (err) {
        if (!mountedRef.current) return;
        setError(
          err instanceof Error
            ? err.message
            : 'No se pudo cargar el ranking de AniList.',
        );
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [],
  );

  useEffect(() => {
    void loadRanking(type, page, false);
  }, [type, page, loadRanking]);

  const handleSelectType = (nextType: RankingType) => {
    if (nextType === type) return;
    setType(nextType);
    setPage(1);
    setSyncNotice(null);
  };

  const handlePageChange = (nextPage: number) => {
    const safe = Math.max(1, nextPage);
    if (safe === page) return;
    setPage(safe);
    topRef.current?.scrollIntoView({ behavior: 'smooth', block: 'start' });
  };

  const handleAdd = async (rec: AnimeRecord) => {
    const idStr = String(rec.aniListId);
    if (addedIds.has(idStr) || addingId === idStr) return;

    animeStore.add({
      id: idStr,
      title: rec.title,
      posterUrl: rec.cover,
      country: rec.country || 'JP',
      type: rec.type,
    });
    setAddedIds((prev) => {
      if (prev.has(idStr)) return prev;
      const next = new Set(prev);
      next.add(idStr);
      return next;
    });

    setAddingId(idStr);
    setSyncNotice(null);
    try {
      const anilistToken = readStoredUserSettings().anilistToken?.trim() || '';
      const malStatus = await getMalAuthStatus();
      const tasks: Promise<void>[] = [];
      const okTargets: string[] = [];
      const failNotes: string[] = [];

      if (anilistToken && rec.aniListId > 0) {
        tasks.push(
          anilistAddToList(anilistToken, rec.aniListId, {
            status: 'CURRENT',
            progress: 0,
          }).then((ok) => {
            if (ok) okTargets.push('AniList');
            else failNotes.push('AniList');
          }),
        );
      }

      if (malStatus.connected) {
        tasks.push(
          (async () => {
            let resolvedMalId = rec.malId && rec.malId > 0 ? rec.malId : null;
            if (!resolvedMalId) {
              resolvedMalId = await resolveMalIdByTitle(rec.title);
            }
            if (!resolvedMalId) {
              failNotes.push('MAL (sin ID)');
              return;
            }
            const writeRes = await malAddToList(resolvedMalId, {
              status: 'watching',
              progress: 0,
            });
            if (writeRes.ok) okTargets.push('MAL');
            else if (writeRes.status === 403) failNotes.push('MAL (solo lectura)');
            else failNotes.push(`MAL (HTTP ${writeRes.status || '?'})`);
          })(),
        );
      }

      await Promise.all(tasks);
      if (!mountedRef.current) return;
      if (okTargets.length > 0 && failNotes.length === 0) {
        setSyncNotice(`${rec.title} guardado en ${okTargets.join(' y ')}.`);
      } else if (failNotes.length > 0) {
        setSyncNotice(
          `${okTargets.length > 0 ? `Guardado en ${okTargets.join(', ')}. ` : ''}Error en ${failNotes.join(', ')}.`,
        );
      } else {
        setSyncNotice(`${rec.title} añadido a tu lista local.`);
      }
    } catch {
      if (mountedRef.current) {
        setSyncNotice(`${rec.title} añadido a tu lista local.`);
      }
    } finally {
      if (mountedRef.current) setAddingId(null);
    }
  };

  const filtered = useMemo(() => {
    if (formatFilter === 'Todos') return items;
    const target = formatFilter.toLowerCase();
    return items.filter((item) => formatTypeLabel(item.rec.type).toLowerCase() === target);
  }, [items, formatFilter]);

  const activeLabel =
    RANKING_OPTIONS.find((opt) => opt.id === type)?.label ?? 'Mejor Puntuación';
  const rangeStart = filtered.length > 0 ? (page - 1) * ANIME_RANKING_PER_PAGE + 1 : 0;
  const rangeEnd = (page - 1) * ANIME_RANKING_PER_PAGE + filtered.length;

  return (
    <div ref={topRef} className="mx-auto max-w-4xl px-4 pt-5 pb-24">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <div className="flex items-center gap-2">
            <Trophy className="h-6 w-6 shrink-0 text-[#8B5CF6]" />
            <h1 className="truncate text-xl font-bold text-white sm:text-2xl">
              Ranking Anime
            </h1>
          </div>
          <p className="mt-0.5 truncate text-xs text-[#8A93A6]">
            Rankings oficiales de AniList: puntuación, popularidad, tendencia y favoritos
          </p>
        </div>
        <button
          type="button"
          disabled={refreshing || loading}
          onClick={() => void loadRanking(type, page, true)}
          aria-label="Actualizar ranking"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#A78BFA] transition hover:bg-[#243047] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing || loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      {/* Filtros de tipo de ranking */}
      <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
        {RANKING_OPTIONS.map((opt) => {
          const active = type === opt.id;
          return (
            <button
              key={opt.id}
              type="button"
              onClick={() => handleSelectType(opt.id)}
              className={`shrink-0 rounded-lg px-4 py-2 text-xs font-bold whitespace-nowrap transition sm:text-sm ${
                active
                  ? 'bg-[#8B5CF6] text-white'
                  : 'border border-white/[0.06] bg-[#1A2233] text-[#8A93A6] hover:text-white'
              }`}
            >
              {opt.label}
            </button>
          );
        })}
      </div>

      {/* Filtros de formato */}
      <div className="mt-2.5 flex gap-2 overflow-x-auto pb-1 no-scrollbar">
        {FORMAT_FILTERS.map((fmt) => {
          const active = formatFilter === fmt;
          return (
            <button
              key={fmt}
              type="button"
              onClick={() => setFormatFilter(fmt)}
              className={`shrink-0 rounded-full px-3 py-1 text-xs font-semibold transition ${
                active
                  ? 'bg-[#8B5CF6]/25 text-[#C4B5FD] ring-1 ring-[#8B5CF6]/60'
                  : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
              }`}
            >
              {fmt}
            </button>
          );
        })}
      </div>

      {/* Barra resumen estilo Manga Ranking */}
      <div className="mt-3 flex items-center justify-between rounded-xl border border-white/[0.06] bg-[#1A2233] px-3.5 py-2.5 text-xs">
        <span className="truncate font-semibold text-white">
          Ranking General · {activeLabel}
          {filtered.length > 0 ? ` · ${rangeStart}-${rangeEnd}` : ''}
        </span>
        <span className="shrink-0 text-[#8A93A6]">{filtered.length} títulos</span>
      </div>

      {syncNotice && (
        <div className="mt-2.5 rounded-xl border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 px-3.5 py-2 text-xs text-[#C4B5FD]">
          {syncNotice}
        </div>
      )}

      {error && (
        <div className="mt-3 flex items-center justify-between gap-3 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3.5 py-2.5 text-xs text-[#FCA5A5]">
          <div className="flex min-w-0 items-center gap-2">
            <AlertTriangle className="h-4 w-4 shrink-0 text-[#EF4444]" />
            <span className="truncate">{error}</span>
          </div>
          <button
            type="button"
            onClick={() => void loadRanking(type, page, true)}
            className="shrink-0 rounded-lg bg-[#8B5CF6] px-3 py-1 text-[11px] font-semibold text-white hover:bg-[#7C3AED]"
          >
            Reintentar
          </button>
        </div>
      )}

      <div className="mt-4">
        {loading && items.length === 0 ? (
          <div className="py-12 text-center text-sm text-[#8A93A6]">Cargando ranking...</div>
        ) : filtered.length === 0 ? (
          <div className="rounded-2xl border border-white/[0.06] bg-[#1A2233] py-12 text-center">
            <p className="text-sm text-[#8A93A6]">
              {error
                ? 'No se pudo cargar el ranking desde AniList.'
                : 'No hay títulos que coincidan con este filtro en esta página.'}
            </p>
            <button
              type="button"
              onClick={() =>
                formatFilter !== 'Todos'
                  ? setFormatFilter('Todos')
                  : void loadRanking(type, page, true)
              }
              className="mt-3 inline-flex items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED]"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
              {formatFilter !== 'Todos' ? 'Ver todos los formatos' : 'Reintentar'}
            </button>
          </div>
        ) : (
          <div className="space-y-3">
            {filtered.map((item) => {
              const idStr = String(item.rec.aniListId);
              const badge = formatMetricBadge(type, item);
              return (
                <div key={item.rec.aniListId} className="relative flex items-center gap-2.5">
                  <div className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-[#8B5CF6] text-xs font-extrabold text-white shadow-lg shadow-[#8B5CF6]/25 tabular-nums sm:h-9 sm:w-9 sm:text-sm">
                    {item.rank}
                  </div>
                  <div className="min-w-0 flex-1">
                    <UnifiedAnimeCard
                      rec={item.rec}
                      epLabel={badge}
                      onAdd={() => void handleAdd(item.rec)}
                      added={addedIds.has(idStr)}
                      adding={addingId === idStr}
                      onOpenDetails={() => setSelected(item.rec)}
                      region={region}
                    />
                  </div>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {/* Paginación */}
      <div className="mt-6 flex items-center justify-center gap-3">
        <button
          type="button"
          onClick={() => handlePageChange(page - 1)}
          disabled={page === 1 || loading}
          className="rounded-lg border border-white/[0.06] bg-[#1A2233] px-4 py-2 text-xs font-semibold text-white transition hover:border-[#8B5CF6]/60 disabled:opacity-40 sm:text-sm"
        >
          ← Anterior
        </button>
        <span className="px-3 py-2 text-xs font-medium text-[#8A93A6] tabular-nums sm:text-sm">
          Página {page}
        </span>
        <button
          type="button"
          onClick={() => handlePageChange(page + 1)}
          disabled={!hasNextPage || loading}
          className="rounded-lg border border-white/[0.06] bg-[#1A2233] px-4 py-2 text-xs font-semibold text-white transition hover:border-[#8B5CF6]/60 disabled:opacity-40 sm:text-sm"
        >
          Siguiente →
        </button>
      </div>

      {selected && (
        <AnimeDetailModal
          anime={toAnnAnime(selected)}
          record={selected}
          skipAnnFetch
          externalUrl={selected.externalUrl}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
