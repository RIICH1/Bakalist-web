import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, PlusCircle } from 'lucide-react';
import {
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
  const [cards, setCards] = useState<EnrichedTrackedAnime[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);
  const [typeFilter, setTypeFilter] = useState<'all' | 'TV' | 'OAV' | 'Movie'>('all');
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());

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

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Added"
        subtitle={`${cards.length} ${cards.length === 1 ? 'serie seguida' : 'series seguidas'}${
          hasTmdbKey ? ` · Región ${region}` : ' · Configura TMDB Key en Settings para STREAMS'
        }`}
        onRefresh={() => void loadCards(true)}
        refreshing={refreshing}
      />

      {cards.length > 0 && (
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

      {loading ? (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-14 text-xs text-[#A3AFC4]">
          <Loader2 className="h-6 w-6 animate-spin text-[#8B5CF6]" />
          <span>Cargando episodios y plataformas...</span>
        </div>
      ) : cards.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
          <PlusCircle className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
          <p className="text-sm font-semibold text-white">Aún no sigues ningún anime</p>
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

      {selectedAnime && (
        <AnimeDetailModal anime={selectedAnime} onClose={() => setSelectedAnime(null)} />
      )}
    </div>
  );
}
