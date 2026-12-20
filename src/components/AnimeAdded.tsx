import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, PlusCircle } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { useSettings } from '../hooks/useSettings';
import { formatTypeLabel } from '../services/anime-resolver';
import {
  computeAiringState,
  getAnimeDetailsBatch,
  getAnimeEpisodes,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore, type TrackedAnime } from '../services/anime-store';
import { getMalAuthStatus, subscribeMalAuthChange } from '../services/mal-auth';
import {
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

const STATUS_TABS: Array<{ key: 'ALL' | MergedAddedItem['status']; label: string }> = [
  { key: 'ALL', label: 'Todos' },
  { key: 'CURRENT', label: 'Viendo' },
  { key: 'PLANNING', label: 'Pendientes' },
  { key: 'PAUSED', label: 'Pausados' },
  { key: 'COMPLETED', label: 'Completados' },
];

export function AnimeAdded({
  onGoToDiscover,
}: {
  onGoToDiscover?: () => void;
}) {
  const { settings } = useSettings();
  const anilistToken = settings.anilistToken?.trim() || '';
  const [malConnected, setMalConnected] = useState(false);
  const [merged, setMerged] = useState<MergedAddedResult | null>(null);
  const [loadingMerged, setLoadingMerged] = useState(false);
  const [statusTab, setStatusTab] = useState<'ALL' | MergedAddedItem['status']>('CURRENT');
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [syncError, setSyncError] = useState<string | null>(null);

  const [cards, setCards] = useState<EnrichedTrackedAnime[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selected, setSelected] = useState<{
    anime: AnnAnime;
    record?: AnimeRecord;
    skipAnnFetch?: boolean;
  } | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'TV' | 'OVA' | 'ONA' | 'Movie'>('all');
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());

  const loadMerged = useCallback(async () => {
    const malStatus = await getMalAuthStatus();
    setMalConnected(malStatus.connected);
    if (!anilistToken && !malStatus.connected) {
      setMerged(null);
      setSyncError(null);
      return;
    }
    setLoadingMerged(true);
    setSyncError(null);
    try {
      const result = await getMergedAdded(anilistToken || null, malStatus.connected);
      setMerged(result);
    } catch (err) {
      setMerged(null);
      setSyncError(err instanceof Error ? err.message : 'No se pudieron sincronizar tus listas.');
    } finally {
      setLoadingMerged(false);
    }
  }, [anilistToken]);

  const loadCards = useCallback(
    async (isRefresh = false) => {
      if (isRefresh) setRefreshing(true);
      else setLoading(true);
      try {
        const tracked = animeStore.getAll();
        const missingMetaIds = tracked.filter((a) => !a.posterUrl || !a.type).map((a) => a.id);
        const detailsMap =
          missingMetaIds.length > 0 ? await getAnimeDetailsBatch(missingMetaIds) : {};

        const enriched: EnrichedTrackedAnime[] = await Promise.all(
          tracked.map(async (anime) => {
            try {
              const [episodes, tmdbMatch] = await Promise.all([
                getAnimeEpisodes(anime.id),
                hasTmdbKey ? findTmdbShow(anime.title) : Promise.resolve(null),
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
              const state = computeAiringState(episodes, undefined, anime.watchedEpisodes);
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
        setCards(enriched);
      } finally {
        setLoading(false);
        setRefreshing(false);
      }
    },
    [hasTmdbKey, region],
  );

  useEffect(() => {
    void loadMerged();
    return subscribeMalAuthChange(() => {
      void loadMerged();
    });
  }, [loadMerged]);

  useEffect(() => {
    void loadCards(false);
    return animeStore.subscribe(() => {
      void loadCards(true);
    });
  }, [loadCards]);

  function handleToggleWatched(card: EnrichedTrackedAnime) {
    animeStore.toggleWatched(card.id, card.currentKey, card.currentEpisode);
  }

  async function handleIncrementMerged(item: MergedAddedItem) {
    const nextEp =
      item.episodes !== null && item.progress >= item.episodes
        ? item.progress
        : item.progress + 1;
    if (nextEp === item.progress) return;

    setSyncingKey(item.key);
    setSyncError(null);
    try {
      const res = await incrementMergedProgress(item, nextEp, anilistToken || null, malConnected);
      if (res.anilistOk || res.malOk) {
        setMerged((prev) => {
          if (!prev) return prev;
          return {
            ...prev,
            items: prev.items.map((x) => (x.key === item.key ? { ...x, progress: nextEp } : x)),
          };
        });
      }
      if (res.errors.length > 0) {
        setSyncError(res.errors.join(' · '));
      }
    } finally {
      setSyncingKey(null);
    }
  }

  const matchesFilter = (rawType?: string) => {
    if (typeFilter === 'all') return true;
    return formatTypeLabel(rawType || 'TV') === typeFilter;
  };

  const filteredCards = cards.filter((c) => matchesFilter(c.type));
  const mergedItems = merged?.items ?? [];
  const filteredMerged = mergedItems.filter((item) => {
    if (statusTab !== 'ALL' && item.status !== statusTab) return false;
    return matchesFilter(item.rec.type);
  });

  const hasRemoteTracker = Boolean(anilistToken || malConnected);

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Added"
        subtitle={`${cards.length} ${cards.length === 1 ? 'serie local' : 'series locales'}${
          merged ? ` · Seguidos: ${merged.items.length}` : ''
        }${hasTmdbKey ? ` · Región ${region}` : ''}`}
        onRefresh={() => {
          void loadCards(true);
          void loadMerged();
        }}
        refreshing={refreshing || loadingMerged}
      />

      {(cards.length > 0 || mergedItems.length > 0) && (
        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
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
      )}

      {hasRemoteTracker && (
        <section className="mb-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#A78BFA]">
              Seguidos (AniList + MAL){merged ? ` (${merged.items.length})` : ''}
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

          {merged && (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {STATUS_TABS.map((tab) => {
                  const count =
                    tab.key === 'ALL'
                      ? merged.items.length
                      : merged.items.filter((i) => i.status === tab.key).length;
                  return (
                    <button
                      key={tab.key}
                      type="button"
                      onClick={() => setStatusTab(tab.key)}
                      className={`shrink-0 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                        statusTab === tab.key
                          ? 'bg-[#2D5BFF] text-white'
                          : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
                      }`}
                    >
                      {tab.label} ({count})
                    </button>
                  );
                })}
              </div>

              {filteredMerged.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-8 text-center text-xs text-[#8A93A6]">
                  No hay títulos en esta vista para los filtros seleccionados.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredMerged.map((item) => {
                    const originBadge: 'anilist' | 'mal' | 'both' =
                      item.sources.includes('anilist') && item.sources.includes('mal')
                        ? 'both'
                        : item.sources.includes('mal')
                          ? 'mal'
                          : 'anilist';
                    const atEnd = item.episodes !== null && item.progress >= item.episodes;
                    return (
                      <UnifiedAnimeCard
                        key={item.key}
                        rec={item.rec}
                        originBadge={originBadge}
                        progressText={`Ep ${item.progress}/${item.episodes ?? '?'}`}
                        onIncrement={() => void handleIncrementMerged(item)}
                        incrementing={syncingKey === item.key}
                        incrementDisabled={atEnd}
                        onOpenDetails={() =>
                          setSelected({
                            anime: {
                              id: String(item.aniListId || item.malId || item.key),
                              title: item.rec.title,
                              type: item.rec.type,
                              precision: '',
                              country: item.rec.country,
                              coverUrl: item.rec.cover,
                              rating: item.rec.score || null,
                              episodes: item.episodes,
                            },
                            record: item.rec,
                            skipAnnFetch: true,
                          })
                        }
                      />
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section>
        {hasRemoteTracker && (
          <h2 className="mb-3 text-sm font-bold text-[#6EA8FF]">
            Tracker local ({cards.length})
          </h2>
        )}

        {loading ? (
          <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
            <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
            <span>Cargando episodios y plataformas...</span>
          </div>
        ) : cards.length === 0 ? (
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
