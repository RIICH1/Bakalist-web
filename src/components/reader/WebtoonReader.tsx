import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import { ProxyImage } from '../ProxyImage';
import { useZoom } from './useZoom';

interface WebtoonReaderProps {
  pages: string[];
  gap?: number;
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
  onToggleToolbar: () => void;
}

function getInitialActivatedPages(total: number): Set<number> {
  const initial = new Set<number>();
  const eagerCount = Math.min(3, total);
  for (let i = 0; i < eagerCount; i += 1) {
    initial.add(i);
  }
  return initial;
}

export function WebtoonReader({
  pages,
  gap = 0,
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
  onToggleToolbar,
}: WebtoonReaderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Array<HTMLDivElement | null>>([]);
  const lastSeekRef = useRef(0);
  const lastRestoreRef = useRef(0);
  const restoringUntilRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);
  const prevRetriesRef = useRef<Record<number, number>>({});

  const [activatedPages, setActivatedPages] = useState<Set<number>>(() =>
    getInitialActivatedPages(pages.length),
  );
  const [loadedPages, setLoadedPages] = useState<Set<number>>(() => new Set());

  const zoom = useZoom({
    doubleTapEnabled: doubleTapToZoom,
    disabled: disableZoom,
  });

  useEffect(() => {
    pageRefs.current = pageRefs.current.slice(0, pages.length);
  }, [pages.length]);

  // Reset activation, load state, scroll, and zoom when switching chapters
  useEffect(() => {
    setActivatedPages(getInitialActivatedPages(pages.length));
    setLoadedPages(new Set());
    prevRetriesRef.current = {};
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    zoom.resetZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages[0], pages.length]);

  // Reset loaded state for a specific page when the user retries it
  useEffect(() => {
    const prev = prevRetriesRef.current;
    const toClear: number[] = [];
    for (const [key, count] of Object.entries(pageRetries)) {
      const idx = Number(key);
      if ((prev[idx] ?? 0) !== count) {
        toClear.push(idx);
      }
    }
    prevRetriesRef.current = { ...pageRetries };
    if (toClear.length > 0) {
      setLoadedPages((curr) => {
        const next = new Set(curr);
        for (const idx of toClear) next.delete(idx);
        return next;
      });
      setActivatedPages((curr) => {
        const next = new Set(curr);
        for (const idx of toClear) next.add(idx);
        return next;
      });
    }
  }, [pageRetries]);

  // Preload upcoming pages 200px before they enter the viewport
  useEffect(() => {
    const root = containerRef.current;
    if (!root || pages.length === 0) return;

    const preloadObserver = new IntersectionObserver(
      (entries) => {
        const newlyVisible: number[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const idxAttr = (entry.target as HTMLElement).dataset.pageIndex;
          const idx = idxAttr ? Number(idxAttr) : -1;
          if (idx >= 0) {
            newlyVisible.push(idx);
            preloadObserver.unobserve(entry.target);
          }
        }
        if (newlyVisible.length > 0) {
          setActivatedPages((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const idx of newlyVisible) {
              if (!next.has(idx)) {
                next.add(idx);
                changed = true;
              }
            }
            return changed ? next : prev;
          });
        }
      },
      {
        root,
        rootMargin: '200px',
        threshold: 0.01,
      },
    );

    for (const el of pageRefs.current) {
      if (el) preloadObserver.observe(el);
    }

    return () => preloadObserver.disconnect();
  }, [pages[0], pages.length]);

  // Track the currently visible page accurately inside the viewport
  useEffect(() => {
    const root = containerRef.current;
    if (!root || pages.length === 0) return;

    const ratios = new Map<number, number>();
    const visibilityObserver = new IntersectionObserver(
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
        if (bestIdx >= 0 && Date.now() >= restoringUntilRef.current) {
          onVisiblePageChange(bestIdx);
        }
      },
      {
        root,
        threshold: [0.1, 0.35, 0.6, 0.85],
      },
    );

    for (const el of pageRefs.current) {
      if (el) visibilityObserver.observe(el);
    }

    return () => visibilityObserver.disconnect();
  }, [onVisiblePageChange, pages[0], pages.length]);

  // Instant restore to saved reading page when reopening an unfinished chapter
  useEffect(() => {
    if (restoreSignal === 0 || restoreSignal === lastRestoreRef.current) return;
    lastRestoreRef.current = restoreSignal;
    restoringUntilRef.current = Date.now() + 450;
    setActivatedPages((prev) => {
      const next = new Set(prev);
      const start = Math.max(0, currentPage - 1);
      const end = Math.min(pages.length - 1, currentPage + 2);
      for (let i = start; i <= end; i += 1) {
        next.add(i);
      }
      return next;
    });
    const raf = requestAnimationFrame(() => {
      const target = pageRefs.current[currentPage];
      if (target) {
        target.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [currentPage, pages.length, restoreSignal]);

  // Scroll to target page when progress bar is clicked
  useEffect(() => {
    if (seekSignal === 0 || seekSignal === lastSeekRef.current) return;
    lastSeekRef.current = seekSignal;
    setActivatedPages((prev) => {
      if (prev.has(currentPage)) return prev;
      const next = new Set(prev);
      next.add(currentPage);
      return next;
    });
    const target = pageRefs.current[currentPage];
    if (target) {
      target.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [currentPage, seekSignal]);

  const lastEndLogRef = useRef<boolean | null>(null);

  const evaluateScrollEnd = (source: 'scroll' | 'load' | 'init') => {
    const el = containerRef.current;
    if (!el || pages.length === 0) return;
    const { scrollTop, clientHeight, scrollHeight } = el;
    const maxScroll = Math.max(0, scrollHeight - clientHeight);
    const isAtBottom =
      maxScroll <= 24 || scrollTop + clientHeight >= scrollHeight - 50;

    if (source !== 'load' || isAtBottom !== lastEndLogRef.current) {
      if (isAtBottom !== lastEndLogRef.current) {
        lastEndLogRef.current = isAtBottom;
        console.log('[Webtoon] scroll:', {
          source,
          scrollTop: Math.round(scrollTop),
          scrollHeight: Math.round(scrollHeight),
          clientHeight: Math.round(clientHeight),
          isAtEnd: isAtBottom,
        });
        if (isAtBottom) {
          console.log('[Webtoon] onEnd disparado');
        }
      }
    }

    if (maxScroll <= 24) {
      onReachEndChange(true);
      if (Date.now() >= restoringUntilRef.current) {
        onVisiblePageChange(pages.length - 1);
      }
      return;
    }
    onReachEndChange(isAtBottom);
  };

  const handleScroll = () => {
    evaluateScrollEnd('scroll');
  };

  useEffect(() => {
    lastEndLogRef.current = null;
    const timer = window.setTimeout(() => evaluateScrollEnd('init'), 250);
    return () => window.clearTimeout(timer);
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [pages[0], pages.length]);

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

  const handlePageLoad = (idx: number) => {
    setLoadedPages((prev) => {
      if (prev.has(idx)) return prev;
      const next = new Set(prev);
      next.add(idx);
      return next;
    });
    // Recalculate end-of-chapter once image dimensions settle into scrollHeight
    requestAnimationFrame(() => evaluateScrollEnd('load'));
  };

  return (
    <div
      ref={containerRef}
      onScroll={handleScroll}
      onTouchStart={zoom.handlePinchStart}
      onTouchMove={zoom.handlePinchMove}
      onTouchEnd={zoom.handlePinchEnd}
      className="no-scrollbar h-full w-full overflow-x-auto overflow-y-auto scroll-smooth overscroll-none bg-black"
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
        {pages.map((rawSrc, idx) => {
          const isFailed = Boolean(failedPages[idx]);
          const isActivated = activatedPages.has(idx);
          const isLoaded = loadedPages.has(idx);

          return (
            <div
              key={`${idx}-${rawSrc}`}
              data-page-index={idx}
              ref={(el) => {
                pageRefs.current[idx] = el;
              }}
              className={`relative w-full overflow-hidden bg-black ${
                !isLoaded && !isFailed ? 'aspect-[2/3]' : ''
              }`}
              style={{ marginBottom: idx < pages.length - 1 ? gap : 0 }}
            >
              {isFailed ? (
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
                isActivated && (
                  <ProxyImage
                    src={getPageSrc(rawSrc, idx)}
                    referer={getPageReferer(rawSrc)}
                    sourceName={sourceName}
                    alt={`Página ${idx + 1}`}
                    loading={idx < 3 ? 'eager' : 'lazy'}
                    draggable={false}
                    retryCount={pageRetries[idx] ?? 0}
                    onLoad={() => handlePageLoad(idx)}
                    onError={() => onPageError(rawSrc, idx)}
                    className={`mx-auto block w-full select-none ${
                      isLoaded ? 'relative h-auto' : 'absolute inset-0 h-full object-contain'
                    } ${cropBorders ? 'object-cover' : ''}`}
                  />
                )
              )}
            </div>
          );
        })}
        <div className="h-10 w-full bg-black" />
      </div>
    </div>
  );
}
