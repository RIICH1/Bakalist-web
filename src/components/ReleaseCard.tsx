import React from 'react';
import { AlertTriangle, Bookmark, Star } from 'lucide-react';
import { getOriginFlag } from '../origin';
import { extractCoverUrl } from '../services/bakaupdates-covers';
import { isSeriesUnregistered, stripAddTag } from '../services/releases';
import type { ReleaseItem, ViewMode } from '../types';
import { OriginFlag, ReleaseCover } from './Common';

export interface ReleaseCardProps {
  release: ReleaseItem;
  viewMode: ViewMode;
  timeLabel?: string;
  isFavorite?: boolean;
  inList?: boolean;
  onTap: (release: ReleaseItem, skipDetails: boolean) => void;
  onQuickAdd?: (seriesId: number) => void;
}

export function ReleaseCard({
  release,
  viewMode,
  timeLabel = '',
  isFavorite = false,
  inList = false,
  onTap,
  onQuickAdd,
}: ReleaseCardProps) {
  const isUnregistered = isSeriesUnregistered(release);
  const displayTitle = stripAddTag(release.seriesTitle) || release.seriesTitle || release.title;
  const resolvedCoverUrl = release.coverUrl ?? extractCoverUrl(release);

  const handleTap = () => {
    onTap(release, isUnregistered);
  };

  if (viewMode === 'GRID') {
    return (
      <button
        type="button"
        onClick={handleTap}
        className={`flex flex-col items-center rounded-xl p-1.5 text-left transition hover:opacity-90 ${
          isUnregistered
            ? 'border-2 border-[#EF4444] bg-[#EF4444]/[0.06]'
            : 'border border-transparent'
        }`}
      >
        <ReleaseCover
          url={resolvedCoverUrl}
          title={displayTitle}
          seriesId={release.seriesId}
          className="aspect-[3/4] w-full"
        />
        <span className="mt-1.5 line-clamp-1 w-full text-center text-xs font-medium text-white">
          {displayTitle}
        </span>
        {isUnregistered ? (
          <span className="mt-1 inline-flex items-center gap-1 rounded-md border border-[#EF4444]/60 bg-[#EF4444]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#FCA5A5] whitespace-nowrap">
            <AlertTriangle className="h-2.5 w-2.5 shrink-0" />
            Sin información
          </span>
        ) : null}
        <span className="mt-0.5 text-[11px] text-[#6EA8FF] tabular-nums">
          Cap. {release.chapter ?? '-'}
        </span>
      </button>
    );
  }

  const borderClass = isUnregistered
    ? 'border-2 border-[#EF4444] hover:border-[#F87171]'
    : isFavorite
      ? 'border border-[#2D5BFF] hover:border-[#2D5BFF]/80'
      : 'border border-white/[0.06] hover:border-[#2D5BFF]/60';

  return (
    <div
      role="button"
      tabIndex={0}
      onClick={handleTap}
      onKeyDown={(e) => {
        if (e.key === 'Enter' || e.key === ' ') {
          e.preventDefault();
          handleTap();
        }
      }}
      className={`flex min-h-[44px] cursor-pointer items-center gap-3 rounded-xl bg-[#1A2233] p-2.5 transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#2D5BFF] ${borderClass}`}
    >
      <ReleaseCover
        url={resolvedCoverUrl}
        title={displayTitle}
        seriesId={release.seriesId}
        className="h-20 w-14"
      />
      <div className="min-w-0 flex-1">
        <div className="flex items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-1.5">
            <OriginFlag origin={getOriginFlag(release)} series={release} />
            <h3 className="truncate text-[15px] font-bold text-white">{displayTitle}</h3>
          </div>
          <span className="shrink-0 text-xs font-semibold text-[#6EA8FF] tabular-nums">
            {timeLabel ? `${timeLabel} · ` : ''}Cap. {release.chapter ?? '-'}
          </span>
        </div>

        {isUnregistered && (
          <div className="mt-1">
            <span className="inline-flex items-center gap-1 rounded-md border border-[#EF4444]/60 bg-[#EF4444]/15 px-2 py-0.5 text-[11px] font-semibold text-[#FCA5A5] whitespace-nowrap">
              <AlertTriangle className="h-3 w-3 shrink-0 text-[#EF4444]" />
              Sin información
            </span>
          </div>
        )}

        <div className="mt-1 flex flex-wrap items-center gap-1.5 text-xs text-[#8A93A6]">
          <span>{release.groupName ?? 'Sin grupo'}</span>
          <span>·</span>
          <span>{release.type}</span>
          {release.rating != null && (
            <>
              <span>·</span>
              <span className="inline-flex items-center gap-0.5 text-[#FFB800] tabular-nums">
                <Star className="h-3 w-3 fill-[#FFB800]" />
                {release.rating.toFixed(1)}
              </span>
            </>
          )}
        </div>

        <div className="mt-1.5 flex items-center justify-between gap-2">
          <span className="truncate text-[11px] text-[#5F6B80]">
            {isUnregistered
              ? 'No registrada en MangaUpdates · Toca para buscar en Fuentes'
              : `${release.publisher ?? 'Baka-Updates'}${Array.isArray(release.genres) && release.genres.length > 0 ? ` · ${release.genres.slice(0, 3).join(', ')}` : ''}`}
          </span>
          {!isUnregistered && onQuickAdd && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation();
                onQuickAdd(release.seriesId);
              }}
              aria-label="Guardar en Mi Lista"
              className={`inline-flex min-h-[36px] min-w-[36px] items-center justify-center rounded-lg p-1.5 transition ${
                inList ? 'bg-[#2D5BFF]/20 text-[#6EA8FF]' : 'bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
              }`}
            >
              <Bookmark className={`h-3.5 w-3.5 ${inList ? 'fill-[#6EA8FF]' : ''}`} />
            </button>
          )}
        </div>
      </div>
    </div>
  );
}
