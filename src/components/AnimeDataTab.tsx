import React, { useState } from 'react';
import { BookOpen, Film, Loader2, Search, Settings, Star, Tv } from 'lucide-react';
import { searchAnime, type AnnAnime } from '../services/ann-api';
import { AnimeDetailModal } from './AnimeDetailModal';

export function AnimeDataTab({
  onSwitchToManga,
  onOpenSettings,
}: {
  onSwitchToManga: () => void;
  onOpenSettings?: () => void;
}) {
  const [query, setQuery] = useState('');
  const [results, setResults] = useState<AnnAnime[]>([]);
  const [searchedQuery, setSearchedQuery] = useState('');
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [selectedAnime, setSelectedAnime] = useState<AnnAnime | null>(null);

  async function handleSearch() {
    const clean = query.trim();
    if (!clean) return;
    setLoading(true);
    setError(null);
    setSearchedQuery(clean);
    try {
      const data = await searchAnime(clean);
      setResults(data);
    } catch (err) {
      setResults([]);
      setError(
        err instanceof Error
          ? err.message
          : 'No se pudo buscar en Anime News Network. Intenta de nuevo.',
      );
    } finally {
      setLoading(false);
    }
  }

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <div className="mb-4 flex items-center justify-between gap-3">
        <div className="min-w-0">
          <h1 className="text-xl font-bold text-white sm:text-2xl">Buscar Anime</h1>
          <p className="text-xs text-[#8A93A6]">Enciclopedia de Anime News Network</p>
        </div>
        <div className="flex shrink-0 items-center gap-2">
          {onOpenSettings && (
            <button
              type="button"
              onClick={onOpenSettings}
              aria-label="Settings"
              className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#CBD5E1] transition hover:bg-[#243047]"
            >
              <Settings className="h-4 w-4" />
            </button>
          )}
          <button
            type="button"
            onClick={onSwitchToManga}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-[#1A2233] px-3 py-2 text-xs font-semibold text-[#6EA8FF] transition hover:bg-[#243047]"
          >
            <BookOpen className="h-3.5 w-3.5" />
            Manga
          </button>
        </div>
      </div>

      <form
        className="mb-5 flex gap-2"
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
            onChange={(e) => setQuery(e.target.value)}
            className="w-full rounded-xl border border-white/10 bg-[#1A2233] py-3 pr-4 pl-10 text-sm text-white placeholder-[#8A93A6] focus:border-[#8B5CF6] focus:outline-none"
            placeholder="Nombre del anime..."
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

      {!loading && !searchedQuery && results.length === 0 && (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
          <Film className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
          <p className="text-sm font-semibold text-white">Explora el catálogo de anime</p>
          <p className="mt-1 text-xs text-[#8A93A6]">
            Escribe un título como «Cowboy Bebop», «Frieren» o «One Piece» para consultar ANN.
          </p>
        </div>
      )}

      {!loading && searchedQuery && !error && results.length === 0 && (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-10 text-center text-xs text-[#8A93A6]">
          No se encontraron resultados para «{searchedQuery}».
        </div>
      )}

      <div className="space-y-3">
        {results.map((anime) => (
          <button
            key={anime.id}
            type="button"
            onClick={() => setSelectedAnime(anime)}
            className="flex w-full items-start gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3.5 text-left transition hover:border-[#8B5CF6]/50"
          >
            {anime.coverUrl ? (
              <img
                src={anime.coverUrl}
                alt={anime.title}
                referrerPolicy="no-referrer"
                className="h-24 w-16 shrink-0 rounded-lg bg-[#0B0F1A] object-cover"
              />
            ) : (
              <div className="flex h-24 w-16 shrink-0 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#8B5CF6]">
                <Tv className="h-6 w-6 opacity-70" />
              </div>
            )}

            <div className="min-w-0 flex-1">
              <h3 className="line-clamp-2 text-sm font-bold text-white">{anime.title}</h3>
              <p className="mt-1 text-xs text-[#A78BFA]">
                {anime.type}
                {anime.precision ? ` · ${anime.precision}` : ''}
              </p>
              <div className="mt-1.5 flex flex-wrap items-center gap-x-3 gap-y-1 text-[11px] text-[#8A93A6]">
                {anime.rating != null && (
                  <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                    <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                    {anime.rating.toFixed(2)}
                  </span>
                )}
                {anime.episodes != null && <span>{anime.episodes} ep.</span>}
                {anime.vintage && <span className="truncate">{anime.vintage}</span>}
              </div>
              {anime.synopsis && (
                <p className="mt-1.5 line-clamp-2 text-[11px] leading-relaxed text-[#A3AFC4]">
                  {anime.synopsis}
                </p>
              )}
            </div>
          </button>
        ))}
      </div>

      {selectedAnime && (
        <AnimeDetailModal anime={selectedAnime} onClose={() => setSelectedAnime(null)} />
      )}
    </div>
  );
}
