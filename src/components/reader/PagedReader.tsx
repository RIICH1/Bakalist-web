import { useEffect, useRef, type TouchEvent } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { ReaderInvertTouchZones, ReaderTouchZones } from '../../services/reader-settings';
import { ProxyImage } from '../ProxyImage';
import { TouchZones } from './TouchZones';
import { useZoom } from './useZoom';

interface PagedReaderProps {
  pages: string[];
  direction: 'ltr' | 'rtl';
  currentPage: number;
  touchZones: ReaderTouchZones;
  invertTouchZones: ReaderInvertTouchZones;
  sidePaddingPct: number;
  cropBorders: boolean;
  doubleTapToZoom: boolean;
  disableZoom: boolean;
  sourceName: string;
  failedPages: Record<number, boolean>;
  pageRetries: Record<number, number>;
  getPageSrc: (rawSrc: string, idx: number) => string;
  getPageReferer: (rawSrc: string) => string | undefined;
  onPageError: (rawSrc: string, idx: number) => void;
  onRetryPage: (idx: number) => void;
  onPageChange: (page: number) => void;
  onNextChapter?: () => void;
  onPrevChapter?: () => void;
  hasNextChapter?: boolean;
  hasPrevChapter?: boolean;
  onToggleToolbar: () => void;
}

const MIN_SWIPE_DISTANCE = 50;

export function PagedReader({
  pages,
  direction,
  currentPage,
  touchZones,
  invertTouchZones,
  sidePaddingPct,
  cropBorders,
  doubleTapToZoom,
  disableZoom,
  sourceName,
  failedPages,
  pageRetries,
  getPageSrc,
  getPageReferer,
  onPageError,
  onRetryPage,
  onPageChange,
  onNextChapter,
  onPrevChapter,
  hasNextChapter = false,
  hasPrevChapter = false,
  onToggleToolbar,
}: PagedReaderProps) {
  const touchStartXRef = useRef<number | null>(null);
  const touchEndXRef = useRef<number | null>(null);
  const pinchActiveRef = useRef(false);

  const zoom = useZoom({
    doubleTapEnabled: doubleTapToZoom,
    disabled: disableZoom,
  });

  useEffect(() => {
    zoom.resetZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [currentPage]);

  // Preload adjacent pages for smooth Mihon-style paging
  useEffect(() => {
    const preload = (idx: number) => {
      if (idx < 0 || idx >= pages.length) return;
      const src = getPageSrc(pages[idx], idx);
      if (!src) return;
      const img = new Image();
      img.referrerPolicy = 'no-referrer';
      img.src = src;
    };
    preload(currentPage + 1);
    preload(currentPage - 1);
  }, [currentPage, getPageSrc, pages]);

  const handleTouchStart = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2) {
      pinchActiveRef.current = true;
      zoom.handlePinchStart(e);
      return;
    }
    pinchActiveRef.current = false;
    touchEndXRef.current = null;
    touchStartXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchMove = (e: TouchEvent<HTMLDivElement>) => {
    if (e.touches.length >= 2) {
      pinchActiveRef.current = true;
      zoom.handlePinchMove(e);
      return;
    }
    touchEndXRef.current = e.touches[0]?.clientX ?? null;
  };

  const handleTouchEnd = () => {
    if (pinchActiveRef.current) {
      zoom.handlePinchEnd();
      pinchActiveRef.current = false;
      return;
    }
    if (zoom.isZoomed) return;
    if (touchStartXRef.current === null || touchEndXRef.current === null) return;

    const distance = touchStartXRef.current - touchEndXRef.current;
    touchStartXRef.current = null;
    touchEndXRef.current = null;

    if (Math.abs(distance) < MIN_SWIPE_DISTANCE) return;
    const isLeftSwipe = distance > 0;
    const delta = direction === 'ltr' ? (isLeftSwipe ? 1 : -1) : isLeftSwipe ? -1 : 1;
    const target = currentPage + delta;
    console.log('[Paged] swipe:', {
      direction,
      distance: Math.round(distance),
      currentPage,
      pagesLength: pages.length,
      hasNextChapter,
      hasPrevChapter,
    });
    if (target >= 0 && target < pages.length) {
      onPageChange(target);
    } else if (delta > 0 && target >= pages.length && hasNextChapter && onNextChapter) {
      onNextChapter();
    } else if (delta < 0 && target < 0 && hasPrevChapter && onPrevChapter) {
      onPrevChapter();
    }
  };

  const currentRawSrc = pages[currentPage];

  return (
    <div
      className="relative flex h-full w-full items-center justify-center overflow-hidden bg-black select-none"
      style={{
        paddingLeft: `${sidePaddingPct}%`,
        paddingRight: `${sidePaddingPct}%`,
      }}
      onTouchStart={handleTouchStart}
      onTouchMove={handleTouchMove}
      onTouchEnd={handleTouchEnd}
      onDoubleClick={zoom.handleDoubleClick}
    >
      {failedPages[currentPage] ? (
        <div className="relative z-20 flex max-w-sm flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-[#1A2233] p-6 text-center">
          <AlertTriangle className="h-6 w-6 text-[#FFB800]" />
          <p className="text-xs text-[#8A93A6]">
            No se pudo cargar la página {currentPage + 1}. Puede requerir cabeceras o reintento.
          </p>
          <button
            type="button"
            onClick={() => onRetryPage(currentPage)}
            className="inline-flex items-center gap-1 rounded-lg bg-[#8B5CF6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED]"
          >
            <RefreshCw className="h-3.5 w-3.5" />
            Reintentar página
          </button>
        </div>
      ) : (
        currentRawSrc && (
          <div
            className={`flex h-full w-full items-center justify-center ${
              zoom.isZoomed ? 'overflow-auto' : 'overflow-hidden'
            }`}
          >
            <div
              className="flex h-full w-full items-center justify-center transition-transform duration-150"
              style={{
                transform: zoom.scale > 1.01 ? `scale(${zoom.scale})` : undefined,
              }}
            >
              <ProxyImage
                src={getPageSrc(currentRawSrc, currentPage)}
                referer={getPageReferer(currentRawSrc)}
                sourceName={sourceName}
                alt={`Página ${currentPage + 1}`}
                loading="eager"
                retryCount={pageRetries[currentPage] ?? 0}
                onError={() => onPageError(currentRawSrc, currentPage)}
                className={`max-h-full max-w-full select-none ${
                  cropBorders ? 'object-cover' : 'object-contain'
                }`}
              />
            </div>
          </div>
        )
      )}

      {!zoom.isZoomed && (
        <TouchZones
          currentPage={currentPage}
          totalPages={pages.length}
          direction={direction}
          zones={touchZones}
          invert={invertTouchZones}
          hasNextChapter={hasNextChapter}
          hasPrevChapter={hasPrevChapter}
          onPageChange={onPageChange}
          onNextChapter={onNextChapter}
          onPrevChapter={onPrevChapter}
          onToggleToolbar={onToggleToolbar}
        />
      )}

      {/* Subtle page counter pill when zoomed or idle */}
      <div className="pointer-events-none absolute bottom-10 left-1/2 z-20 -translate-x-1/2 rounded-full bg-black/65 px-3 py-1 text-[11px] font-semibold text-white tabular-nums backdrop-blur-sm">
        {currentPage + 1} / {pages.length}
        {zoom.isZoomed ? ` · ${zoom.scale.toFixed(1)}x` : ''}
      </div>

      {/* Subtle hint on last page when next chapter is available */}
      {currentPage === pages.length - 1 && hasNextChapter && (
        <div className="pointer-events-none absolute bottom-3 left-1/2 z-20 -translate-x-1/2 text-[11px] text-[#8A93A6]">
          {direction === 'rtl' ? 'Deslizá a la derecha →' : 'Deslizá a la izquierda →'}
        </div>
      )}
    </div>
  );
}
