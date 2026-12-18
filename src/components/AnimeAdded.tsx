import React, { useCallback, useEffect, useState } from 'react';
import { ExternalLink, Loader2, PlusCircle, Tv } from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import {
  getPublicAnimeProfile,
  type AniListPublicProfile,
} from '../services/anilist-public';
import {
  animeTypeBadgeClass,
  computeAiringState,
  getAnimeDetailsBatch,
  getAnimeEpisodes,
  normalizeAnimeType,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore, type TrackedAnime } from '../services/anime-store';
import {
  findTmdbShow,
  getConfiguredRegion,
  getStreamsByRegion,
  getTmdbKey,
  type StreamProvider,
} from '../services/tmdb-api';
import { AnimeCard } from './AnimeCard';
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

export function AnimeAdded({
  onGoToDiscover,
}: {
  onGoToDiscover?: () => void;
}) {
  const { settings } = useSettings();
  const anilistUsername = settings.anilistUsername?.trim() || '';
  const [anilistProfile, setAnilistProfile] = useState<AniListPublicProfile | null>(null);
  const [loadingAnilist, setLoadingAnilist] = useState(false);
  const [anilistError, setAnilistError] = useState<string | null>(null);
  const [activeAnilistGroup, setActiveAnilistGroup] = useState<string>('');
  const [failedAnilistImgs, setFailedAnilistImgs] = useState<Set<number>>(() => new Set());

  const [cards, setCards] = useState<EnrichedTrackedAnime[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'TV' | 'OAV' | 'Movie'>('all');
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());

  const loadAnilist = useCallback(async () => {
    if (!anilistUsername) {
      setAnilistProfile(null);
      setAnilistError(null);
      return;
    }
    setLoadingAnilist(true);
    setAnilistError(null);
    try {
      const data = await getPublicAnimeProfile(anilistUsername);
      setAnilistProfile(data);
      setActiveAnilistGroup((prev) => {
        if (prev && data.lists.some((l) => l.name === prev)) return prev;
        const watching = data.lists.find((l) => l.status === 'CURRENT');
        return watching?.name || data.lists[0]?.name || '';
      });
    } catch (err) {
      console.error('[AniList] Failed to load public list:', err);
      setAnilistProfile(null);
      setAnilistError(
        err instanceof Error
          ? err.message
          : 'No se pudo cargar tu lista pública de AniList.',
      );
    } finally {
      setLoadingAnilist(false);
    }
  }, [anilistUsername]);

  const loadCards = useCallback(async (isRefresh = false) => {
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
              anime.posterUrl || annDet?.posterUrl || annDet?.coverUrl || tmdbMatch?.posterUrl || null;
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
  }, [hasTmdbKey, region]);

  useEffect(() => {
    void loadAnilist();
  }, [loadAnilist]);

  useEffect(() => {
    void loadCards(false);
    return animeStore.subscribe(() => {
      void loadCards(true);
    });
  }, [loadCards]);

  function handleToggleWatched(card: EnrichedTrackedAnime) {
    animeStore.toggleWatched(card.id, card.currentKey, card.currentEpisode);
  }

  const filteredCards =
    typeFilter === 'all'
      ? cards
      : cards.filter((c) => normalizeAnimeType(c.type) === typeFilter);

  const activeGroupObj =
    anilistProfile?.lists.find((l) => l.name === activeAnilistGroup) ?? anilistProfile?.lists[0];
  const filteredAnilistEntries = (activeGroupObj?.entries ?? []).filter((entry) =>
    typeFilter === 'all' ? true : normalizeAnimeType(entry.type) === typeFilter,
  );

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Added"
        subtitle={`${cards.length} ${cards.length === 1 ? 'serie local' : 'series locales'}${
          anilistProfile ? ` · AniList: ${anilistProfile.entries.length}` : ''
        }${hasTmdbKey ? ` · Región ${region}` : ''}`}
        onRefresh={() => {
          void loadCards(true);
          if (anilistUsername) void loadAnilist();
        }}
        refreshing={refreshing || loadingAnilist}
      />

      {(cards.length > 0 || (anilistProfile && anilistProfile.lists.length > 0)) && (
        <div className="mb-4 flex gap-2 overflow-x-auto pb-1">
          {(['all', 'TV', 'OAV', 'Movie'] as const).map((type) => (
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

      {anilistUsername && (
        <section className="mb-6 space-y-3">
          <div className="flex flex-wrap items-center justify-between gap-2">
            <h2 className="text-sm font-bold text-[#A78BFA]">
              Mi lista AniList (@{anilistProfile?.name || anilistUsername})
              {anilistProfile ? ` · ${anilistProfile.entries.length}` : ''}
            </h2>
            {anilistProfile && (
              <span className="text-[11px] text-[#8A93A6]">
                {anilistProfile.episodesWatched} eps vistos · Solo lectura
              </span>
            )}
          </div>

          {anilistError && (
            <div className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]">
              {anilistError}
            </div>
          )}

          {loadingAnilist && !anilistProfile && (
            <div className="flex items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-8 text-xs text-[#A3AFC4]">
              <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" />
              <span>Cargando lista pública de AniList...</span>
            </div>
          )}

          {anilistProfile && anilistProfile.lists.length > 0 && (
            <>
              <div className="flex gap-1.5 overflow-x-auto pb-1">
                {anilistProfile.lists.map((list) => (
                  <button
                    key={list.name}
                    type="button"
                    onClick={() => setActiveAnilistGroup(list.name)}
                    className={`shrink-0 rounded-lg px-3 py-1.5 text-[11px] font-semibold transition ${
                      activeGroupObj?.name === list.name
                        ? 'bg-[#2D5BFF] text-white'
                        : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
                    }`}
                  >
                    {list.name} ({list.entries.length})
                  </button>
                ))}
              </div>

              {filteredAnilistEntries.length === 0 ? (
                <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-8 text-center text-xs text-[#8A93A6]">
                  No hay títulos en esta lista para el filtro seleccionado.
                </div>
              ) : (
                <div className="space-y-2.5">
                  {filteredAnilistEntries.map((entry) => {
                    const imgFailed = failedAnilistImgs.has(entry.mediaId);
                    return (
                      <a
                        key={`${activeGroupObj?.name}-${entry.mediaId}`}
                        href={`https://anilist.co/anime/${entry.mediaId}`}
                        target="_blank"
                        rel="noopener noreferrer"
                        className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3 transition hover:border-[#8B5CF6]/40"
                      >
                        {entry.posterUrl && !imgFailed ? (
                          <img
                            src={entry.posterUrl}
                            alt={entry.title}
                            referrerPolicy="no-referrer"
                            onError={() =>
                              setFailedAnilistImgs((prev) => new Set(prev).add(entry.mediaId))
                            }
                            className="h-20 w-14 shrink-0 rounded-lg bg-[#0B0F1A] object-cover"
                          />
                        ) : (
                          <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#8B5CF6]">
                            <Tv className="h-5 w-5 opacity-60" />
                          </div>
                        )}
                        <div className="min-w-0 flex-1">
                          <div className="mb-1 flex flex-wrap items-center gap-1.5">
                            <span
                              className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${animeTypeBadgeClass(
                                entry.type,
                              )}`}
                            >
                              {normalizeAnimeType(entry.type)}
                            </span>
                            {entry.score > 0 && (
                              <span className="text-[11px] font-semibold text-amber-300">
                                ★ {entry.score}
                              </span>
                            )}
                          </div>
                          <p className="truncate text-sm font-bold text-white">{entry.title}</p>
                          <p className="mt-0.5 text-xs text-[#A78BFA]">
                            {entry.status} · Ep {entry.progress}
                            {entry.episodes ? ` / ${entry.episodes}` : ''}
                          </p>
                        </div>
                        <ExternalLink className="h-4 w-4 shrink-0 text-[#64748B]" />
                      </a>
                    );
                  })}
                </div>
              )}
            </>
          )}
        </section>
      )}

      <section>
        {anilistUsername && (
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
                    setSelectedAnime({
                      id: card.id,
                      title: card.title,
                      type: card.type || 'TV',
                      precision: '',
                      country: card.country,
                      coverUrl: card.posterUrl,
                    }),
                  onRemove: () => animeStore.remove(card.id),
                }}
              />
            ))}
          </div>
        )}
      </section>

      {selectedAnime && (
        <AnimeDetailModal anime={selectedAnime} onClose={() => setSelectedAnime(null)} />
      )}
    </div>
  );
}
