import { useEffect, useRef, useState } from 'react';
import { AlertTriangle, RefreshCw } from 'lucide-react';
import type { LocalPageAsset } from '../../services/chapter-downloader';
import { ProxyImage } from '../ProxyImage';
import { useZoom } from './useZoom';

export interface ChapterBlock {
  chapterKey: string;
  chapterId: string;
  chapterStateKey: string;
  chapterNumber: string;
  chapter: number;
  sourceId: string;
  sourceName: string;
  chapterUrl?: string;
  baseUrl?: string;
  pages: string[];
  localAssets?: LocalPageAsset[];
  isOfflineMode?: boolean;
  extensionHeaders?: Record<string, string>;
}

interface WebtoonReaderProps {
  blocks: ChapterBlock[];
  gap?: number;
  activeBlockIdx: number;
  currentPage: number;
  seekSignal: number;
  restoreSignal?: number;
  sidePaddingPct: number;
  cropBorders: boolean;
  doubleTapToZoom: boolean;
  disableZoom: boolean;
  loadingMore: boolean;
  hasMoreChapters: boolean;
  failedPages: Record<string, boolean>;
  pageRetries: Record<string, number>;
  getPageSrc: (block: ChapterBlock, rawSrc: string, idx: number) => string;
  getPageReferer: (block: ChapterBlock, rawSrc: string) => string | undefined;
  onPageError: (block: ChapterBlock, rawSrc: string, idx: number) => void;
  onRetryPage: (block: ChapterBlock, idx: number) => void;
  onVisibleBlockPage: (blockIdx: number, pageIdx: number) => void;
  onBlockPassed: (block: ChapterBlock) => void;
  onReachEnd: () => void;
  onToggleToolbar: () => void;
}

const makePageKey = (chapterKey: string, idx: number) => `${chapterKey}::${idx}`;

function getInitialActivatedKeys(blocks: ChapterBlock[]): Set<string> {
  const initial = new Set<string>();
  const first = blocks[0];
  if (!first) return initial;
  const eagerCount = Math.min(3, first.pages.length);
  for (let i = 0; i < eagerCount; i += 1) {
    initial.add(makePageKey(first.chapterKey, i));
  }
  return initial;
}

export function WebtoonReader({
  blocks,
  gap = 0,
  activeBlockIdx,
  currentPage,
  seekSignal,
  restoreSignal = 0,
  sidePaddingPct,
  cropBorders,
  doubleTapToZoom,
  disableZoom,
  loadingMore,
  hasMoreChapters,
  failedPages,
  pageRetries,
  getPageSrc,
  getPageReferer,
  onPageError,
  onRetryPage,
  onVisibleBlockPage,
  onBlockPassed,
  onReachEnd,
  onToggleToolbar,
}: WebtoonReaderProps) {
  const containerRef = useRef<HTMLDivElement | null>(null);
  const sentinelRef = useRef<HTMLDivElement | null>(null);
  const pageRefs = useRef<Map<string, HTMLDivElement>>(new Map());
  const lastSeekRef = useRef(0);
  const lastRestoreRef = useRef(0);
  const restoringUntilRef = useRef(0);
  const tapTimerRef = useRef<number | null>(null);
  const prevRetriesRef = useRef<Record<string, number>>({});
  const passedBlocksRef = useRef<Set<string>>(new Set());

  const firstChapterKey = blocks[0]?.chapterKey ?? '';
  const totalPagesCount = blocks.reduce((sum, b) => sum + b.pages.length, 0);

  const [activatedKeys, setActivatedKeys] = useState<Set<string>>(() =>
    getInitialActivatedKeys(blocks),
  );
  const [loadedKeys, setLoadedKeys] = useState<Set<string>>(() => new Set());

  const onReachEndRef = useRef(onReachEnd);
  const onBlockPassedRef = useRef(onBlockPassed);
  const onVisibleBlockPageRef = useRef(onVisibleBlockPage);
  const blocksRef = useRef(blocks);

  useEffect(() => {
    onReachEndRef.current = onReachEnd;
  }, [onReachEnd]);
  useEffect(() => {
    onBlockPassedRef.current = onBlockPassed;
  }, [onBlockPassed]);
  useEffect(() => {
    onVisibleBlockPageRef.current = onVisibleBlockPage;
  }, [onVisibleBlockPage]);
  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);

  const zoom = useZoom({
    doubleTapEnabled: doubleTapToZoom,
    disabled: disableZoom,
  });

  // Reset only when the FIRST chapter changes (external chapter switch), NEVER when appending next chapter!
  useEffect(() => {
    setActivatedKeys(getInitialActivatedKeys(blocksRef.current));
    setLoadedKeys(new Set());
    prevRetriesRef.current = {};
    passedBlocksRef.current = new Set();
    pageRefs.current.clear();
    if (containerRef.current) {
      containerRef.current.scrollTop = 0;
    }
    zoom.resetZoom();
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [firstChapterKey]);

  // Reset loaded state for a specific page when the user retries it
  useEffect(() => {
    const prev = prevRetriesRef.current;
    const toClear: string[] = [];
    for (const [key, count] of Object.entries(pageRetries)) {
      if ((prev[key] ?? 0) !== count) {
        toClear.push(key);
      }
    }
    prevRetriesRef.current = { ...pageRetries };
    if (toClear.length > 0) {
      setLoadedKeys((curr) => {
        const next = new Set(curr);
        for (const k of toClear) next.delete(k);
        return next;
      });
      setActivatedKeys((curr) => {
        const next = new Set(curr);
        for (const k of toClear) next.add(k);
        return next;
      });
    }
  }, [pageRetries]);

  // Preload upcoming pages 200px before entering the viewport
  useEffect(() => {
    const root = containerRef.current;
    if (!root || totalPagesCount === 0) return;

    const preloadObserver = new IntersectionObserver(
      (entries) => {
        const newlyVisible: string[] = [];
        for (const entry of entries) {
          if (!entry.isIntersecting) continue;
          const pk = (entry.target as HTMLElement).dataset.pageKey;
          if (pk) {
            newlyVisible.push(pk);
            preloadObserver.unobserve(entry.target);
          }
        }
        if (newlyVisible.length > 0) {
          setActivatedKeys((prev) => {
            let changed = false;
            const next = new Set(prev);
            for (const k of newlyVisible) {
              if (!next.has(k)) {
                next.add(k);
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

    for (const el of pageRefs.current.values()) {
      preloadObserver.observe(el);
    }

    return () => preloadObserver.disconnect();
  }, [blocks.length, firstChapterKey, totalPagesCount]);

  // Track visible (blockIdx, pageIdx) and finalize any earlier blocks as soon as the user scrolls past them
  useEffect(() => {
    const root = containerRef.current;
    if (!root || totalPagesCount === 0) return;

    const ratios = new Map<string, { blockIdx: number; pageIdx: number; ratio: number }>();
    const visibilityObserver = new IntersectionObserver(
      (entries) => {
        for (const entry of entries) {
          const ds = (entry.target as HTMLElement).dataset;
          const pk = ds.pageKey;
          const bi = ds.blockIndex !== undefined ? Number(ds.blockIndex) : -1;
          const pi = ds.pageIndex !== undefined ? Number(ds.pageIndex) : -1;
          if (pk && bi >= 0 && pi >= 0) {
            ratios.set(pk, {
              blockIdx: bi,
              pageIdx: pi,
              ratio: entry.isIntersecting ? entry.intersectionRatio : 0,
            });
          }
        }
        let best: { blockIdx: number; pageIdx: number; ratio: number } | null = null;
        for (const entry of ratios.values()) {
          if (!best || entry.ratio > best.ratio) {
            best = entry;
          }
        }
        if (best && best.ratio > 0 && Date.now() >= restoringUntilRef.current) {
          onVisibleBlockPageRef.current(best.blockIdx, best.pageIdx);

          // Any chapter block strictly BEFORE the currently viewed block has been finished!
          const currentBlocks = blocksRef.current;
          for (let i = 0; i < best.blockIdx; i += 1) {
            const prevBlock = currentBlocks[i];
            if (prevBlock && !passedBlocksRef.current.has(prevBlock.chapterKey)) {
              passedBlocksRef.current.add(prevBlock.chapterKey);
              onBlockPassedRef.current(prevBlock);
            }
          }

          // If viewing the very last page of the very last block and there are no more chapters, finalize it too
          const activeBlock = currentBlocks[best.blockIdx];
          if (
            activeBlock &&
            best.blockIdx === currentBlocks.length - 1 &&
            best.pageIdx >= activeBlock.pages.length - 1 &&
            !hasMoreChapters &&
            !passedBlocksRef.current.has(activeBlock.chapterKey)
          ) {
            passedBlocksRef.current.add(activeBlock.chapterKey);
            onBlockPassedRef.current(activeBlock);
          }
        }
      },
      {
        root,
        threshold: [0.1, 0.35, 0.6, 0.85],
      },
    );

    for (const el of pageRefs.current.values()) {
      visibilityObserver.observe(el);
    }

    return () => visibilityObserver.disconnect();
  }, [blocks.length, firstChapterKey, hasMoreChapters, totalPagesCount]);

  // Continuous Mihon-style sentinel: preload & append the next chapter 600px before hitting the bottom
  useEffect(() => {
    const root = containerRef.current;
    const sentinel = sentinelRef.current;
    if (!root || !sentinel || totalPagesCount === 0 || !hasMoreChapters) return;

    const io = new IntersectionObserver(
      (entries) => {
        if (entries[0]?.isIntersecting && !loadingMore) {
          console.log('[Webtoon] sentinel visible → precargando siguiente capítulo');
          onReachEndRef.current();
        }
      },
      {
        root,
        rootMargin: '600px 0px',
        threshold: 0.01,
      },
    );

    io.observe(sentinel);
    return () => io.disconnect();
  }, [blocks.length, firstChapterKey, hasMoreChapters, loadingMore, totalPagesCount]);

  // Instant restore to saved reading page when reopening an unfinished chapter
  useEffect(() => {
    if (restoreSignal === 0 || restoreSignal === lastRestoreRef.current) return;
    const targetBlock = blocks[activeBlockIdx] ?? blocks[0];
    if (!targetBlock) return;

    lastRestoreRef.current = restoreSignal;
    restoringUntilRef.current = Date.now() + 450;
    const pk = makePageKey(targetBlock.chapterKey, currentPage);

    setActivatedKeys((prev) => {
      const next = new Set(prev);
      const start = Math.max(0, currentPage - 1);
      const end = Math.min(targetBlock.pages.length - 1, currentPage + 2);
      for (let i = start; i <= end; i += 1) {
        next.add(makePageKey(targetBlock.chapterKey, i));
      }
      return next;
    });

    const raf = requestAnimationFrame(() => {
      const el = pageRefs.current.get(pk);
      if (el) {
        el.scrollIntoView({ behavior: 'auto', block: 'start' });
      }
    });
    return () => cancelAnimationFrame(raf);
  }, [activeBlockIdx, blocks, currentPage, restoreSignal]);

  // Scroll to target page within the active block when progress bar is clicked
  useEffect(() => {
    if (seekSignal === 0 || seekSignal === lastSeekRef.current) return;
    const targetBlock = blocks[activeBlockIdx] ?? blocks[0];
    if (!targetBlock) return;

    lastSeekRef.current = seekSignal;
    const pk = makePageKey(targetBlock.chapterKey, currentPage);
    setActivatedKeys((prev) => {
      if (prev.has(pk)) return prev;
      const next = new Set(prev);
      next.add(pk);
      return next;
    });
    const el = pageRefs.current.get(pk);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'start' });
    }
  }, [activeBlockIdx, blocks, currentPage, seekSignal]);

  // Also check if the very last page is already on screen when images finish loading (for very short chapters)
  const handlePageLoad = (pk: string, blockIdx: number, pageIdx: number) => {
    setLoadedKeys((prev) => {
      if (prev.has(pk)) return prev;
      const next = new Set(prev);
      next.add(pk);
      return next;
    });
    const el = containerRef.current;
    if (!el) return;
    const currentBlocks = blocksRef.current;
    const lastBlock = currentBlocks[blockIdx];
    if (
      lastBlock &&
      !hasMoreChapters &&
      blockIdx === currentBlocks.length - 1 &&
      pageIdx >= lastBlock.pages.length - 1 &&
      el.scrollHeight <= el.clientHeight + 40 &&
      !passedBlocksRef.current.has(lastBlock.chapterKey)
    ) {
      passedBlocksRef.current.add(lastBlock.chapterKey);
      onBlockPassedRef.current(lastBlock);
    }
  };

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
        {blocks.map((block, bi) => (
          <div key={block.chapterKey} data-block-key={block.chapterKey}>
            {bi > 0 && (
              <div className="bg-[#0B0F1A] py-3 text-center text-xs font-medium text-[#8A93A6]">
                Capítulo {block.chapterNumber}
              </div>
            )}
            {block.pages.map((rawSrc, idx) => {
              const pk = makePageKey(block.chapterKey, idx);
              const isFailed = Boolean(failedPages[pk]);
              const isActivated = activatedKeys.has(pk);
              const isLoaded = loadedKeys.has(pk);

              return (
                <div
                  key={`${pk}-${rawSrc}`}
                  data-page-key={pk}
                  data-block-index={bi}
                  data-page-index={idx}
                  ref={(el) => {
                    if (el) pageRefs.current.set(pk, el);
                    else pageRefs.current.delete(pk);
                  }}
                  className={`relative w-full overflow-hidden bg-black ${
                    !isLoaded && !isFailed ? 'aspect-[2/3]' : ''
                  }`}
                  style={{
                    marginBottom: idx < block.pages.length - 1 ? gap : 0,
                  }}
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
                        onClick={() => onRetryPage(block, idx)}
                        className="inline-flex items-center gap-1 rounded-lg bg-[#8B5CF6] px-3 py-1.5 text-xs font-semibold text-white hover:bg-[#7C3AED]"
                      >
                        <RefreshCw className="h-3.5 w-3.5" />
                        Reintentar página {idx + 1}
                      </button>
                    </div>
                  ) : (
                    isActivated && (
                      <ProxyImage
                        src={getPageSrc(block, rawSrc, idx)}
                        referer={getPageReferer(block, rawSrc)}
                        sourceName={block.sourceName}
                        alt={`Página ${idx + 1}`}
                        loading={bi === 0 && idx < 3 ? 'eager' : 'lazy'}
                        draggable={false}
                        retryCount={pageRetries[pk] ?? 0}
                        onLoad={() => handlePageLoad(pk, bi, idx)}
                        onError={() => onPageError(block, rawSrc, idx)}
                        className={`mx-auto block w-full select-none ${
                          isLoaded ? 'relative h-auto' : 'absolute inset-0 h-full object-contain'
                        } ${cropBorders ? 'object-cover' : ''}`}
                      />
                    )
                  )}
                </div>
              );
            })}
          </div>
        ))}

        {/* Sentinel: triggers seamless preload & append of the next chapter 600px before reaching the bottom */}
        <div ref={sentinelRef} className="h-px w-full bg-black" />

        {loadingMore && (
          <div className="flex items-center justify-center gap-2 bg-black py-6 text-xs text-[#8A93A6]">
            <RefreshCw className="h-3.5 w-3.5 animate-spin text-[#8B5CF6]" />
            Cargando siguiente capítulo…
          </div>
        )}

        {!hasMoreChapters && !loadingMore && blocks.length > 0 && (
          <div className="bg-black py-8 text-center text-xs text-[#5F6B80]">
            Fin de la serie
          </div>
        )}
      </div>
    </div>
  );
}
