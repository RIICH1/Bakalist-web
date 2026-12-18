import React, { useCallback, useEffect, useState } from 'react';
import { Loader2, PlusCircle } from 'lucide-react';
import {
  computeAiringState,
  getAnimeEpisodes,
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
  onSwitchToManga,
  onOpenSettings,
  onGoToDiscover,
}: {
  onSwitchToManga: () => void;
  onOpenSettings?: () => void;
  onGoToDiscover?: () => void;
}) {
  const [cards, setCards] = useState<EnrichedTrackedAnime[]>([]);
  const [loading, setLoading] = useState(true);
  const [refreshing, setRefreshing] = useState(false);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());

  const loadCards = useCallback(async (isRefresh = false) => {
    if (isRefresh) setRefreshing(true);
    else setLoading(true);
    try {
      const tracked = animeStore.getAll();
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
            const posterUrl = anime.posterUrl || tmdbMatch?.posterUrl || null;
            if (!anime.posterUrl && tmdbMatch?.posterUrl) {
              animeStore.updatePoster(anime.id, tmdbMatch.posterUrl);
            }
            const state = computeAiringState(episodes, undefined, anime.watchedEpisodes);
            const watched = anime.watchedEpisodes.includes(state.currentKey);
            return {
              ...anime,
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

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Added"
        subtitle={`${cards.length} ${cards.length === 1 ? 'serie seguida' : 'series seguidas'}${
          hasTmdbKey ? ` · Región ${region}` : ' · Configura TMDB Key en Settings para STREAMS'
        }`}
        onSwitchToManga={onSwitchToManga}
        onOpenSettings={onOpenSettings}
        onRefresh={() => void loadCards(true)}
        refreshing={refreshing}
      />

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
      ) : (
        <div className="space-y-3">
          {cards.map((card) => (
            <AnimeCard
              key={card.id}
              d={{
                id: card.id,
                title: card.title,
                posterUrl: card.posterUrl,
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
                    type: card.type || 'Anime',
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
