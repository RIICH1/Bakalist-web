import type { MouseEvent } from 'react';
import { ChevronLeft, ChevronRight } from 'lucide-react';

interface ReaderProgressBarProps {
  visible: boolean;
  current: number;
  total: number;
  isRtl?: boolean;
  hasPrevChapter?: boolean;
  hasNextChapter?: boolean;
  onSeek: (page: number) => void;
  onPrevChapter?: () => void;
  onNextChapter?: () => void;
}

export function ReaderProgressBar({
  visible,
  current,
  total,
  isRtl = false,
  hasPrevChapter = false,
  hasNextChapter = false,
  onSeek,
  onPrevChapter,
  onNextChapter,
}: ReaderProgressBarProps) {
  if (total <= 0) return null;

  const progressPct = Math.min(100, Math.max(0, ((current + 1) / total) * 100));

  const handleTrackClick = (e: MouseEvent<HTMLDivElement>) => {
    const rect = e.currentTarget.getBoundingClientRect();
    const rawPct = Math.max(0, Math.min(1, (e.clientX - rect.left) / Math.max(1, rect.width)));
    const pct = isRtl ? 1 - rawPct : rawPct;
    onSeek(Math.round(pct * (total - 1)));
  };

  return (
    <>
      {/* Always-visible slim hairline indicator at bottom edge */}
      <div
        className={`fixed right-0 bottom-0 left-0 z-20 h-1 cursor-pointer bg-white/10 transition-opacity duration-200 ${
          visible ? 'opacity-0 pointer-events-none' : 'opacity-100'
        }`}
        onClick={handleTrackClick}
      >
        <div
          className={`h-full bg-[#8B5CF6] transition-all duration-150 ${
            isRtl ? 'ml-auto' : ''
          }`}
          style={{ width: `${progressPct}%` }}
        />
      </div>

      {/* Expanded interactive Mihon-style bar when toolbar is visible — never blocks swipes outside the pill */}
      <div
        className={`pointer-events-none fixed right-0 bottom-0 left-0 z-30 bg-gradient-to-t from-black/90 via-black/60 to-transparent px-4 pt-6 pb-4 transition-all duration-200 ${
          visible
            ? 'translate-y-0 opacity-100'
            : 'translate-y-full opacity-0'
        }`}
      >
        <div
          className={`mx-auto flex max-w-2xl items-center gap-3 rounded-2xl border border-white/10 bg-[#111827]/90 px-3 py-2.5 backdrop-blur-md ${
            visible ? 'pointer-events-auto' : 'pointer-events-none'
          }`}
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            disabled={!hasPrevChapter || !onPrevChapter}
            onClick={onPrevChapter}
            aria-label="Capítulo anterior"
            title="Capítulo anterior"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-30"
          >
            <ChevronLeft className="h-4 w-4" />
          </button>

          <span className="min-w-[2.2rem] text-center text-xs font-bold text-white tabular-nums">
            {current + 1}
          </span>

          <div
            role="slider"
            aria-label="Progreso de lectura"
            aria-valuemin={1}
            aria-valuemax={total}
            aria-valuenow={current + 1}
            tabIndex={0}
            onClick={handleTrackClick}
            className="relative flex h-6 flex-1 cursor-pointer items-center"
          >
            <div className="h-1.5 w-full overflow-hidden rounded-full bg-white/15">
              <div
                className={`h-full rounded-full bg-[#8B5CF6] transition-all duration-150 ${
                  isRtl ? 'ml-auto' : ''
                }`}
                style={{ width: `${progressPct}%` }}
              />
            </div>
            <div
              className="pointer-events-none absolute top-1/2 h-3.5 w-3.5 -translate-y-1/2 rounded-full bg-[#8B5CF6] shadow ring-2 ring-white transition-all duration-150"
              style={
                isRtl
                  ? { right: `calc(${progressPct}% - 7px)` }
                  : { left: `calc(${progressPct}% - 7px)` }
              }
            />
          </div>

          <span className="min-w-[2.2rem] text-center text-xs font-semibold text-[#8A93A6] tabular-nums">
            {total}
          </span>

          <button
            type="button"
            disabled={!hasNextChapter || !onNextChapter}
            onClick={onNextChapter}
            aria-label="Siguiente capítulo"
            title="Siguiente capítulo"
            className="flex h-8 w-8 shrink-0 items-center justify-center rounded-full bg-white/5 text-white transition hover:bg-white/15 disabled:opacity-30"
          >
            <ChevronRight className="h-4 w-4" />
          </button>
        </div>
      </div>
    </>
  );
}
