import React, { useEffect, useRef, useState } from 'react';
import { Film, Loader2, Search } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { recordFromPartial, resolveAnimeBatch } from '../services/anime-resolver';
import {
  getAnimeDetails,
  getCurrentSeasonLabel,
  getUpcomingAnime,
  searchAnime,
  type AnnAnime,
} from '../services/ann-api';
import { animeStore } from '../services/anime-store';
import { getCached, setCache } from '../services/data-cache';
import { getConfiguredRegion } from '../services/tmdb-api';
import { UnifiedAnimeCard } from './AnimeCard';
import { AnimeDetailModal } from './AnimeDetailModal';
import { AnimeModeHeader } from './AnimeModeHeader';

const SEASONAL_CACHE_KEY = 'discover-seasonal-v1';

export function AnimeDiscover() {
  const region = getConfiguredRegion();
  const resolvedCacheKey = `discover-resolved-v1:${region}`;

  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AnnAnime[]>([]);
  const [seasonal, setSeasonal] = useState<AnnAnime[]>(
    () => getCached<AnnAnime[]>(SEASONAL_CACHE_KEY) ?? [],
  );
  const [resolvedMap, setResolvedMap] = useState<Map<string, AnimeRecord>>(
    () => getCached<Map<string, AnimeRecord>>(resolvedCacheKey) ?? new Map(),
  );
  const [searchedQuery, setSearchedQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [loadingSeasonal, setLoadingSeasonal] = useState(
    () => !getCached<AnnAnime[]>(SEASONAL_CACHE_KEY),
  );
  const [error, setError] = useState<string | null>(null);
  const [selected, setSelected] = useState<{ anime: AnnAnime; rec: AnimeRecord } | null>(null);
  const [addedIds, setAddedIds] = useState<Set<string>>(
    () => new Set(animeStore.getAll().map((a) => a.id)),
  );
  const [notice, setNotice] = useState<string | null>(null);
  const [addingId, setAddingId] = useState<string | null>(null);
  const mountedRef = useRef(true);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    const syncStore = () => setAddedIds(new Set(animeStore.getAll().map((a) => a.id)));
    return animeStore.subscribe(syncStore);
  }, []);

  async function enrichWithCanonical(items: AnnAnime[]) {
    const missing = items.filter((item) => !resolvedMap.has(item.id));
    if (missing.length === 0) return;
    const enriched = await resolveAnimeBatch(
      missing.map((a) => ({
        annId: a.id,
        title: a.title,
        type: a.type,
        country: a.country || 'JP',
        cover: a.coverUrl ?? null,
        score: a.rating ?? null,
        startDate: a.vintage,
      })),
      region,
      4,
    );
    if (!mountedRef.current || enriched.size === 0) return;
    setResolvedMap((prev) => {
      const next = new Map(prev);
      enriched.forEach((rec, key) => next.set(key, rec));
      setCache(resolvedCacheKey, next);
      return next;
    });
  }

  useEffect(() => {
    const cachedSeasonal = getCached<AnnAnime[]>(SEASONAL_CACHE_KEY);
    if (cachedSeasonal && cachedSeasonal.length > 0) {
      setSeasonal(cachedSeasonal);
      setLoadingSeasonal(false);
      void enrichWithCanonical(cachedSeasonal);
      return;
    }

    let active = true;
    setLoadingSeasonal(true);
    getUpcomingAnime(false)
      .then((res) => {
        if (!active) return;
        const sliced = res.items.slice(0, 20);
        setCache(SEASONAL_CACHE_KEY, sliced);
        setSeasonal(sliced);
        setLoadingSeasonal(false);
        void enrichWithCanonical(sliced);
      })
      .catch(() => {
        if (active) setLoadingSeasonal(false);
      });
    return () => {
      active = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  function showNotice(msg: string) {
    setNotice(msg);
    setTimeout(() => setNotice((curr) => (curr === msg ? null : curr)), 2400);
  }

  async function handleSearch() {
    const clean = query.trim();
    if (!clean) return;
    const searchCacheKey = `discover-search-v1:${clean.toLowerCase()}`;
    setSearchedQuery(clean);
    setError(null);

    const cachedSearch = getCached<AnnAnime[]>(searchCacheKey);
    if (cachedSearch) {
      setResults(cachedSearch);
      setLoading(false);
      void enrichWithCanonical(cachedSearch);
      return;
    }

    setLoading(true);
    try {
      const data = await searchAnime(clean);
      setCache(searchCacheKey, data);
      setResults(data);
      setLoading(false);
      void enrichWithCanonical(data);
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

  async function handleToggleTrack(anime: AnnAnime, rec: AnimeRecord) {
    if (addedIds.has(anime.id)) {
      animeStore.remove(anime.id);
      showNotice(`${rec.title} quitado de Added`);
      return;
    }

    setAddingId(anime.id);
    try {
      let posterUrl = rec.cover ?? anime.coverUrl ?? null;
      let type: string = rec.type || anime.type;
      let country = rec.country || anime.country || 'JP';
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
        title: rec.title || anime.title,
        posterUrl,
        country,
        type,
      });
      setAddedIds((prev) => new Set(prev).add(anime.id));
      showNotice(`${rec.title || anime.title} añadido a Added`);
    } catch {
      animeStore.add({
        id: anime.id,
        title: rec.title || anime.title,
        posterUrl: rec.cover ?? anime.coverUrl ?? null,
        country: rec.country || anime.country || 'JP',
        type: rec.type || anime.type,
      });
      setAddedIds((prev) => new Set(prev).add(anime.id));
      showNotice(`${rec.title || anime.title} añadido a Added`);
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
            const rec =
              resolvedMap.get(anime.id) ??
              recordFromPartial({
                annId: anime.id,
                title: anime.title,
                type: anime.type,
                country: anime.country || 'JP',
                cover: anime.coverUrl ?? null,
                score: anime.rating ?? null,
                startDate: anime.vintage,
              });
            return (
              <UnifiedAnimeCard
                key={anime.id}
                rec={rec}
                region={region}
                added={addedIds.has(anime.id)}
                adding={addingId === anime.id}
                onAdd={() => void handleToggleTrack(anime, rec)}
                onOpenDetails={() => setSelected({ anime, rec })}
              />
            );
          })}
        </div>
      )}

      {notice && (
        <div className="fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-sm rounded-xl border border-[#8B5CF6]/40 bg-[#1A2233] px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl">
          {notice}
        </div>
      )}

      {selected && (
        <AnimeDetailModal
          anime={selected.anime}
          record={selected.rec}
          onClose={() => setSelected(null)}
        />
      )}
    </div>
  );
}
