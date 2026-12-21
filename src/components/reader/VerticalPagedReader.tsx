import { useEffect, useRef } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { ProxyImage } from '../ProxyImage';
import { useZoom } from './useZoom';

interface VerticalPagedReaderProps {
  pages: string[];
  currentPage: number;
  seekSignal: number;
  restoreSignal?: number;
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
  onVisiblePageChange: (page: number) => void;
  onReachEndChange: (atEnd: boolean) => void;
  onNextChapter?: () => void;
  hasNextChapter?: boolean;
  onToggleToolbar: () => void;
}

export function VerticalPagedReader({
  pages,
  currentPage,
  seekSignal,
  restoreSignal = 0,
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
  onVisiblePageChange,
  onReachEndChange,
  onNextChapter,
  hasNextChapter = false,
  onToggleToolbar,
}: VerticalPagedReaderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const lastSeekRef = useRef(0);
  const lastRestoreRef = useRef(0);
  const restoringUntilRef = useRef(0);
  const touchStartYRef = useRef<number | null>(null);

  const zoom = useZoom({
    doubleTapEnabled: doubleTapToZoom,
    disabled: disableZoom,
  });

  useEffect(() => {
    pageRefs.current = pageRefs.current.slice(0, pages.length);
  }, [pages.length]);

  useEffect(() => {
    const root = containerRef.current;
    if (!root || pages.length === 0) return;

    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          if (entry.isIntersecting && entry.intersectionRatio >= 0.55) {
            const idxAttr = (entry.target as HTMLElement).dataset.pageIndex;
            const idx = idxAttr ? Number(idxAttr) : -1;
            if (idx >= 0 && Date.now() >= restoringUntilRef.current) {
              onVisiblePageChange(idx);
              onReachEndChange(idx >= pages.length - 1);
            }
          }
        }
      },
      { root, threshold: [0.55, 0.85] },
    );

    for (const el of pageRefs.current) {
      if (el) observer.observe(el);
    }
    return () => observer.disconnect();
  }, [onReachEndChange, onVisiblePageChange, pages.length]);

  useEffect(() => {
    if (restoreSignal === 0 || restoreSignal === lastRestoreRef.current) return;
    lastRestoreRef.current = restoreSignal;
    restoringUntilRef.current = Date.now() + 450;
    const raf = requestAnimationFrame(() => {
      const target = pageRefs.current[currentPage];
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [currentPage, restoreSignal]);

  useEffect(() => {
    if (seekSignal === 0 || seekSignal === lastSeekRef.current) return;
    lastSeekRef.current = seekSignal;
    const target = pageRefs.current[currentPage];
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [currentPage, seekSignal]);

  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    zoom.resetZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages[0], pages.length]);

  const handleTouchStart = (e: React.TouchEvent<HTMLDivElement>) => {
    zoom.handlePinchStart(e);
    if (e.touches.length === 1) {
      touchStartYRef.current = e.touches[0]?.clientY ?? null;
    } else {
      touchStartYRef.current = null;
    }
  };

  const handleTouchEnd = (e: React.TouchEvent<HTMLDivElement>) => {
    zoom.handlePinchEnd();
    if (zoom.isZoomed || touchStartYRef.current === null) return;
    const endY = e.changedTouches[0]?.clientY ?? touchStartYRef.current;
    const deltaY = touchStartYRef.current - endY;
    touchStartYRef.current = null;
    if (deltaY > 50 && currentPage >= pages.length - 1 && hasNextChapter && onNextChapter) {
      console.log('[Vertical] swipe up at last page → next chapter', { currentPage, pagesLength: pages.length });
      onNextChapter();
    }
  };

  return (
    <div
      ref={containerRef}
      onTouchStart={handleTouchStart}
      onTouchMove={zoom.handlePinchMove}
      onTouchEnd={handleTouchEnd}
      className="no-scrollbar relative h-full w-full snap-y snap-mandatory overflow-y-auto bg-black"
    >
      {pages.map((rawSrc, idx) => (
        <div
          key={`${idx}-${rawSrc}`}
          data-page-index={idx}
          ref={(el) => {
            pageRefs.current[idx] = el;
          }}
          className="flex h-full w-full snap-start snap-always items-center justify-center bg-black py-2"
          style={{
            paddingLeft: `${sidePaddingPct}%`,
            paddingRight: `${sidePaddingPct}%`,
          }}
          onClick={onToggleToolbar}
          onDoubleClick={zoom.handleDoubleClick}
        >
          {failedPages[idx] ? (
            <div
              className="flex max-w-sm flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-[#1A2233] p-6 text-center"
              onClick={(e) => e.stopPropagation()}
            >
              <AlertTriangle className="h-6 w-6 text-[#FFB800]" />
              <p className="text-xs text-[#8A93A6]">
                No se pudo cargar la página {idx + 1}.
              </p>
              <button
                type="button"
                onClick={() => onRetryPage(idx)}
                className="inline-flex items-center gap-1 rounded-lg bg-[#8B5CF6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED]"
              >
                <RefreshCw className="h-3.5 w-3.5" />
                Reintentar página
              </button>
            </div>
          ) : (
            <div
              className="flex h-full w-full items-center justify-center transition-transform duration-150"
              style={{
                transform: zoom.scale > 1.01 ? `scale(${zoom.scale})` : undefined,
              }}
            >
              <ProxyImage
                src={getPageSrc(rawSrc, idx)}
                referer={getPageReferer(rawSrc)}
                sourceName={sourceName}
                alt={`Página ${idx + 1}`}
                loading={idx < 3 ? 'eager' : 'lazy'}
                retryCount={pageRetries[idx] ?? 0}
                onError={() => onPageError(rawSrc, idx)}
                className={`max-h-full max-w-full select-none ${
                  cropBorders ? 'object-cover' : 'object-contain'
                }`}
              />
            </div>
          )}
        </div>
      ))}
      {currentPage === pages.length - 1 && hasNextChapter && (
        <div className="pointer-events-none fixed bottom-3 left-1/2 z-20 -translate-x-1/2 text-[11px] text-[#8A93A6]">
          Deslizá hacia arriba ↑
        </div>
      )}
    </div>
  );
}
