import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { Loader2, Lock, PlusCircle } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { useNextEpisodeDate } from '../hooks/useNextEpisodeDate';
import { useSettings } from '../hooks/useSettings';
import {
  formatTypeLabel,
  resolveAnime,
  resolveAnimeByTitle,
} from '../services/anime-resolver';
import {
  computeAiringState,
  getAnimeDetailsBatch,
  getAnimeEpisodes,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore, type TrackedAnime } from '../services/anime-store';
import { clearCache, getCached, setCache } from '../services/data-cache';
import { getMalAuthStatus, subscribeMalAuthChange } from '../services/mal-auth';
import { addAnimeXP, calculateAnimeXP, updateStreak } from '../services/user-profile';
import {
  evaluateFranchiseBlock,
  getDirectPrequel,
  type DirectPrequelInfo,
  type FranchiseBlock,
} from '../services/franchise-block';
import {
  addBlockerToList,
  computeNextEpisode,
  getEpisodesForSeries,
  getMergedAdded,
  incrementMergedProgress,
  type MergedAddedItem,
  type MergedAddedResult,
} from '../services/tracker-sync';
import {
  findTmdbShow,
  getConfiguredRegion,
  getStreamsByRegion,
  getTmdbKey,
  type StreamProvider,
} from '../services/tmdb-api';
import { AnimeCard, UnifiedAnimeCard } from './AnimeCard';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

interface EnrichedTrackedAnime extends TrackedAnime {
  remaining: number;
  currentKey: string;
  currentEpisode: string;
  episodeDate: string;
  providers: StreamProvider[];
  watched: boolean;
}

type SortOption = 'oldest' | 'recent' | 'alpha' | 'score';

function parseDateMs(raw?: string): number {
  if (!raw) return 0;
  const trimmed = raw.trim();
  const full = /^(\d{4})-(\d{2})-(\d{2})$/.exec(trimmed);
  if (full) {
    return new Date(Number(full[1]), Number(full[2]) - 1, Number(full[3])).getTime();
  }
  const ym = /^(\d{4})-(\d{2})$/.exec(trimmed);
  if (ym) {
    return new Date(Number(ym[1]), Number(ym[2]) - 1, 1).getTime();
  }
  const y = /^(\d{4})$/.exec(trimmed);
  if (y) {
    return new Date(Number(y[1]), 0, 1).getTime();
  }
  const parsed = Date.parse(trimmed);
  return Number.isFinite(parsed) ? parsed : 0;
}

type BlockerInfo = NonNullable<FranchiseBlock['blockedBy']>;

interface AddedMergedRowProps {
  item: MergedAddedItem;
  rec: AnimeRecord;
  region: string;
  originBadge: 'anilist' | 'mal' | 'both';
  incrementing: boolean;
  incrementDisabled: boolean;
  byAniListId: Map<number, MergedAddedItem>;
  byMalId: Map<number, MergedAddedItem>;
  addingBlockerId: number | null;
  onMissingBlocker: (blocker: BlockerInfo) => void;
  onAddBlocker: (blocker: BlockerInfo) => void;
  onIncrement: () => void;
  onOpenDetails: () => void;
}

function AddedMergedRow({
  item,
  rec,
  region,
  originBadge,
  incrementing,
  incrementDisabled,
  byAniListId,
  byMalId,
  addingBlockerId,
  onMissingBlocker,
  onAddBlocker,
  onIncrement,
  onOpenDetails,
}: AddedMergedRowProps) {
  const rowRef = useRef<HTMLDivElement | null>(null);
  const [visible, setVisible] = useState(false);
  const [prequelInfo, setPrequelInfo] = useState<DirectPrequelInfo | null>(null);

  useEffect(() => {
    if (visible) return;
    if (typeof IntersectionObserver === 'undefined') {
      setVisible(true);
      return;
    }
    const el = rowRef.current;
    if (!el) return;
    const obs = new IntersectionObserver(
      (entries) => {
        if (entries.some((entry) => entry.isIntersecting)) {
          setVisible(true);
          obs.disconnect();
        }
      },
      { rootMargin: '200px' },
    );
    obs.observe(el);
    return () => obs.disconnect();
  }, [visible]);

  const aniListId = item.aniListId ?? rec.aniListId ?? 0;

  useEffect(() => {
    if (!visible || aniListId <= 0) return;
    let cancelled = false;
    void getDirectPrequel(aniListId, 'ANIME').then(({ prequel }) => {
      if (!cancelled) setPrequelInfo(prequel);
    });
    return () => {
      cancelled = true;
    };
  }, [visible, aniListId]);

  const block = useMemo(
    () =>
      evaluateFranchiseBlock(
        aniListId,
        rec.title,
        prequelInfo,
        byAniListId,
        byMalId,
        'ANIME',
      ),
    [aniListId, rec.title, prequelInfo, byAniListId, byMalId],
  );

  useEffect(() => {
    if (block.isBlocked && block.blockedBy && !block.blockedBy.inList) {
      onMissingBlocker(block.blockedBy);
    }
  }, [block.isBlocked, block.blockedBy, onMissingBlocker]);

  const nextEpisode = useNextEpisodeDate(
    {
      aniListId: aniListId || undefined,
      idMal: item.malId ?? rec.malId ?? undefined,
      title: rec.title,
      anidbId: rec.anidbId,
    },
    item.progress,
    item.episodes ?? rec.episodes ?? 0,
    item.airingAt,
    item.nextAiringEpisode,
    visible,
  );

  const isAddingThisBlocker =
    block.blockedBy !== null && addingBlockerId === block.blockedBy.seriesId;

  return (
    <div ref={rowRef} className="relative">
      <div className={block.isBlocked ? 'opacity-55 transition-opacity' : 'transition-opacity'}>
        <UnifiedAnimeCard
          rec={rec}
          region={region}
          nextEpisode={nextEpisode}
          originBadge={originBadge}
          progressText={`Ep ${item.progress}/${item.episodes ?? '?'}`}
          onIncrement={onIncrement}
          incrementing={incrementing}
          incrementDisabled={incrementDisabled || block.isBlocked}
          onOpenDetails={onOpenDetails}
        />
      </div>
      {block.isBlocked && block.blockedBy && (
        <div
          role="button"
          tabIndex={0}
          onClick={onOpenDetails}
          onKeyDown={(e) => {
            if (e.key === 'Enter' || e.key === ' ') {
              e.preventDefault();
              onOpenDetails();
            }
          }}
          className="absolute inset-0 z-10 flex cursor-pointer flex-col items-center justify-center rounded-2xl bg-black/70 px-4 text-center backdrop-blur-[1px]"
        >
          <div className="mb-1 flex items-center gap-1.5 text-sm font-bold text-white">
            <Lock className="h-4 w-4 text-[#A78BFA]" />
            <span>Bloqueado</span>
          </div>
          <p className="line-clamp-1 max-w-full text-xs font-medium text-[#E2E8F0]">
            Terminá {block.blockedBy.title}
          </p>
          <p className="mt-0.5 text-[11px] font-semibold text-[#C4B5FD]">
            {block.blockedBy.progress}/{block.blockedBy.total || '?'} episodios
          </p>
          {!block.blockedBy.inList && (
            <button
              type="button"
              disabled={isAddingThisBlocker}
              onClick={(e) => {
                e.stopPropagation();
                if (block.blockedBy) onAddBlocker(block.blockedBy);
              }}
              className="mt-2.5 flex max-w-full items-center gap-1.5 rounded-lg bg-[#8B5CF6] px-3 py-1.5 text-[11px] font-bold text-white transition hover:bg-[#7C3AED] disabled:opacity-60"
            >
              {isAddingThisBlocker && <Loader2 className="h-3 w-3 shrink-0 animate-spin" />}
              <span className="truncate">
                {isAddingThisBlocker ? 'Agregando...' : `+ Agregar ${block.blockedBy.title}`}
              </span>
            </button>
          )}
        </div>
      )}
    </div>
  );
}

export function AnimeAdded({
  onGoToDiscover,
}: {
  onGoToDiscover?: () => void;
}) {
  const { settings } = useSettings();
  const anilistToken = settings.anilistToken?.trim() || '';
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());

  const localCacheKey = `added-local-v1:${region}`;
  const resolvedCacheKey = `added-resolved-v1:${region}`;
  const mergedCacheKey = `added-merged-v1:${anilistToken ? 'al' : 'none'}`;

  const [malConnected, setMalConnected] = useState(false);
  const [merged, setMerged] = useState<MergedAddedResult | null>(
    () => getCached<MergedAddedResult>(mergedCacheKey),
  );
  const [resolvedMap, setResolvedMap] = useState<Map<string, AnimeRecord>>(
    () => getCached<Map<string, AnimeRecord>>(resolvedCacheKey) ?? new Map(),
  );
  const [loadingMerged, setLoadingMerged] = useState(false);
  const [sortBy, setSortBy] = useState<SortOption>('oldest');
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);
  const [completionToast, setCompletionToast] = useState<string | null>(null);
  const [addingBlockerId, setAddingBlockerId] = useState<number | null>(null);
  const toastTimerRef = useRef<number | null>(null);
  const attemptedAutoAddRef = useRef<Set<number>>(new Set());
  const pendingBlockersRef = useRef<Map<number, BlockerInfo>>(new Map());
  const blockerFlushTimerRef = useRef<number | null>(null);
  const flushingBlockersRef = useRef(false);

  const showCompletionToast = useCallback((msg: string, durationMs = 5000) => {
    setCompletionToast(msg);
    if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
    toastTimerRef.current = window.setTimeout(() => {
      setCompletionToast((curr) => (curr === msg ? null : curr));
    }, durationMs);
  }, []);

  useEffect(() => {
    return () => {
      if (toastTimerRef.current) window.clearTimeout(toastTimerRef.current);
      if (blockerFlushTimerRef.current) window.clearTimeout(blockerFlushTimerRef.current);
    };
  }, []);

  const initialCards = getCached<EnrichedTrackedAnime[]>(localCacheKey);
  const [cards, setCards] = useState<EnrichedTrackedAnime[]>(initialCards ?? []);
  const [loading, setLoading] = useState(!initialCards);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<{
    anime: AnnAnime;
    record?: AnimeRecord;
    skipAnnFetch?: boolean;
  } | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'TV' | 'OVA' | 'ONA' | 'Movie'>('all');
  const mountedRef = useRef(true);
  const attemptedEnrichRef = useRef<Set<string>>(new Set());

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  const loadMerged = useCallback(
    async (forceRefresh = false) => {
      const malStatus = await getMalAuthStatus();
      setMalConnected(malStatus.connected);
      if (!anilistToken && !malStatus.connected) {
        setMerged(null);
        setSyncError(null);
        return;
      }

      const key = `added-merged-v1:${anilistToken ? 'al' : 'none'}:${malStatus.connected ? 'mal' : 'none'}`;
      if (!forceRefresh) {
        const cached = getCached<MergedAddedResult>(key);
        if (cached) {
          setMerged(cached);
          return;
        }
      } else {
        clearCache('added-merged-v1:');
        clearCache(resolvedCacheKey);
        attemptedEnrichRef.current.clear();
      }

      setLoadingMerged(true);
      setSyncError(null);
      try {
        const result = await getMergedAdded(anilistToken || null, malStatus.connected);
        setCache(key, result);
        setCache(mergedCacheKey, result);
        if (mountedRef.current) setMerged(result);
      } catch (err) {
        if (mountedRef.current) {
          setMerged(null);
          setSyncError(
            err instanceof Error ? err.message : 'No se pudieron sincronizar tus listas.',
          );
        }
      } finally {
        if (mountedRef.current) setLoadingMerged(false);
      }
    },
    [anilistToken, mergedCacheKey, resolvedCacheKey],
  );

  const loadCards = useCallback(
    async (isRefresh = false) => {
      if (!isRefresh) {
        const cached = getCached<EnrichedTrackedAnime[]>(localCacheKey);
        if (cached) {
          setCards(cached);
          setLoading(false);
          return;
        }
      }

      if (isRefresh) {
        clearCache(localCacheKey);
        setRefreshing(true);
      } else {
        setLoading(true);
      }

      try {
        const tracked = animeStore.getAll();
        const missingMetaIds = tracked.filter((a) => !a.posterUrl || !a.type).map((a) => a.id);
        const detailsMap =
          missingMetaIds.length > 0 ? await getAnimeDetailsBatch(missingMetaIds) : {};

        const enriched: EnrichedTrackedAnime[] = await Promise.all(
          tracked.map(async (anime) => {
            try {
              const numericId = /^\d+$/.test(anime.id) ? Number(anime.id) : 0;
              const aniListId = anime.aniListId || (numericId > 0 ? numericId : undefined);
              const tmdbMatchPromise = hasTmdbKey
                ? findTmdbShow(anime.title)
                : Promise.resolve(null);

              let storedEps =
                anime.episodeList && anime.episodeList.length > 0 ? anime.episodeList : undefined;

              if (!storedEps && (aniListId || anime.malId || anime.anidbId)) {
                const fetchedEps = await getEpisodesForSeries(
                  aniListId,
                  anime.malId,
                  anime.anidbId,
                );
                if (fetchedEps.length > 0) {
                  storedEps = fetchedEps;
                  animeStore.updateMeta(anime.id, { episodeList: fetchedEps });
                }
              }

              const [annEpisodes, tmdbMatch] = await Promise.all([
                storedEps ? Promise.resolve([]) : getAnimeEpisodes(anime.id),
                tmdbMatchPromise,
              ]);
              const providers =
                hasTmdbKey && tmdbMatch?.id
                  ? await getStreamsByRegion(tmdbMatch.id, region)
                  : [];
              const annDet = detailsMap[anime.id];
              const posterUrl =
                anime.posterUrl ||
                annDet?.posterUrl ||
                annDet?.coverUrl ||
                tmdbMatch?.posterUrl ||
                null;
              if (!anime.posterUrl && posterUrl) {
                animeStore.updatePoster(anime.id, posterUrl);
              }
              const resolvedType = anime.type || annDet?.type || 'TV';
              if (!anime.type && annDet?.type) {
                animeStore.updateType(anime.id, annDet.type);
              }

              if (storedEps && storedEps.length > 0) {
                const progress = Math.max(
                  anime.progress ?? 0,
                  anime.watchedEpisodes?.length ?? 0,
                );
                const nextEp =
                  storedEps.find((ep) => ep.number > progress) ??
                  storedEps[storedEps.length - 1];
                const remaining = storedEps.filter((ep) => ep.number > progress).length;
                const currentKey = `ep-${nextEp.number}`;
                const watched = anime.watchedEpisodes.includes(currentKey);
                return {
                  ...anime,
                  type: resolvedType,
                  posterUrl,
                  episodeList: storedEps,
                  remaining,
                  currentKey,
                  currentEpisode: `Ep ${nextEp.number}: ${nextEp.title}`,
                  episodeDate: nextEp.airDate || '—',
                  providers,
                  watched,
                };
              }

              const state = computeAiringState(annEpisodes, undefined, anime.watchedEpisodes);
              const watched = anime.watchedEpisodes.includes(state.currentKey);
              return {
                ...anime,
                type: resolvedType,
                posterUrl,
                remaining: state.remaining,
                currentKey: state.currentKey,
                currentEpisode: state.currentEpisode,
                episodeDate: state.episodeDate,
                providers,
                watched,
              };
            } catch {
              const watched = anime.watchedEpisodes.includes('current');
              return {
                ...anime,
                remaining: 0,
                currentKey: 'current',
                currentEpisode: 'Sin episodios listados',
                episodeDate: '—',
                providers: [],
                watched,
              };
            }
          }),
        );
        setCache(localCacheKey, enriched);
        if (mountedRef.current) setCards(enriched);
      } finally {
        if (mountedRef.current) {
          setLoading(false);
          setRefreshing(false);
        }
      }
    },
    [hasTmdbKey, localCacheKey, region],
  );

  useEffect(() => {
    void loadMerged(false);
    return subscribeMalAuthChange(() => {
      clearCache('added-merged-v1:');
      void loadMerged(true);
    });
  }, [loadMerged]);

  useEffect(() => {
    void loadCards(false);
    return animeStore.subscribe(() => {
      void loadCards(true);
    });
  }, [loadCards]);

  async function handleIncrementMerged(item: MergedAddedItem) {
    const { next: nextEp } = computeNextEpisode(item.progress, item.episodes);
    if (nextEp === item.progress) return;

    setSyncingKey(item.key);
    setSyncError(null);
    try {
      const res = await incrementMergedProgress(item, nextEp, anilistToken || null, malConnected);
      if (res.anilistOk || res.malOk) {
        const xpReward = calculateAnimeXP({ format: item.rec.type });
        const { profile, leveledUp } = addAnimeXP(xpReward);
        updateStreak();

        setMerged((prev) => {
          if (!prev) return prev;
          const updated = {
            ...prev,
            items: prev.items.map((x) =>
              x.key === item.key
                ? { ...x, progress: res.nextProgress, status: res.nextStatus }
                : x,
            ),
          };
          setCache(mergedCacheKey, updated);
          setCache(
            `added-merged-v1:${anilistToken ? 'al' : 'none'}:${malConnected ? 'mal' : 'none'}`,
            updated,
          );
          return updated;
        });

        if (res.completed) {
          let msg = `✓ ${item.rec.title} completado · +${xpReward} XP`;
          if (res.sequelResult?.added) {
            msg += ` · ${res.sequelResult.sequelTitle} agregado a tu lista`;
          } else if (res.sequelResult?.alreadyInList) {
            msg += ` · ${res.sequelResult.sequelTitle} ya está en tu lista`;
          }
          showCompletionToast(msg, 5500);
          if (res.sequelResult?.added) {
            void loadMerged(true);
          }
        } else if (leveledUp) {
          showCompletionToast(`🎉 ¡Subiste al nivel ${profile.level}! (+${xpReward} XP)`, 4000);
        } else {
          showCompletionToast(`✓ Ep. ${res.nextProgress} visto · +${xpReward} XP`, 3000);
        }
      }
      if (res.errors.length > 0) {
        setSyncError(res.errors.join(' · '));
      }
    } finally {
      setSyncingKey(null);
    }
  }

  function handleToggleWatched(card: EnrichedTrackedAnime) {
    animeStore.toggleWatched(card.id, card.currentKey, card.currentEpisode);
  }

  const matchesFilter = (rawType?: string) => {
    if (typeFilter === 'all') return true;
    return formatTypeLabel(rawType || 'TV') === typeFilter;
  };

  const mergedByAniListId = useMemo(() => {
    const map = new Map<number, MergedAddedItem>();
    for (const item of merged?.items ?? []) {
      const id = item.aniListId ?? item.rec.aniListId;
      if (id && id > 0) map.set(id, item);
    }
    return map;
  }, [merged]);

  const mergedByMalId = useMemo(() => {
    const map = new Map<number, MergedAddedItem>();
    for (const item of merged?.items ?? []) {
      const id = item.malId ?? item.rec.malId;
      if (id && id > 0) map.set(id, item);
    }
    return map;
  }, [merged]);

  const flushPendingBlockers = useCallback(async () => {
    if (flushingBlockersRef.current) return;
    if (!anilistToken && !malConnected) {
      pendingBlockersRef.current.clear();
      return;
    }
    const batch = Array.from(pendingBlockersRef.current.values());
    pendingBlockersRef.current.clear();
    if (batch.length === 0) return;

    flushingBlockersRef.current = true;
    let addedCount = 0;
    try {
      for (const blocker of batch) {
        if (
          mergedByAniListId.has(blocker.seriesId) ||
          (blocker.malId && mergedByMalId.has(blocker.malId))
        ) {
          continue;
        }
        try {
          const res = await addBlockerToList(blocker.seriesId, {
            malId: blocker.malId,
            title: blocker.title,
            format: blocker.format,
            cover: blocker.coverImage,
            episodes: blocker.total || undefined,
            startDate: blocker.startDate,
            skipDuplicateCheck: true,
          });
          if (res.added) addedCount += 1;
        } catch (e) {
          console.error('[Tracker] Falló agregar bloqueadora:', blocker.title, e);
        }
      }
      if (addedCount > 0 && mountedRef.current) {
        showCompletionToast(
          `${addedCount} serie(s) agregada(s) para desbloquear`,
          4500,
        );
        void loadMerged(true);
      }
    } finally {
      flushingBlockersRef.current = false;
      if (pendingBlockersRef.current.size > 0 && mountedRef.current) {
        if (blockerFlushTimerRef.current) {
          window.clearTimeout(blockerFlushTimerRef.current);
        }
        blockerFlushTimerRef.current = window.setTimeout(() => {
          void flushPendingBlockers();
        }, 600);
      }
    }
  }, [anilistToken, malConnected, mergedByAniListId, mergedByMalId, loadMerged, showCompletionToast]);

  const handleMissingBlocker = useCallback(
    (blocker: BlockerInfo) => {
      if (!anilistToken && !malConnected) return;
      if (attemptedAutoAddRef.current.has(blocker.seriesId)) return;
      if (
        mergedByAniListId.has(blocker.seriesId) ||
        (blocker.malId && mergedByMalId.has(blocker.malId))
      ) {
        return;
      }
      attemptedAutoAddRef.current.add(blocker.seriesId);
      pendingBlockersRef.current.set(blocker.seriesId, blocker);
      if (blockerFlushTimerRef.current) {
        window.clearTimeout(blockerFlushTimerRef.current);
      }
      blockerFlushTimerRef.current = window.setTimeout(() => {
        void flushPendingBlockers();
      }, 600);
    },
    [anilistToken, malConnected, mergedByAniListId, mergedByMalId, flushPendingBlockers],
  );

  const handleManualAddBlocker = useCallback(
    async (blocker: BlockerInfo) => {
      setAddingBlockerId(blocker.seriesId);
      attemptedAutoAddRef.current.add(blocker.seriesId);
      try {
        const res = await addBlockerToList(blocker.seriesId, {
          malId: blocker.malId,
          title: blocker.title,
          format: blocker.format,
          cover: blocker.coverImage,
          episodes: blocker.total || undefined,
          startDate: blocker.startDate,
        });
        if (!mountedRef.current) return;
        if (res.alreadyInList) {
          showCompletionToast(`${res.title} ya está en tu lista`, 3000);
          void loadMerged(true);
        } else if (res.added) {
          showCompletionToast(`✓ ${res.title} agregado`, 3000);
          void loadMerged(true);
        } else {
          showCompletionToast('Error al agregar', 3000);
        }
      } catch (e) {
        console.error('[Blocker] Falló agregar:', e);
        if (mountedRef.current) showCompletionToast('Error al agregar', 3000);
      } finally {
        if (mountedRef.current) setAddingBlockerId(null);
      }
    },
    [loadMerged, showCompletionToast],
  );

  const activeMergedItems = useMemo(
    () =>
      (merged?.items ?? []).filter(
        (item) => item.status !== 'COMPLETED' && item.status !== 'DROPPED',
      ),
    [merged],
  );

  const filteredMerged = useMemo(() => {
    const base = activeMergedItems.filter((item) => matchesFilter(item.rec.type));
    const sorted = [...base];
    switch (sortBy) {
      case 'oldest':
        return sorted.sort((a, b) => {
          const da = parseDateMs(resolvedMap.get(a.key)?.startDate ?? a.rec.startDate);
          const db = parseDateMs(resolvedMap.get(b.key)?.startDate ?? b.rec.startDate);
          if (da === 0 && db === 0) return a.rec.title.localeCompare(b.rec.title);
          if (da === 0) return 1;
          if (db === 0) return -1;
          return da - db;
        });
      case 'recent':
        return sorted.sort((a, b) => {
          const da = parseDateMs(resolvedMap.get(a.key)?.startDate ?? a.rec.startDate);
          const db = parseDateMs(resolvedMap.get(b.key)?.startDate ?? b.rec.startDate);
          if (da === 0 && db === 0) return a.rec.title.localeCompare(b.rec.title);
          if (da === 0) return 1;
          if (db === 0) return -1;
          return db - da;
        });
      case 'alpha':
        return sorted.sort((a, b) => a.rec.title.localeCompare(b.rec.title));
      case 'score':
        return sorted.sort((a, b) => {
          const sa = resolvedMap.get(a.key)?.score ?? a.rec.score ?? 0;
          const sb = resolvedMap.get(b.key)?.score ?? b.rec.score ?? 0;
          if (sb !== sa) return sb - sa;
          return a.rec.title.localeCompare(b.rec.title);
        });
      default:
        return sorted;
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeMergedItems, typeFilter, sortBy, resolvedMap]);

  // Enrich visible merged items with canonical AniList + TMDB streaming providers in background
  useEffect(() => {
    if (!hasTmdbKey || filteredMerged.length === 0) return;
    const toEnrich = filteredMerged
      .filter((item) => !resolvedMap.has(item.key) && !attemptedEnrichRef.current.has(item.key))
      .slice(0, 20);
    if (toEnrich.length === 0) return;
    toEnrich.forEach((item) => attemptedEnrichRef.current.add(item.key));

    let cancelled = false;
    void (async () => {
      const updates = new Map<string, AnimeRecord>();
      for (let i = 0; i < toEnrich.length; i += 3) {
        if (cancelled) break;
        const slice = toEnrich.slice(i, i + 3);
        await Promise.all(
          slice.map(async (item) => {
            try {
              const resolved = item.aniListId
                ? await resolveAnime(item.aniListId, region)
                : await resolveAnimeByTitle(
                    {
                      title: item.rec.title,
                      type: item.rec.type,
                      country: item.rec.country,
                      cover: item.rec.cover,
                      score: item.rec.score,
                      startDate: item.rec.startDate,
                      episodes: item.episodes,
                    },
                    region,
                  );
              if (resolved) {
                updates.set(item.key, {
                  ...item.rec,
                  ...resolved,
                  cover: item.rec.cover || resolved.cover,
                  startDate: item.rec.startDate || resolved.startDate,
                  score: item.rec.score > 0 ? item.rec.score : resolved.score,
                  malId: item.malId ?? resolved.malId,
                });
              }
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
  }, [filteredMerged, hasTmdbKey, region, resolvedCacheKey]);

  const mergedItems = merged?.items ?? [];

  // Hide local entries that are already synced in AniList / MAL so they appear under "Seguidos (AniList + MAL)"
  const localOnlyCards = useMemo(() => {
    if (mergedItems.length === 0) return cards;
    const normTitle = (t: string) =>
      t
        .toLowerCase()
        .replace(/[^a-z0-9]+/g, ' ')
        .trim();
    const alIds = new Set<number>();
    const malIds = new Set<number>();
    const titles = new Set<string>();
    for (const m of mergedItems) {
      if (m.aniListId && m.aniListId > 0) alIds.add(m.aniListId);
      if (m.malId && m.malId > 0) malIds.add(m.malId);
      const tk = normTitle(m.rec.title);
      if (tk) titles.add(tk);
    }
    return cards.filter((c) => {
      const numericId = /^\d+$/.test(c.id) ? Number(c.id) : 0;
      const alId = c.aniListId || (numericId > 0 ? numericId : 0);
      if (alId > 0 && alIds.has(alId)) return false;
      if (c.malId && c.malId > 0 && malIds.has(c.malId)) return false;
      const tk = normTitle(c.title);
      if (tk && titles.has(tk)) return false;
      return true;
    });
  }, [cards, mergedItems]);

  const filteredCards = useMemo(() => {
    const base = localOnlyCards.filter((c) => matchesFilter(c.type));
    if (sortBy === 'alpha') {
      return [...base].sort((a, b) => a.title.localeCompare(b.title));
    }
    return base;
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [localOnlyCards, typeFilter, sortBy]);

  const hasRemoteTracker = Boolean(anilistToken || malConnected);

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Added"
        subtitle={`${localOnlyCards.length} ${
          localOnlyCards.length === 1 ? 'serie local' : 'series locales'
        }${merged ? ` · Seguidos: ${activeMergedItems.length}` : ''}${
          hasTmdbKey ? ` · Región ${region}` : ''
        }`}
        onRefresh={() => {
          void loadCards(true);
          void loadMerged(true);
        }}
        refreshing={refreshing || loadingMerged}
      />

      {(cards.length > 0 || mergedItems.length > 0) && (
        <div className="mb-4 flex flex-wrap items-center justify-between gap-2">
          <div className="flex gap-2 overflow-x-auto pb-1">
            {(['all', 'TV', 'OVA', 'ONA', 'Movie'] as const).map((type) => (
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

          <div className="flex items-center gap-2 pb-1">
            <label htmlFor="added-sort-select" className="text-xs font-medium text-[#8A93A6]">
              Ordenar:
            </label>
            <select
              id="added-sort-select"
              value={sortBy}
              onChange={(e) => setSortBy(e.target.value as SortOption)}
              className="rounded-xl border border-white/10 bg-[#1A2233] px-3 py-2 text-xs font-semibold text-white focus:border-[#8B5CF6] focus:outline-none"
            >
              <option value="oldest">Cronológico (S1 → S2)</option>
              <option value="recent">Más reciente</option>
              <option value="alpha">Alfabético</option>
              <option value="score">Mejor puntuación</option>
            </select>
          </div>
        </div>
      )}

      {hasRemoteTracker && (
        <section className="mb-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#A78BFA]">
              Seguidos{merged ? ` (${activeMergedItems.length})` : ''}
            </h2>
            <div className="flex flex-wrap items-center gap-2 text-[11px] text-[#8A93A6]">
              {merged?.anilistName && <span>AniList: @{merged.anilistName}</span>}
              {merged?.malName && <span>MAL: @{merged.malName}</span>}
            </div>
          </div>

          {(merged?.anilistError || merged?.malError || syncError) && (
            <div className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]">
              {[merged?.anilistError, merged?.malError, syncError].filter(Boolean).join(' · ')}
            </div>
          )}

          {loadingMerged && !merged && (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-8 text-xs text-[#A3AFC4]">
              <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" />
              <span>Sincronizando AniList y MyAnimeList...</span>
            </div>
          )}

          {merged &&
            (filteredMerged.length === 0 ? (
              <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-8 text-center text-xs text-[#8A93A6]">
                No hay series activas en Seguidos para los filtros seleccionados.
              </div>
            ) : (
              <div className="space-y-2.5">
                {filteredMerged.map((item) => {
                  const rec = resolvedMap.get(item.key) ?? item.rec;
                  const originBadge: 'anilist' | 'mal' | 'both' =
                    item.sources.includes('anilist') && item.sources.includes('mal')
                      ? 'both'
                      : item.sources.includes('mal')
                        ? 'mal'
                        : 'anilist';
                  const atEnd = item.episodes !== null && item.progress >= item.episodes;
                  return (
                    <AddedMergedRow
                      key={item.key}
                      item={item}
                      rec={rec}
                      region={region}
                      originBadge={originBadge}
                      byAniListId={mergedByAniListId}
                      byMalId={mergedByMalId}
                      addingBlockerId={addingBlockerId}
                      onMissingBlocker={handleMissingBlocker}
                      onAddBlocker={(blocker) => void handleManualAddBlocker(blocker)}
                      onIncrement={() => void handleIncrementMerged(item)}
                      incrementing={syncingKey === item.key}
                      incrementDisabled={atEnd}
                      onOpenDetails={() =>
                        setSelected({
                          anime: {
                            id: String(item.aniListId || item.malId || item.key),
                            title: rec.title,
                            type: rec.type,
                            precision: '',
                            country: rec.country,
                            coverUrl: rec.cover,
                            rating: rec.score || null,
                            episodes: item.episodes,
                          },
                          record: rec,
                          skipAnnFetch: true,
                        })
                      }
                    />
                  );
                })}
              </div>
            ))}
        </section>
      )}

      {(localOnlyCards.length > 0 || !hasRemoteTracker) && (
        <section>
          {hasRemoteTracker && (
            <h2 className="mb-3 text-sm font-bold text-[#6EA8FF]">
              Tracker local ({localOnlyCards.length})
            </h2>
          )}

          {loading ? (
            <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
              <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
              <span>Cargando episodios y plataformas...</span>
            </div>
          ) : localOnlyCards.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
              <PlusCircle className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
              <p className="text-sm font-semibold text-white">Aún no sigues ningún anime local</p>
              <p className="mt-1 text-xs text-[#8A93A6]">
                Ve a Discover para buscar series en ANN y añadirlas a tu tracker.
              </p>
              {onGoToDiscover && (
                <button
                  type="button"
                  onClick={onGoToDiscover}
                  className="mt-4 rounded-xl bg-[#8B5CF6] px-4 py-2 text-xs font-bold text-white hover:bg-[#7C3AED]"
                >
                  Ir a Discover
                </button>
              )}
            </div>
          ) : filteredCards.length === 0 ? (
            <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-10 text-center">
              <p className="text-sm font-semibold text-white">Sin títulos de tipo {typeFilter}</p>
              <p className="mt-1 text-xs text-[#8A93A6]">
                Cambia el filtro a «Todos» para ver el resto de tu lista.
              </p>
            </div>
          ) : (
            <div className="space-y-3">
              {filteredCards.map((card) => (
                <AnimeCard
                  key={card.id}
                  d={{
                    id: card.id,
                    title: card.title,
                    posterUrl: card.posterUrl,
                    type: card.type,
                    remaining: card.remaining,
                    country: card.country,
                    region,
                    hasTmdbKey,
                    providers: card.providers,
                    currentEpisode: card.currentEpisode,
                    episodeDate: card.episodeDate,
                    episodeList: card.episodeList,
                    watched: card.watched,
                    onToggleWatched: () => handleToggleWatched(card),
                    onOpenDetails: () =>
                      setSelected({
                        anime: {
                          id: card.id,
                          title: card.title,
                          type: card.type || 'TV',
                          precision: '',
                          country: card.country,
                          coverUrl: card.posterUrl,
                        },
                      }),
                    onRemove: () => animeStore.remove(card.id),
                  }}
                />
              ))}
            </div>
          )}
        </section>
      )}

      {completionToast && (
        <div
          onClick={() => setCompletionToast(null)}
          className="fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-md rounded-xl border border-[#8B5CF6]/50 bg-[#111827] px-3.5 py-2.5 text-center text-xs font-semibold text-[#C4B5FD] shadow-xl"
        >
          {completionToast}
        </div>
      )}

      {selected && (
        <AnimeDetailModal
          anime={selected.anime}
          record={selected.record}
          skipAnnFetch={selected.skipAnnFetch}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
