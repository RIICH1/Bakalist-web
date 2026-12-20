import React, { useEffect, useState } from 'react';
import { Calendar, ExternalLink, Film, Loader2, Star, Tv, X } from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import { formatTypeLabel } from '../services/anime-resolver';
import { getAnimeDetails, type AnnAnime, type AnnAnimeDetails } from '../services/ann-api';
import {
  getConfiguredRegion,
  getStreamsInRegion,
  getTmdbKey,
  searchTmdbTvId,
  type StreamProvider,
} from '../services/tmdb-api';
import { AnimeStreams } from './AnimeStreams';

export function AnimeDetailModal({
  anime,
  record,
  onClose,
  skipAnnFetch = false,
  externalUrl,
}: {
  anime: AnnAnime;
  record?: AnimeRecord;
  onClose: () => void;
  skipAnnFetch?: boolean;
  externalUrl?: string;
}) {
  const [details, setDetails] = useState<AnnAnimeDetails | null>(null);
  const [loading, setLoading] = useState(!skipAnnFetch);
  const [error, setError] = useState<string | null>(null);
  const [streams, setStreams] = useState<StreamProvider[]>([]);
  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());

  useEffect(() => {
    if (skipAnnFetch) {
      setDetails(null);
      setLoading(false);
      setError(null);
      return;
    }
    let active = true;
    setLoading(true);
    setError(null);
    getAnimeDetails(anime.id)
      .then((res) => {
        if (!active) return;
        if (res) {
          setDetails(res);
        } else {
          setError('No se encontraron detalles adicionales para este anime.');
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Error al cargar detalles desde ANN.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, [anime.id, skipAnnFetch]);

  useEffect(() => {
    if (!hasTmdbKey) {
      setStreams([]);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const lookupTitle = details?.title || anime.title;
    searchTmdbTvId(lookupTitle, controller.signal)
      .then((tmdbId) => {
        if (!active || !tmdbId) return [];
        return getStreamsInRegion(tmdbId, region, controller.signal);
      })
      .then((providers) => {
        if (active) setStreams(providers);
      })
      .catch(() => {
        if (active) setStreams([]);
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [anime.title, details?.title, hasTmdbKey, region]);

  const title = record?.title || details?.title || anime.title;
  const rawType = record?.type || details?.type || anime.type;
  const typeLabel = formatTypeLabel(rawType);
  const rawPrecision = (details?.precision || anime.precision || '').trim();
  const showPrecision =
    rawPrecision &&
    rawPrecision.toLowerCase() !== rawType.toLowerCase() &&
    rawPrecision.toLowerCase() !== typeLabel.toLowerCase() &&
    !(rawPrecision.toLowerCase() === 'oav' && typeLabel === 'OVA');
  const coverUrl = record?.cover ?? details?.coverUrl ?? anime.coverUrl ?? null;
  const rating = (record?.score && record.score > 0 ? record.score : null) ?? details?.rating ?? anime.rating ?? null;
  const episodes = record?.episodes ?? details?.episodes ?? anime.episodes ?? null;
  const releaseDate = record?.startDate || details?.releaseDate || anime.vintage;
  const genres = record?.genres?.length
    ? record.genres
    : details?.genres?.length
      ? details.genres
      : (anime.genres ?? []);
  const synopsis = record?.synopsis || details?.synopsis || anime.synopsis;
  const effectiveStreams = streams.length > 0 ? streams : (record?.providers ?? []);
  const detailUrl =
    externalUrl ||
    record?.externalUrl ||
    (!skipAnnFetch && anime.id
      ? `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${encodeURIComponent(anime.id)}`
      : null);
  const detailLinkLabel = detailUrl?.includes('myanimelist.net')
    ? 'Ver en MAL'
    : detailUrl?.includes('anilist.co')
      ? 'Ver en AniList'
      : 'Ver en ANN';

  return (
    <div
      className="fixed inset-0 z-50 flex items-end justify-center bg-black/75 p-0 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
    >
      <div
        className="flex max-h-[88vh] w-full max-w-lg flex-col overflow-hidden rounded-t-2xl border border-white/10 bg-[#121826] shadow-2xl sm:rounded-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-4 py-3.5">
          <div className="min-w-0 flex-1">
            <h2 className="text-base font-bold leading-snug text-white">{title}</h2>
            <p className="mt-0.5 text-xs text-[#A78BFA]">
              {typeLabel}
              {showPrecision ? ` · ${rawPrecision}` : ''}
            </p>
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-lg bg-[#1A2233] text-[#8A93A6] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="space-y-4 overflow-y-auto p-4">
          <div className="flex gap-3.5">
            {coverUrl ? (
              <img
                src={coverUrl}
                alt={title}
                loading="lazy"
                decoding="async"
                referrerPolicy="no-referrer"
                className="h-36 w-24 shrink-0 rounded-xl border border-white/10 bg-[#0B0F1A] object-cover"
              />
            ) : (
              <div className="flex h-36 w-24 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#8B5CF6]">
                <Film className="h-8 w-8 opacity-70" />
              </div>
            )}

            <div className="flex min-w-0 flex-1 flex-col justify-center gap-2 text-xs">
              {rating != null && (
                <div className="inline-flex items-center gap-1.5 text-amber-300">
                  <Star className="h-3.5 w-3.5 fill-amber-400 text-amber-400" />
                  <span className="font-bold tabular-nums">{rating.toFixed(2)}</span>
                  {details?.votes ? (
                    <span className="text-[#8A93A6]">({details.votes} votos)</span>
                  ) : null}
                </div>
              )}
              {episodes != null && (
                <div className="inline-flex items-center gap-1.5 text-[#CBD5E1]">
                  <Tv className="h-3.5 w-3.5 text-[#A78BFA]" />
                  <span>{episodes} episodios</span>
                </div>
              )}
              {releaseDate && (
                <div className="inline-flex items-start gap-1.5 text-[#CBD5E1]">
                  <Calendar className="mt-0.5 h-3.5 w-3.5 shrink-0 text-[#A78BFA]" />
                  <span>{releaseDate}</span>
                </div>
              )}
              {detailUrl && (
                <a
                  href={detailUrl}
                  target="_blank"
                  rel="noopener noreferrer"
                  className="mt-1 inline-flex w-fit items-center gap-1.5 rounded-lg bg-[#8B5CF6]/20 px-2.5 py-1.5 text-[11px] font-semibold text-[#C4B5FD] hover:bg-[#8B5CF6]/30"
                >
                  {detailLinkLabel}
                  <ExternalLink className="h-3 w-3" />
                </a>
              )}
            </div>
          </div>

          {loading && !details && (
            <div className="flex items-center gap-2 rounded-xl bg-[#1A2233] px-3 py-2.5 text-xs text-[#A3AFC4]">
              <Loader2 className="h-4 w-4 animate-spin text-[#8B5CF6]" />
              Consultando detalles en Anime News Network...
            </div>
          )}

          {error && (
            <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
              {error}
            </div>
          )}

          {genres.length > 0 && (
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8A93A6]">
                Géneros
              </p>
              <div className="flex flex-wrap gap-1.5">
                {genres.map((g) => (
                  <span
                    key={g}
                    className="rounded-md bg-[#1A2233] px-2 py-1 text-[11px] font-medium text-[#CBD5E1]"
                  >
                    {g}
                  </span>
                ))}
              </div>
            </div>
          )}

          {hasTmdbKey && effectiveStreams.length > 0 && (
            <AnimeStreams
              providers={effectiveStreams}
              region={region}
              hasTmdbKey={hasTmdbKey}
            />
          )}

          {synopsis && (
            <div>
              <p className="mb-1.5 text-[11px] font-semibold uppercase tracking-wide text-[#8A93A6]">
                Sinopsis
              </p>
              <p className="text-xs leading-relaxed text-[#CBD5E1]">{synopsis}</p>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
