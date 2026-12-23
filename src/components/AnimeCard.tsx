import { useEffect, useState } from 'react';
import {
  CalendarDays,
  Check,
  CheckCircle2,
  Circle,
  Globe,
  Info,
  Loader2,
  MoreVertical,
  Plus,
  Star,
  Trash2,
  Tv,
} from 'lucide-react';
import type { AnimeRecord } from '../types/anime';
import type { NextEpisodeInfo } from '../hooks/useNextEpisodeDate';
import { formatTypeBadgeClass, formatTypeLabel } from '../services/anime-resolver';
import { animeTypeBadgeClass, normalizeAnimeType } from '../services/ann-api';
import { getCountryFlag } from '../services/provider-logos';
import { getConfiguredRegion, type StreamProvider } from '../services/tmdb-api';
import { AnimeStreams } from './AnimeStreams';

export interface UnifiedAnimeCardProps {
  rec: AnimeRecord;
  date?: string;
  epDate?: string;
  nextEpisode?: NextEpisodeInfo;
  kind?: 'premiere' | 'episode' | 'finale';
  epLabel?: string;
  epTitle?: string;
  time?: string;
  originBadge?: 'anilist' | 'mal' | 'both';
  progressText?: string;
  onIncrement?: () => void;
  incrementing?: boolean;
  incrementDisabled?: boolean;
  onAdd?: () => void;
  added?: boolean;
  adding?: boolean;
  onOpenDetails?: () => void;
  region?: string;
}

function eventBadgeClass(kind: 'premiere' | 'episode' | 'finale'): string {
  if (kind === 'premiere') return 'bg-[#00D68F]/20 text-[#34D399]';
  if (kind === 'finale') return 'bg-[#EF4444]/20 text-[#FCA5A5]';
  return 'bg-[#2D5BFF]/20 text-[#6EA8FF]';
}

function formatDisplayDate(raw?: string): string {
  if (!raw) return '';
  const match = /^(\d{4})-(\d{2})-(\d{2})$/.exec(raw.trim());
  if (!match) return raw;
  const parsed = new Date(Number(match[1]), Number(match[2]) - 1, Number(match[3]));
  if (Number.isNaN(parsed.getTime())) return raw;
  return parsed.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'short',
    year: 'numeric',
  });
}

function originBadgeMeta(origin: 'anilist' | 'mal' | 'both'): { label: string; cls: string } {
  if (origin === 'both') return { label: 'Ambos', cls: 'bg-[#00D68F]/20 text-[#34D399]' };
  if (origin === 'mal') return { label: 'MAL', cls: 'bg-[#2E51A2]/40 text-[#93C5FD]' };
  return { label: 'AniList', cls: 'bg-[#02A9FF]/20 text-[#7DD3FC]' };
}

export function UnifiedAnimeCard({
  rec,
  date,
  epDate,
  nextEpisode,
  kind,
  epLabel,
  epTitle,
  time,
  originBadge,
  progressText,
  onIncrement,
  incrementing = false,
  incrementDisabled = false,
  onAdd,
  added = false,
  adding = false,
  onOpenDetails,
  region,
}: UnifiedAnimeCardProps) {
  const effectiveRegion = (region || getConfiguredRegion() || 'AR').toUpperCase();
  const [imgError, setImgError] = useState(false);

  useEffect(() => {
    setImgError(false);
  }, [rec.cover]);

  const typeLabel = formatTypeLabel(rec.type);
  const country = (rec.country || 'JP').toUpperCase();
  const displayDate = formatDisplayDate(epDate || date || rec.startDate);
  const providers = rec.providers ?? [];
  const originMeta = originBadge ? originBadgeMeta(originBadge) : null;

  return (
    <div className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3 transition hover:border-[#8B5CF6]/40">
      <div className="flex items-center gap-3">
        <div
          role={onOpenDetails ? 'button' : undefined}
          tabIndex={onOpenDetails ? 0 : undefined}
          onClick={onOpenDetails}
          onKeyDown={(e) => {
            if (onOpenDetails && (e.key === 'Enter' || e.key === ' ')) {
              e.preventDefault();
              onOpenDetails();
            }
          }}
          className={`flex min-w-0 flex-1 items-center gap-3 text-left ${
            onOpenDetails ? 'cursor-pointer' : ''
          }`}
        >
          {rec.cover && !imgError ? (
            <img
              src={rec.cover}
              alt={rec.title}
              loading="lazy"
              decoding="async"
              referrerPolicy="no-referrer"
              onError={() => setImgError(true)}
              className="h-24 w-16 shrink-0 rounded-lg bg-[#0B0F1A] object-cover"
            />
          ) : (
            <div className="flex h-24 w-16 shrink-0 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#8B5CF6]">
              <Tv className="h-6 w-6 opacity-60" />
            </div>
          )}

          <div className="min-w-0 flex-1">
            <div className="mb-1 flex flex-wrap items-center gap-1.5">
              <span
                className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${formatTypeBadgeClass(
                  rec.type,
                )}`}
              >
                {typeLabel}
              </span>
              {epLabel && (
                <span
                  className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${
                    kind ? eventBadgeClass(kind) : 'bg-[#2D5BFF]/20 text-[#6EA8FF]'
                  }`}
                >
                  {epLabel}
                </span>
              )}
              {originMeta && (
                <span
                  className={`inline-block rounded px-1.5 py-0.5 text-[10px] font-bold leading-none ${originMeta.cls}`}
                >
                  {originMeta.label}
                </span>
              )}
              <span className="text-[11px] font-medium text-[#8A93A6]">
                {getCountryFlag(country)} {country}
              </span>
            </div>

            <h3 className="line-clamp-2 text-sm font-bold leading-snug text-white">{rec.title}</h3>

            {epTitle && (
              <p className="mt-0.5 truncate text-xs text-[#A78BFA]">{epTitle}</p>
            )}

            {progressText && (
              <p className="mt-0.5 text-xs font-semibold text-[#C4B5FD]">{progressText}</p>
            )}

            <div className="mt-1 flex flex-wrap items-center gap-x-2.5 gap-y-0.5 text-[11px] text-[#A3AFC4]">
              {nextEpisode ? (
                nextEpisode.isFinal ? (
                  <span className="inline-flex items-center gap-1 font-medium text-[#8A93A6]">
                    ✓ Final · sin próximos
                  </span>
                ) : nextEpisode.date ? (
                  <span className="inline-flex flex-wrap items-center gap-1 text-[#CBD5E1]">
                    <CalendarDays className="h-3 w-3 shrink-0 text-[#8A93A6]" />
                    <span>
                      Próximo: Ep {nextEpisode.nextEp} ·{' '}
                      {nextEpisode.isFuture && nextEpisode.daysUntil === 0
                        ? 'hoy'
                        : formatDisplayDate(nextEpisode.date)}
                    </span>
                    {nextEpisode.time && (
                      <span className="text-[#8A93A6]">· {nextEpisode.time}</span>
                    )}
                    {nextEpisode.isFuture &&
                      nextEpisode.daysUntil !== undefined &&
                      nextEpisode.daysUntil > 0 && (
                        <span className="font-semibold text-[#A78BFA]">
                          · {nextEpisode.daysUntil === 1
                            ? 'mañana'
                            : `en ${nextEpisode.daysUntil} días`}
                        </span>
                      )}
                  </span>
                ) : null
              ) : (
                <>
                  {displayDate && (
                    <span className="inline-flex items-center gap-1">
                      <CalendarDays className="h-3 w-3 shrink-0 text-[#8A93A6]" />
                      {displayDate}
                    </span>
                  )}
                  {time && <span className="text-[#8A93A6]">{time}</span>}
                </>
              )}
              {rec.score > 0 && (
                <span className="inline-flex items-center gap-1 font-semibold text-amber-300">
                  <Star className="h-3 w-3 fill-amber-400 text-amber-400" />
                  {rec.score.toFixed(1)}
                </span>
              )}
            </div>

            {providers.length > 0 && (
              <div className="mt-2 flex flex-wrap items-center gap-1.5">
                <span className="text-[10px] font-medium text-[#8A93A6]">
                  {getCountryFlag(effectiveRegion)} {effectiveRegion}
                </span>
                {providers.slice(0, 5).map((p) => (
                  <span
                    key={p.providerId}
                    title={p.name}
                    className="inline-flex items-center gap-1 rounded bg-[#0B0F1A] px-1.5 py-0.5 text-[10px] font-medium text-[#CBD5E1]"
                  >
                    {p.logoUrl && (
                      <img
                        src={p.logoUrl}
                        alt={p.name}
                        loading="lazy"
                        decoding="async"
                        className="h-4 w-4 rounded object-contain bg-[#1A2233]"
                      />
                    )}
                    <span className="max-w-[76px] truncate">{p.name}</span>
                  </span>
                ))}
                {rec.latinDub === 'likely' && (
                  <span className="inline-flex items-center gap-0.5 text-[10px] font-medium text-[#6EA8FF]">
                    <Globe className="h-3 w-3" />
                    Doblaje latino probable
                  </span>
                )}
              </div>
            )}
          </div>
        </div>

        <div className="flex shrink-0 flex-col items-end gap-1.5">
          {onIncrement && (
            <button
              type="button"
              disabled={incrementDisabled || incrementing}
              onClick={(e) => {
                e.stopPropagation();
                onIncrement();
              }}
              aria-label={incrementDisabled ? 'Serie completada' : 'Sumar 1 episodio'}
              className={`inline-flex h-9 items-center gap-1 rounded-xl px-3 text-xs font-bold transition ${
                incrementDisabled
                  ? 'bg-[#1A2233] text-[#8A93A6] opacity-75'
                  : 'bg-[#8B5CF6] text-white hover:bg-[#7C3AED] disabled:opacity-40'
              }`}
            >
              {incrementing ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : incrementDisabled ? (
                '✓ Final'
              ) : (
                <>
                  <Plus className="h-3.5 w-3.5" />1
                </>
              )}
            </button>
          )}

          {onAdd && (
            <button
              type="button"
              disabled={adding}
              onClick={(e) => {
                e.stopPropagation();
                onAdd();
              }}
              aria-label={added ? 'Ya en Added' : 'Añadir a Added'}
              className={`inline-flex h-9 items-center gap-1 rounded-xl px-2.5 text-xs font-bold transition disabled:opacity-60 ${
                added
                  ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                  : 'bg-[#8B5CF6] text-white hover:bg-[#7C3AED]'
              }`}
            >
              {adding ? (
                <Loader2 className="h-3.5 w-3.5 animate-spin" />
              ) : added ? (
                <Check className="h-4 w-4" />
              ) : (
                <Plus className="h-4 w-4" />
              )}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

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
  episodeList?: Array<{ number: number; title: string; airDate: string }>;
  watched: boolean;
  onToggleWatched: () => void;
  onOpenDetails: () => void;
  onRemove?: () => void;
}

export function AnimeCard({ d }: { d: AnimeCardData }) {
  const [imgError, setImgError] = useState(false);
  const [menuOpen, setMenuOpen] = useState(false);
  const [showAllEps, setShowAllEps] = useState(false);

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
              loading="lazy"
              decoding="async"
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

      {d.episodeList && d.episodeList.length > 0 ? (
        <div className="mt-2.5 border-t border-white/[0.06] pt-2">
          <div className="space-y-1">
            {(showAllEps ? d.episodeList : d.episodeList.slice(0, 3)).map((ep) => (
              <div
                key={ep.number}
                className="flex items-center justify-between gap-2 text-[11px] text-[#A3AFC4]"
              >
                <span className="truncate">
                  Ep {ep.number}: {ep.title}
                </span>
                <span className="shrink-0 text-[#64748B]">{ep.airDate || '—'}</span>
              </div>
            ))}
          </div>
          {d.episodeList.length > 3 && (
            <button
              type="button"
              onClick={() => setShowAllEps((v) => !v)}
              className="mt-1.5 text-[11px] font-semibold text-[#A78BFA] hover:underline"
            >
              {showAllEps
                ? 'Ocultar episodios'
                : `Ver los ${d.episodeList.length} episodios`}
            </button>
          )}
        </div>
      ) : null}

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
