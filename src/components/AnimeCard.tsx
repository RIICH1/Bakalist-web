import React, { useEffect, useState } from 'react';
import { CheckCircle2, Circle, Info, MoreVertical, Trash2, Tv } from 'lucide-react';
import { animeTypeBadgeClass, normalizeAnimeType } from '../services/ann-api';
import { getCountryFlag } from '../services/provider-logos';
import type { StreamProvider } from '../services/tmdb-api';
import { AnimeStreams } from './AnimeStreams';

export interface AnimeCardData {
  id: string;
  title: string;
  posterUrl: string | null;
  type?: string;
  remaining: number;
  country: string;
  region: string;
  hasTmdbKey: boolean;
  providers: StreamProvider[];
  currentEpisode: string;
  episodeDate: string;
  watched: boolean;
  onToggleWatched: () => void;
  onOpenDetails: () => void;
  onRemove?: () => void;
}

export function AnimeCard({ d }: { d: AnimeCardData }) {
  const [imgError, setImgError] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [d.posterUrl]);

  const typeLabel = normalizeAnimeType(d.type);

  return (
    <div className="relative rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3">
      <div className="flex gap-3">
        <button
          type="button"
          onClick={d.onOpenDetails}
          className="h-28 w-20 shrink-0 overflow-hidden rounded-xl bg-[#0B0F1A] text-[#8B5CF6]"
        >
          {d.posterUrl && !imgError ? (
            <img
              src={d.posterUrl}
              alt={d.title}
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-full w-full object-cover"
            />
          ) : (
            <div className="flex h-full w-full items-center justify-center">
              <Tv className="h-7 w-7 opacity-60" />
            </div>
          )}
        </button>

        <button
          type="button"
          onClick={d.onOpenDetails}
          className="flex min-w-0 flex-1 flex-col justify-between py-0.5 text-left"
        >
          <div>
            <div className="flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${animeTypeBadgeClass(
                  d.type,
                )}`}
              >
                {typeLabel}
              </span>
              <p className="text-[11px] font-medium text-[#8A93A6]">
                {d.remaining} remaining · {getCountryFlag(d.country)} {d.country || 'JP'}
              </p>
            </div>
            <h3 className="mt-1 line-clamp-2 text-sm font-bold leading-snug text-white">
              {d.title}
            </h3>
          </div>

          <div className="mt-2">
            <p className="truncate text-xs font-medium text-[#E2E8F0]">{d.currentEpisode}</p>
            <p className="mt-0.5 text-[11px] text-[#8A93A6]">{d.episodeDate}</p>
          </div>
        </button>

        <div className="flex shrink-0 flex-col items-center justify-between">
          <button
            type="button"
            onClick={d.onToggleWatched}
            aria-label={d.watched ? 'Marcar como no visto' : 'Marcar como visto'}
            className={`flex h-9 w-9 items-center justify-center rounded-full transition ${
              d.watched
                ? 'bg-[#8B5CF6]/20 text-[#A78BFA]'
                : 'text-[#64748B] hover:bg-white/5 hover:text-white'
            }`}
          >
            {d.watched ? (
              <CheckCircle2 className="h-6 w-6" />
            ) : (
              <Circle className="h-6 w-6" />
            )}
          </button>

          <div className="relative">
            <button
              type="button"
              onClick={() => setMenuOpen((v) => !v)}
              aria-label="Opciones"
              className="flex h-8 w-8 items-center justify-center rounded-lg text-[#8A93A6] hover:bg-white/5 hover:text-white"
            >
              <MoreVertical className="h-4 w-4" />
            </button>

            {menuOpen && (
              <>
                <div
                  className="fixed inset-0 z-10"
                  onClick={() => setMenuOpen(false)}
                />
                <div className="absolute right-0 bottom-9 z-20 min-w-[155px] overflow-hidden rounded-xl border border-white/10 bg-[#0B0F1A] shadow-xl">
                  <button
                    type="button"
                    onClick={() => {
                      setMenuOpen(false);
                      d.onOpenDetails();
                    }}
                    className="flex w-full items-center gap-2 px-3 py-2.5 text-left text-xs font-medium text-white hover:bg-white/5"
                  >
                    <Info className="h-3.5 w-3.5 text-[#A78BFA]" />
                    Ver detalles
                  </button>
                  {d.onRemove && (
                    <button
                      type="button"
                      onClick={() => {
                        setMenuOpen(false);
                        d.onRemove?.();
                      }}
                      className="flex w-full items-center gap-2 border-t border-white/[0.06] px-3 py-2.5 text-left text-xs font-medium text-[#FCA5A5] hover:bg-[#EF4444]/10"
                    >
                      <Trash2 className="h-3.5 w-3.5" />
                      Quitar de Added
                    </button>
                  )}
                </div>
              </>
            )}
          </div>
        </div>
      </div>

      {d.hasTmdbKey && (
        <AnimeStreams
          providers={d.providers}
          region={d.region}
          hasTmdbKey={d.hasTmdbKey}
        />
      )}
    </div>
  );
}
