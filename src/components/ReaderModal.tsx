import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  HardDrive,
  RefreshCw,
} from 'lucide-react';
import { fetchReaderPages } from '../api';
import {
  getCachedCfSession,
  isNativeCfSolverAvailable,
  solveCloudflareOnDevice,
} from '../cloudflareSolver';
import { fetchNativeImageObjectUrl, isNativeRuntime } from '../nativeHttp';
import {
  findBakaUpdatesId,
  updateBakaUpdatesProgress,
} from '../services/baka-updates';
import {
  chapterDownloader,
  type LocalPageAsset,
} from '../services/chapter-downloader';
import { isChapterRead, markChapterAsRead } from '../services/chapter-progress';
import {
  getActiveBakaUpdatesToken,
  queueMuRetry,
} from '../services/mu-sync-queue';
import {
  clearReadPosition,
  flushReadPosition,
  getReadPositionAsync,
  setReadPosition,
} from '../services/read-position';
import {
  formatCleanChapterNumber,
  getAutoReaderMode,
  getReaderSettings,
  inferCountryCode,
  saveReaderSettings,
  type ReaderSettings as ReaderSettingsData,
} from '../services/reader-settings';
import { getChapterStateKey, useAppStore } from '../store/appStore';
import type { ReaderChapterItem, SourceCustomHeaders } from '../types';
import { getRefererForSource } from './ProxyImage';
import { ReaderSettings } from './ReaderSettings';
import { ReaderPageContainer } from './reader/ReaderPageContainer';
import { ReaderProgressBar } from './reader/ReaderProgressBar';
import { ReaderToolbar } from './reader/ReaderToolbar';

export function ReaderModal({
  seriesId,
  mangaKey,
  chapterId,
  title,
  chapter,
  sourceId,
  sourceName,
  chapterUrl,
  baseUrl,
  countryCode,
  seriesType,
  chapters,
  listId,
  customHeaders,
  onSelectChapter,
  onClose,
  onMarkRead,
  onNotify,
}: {
  seriesId: number;
  mangaKey?: string;
  chapterId?: string;
  title: string;
  chapter: number;
  sourceId: string;
  sourceName?: string;
  chapterUrl?: string;
  baseUrl?: string;
  countryCode?: string;
  seriesType?: string;
  chapters?: ReaderChapterItem[];
  listId?: number;
  customHeaders?: SourceCustomHeaders;
  onSelectChapter?: (next: ReaderChapterItem) => void;
  onClose: () => void;
  onMarkRead: (seriesId: number, chapter: number) => void;
  onNotify?: (msg: string) => void;
}) {
  const [pages, setPages] = useState<string[]>([]);
  const [localAssets, setLocalAssets] = useState<LocalPageAsset[]>([]);
  const [isOfflineMode, setIsOfflineMode] = useState(false);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | undefined>(undefined);
  const [requiresHeaders, setRequiresHeaders] = useState(false);
  const [resolvedSourceName, setResolvedSourceName] = useState(sourceName || sourceId);
  const [currentPage, setCurrentPage] = useState(0);
  const [seekSignal, setSeekSignal] = useState(0);
  const [restoreSignal, setRestoreSignal] = useState(0);
  const [isAtEnd, setIsAtEnd] = useState(false);
  const [autoAdvanceCountdown, setAutoAdvanceCountdown] = useState<number | null>(null);
  const [marked, setMarked] = useState(false);
  const [failedPages, setFailedPages] = useState<Record<number, boolean>>({});
  const [pageRetries, setPageRetries] = useState<Record<number, number>>({});
  const [nativeImageFallbacks, setNativeImageFallbacks] = useState<Record<number, string>>({});
  const [solvingCf, setSolvingCf] = useState(false);
  const [cfProgress, setCfProgress] = useState<{ elapsed: number; total: number } | null>(null);
  const [slowLoadHint, setSlowLoadHint] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toolbarVisible, setToolbarVisible] = useState(true);

  const seriesSettingsKey = mangaKey || String(seriesId);
  const chapterStateKey = useMemo(
    () =>
      getChapterStateKey({
        url: chapterUrl,
        id: chapterId,
        sourceId,
        number: chapter,
        title,
      }),
    [chapter, chapterId, chapterUrl, sourceId, title],
  );
  const posSeriesKey = seriesSettingsKey;
  const posChapterKey = chapterId || chapterStateKey;
  const chapterKey = `${seriesSettingsKey}::${chapterId || ''}::${chapterUrl || ''}::${chapter}`;
  const cleanChapter = formatCleanChapterNumber(chapter);
  const [readerSettings, setReaderSettings] = useState<ReaderSettingsData>(() =>
    getReaderSettings(seriesSettingsKey),
  );

  // Auto-detect reading mode by series country/type only when user hasn't chosen a manual mode
  const effectiveCountryCode = useMemo(
    () => inferCountryCode({ countryCode, type: seriesType }),
    [countryCode, seriesType],
  );
  const effectiveSettings = useMemo<ReaderSettingsData>(() => {
    if (!readerSettings.readingMode || readerSettings.readingMode === 'original') {
      return {
        ...readerSettings,
        readingMode: getAutoReaderMode(effectiveCountryCode),
      };
    }
    return readerSettings;
  }, [effectiveCountryCode, readerSettings]);

  const attemptedNativeRef = useRef<Record<number, boolean>>({});
  const completedChapterRef = useRef<string | null>(null);
  const restoredChapterRef = useRef<string | null>(null);
  const endToastShownRef = useRef<string | null>(null);
  const autoAdvanceTimerRef = useRef<number | null>(null);
  const autoAdvanceTickRef = useRef<number | null>(null);
  const autoAdvanceChapterRef = useRef<string | null>(null);
  const extensionHeadersRef = useRef<Record<string, string>>({});
  const blobUrlsRef = useRef<string[]>([]);

  // Keep parent callbacks in refs so re-renders (e.g. toast/list updates) NEVER cancel the auto-advance timer
  const onSelectChapterRef = useRef(onSelectChapter);
  const onMarkReadRef = useRef(onMarkRead);
  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onSelectChapterRef.current = onSelectChapter;
  }, [onSelectChapter]);
  useEffect(() => {
    onMarkReadRef.current = onMarkRead;
  }, [onMarkRead]);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  // Normalize chapters in ascending numeric order so nextChapter is always accurate regardless of caller order
  const sortedChapters = useMemo<ReaderChapterItem[]>(() => {
    if (!chapters || chapters.length === 0) return [];
    return [...chapters].sort((a, b) => a.chapter - b.chapter);
  }, [chapters]);

  const { prevChapter, nextChapter, currentChapterIndex } = useMemo<{
    prevChapter: ReaderChapterItem | null;
    nextChapter: ReaderChapterItem | null;
    currentChapterIndex: number;
  }>(() => {
    if (sortedChapters.length === 0) {
      return { prevChapter: null, nextChapter: null, currentChapterIndex: -1 };
    }
    const exactIdx = sortedChapters.findIndex(
      (c) =>
        (chapterId && c.chapterId && c.chapterId === chapterId) ||
        (chapterUrl && c.chapterUrl && c.chapterUrl === chapterUrl),
    );
    if (exactIdx >= 0) {
      return {
        prevChapter: sortedChapters[exactIdx - 1] ?? null,
        nextChapter: sortedChapters[exactIdx + 1] ?? null,
        currentChapterIndex: exactIdx,
      };
    }
    const numIdx = sortedChapters.findIndex((c) => c.chapter === chapter);
    if (numIdx >= 0) {
      return {
        prevChapter: sortedChapters[numIdx - 1] ?? null,
        nextChapter: sortedChapters[numIdx + 1] ?? null,
        currentChapterIndex: numIdx,
      };
    }
    const lower = [...sortedChapters].reverse().find((c) => c.chapter < chapter) ?? null;
    const higher = sortedChapters.find((c) => c.chapter > chapter) ?? null;
    return { prevChapter: lower, nextChapter: higher, currentChapterIndex: -1 };
  }, [chapter, chapterId, chapterUrl, sortedChapters]);

  const nextChapterRef = useRef<ReaderChapterItem | null>(nextChapter);
  useEffect(() => {
    nextChapterRef.current = nextChapter;
  }, [nextChapter]);

  const hasNextChapter = Boolean(nextChapter && onSelectChapter);

  const isPagedMode =
    effectiveSettings.readingMode === 'ltr' ||
    effectiveSettings.readingMode === 'rtl';
  const isRtlMode = effectiveSettings.readingMode === 'rtl';

  useEffect(() => {
    setReaderSettings(getReaderSettings(seriesSettingsKey));
  }, [seriesSettingsKey]);

  useEffect(() => {
    setMarked(false);
    setIsAtEnd(false);
    setCurrentPage(0);
    setAutoAdvanceCountdown(null);
    setToolbarVisible(true);
    completedChapterRef.current = null;
    endToastShownRef.current = null;
    autoAdvanceChapterRef.current = null;
    if (autoAdvanceTickRef.current !== null) {
      window.clearTimeout(autoAdvanceTickRef.current);
      autoAdvanceTickRef.current = null;
    }
    if (autoAdvanceTimerRef.current !== null) {
      window.clearTimeout(autoAdvanceTimerRef.current);
      autoAdvanceTimerRef.current = null;
    }
  }, [chapterKey]);

  // Auto-hide toolbar after 3.5s when reading (stays open during load/error/settings)
  useEffect(() => {
    if (!toolbarVisible || showSettings || loading || pages.length === 0) return;
    const timer = window.setTimeout(() => {
      setToolbarVisible(false);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [toolbarVisible, showSettings, loading, pages.length]);

  const revokeBlobUrls = useCallback(() => {
    for (const u of blobUrlsRef.current) {
      try {
        URL.revokeObjectURL(u);
      } catch {
        // Ignore cleanup errors
      }
    }
    blobUrlsRef.current = [];
  }, []);

  useEffect(() => {
    return () => {
      revokeBlobUrls();
    };
  }, [revokeBlobUrls]);

  useEffect(() => {
    if (!loading) {
      setSlowLoadHint(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowLoadHint(true), 5000);
    return () => window.clearTimeout(timer);
  }, [loading]);

  const loadPages = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(undefined);
      setRequiresHeaders(false);
      setIsOfflineMode(false);
      setLocalAssets([]);
      setFailedPages({});
      setPageRetries({});
      setNativeImageFallbacks({});
      attemptedNativeRef.current = {};
      revokeBlobUrls();
      setCurrentPage(0);
      try {
        if (!forceRefresh) {
          const localMeta = await chapterDownloader.findLocalChapter({
            mangaId: mangaKey,
            seriesId,
            mangaTitle: title,
            sourceId,
            chapterNumber: chapter,
            chapterId,
            chapterUrl,
          });
          if (localMeta) {
            const assets = await chapterDownloader.getLocalPages(
              localMeta.mangaId,
              localMeta.chapterId,
            );
            if (assets.length > 0) {
              for (const asset of assets) {
                if (asset.src.startsWith('blob:')) {
                  blobUrlsRef.current.push(asset.src);
                }
              }
              setLocalAssets(assets);
              setPages(assets.map((a) => a.src));
              setResolvedSourceName(localMeta.sourceName || sourceName || sourceId);
              setIsOfflineMode(true);
              return;
            }
          }
        }

        const res = await fetchReaderPages({
          seriesId,
          chapter,
          sourceId,
          chapterUrl,
          baseUrl,
          customHeaders,
          forceRefresh,
        });
        extensionHeadersRef.current = res.headers ?? {};
        setPages(res.pages);
        setResolvedSourceName(res.sourceName || sourceName || sourceId);
        setRequiresHeaders(Boolean(res.requiresHeaders));
        setError(res.error);
      } finally {
        setLoading(false);
      }
    },
    [
      seriesId,
      mangaKey,
      chapterId,
      title,
      chapter,
      sourceId,
      sourceName,
      chapterUrl,
      baseUrl,
      customHeaders,
      revokeBlobUrls,
    ],
  );

  useEffect(() => {
    void loadPages();
  }, [loadPages]);

  // Flush any pending debounced reading position when leaving/hiding the app or closing the reader
  useEffect(() => {
    const handleFlush = () => {
      flushReadPosition();
    };
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        flushReadPosition();
      }
    };
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushReadPosition();
    };
  }, []);

  // Restore exact saved page (online & offline) when opening an unfinished chapter
  useEffect(() => {
    if (loading || pages.length === 0) return;
    if (restoredChapterRef.current === chapterKey) return;

    let cancelled = false;
    const targetChapterKey = chapterKey;
    const targetSeriesKey = posSeriesKey;
    const targetPosChapterKey = posChapterKey;
    const targetStateKey = chapterStateKey;

    (async () => {
      const saved = await getReadPositionAsync(targetSeriesKey, targetPosChapterKey);
      if (cancelled || restoredChapterRef.current === targetChapterKey) return;
      restoredChapterRef.current = targetChapterKey;

      const alreadyRead =
        isChapterRead(targetSeriesKey, targetPosChapterKey) ||
        isChapterRead(targetSeriesKey, targetStateKey) ||
        (seriesId > 0 && isChapterRead(String(seriesId), targetPosChapterKey)) ||
        (seriesId > 0 && isChapterRead(String(seriesId), targetStateKey));

      if (!alreadyRead && saved && saved.page > 0 && saved.page < pages.length) {
        setCurrentPage(saved.page);
        setRestoreSignal((s) => s + 1);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [chapterKey, chapterStateKey, loading, pages.length, posChapterKey, posSeriesKey, seriesId]);

  const markChapterCompleted = useCallback(async () => {
    console.log('[Reader] handleChapterEnd llamado', {
      alreadyMarkedThisSession: completedChapterRef.current === chapterKey,
      chapter,
      currentChapterIndex,
      totalChapters: sortedChapters.length,
      nextChapter: nextChapterRef.current
        ? { id: nextChapterRef.current.chapterId, chapter: nextChapterRef.current.chapter }
        : null,
      chapterId: posChapterKey,
      seriesId: posSeriesKey,
    });

    if (completedChapterRef.current === chapterKey) {
      console.log('[Reader] Ya estaba marcado en esta sesión, manteniendo auto-avance');
      return;
    }
    completedChapterRef.current = chapterKey;

    const readAt = new Date().toISOString();
    const progressPayload = {
      chapterId: posChapterKey,
      chapterNumber: cleanChapter,
      readAt,
      pagesRead: pages.length,
      totalPages: pages.length,
    };

    // 1. Persist local chapter progress under both mangaKey and numeric seriesId
    if (mangaKey) {
      markChapterAsRead({ seriesId: mangaKey, ...progressPayload });
      useAppStore.getState().setChapterState(mangaKey, chapterStateKey, { read: true });
    }
    if (seriesId > 0 && String(seriesId) !== mangaKey) {
      markChapterAsRead({ seriesId: String(seriesId), ...progressPayload });
    }
    console.log('[Reader] Capítulo marcado como leído');

    // 2. Clear saved reading position (rereading a completed chapter starts from page 1)
    clearReadPosition(posSeriesKey, posChapterKey);

    // 3. Update myList readChapters, RPG XP, and show toast
    onMarkReadRef.current(seriesId, chapter);
    setMarked(true);

    // 4. Auto-sync chapter to MangaUpdates (Baka-Updates) — no button required
    let muId: string | null = null;
    try {
      muId = seriesId > 0 ? String(seriesId) : await findBakaUpdatesId(title);
      if (!muId) return;

      const token = getActiveBakaUpdatesToken();
      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        queueMuRetry(muId, cleanChapter, listId);
        return;
      }

      if (token) {
        const synced = await updateBakaUpdatesProgress(token, muId, chapter, listId);
        if (synced) {
          onNotifyRef.current?.(`Capítulo ${cleanChapter} subido a MangaUpdates ✓`);
        } else {
          queueMuRetry(muId, cleanChapter, listId);
        }
      } else {
        queueMuRetry(muId, cleanChapter, listId);
      }
    } catch (e) {
      console.warn('[MU] auto-sync falló:', e);
      if (muId) {
        queueMuRetry(muId, cleanChapter, listId);
      }
    }
  }, [
    chapter,
    chapterKey,
    chapterStateKey,
    cleanChapter,
    currentChapterIndex,
    listId,
    mangaKey,
    pages.length,
    posChapterKey,
    posSeriesKey,
    seriesId,
    sortedChapters.length,
    title,
  ]);

  const handleNextChapter = useCallback(() => {
    setAutoAdvanceCountdown(null);
    const targetNext = nextChapterRef.current;
    console.log('[Reader] Ejecutando loadChapter...', {
      nextChapter: targetNext
        ? { id: targetNext.chapterId, chapter: targetNext.chapter }
        : null,
      hasHandler: Boolean(onSelectChapterRef.current),
    });
    if (targetNext && onSelectChapterRef.current) {
      onSelectChapterRef.current(targetNext);
    }
  }, []);

  const handlePrevChapter = useCallback(() => {
    setAutoAdvanceCountdown(null);
    if (prevChapter && onSelectChapterRef.current) {
      onSelectChapterRef.current(prevChapter);
    }
  }, [prevChapter]);

  // Track end-of-chapter in paged modes (LTR/RTL)
  useEffect(() => {
    if (loading || pages.length === 0) {
      setIsAtEnd(false);
      return;
    }
    if (isPagedMode) {
      setIsAtEnd(currentPage >= pages.length - 1);
    }
  }, [currentPage, isPagedMode, loading, pages.length]);

  // Automatically mark chapter as read once the user reaches the last page
  useEffect(() => {
    if (!isAtEnd || loading || pages.length === 0) {
      return;
    }
    void markChapterCompleted();
  }, [isAtEnd, loading, markChapterCompleted, pages.length]);

  // Clear pending auto-advance timers on unmount
  useEffect(() => {
    return () => {
      if (autoAdvanceTickRef.current !== null) {
        window.clearTimeout(autoAdvanceTickRef.current);
      }
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
      }
    };
  }, []);

  // Silent auto-advance at chapter end — decoupled from unstable parent callbacks so re-renders never cancel the timer
  useEffect(() => {
    const clearTimers = () => {
      if (autoAdvanceTickRef.current !== null) {
        window.clearTimeout(autoAdvanceTickRef.current);
        autoAdvanceTickRef.current = null;
      }
      if (autoAdvanceTimerRef.current !== null) {
        window.clearTimeout(autoAdvanceTimerRef.current);
        autoAdvanceTimerRef.current = null;
      }
    };

    if (!isAtEnd || loading || pages.length === 0) {
      clearTimers();
      autoAdvanceChapterRef.current = null;
      setAutoAdvanceCountdown(null);
      return;
    }

    if (showSettings || !readerSettings.autoAdvance) {
      clearTimers();
      autoAdvanceChapterRef.current = null;
      setAutoAdvanceCountdown(null);
      return;
    }

    if (!hasNextChapter) {
      clearTimers();
      setAutoAdvanceCountdown(null);
      if (endToastShownRef.current !== chapterKey) {
        endToastShownRef.current = chapterKey;
        console.warn('[Reader] NO hay nextChapter — fin de serie o no calculado', {
          chapter,
          currentChapterIndex,
          totalChapters: sortedChapters.length,
        });
        onNotifyRef.current?.('Fin de la serie ✓');
      }
      return;
    }

    // Avoid restarting the countdown if it is already running for this chapter
    if (autoAdvanceChapterRef.current === chapterKey && autoAdvanceTimerRef.current !== null) {
      return;
    }

    clearTimers();
    autoAdvanceChapterRef.current = chapterKey;
    const upcoming = nextChapterRef.current;
    console.log('[Reader] Auto-avance en 1500ms →', upcoming?.chapter);
    setAutoAdvanceCountdown(2);

    autoAdvanceTickRef.current = window.setTimeout(() => {
      setAutoAdvanceCountdown(1);
    }, 750);

    autoAdvanceTimerRef.current = window.setTimeout(() => {
      autoAdvanceTimerRef.current = null;
      handleNextChapter();
    }, 1500);
  }, [
    chapter,
    chapterKey,
    currentChapterIndex,
    handleNextChapter,
    hasNextChapter,
    isAtEnd,
    loading,
    pages.length,
    readerSettings.autoAdvance,
    showSettings,
    sortedChapters.length,
  ]);

  // Keyboard navigation
  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSettings) setShowSettings(false);
        else onClose();
        return;
      }
      if (showSettings || loading || pages.length === 0) return;
      if (isPagedMode) {
        if (e.key === 'ArrowRight') {
          setCurrentPage((p) =>
            isRtlMode ? Math.max(0, p - 1) : Math.min(pages.length - 1, p + 1),
          );
        } else if (e.key === 'ArrowLeft') {
          setCurrentPage((p) =>
            isRtlMode ? Math.min(pages.length - 1, p + 1) : Math.max(0, p - 1),
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [isPagedMode, isRtlMode, loading, onClose, pages.length, showSettings]);

  const getPageSrc = useCallback(
    (rawSrc: string, idx: number): string => {
      if (nativeImageFallbacks[idx]) return nativeImageFallbacks[idx];
      return rawSrc;
    },
    [nativeImageFallbacks],
  );

  const getPageReferer = useCallback(
    (rawSrc: string): string | undefined => {
      const customRef = customHeaders?.referer?.trim();
      if (customRef) return customRef;
      return getRefererForSource(resolvedSourceName, baseUrl, rawSrc);
    },
    [baseUrl, customHeaders?.referer, resolvedSourceName],
  );

  const handlePageError = useCallback(
    async (rawSrc: string, idx: number) => {
      if (isOfflineMode && !attemptedNativeRef.current[idx] && localAssets[idx]) {
        attemptedNativeRef.current[idx] = true;
        const blobFallback = await chapterDownloader.readLocalPageBlobUrl(
          localAssets[idx].path,
          localAssets[idx].mimeType,
        );
        if (blobFallback) {
          blobUrlsRef.current.push(blobFallback);
          setNativeImageFallbacks((prev) => ({ ...prev, [idx]: blobFallback }));
          return;
        }
      }

      if (isNativeRuntime() && !attemptedNativeRef.current[idx] && rawSrc.startsWith('http')) {
        attemptedNativeRef.current[idx] = true;
        const cfSession =
          getCachedCfSession(rawSrc) || (baseUrl ? getCachedCfSession(baseUrl) : null);
        const nativeHeaders: Record<string, string> = {
          ...extensionHeadersRef.current,
        };
        const ref =
          customHeaders?.referer?.trim() ||
          nativeHeaders.Referer ||
          getRefererForSource(resolvedSourceName, baseUrl, rawSrc) ||
          '';
        if (ref) nativeHeaders.Referer = ref;
        const ua =
          customHeaders?.userAgent?.trim() ||
          cfSession?.userAgent ||
          nativeHeaders['User-Agent'];
        if (ua) nativeHeaders['User-Agent'] = ua;
        const ck =
          customHeaders?.cookie?.trim() ||
          cfSession?.cookie ||
          nativeHeaders.Cookie;
        if (ck) nativeHeaders.Cookie = ck;
        const objUrl = await fetchNativeImageObjectUrl(rawSrc, nativeHeaders);
        if (objUrl) {
          blobUrlsRef.current.push(objUrl);
          setNativeImageFallbacks((prev) => ({ ...prev, [idx]: objUrl }));
          return;
        }
      }
      setFailedPages((prev) => ({ ...prev, [idx]: true }));
    },
    [baseUrl, customHeaders, isOfflineMode, localAssets, resolvedSourceName],
  );

  async function handleSolveCfForReader() {
    const target = (chapterUrl || baseUrl || '').trim();
    if (!target) return;
    setSolvingCf(true);
    setCfProgress({ elapsed: 0, total: 60 });
    try {
      const res = await solveCloudflareOnDevice(target, {
        interactive: true,
        timeoutMs: 60000,
        userAgent: customHeaders?.userAgent,
        onProgress: (elapsed, total) => setCfProgress({ elapsed, total }),
      });
      if (res.solved) {
        await loadPages(true);
      } else if (res.error && !res.cancelled) {
        setError(res.error);
      }
    } finally {
      setSolvingCf(false);
      setCfProgress(null);
    }
  }

  const retrySinglePage = useCallback((idx: number) => {
    attemptedNativeRef.current[idx] = false;
    setNativeImageFallbacks((prev) => {
      if (!prev[idx]) return prev;
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    setFailedPages((prev) => ({ ...prev, [idx]: false }));
    setPageRetries((prev) => ({ ...prev, [idx]: (prev[idx] ?? 0) + 1 }));
  }, []);

  const handleVisiblePage = useCallback(
    (page: number) => {
      setCurrentPage(page);
      if (
        restoredChapterRef.current === chapterKey &&
        completedChapterRef.current !== chapterKey
      ) {
        setReadPosition(posSeriesKey, posChapterKey, page, effectiveSettings.readingMode);
      }
    },
    [chapterKey, effectiveSettings.readingMode, posChapterKey, posSeriesKey],
  );

  const handleSeekPage = useCallback(
    (page: number) => {
      handleVisiblePage(page);
      setSeekSignal((s) => s + 1);
    },
    [handleVisiblePage],
  );

  const handleToggleToolbar = useCallback(() => {
    setToolbarVisible((v) => !v);
  }, []);

  const handleQuickToggleMode = useCallback(() => {
    const nextMode = isPagedMode ? 'webtoon' : 'rtl';
    const next: ReaderSettingsData = { ...readerSettings, readingMode: nextMode };
    saveReaderSettings(seriesSettingsKey, next);
    setReaderSettings(next);
  }, [isPagedMode, readerSettings, seriesSettingsKey]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black">
      <ReaderToolbar
        visible={toolbarVisible || loading || pages.length === 0}
        title={title}
        cleanChapter={cleanChapter}
        sourceName={resolvedSourceName}
        currentPage={currentPage}
        totalPages={pages.length}
        isOfflineMode={isOfflineMode}
        marked={marked}
        isAtEnd={isAtEnd}
        isPagedMode={isPagedMode}
        chapterUrl={chapterUrl}
        onClose={onClose}
        onMarkRead={() => void markChapterCompleted()}
        onQuickToggleMode={handleQuickToggleMode}
        onOpenSettings={() => setShowSettings(true)}
      />

      {isOfflineMode && toolbarVisible && (
        <div className="fixed top-[68px] right-0 left-0 z-20 flex items-center justify-between gap-2 bg-[#00D68F]/15 px-3 py-1.5 text-[11px] text-[#34D399] backdrop-blur-sm">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <HardDrive className="h-3.5 w-3.5 shrink-0" />
            Modo offline · Guardado localmente
          </span>
          {chapterUrl && (
            <button
              type="button"
              onClick={() => void loadPages(true)}
              className="shrink-0 font-semibold text-[#6EA8FF] hover:underline"
            >
              Cargar online
            </button>
          )}
        </div>
      )}

      <div className="relative h-full w-full flex-1 overflow-hidden">
        {loading ? (
          <div className="flex h-full flex-col items-center justify-center gap-3 px-4 text-center">
            <RefreshCw className="h-7 w-7 animate-spin text-[#8B5CF6]" />
            <p className="text-sm text-[#8A93A6]">
              Cargando imágenes desde {resolvedSourceName}...
            </p>
            {slowLoadHint && (
              <p className="max-w-xs text-xs text-[#6EA8FF]">
                Servidor iniciando o sitio protegido, espera hasta 30–60s...
              </p>
            )}
          </div>
        ) : pages.length === 0 ? (
          <div className="flex h-full items-center justify-center px-4">
            <div className="w-full max-w-md rounded-2xl border border-[#FFB800]/30 bg-[#1A2233] p-5 text-center">
              <AlertTriangle className="mx-auto h-8 w-8 text-[#FFB800]" />
              <h3 className="mt-3 text-sm font-bold text-white">
                No se pudieron cargar las páginas
              </h3>
              <p className="mt-1.5 text-xs text-[#8A93A6]">
                {error || 'La fuente no devolvió imágenes para este capítulo.'}
              </p>
              {requiresHeaders && (
                <p className="mt-2 rounded-lg bg-[#0B0F1A] p-2 text-[11px] text-[#6EA8FF]">
                  Esta fuente requiere cabeceras personalizadas (Referer / User-Agent / Cookie). Puedes añadirlas en Cuenta → Configuración de Fuentes o cambiar de fuente.
                </p>
              )}
              <div className="mt-4 flex flex-wrap justify-center gap-2">
                {requiresHeaders && isNativeCfSolverAvailable() && (chapterUrl || baseUrl) && (
                  <button
                    type="button"
                    disabled={solvingCf}
                    onClick={() => void handleSolveCfForReader()}
                    className="inline-flex items-center gap-1.5 rounded-xl bg-[#FFB800] px-4 py-2 text-xs font-bold text-[#0B0F1A] disabled:opacity-60"
                  >
                    <AlertTriangle className="h-3.5 w-3.5" />
                    {solvingCf
                      ? `Resolviendo Cloudflare... ${cfProgress?.elapsed ?? 0}s/${cfProgress?.total ?? 60}s`
                      : 'Resolver Cloudflare'}
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => void loadPages(true)}
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-4 py-2 text-xs font-semibold text-white hover:bg-[#7C3AED]"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reintentar
                </button>
              </div>
            </div>
          </div>
        ) : (
          <ReaderPageContainer
            settings={effectiveSettings}
            pages={pages}
            currentPage={currentPage}
            seekSignal={seekSignal}
            restoreSignal={restoreSignal}
            sourceName={resolvedSourceName}
            failedPages={failedPages}
            pageRetries={pageRetries}
            getPageSrc={getPageSrc}
            getPageReferer={getPageReferer}
            onPageError={(rawSrc, idx) => void handlePageError(rawSrc, idx)}
            onRetryPage={retrySinglePage}
            onPageChange={handleVisiblePage}
            onReachEndChange={setIsAtEnd}
            onToggleToolbar={handleToggleToolbar}
          />
        )}
      </div>

      {!loading && pages.length > 0 && (
        <ReaderProgressBar
          visible={toolbarVisible && !isAtEnd}
          current={currentPage}
          total={pages.length}
          isRtl={isRtlMode}
          hasPrevChapter={Boolean(prevChapter && onSelectChapter)}
          hasNextChapter={Boolean(nextChapter && onSelectChapter)}
          onSeek={handleSeekPage}
          onPrevChapter={handlePrevChapter}
          onNextChapter={handleNextChapter}
        />
      )}

      {autoAdvanceCountdown !== null && !loading && pages.length > 0 && (
        <div className="pointer-events-none fixed right-0 bottom-5 left-0 z-30 flex justify-center px-4">
          <div className="rounded-full border border-white/10 bg-black/75 px-3.5 py-1.5 text-xs font-medium text-[#CBD5E1] backdrop-blur-md">
            Siguiente capítulo en {autoAdvanceCountdown}s...
          </div>
        </div>
      )}

      {showSettings && (
        <ReaderSettings
          settings={readerSettings}
          onClose={() => setShowSettings(false)}
          onSave={(next) => {
            saveReaderSettings(seriesSettingsKey, next);
            setReaderSettings(next);
            setShowSettings(false);
          }}
        />
      )}
    </div>
  );
}
