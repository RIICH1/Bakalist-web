import { useEffect, useRef } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { ProxyImage } from '../ProxyImage';
import { useZoom } from './useZoom';

interface WebtoonReaderProps {
  pages: string[];
  gap?: number;
  currentPage: number;
  seekSignal: number;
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
  onToggleToolbar: () => void;
}

export function WebtoonReader({
  pages,
  gap = 0,
  currentPage,
  seekSignal,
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
  onToggleToolbar,
}: WebtoonReaderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const lastSeekRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);

  const zoom = useZoom({
    doubleTapEnabled: doubleTapToZoom,
    disabled: disableZoom,
  });

  useEffect(() => {
    pageRefs.current = pageRefs.current.slice(0, pages.length);
  }, [pages.length]);

  // Track visible page via IntersectionObserver
  useEffect(() => {
    const root = containerRef.current;
    if (!root || pages.length === 0) return;

    const ratios = new Map<number, number>();
    const observer = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const idxAttr = (entry.target as HTMLElement).dataset.pageIndex;
          const idx = idxAttr ? Number(idxAttr) : -1;
          if (idx >= 0) {
            ratios.set(idx, entry.isIntersecting ? entry.intersectionRatio : 0);
          }
        }
        let bestIdx = -1;
        let bestRatio = 0;
        for (const [idx, ratio] of ratios.entries()) {
          if (ratio > bestRatio) {
            bestRatio = ratio;
            bestIdx = idx;
          }
        }
        if (bestIdx >= 0) {
          onVisiblePageChange(bestIdx);
        }
      },
      {
        root,
        threshold: [0.1, 0.35, 0.6, 0.85],
      },
    );

    for (const el of pageRefs.current) {
      if (el) observer.observe(el);
    }

    return () => observer.disconnect();
  }, [onVisiblePageChange, pages.length]);

  // Scroll to target page when progress bar is clicked
  useEffect(() => {
    if (seekSignal === 0 || seekSignal === lastSeekRef.current) return;
    lastSeekRef.current = seekSignal;
    const target = pageRefs.current[currentPage];
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [currentPage, seekSignal]);

  // Reset scroll to top when chapter pages change
  useEffect(() => {
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    zoom.resetZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages[0], pages.length]);

  const handleScroll = () => {
    const el = containerRef.current;
    if (!el || pages.length === 0) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 24) {
      onReachEndChange(true);
      onVisiblePageChange(pages.length - 1);
      return;
    }
    onReachEndChange(maxScroll - el.scrollTop <= 140);
  };

  useEffect(() => {
    const timer = window.setTimeout(handleScroll, 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages.length]);

  useEffect(() => {
    return () => {
      if (tapTimerRef.current !== null) {
        window.clearTimeout(tapTimerRef.current);
      }
    };
  }, []);

  const handleSurfaceClick = () => {
    if (doubleTapToZoom && !disableZoom) {
      if (tapTimerRef.current !== null) {
        window.clearTimeout(tapTimerRef.current);
        tapTimerRef.current = null;
        zoom.handleDoubleClick();
        return;
      }
      tapTimerRef.current = window.setTimeout(() => {
        tapTimerRef.current = null;
        onToggleToolbar();
      }, 240);
      return;
    }
    onToggleToolbar();
  };

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      onTouchStart={zoom.handlePinchStart}
      onTouchMove={zoom.handlePinchMove}
      onTouchEnd={zoom.handlePinchEnd}
      className="h-full w-full overflow-x-auto overflow-y-auto bg-black"
    >
      <div
        className="mx-auto max-w-2xl origin-top transition-transform duration-150"
        style={{
          paddingLeft: `${sidePaddingPct}%`,
          paddingRight: `${sidePaddingPct}%`,
          transform: zoom.scale > 1.01 ? `scale(${zoom.scale})` : undefined,
        }}
        onClick={handleSurfaceClick}
      >
        {pages.map((rawSrc, idx) => (
          <div
            key={`${idx}-${rawSrc}`}
            data-page-index={idx}
            ref={(el) => {
              pageRefs.current[idx] = el;
            }}
            className="relative w-full bg-black"
            style={{ marginBottom: idx < pages.length - 1 ? gap : 0 }}
          >
            {failedPages[idx] ? (
              <div
                className="flex flex-col items-center justify-center gap-2 border border-white/10 bg-[#111827] py-16 text-center"
                onClick={(e) => e.stopPropagation()}
              >
                <AlertTriangle className="h-5 w-5 text-[#FFB800]" />
                <p className="text-xs text-[#8A93A6]">
                  Error al cargar la página {idx + 1}
                </p>
                <button
                  type="button"
                  onClick={() => onRetryPage(idx)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#8B5CF6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reintentar página {idx + 1}
                </button>
              </div>
            ) : (
              <ProxyImage
                src={getPageSrc(rawSrc, idx)}
                referer={getPageReferer(rawSrc)}
                sourceName={sourceName}
                alt={`Página ${idx + 1}`}
                loading={idx < 3 ? 'eager' : 'lazy'}
                retryCount={pageRetries[idx] ?? 0}
                onError={() => onPageError(rawSrc, idx)}
                className={`mx-auto block w-full select-none ${cropBorders ? 'object-cover' : ''}`}
              />
            )}
          </div>
        ))}
        {/* Breathing room so last page clears bottom progress/next-chapter overlay */}
        <div className="h-28 w-full bg-black" />
      </div>
    </div>
  );
}
