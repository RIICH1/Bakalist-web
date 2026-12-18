import React, { useEffect, useState } from 'react';
import { Check, Film, Loader2, Plus, Search, Star, Tv } from 'lucide-react';
import {
  animeTypeBadgeClass,
  getAnimeDetails,
  getAnimeDetailsBatch,
  getCurrentSeasonLabel,
  getUpcomingAnime,
  normalizeAnimeType,
  searchAnime,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore } from '../services/anime-store';
import { getCountryFlag } from '../services/provider-logos';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

export function AnimeDiscover() {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AnnAnime[]>([]);
  const [seasonal, setSeasonal] = useState<AnnAnime[]>([]);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingSeasonal, setLoadingSeasonal] = useState(true);
  const [error, setError] = useState<string | null>(null);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(
    () => new Set(animeStore.getAll().map((a) => a.id)),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const [failedImages, setFailedImages] = useState<Set<string>>(() => new Set());

  useEffect(() => {
    const syncStore = () => setAddedIds(new Set(animeStore.getAll().map((a) => a.id)));
    return animeStore.subscribe(syncStore);
  }, []);

  async function enrichCovers(
    items: AnnAnime[],
    setter: React.Dispatch<React.SetStateAction<AnnAnime[]>>,
    isActive: () => boolean,
  ) {
    const missingIds = items.filter((a) => !a.coverUrl).map((a) => a.id);
    if (missingIds.length === 0) return;
    const detailsMap = await getAnimeDetailsBatch(missingIds);
    if (!isActive() || Object.keys(detailsMap).length === 0) return;
    setter((prev) =>
      prev.map((item) => {
        const det = detailsMap[item.id];
        if (!det) return item;
        return {
          ...item,
          coverUrl: item.coverUrl || det.posterUrl || det.coverUrl || null,
          type: item.type || det.type,
          rating: item.rating ?? det.rating,
        };
      }),
    );
  }

  useEffect(() => {
    let active = true;
    setLoadingSeasonal(true);
    getUpcomingAnime(false)
      .then((res) => {
        if (!active) return;
        const sliced = res.items.slice(0, 20);
        setSeasonal(sliced);
        setLoadingSeasonal(false);
        void enrichCovers(sliced, setSeasonal, () => active);
      })
      .catch(() => {
        if (active) setLoadingSeasonal(false);
      });
    return () => {
      active = false;
    };
  }, []);

  function showNotice(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 2400);
  }

  async function handleSearch() {
    const clean = query.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setSearchedQuery(clean);
    try {
      const data = await searchAnime(clean);
      setResults(data);
      setLoading(false);
      void enrichCovers(data, setResults, () => true);
    } catch (err) {
      setResults([]);
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo buscar en Anime News Network. Intenta de nuevo.',
      );
      setLoading(false);
    }
  }

  async function handleToggleTrack(anime: AnnAnime) {
    if (addedIds.has(anime.id)) {
      animeStore.remove(anime.id);
      showNotice(`${anime.title} quitado de Added`);
      return;
    }

    setAddingId(anime.id);
    try {
      let posterUrl = anime.coverUrl ?? null;
      let type = anime.type;
      let country = anime.country || 'JP';
      if (!posterUrl) {
        const details = await getAnimeDetails(anime.id);
        if (details) {
          posterUrl = details.posterUrl ?? details.coverUrl ?? null;
          type = details.type || type;
          country = details.country || country;
        }
      }
      animeStore.add({
        id: anime.id,
        title: anime.title,
        posterUrl,
        country,
        type,
      });
      setAddedIds((prev) => new Set(prev).add(anime.id));
      showNotice(`${anime.title} añadido a Added`);
    } catch {
      animeStore.add({
        id: anime.id,
        title: anime.title,
        posterUrl: anime.coverUrl ?? null,
        country: anime.country || 'JP',
        type: anime.type,
      });
      setAddedIds((prev) => new Set(prev).add(anime.id));
      showNotice(`${anime.title} añadido a Added`);
    } finally {
      setAddingId(null);
    }
  }

  const displayedList = searchedQuery ? results : seasonal;

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="Discover"
        subtitle={
          searchedQuery
            ? `Resultados para «${searchedQuery}»`
            : `Novedades ANN · ${getCurrentSeasonLabel()}`
        }
      />

      <form
        className="mb-4 flex gap-2"
        onSubmit={(e) => {
          e.preventDefault();
          void handleSearch();
        }}
      >
        <div className="relative flex-1">
          <Search className="pointer-events-none absolute top-1/2 left-3.5 h-4 w-4 -translate-y-1/2 text-[#8A93A6]" />
          <input
            type="text"
            value={query}
            onChange={(e) => {
              const v = e.target.value;
              setQuery(v);
              if (!v.trim()) {
                setSearchedQuery('');
                setError(null);
              }
            }}
            className="w-full rounded-xl border border-white/10 bg-[#1A2233] py-3 pr-4 pl-10 text-sm text-white placeholder-[#8A93A6] focus:border-[#8B5CF6] focus:outline-none"
            placeholder="Buscar anime en ANN..."
          />
        </div>
        <button
          type="submit"
          disabled={loading || !query.trim()}
          className="inline-flex shrink-0 items-center justify-center rounded-xl bg-[#8B5CF6] px-5 py-3 text-sm font-bold text-white transition hover:bg-[#7C3AED] disabled:opacity-50"
        >
          {loading ? <Loader2 className="h-4 w-4 animate-spin" /> : 'Buscar'}
        </button>
      </form>

      {error && (
        <div className="mb-4 rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {!loading && !loadingSeasonal && displayedList.length === 0 && (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
          <Film className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
          <p className="text-sm font-semibold text-white">Sin resultados</p>
          <p className="mt-1 text-xs text-[#8A93A6]">
            {searchedQuery
              ? `No se encontraron títulos para «${searchedQuery}».`
              : 'Escribe un título para buscar en la enciclopedia ANN.'}
          </p>
        </div>
      )}

      {(loading || (!searchedQuery && loadingSeasonal)) && (
        <div className="flex flex-col items-center justify-center gap-2 rounded-2xl border border-white/[0.06] bg-[#1A2233]/60 py-12 text-xs text-[#A3AFC4]">
          <Loader2 className="h-5 w-5 animate-spin text-[#8B5CF6]" />
          <span>{loading ? 'Buscando en ANN...' : 'Cargando novedades de ANN...'}</span>
        </div>
      )}

      {!loading && !(loadingSeasonal && !searchedQuery) && (
        <div className="space-y-2.5">
          {displayedList.map((anime) => {
            const isAdded = addedIds.has(anime.id);
            const country = anime.country || 'JP';
            return (
              <div
                key={anime.id}
                className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3"
              >
                <button
                  type="button"
                  onClick={() => setSelectedAnime(anime)}
                  className="flex min-w-0 flex-1 items-center gap-3 text-left"
                >
                  {anime.coverUrl && !failedImages.has(anime.id) ? (
                    <img
                      src={anime.coverUrl}
                      alt={anime.title}
                      referrerPolicy="no-referrer"
                      onError={() =>
                        setFailedImages((prev) => new Set(prev).add(anime.id))
                      }
                      className="h-20 w-14 shrink-0 rounded-lg bg-[#0B0F1A] object-cover"
                    />
                  ) : (
                    <div className="flex h-20 w-14 shrink-0 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#8B5CF6]">
                      <Tv className="h-5 w-5 opacity-70" />
                    </div>
                  )}

                  <div className="min-w-0 flex-1">
                    <h3 className="line-clamp-2 text-sm font-bold text-white">{anime.title}</h3>
                    <div className="mt-1 flex flex-wrap items-center gap-1.5">
                      <span
                        className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${animeTypeBadgeClass(
                          anime.type,
                        )}`}
                      >
                        {normalizeAnimeType(anime.type)}
                      </span>
                      <p className="text-xs text-[#A78BFA]">
                        {getCountryFlag(country)} {country}
                      </p>
                    </div>
                    <div className="mt-1 flex flex-wrap items-center gap-x-2.5 text-[11px] text-[#8A93A6]">
                      {anime.rating != null && (
                        <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                          <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                          {anime.rating.toFixed(2)}
                        </span>
                      )}
                      {anime.vintage && <span className="truncate">{anime.vintage}</span>}
                    </div>
                  </div>
                </button>

                <button
                  type="button"
                  disabled={addingId === anime.id}
                  onClick={() => void handleToggleTrack(anime)}
                  className={`inline-flex shrink-0 items-center gap-1 rounded-xl px-3 py-2 text-xs font-bold transition disabled:opacity-60 ${
                    isAdded
                      ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                      : 'bg-[#8B5CF6] text-white hover:bg-[#7C3AED]'
                  }`}
                >
                  {addingId === anime.id ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : isAdded ? (
                    <>
                      <Check className="h-3.5 w-3.5" />
                      En lista
                    </>
                  ) : (
                    <>
                      <Plus className="h-3.5 w-3.5" />
                      Añadir
                    </>
                  )}
                </button>
              </div>
            );
          })}
        </div>
      )}

      {notice && (
        <div className="fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-sm rounded-xl border border-[#8B5CF6]/40 bg-[#1A2233] px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl">
          {notice}
        </div>
      )}

      {selectedAnime && (
        <AnimeDetailModal anime={selectedAnime} onClose={() => setSelectedAnime(null)} />
      )}
    </div>
  );
}
