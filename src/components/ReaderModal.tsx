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
import { markChapterAsRead } from '../services/chapter-progress';
import {
  formatCleanChapterNumber,
  getAutoReaderMode,
  getReaderSettings,
  inferCountryCode,
  saveReaderSettings,
  type ReaderSettings as ReaderSettingsData,
} from '../services/reader-settings';
import { readStoredUserSettings } from '../services/user-settings-storage';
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
  const extensionHeadersRef = useRef<Record<string, string>>({});
  const blobUrlsRef = useRef<string[]>([]);

  const { prevChapter, nextChapter } = useMemo<{
    prevChapter: ReaderChapterItem | null;
    nextChapter: ReaderChapterItem | null;
  }>(() => {
    if (!chapters || chapters.length === 0) {
      return { prevChapter: null, nextChapter: null };
    }
    const exactIdx = chapters.findIndex(
      (c) =>
        (chapterId && c.chapterId && c.chapterId === chapterId) ||
        (chapterUrl && c.chapterUrl && c.chapterUrl === chapterUrl),
    );
    if (exactIdx >= 0) {
      return {
        prevChapter: chapters[exactIdx - 1] ?? null,
        nextChapter: chapters[exactIdx + 1] ?? null,
      };
    }
    const lower = [...chapters].reverse().find((c) => c.chapter < chapter) ?? null;
    const higher = chapters.find((c) => c.chapter > chapter) ?? null;
    return { prevChapter: lower, nextChapter: higher };
  }, [chapter, chapterId, chapterUrl, chapters]);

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

  const markChapterCompleted = useCallback(async () => {
    if (completedChapterRef.current === chapterKey) return;
    completedChapterRef.current = chapterKey;

    const stateKey = getChapterStateKey({
      url: chapterUrl,
      id: chapterId,
      sourceId,
      number: chapter,
      title,
    });
    const readAt = new Date().toISOString();
    const progressPayload = {
      chapterId: chapterId || stateKey,
      chapterNumber: cleanChapter,
      readAt,
      pagesRead: pages.length,
      totalPages: pages.length,
    };

    // 1. Persist local chapter progress under both mangaKey and numeric seriesId
    if (mangaKey) {
      markChapterAsRead({ seriesId: mangaKey, ...progressPayload });
      useAppStore.getState().setChapterState(mangaKey, stateKey, { read: true });
    }
    if (seriesId > 0 && String(seriesId) !== mangaKey) {
      markChapterAsRead({ seriesId: String(seriesId), ...progressPayload });
    }

    // 2. Update myList readChapters, RPG XP, and show toast
    onMarkRead(seriesId, chapter);
    setMarked(true);

    // 3. Sync Baka-Updates if user configured a token
    const bakaToken = readStoredUserSettings().bakaUpdatesToken?.trim();
    if (bakaToken) {
      try {
        const muId = seriesId > 0 ? String(seriesId) : await findBakaUpdatesId(title);
        if (muId) {
          await updateBakaUpdatesProgress(bakaToken, muId, chapter, listId);
        }
      } catch {
        // Keep local completion even if Baka-Updates sync fails
      }
    }
  }, [
    chapter,
    chapterId,
    chapterKey,
    chapterUrl,
    cleanChapter,
    listId,
    mangaKey,
    onMarkRead,
    pages.length,
    seriesId,
    sourceId,
    title,
  ]);

  const handleNextChapter = useCallback(() => {
    setAutoAdvanceCountdown(null);
    void markChapterCompleted();
    if (nextChapter && onSelectChapter) {
      onSelectChapter(nextChapter);
    }
  }, [markChapterCompleted, nextChapter, onSelectChapter]);

  const handlePrevChapter = useCallback(() => {
    setAutoAdvanceCountdown(null);
    if (prevChapter && onSelectChapter) {
      onSelectChapter(prevChapter);
    }
  }, [prevChapter, onSelectChapter]);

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
    if (
      !isAtEnd ||
      loading ||
      pages.length === 0 ||
      completedChapterRef.current === chapterKey
    ) {
      return;
    }
    void markChapterCompleted();
  }, [chapterKey, isAtEnd, loading, markChapterCompleted, pages.length]);

  // Silent auto-advance countdown at chapter end when enabled
  useEffect(() => {
    if (
      !isAtEnd ||
      loading ||
      pages.length === 0 ||
      !readerSettings.autoAdvance ||
      !nextChapter ||
      !onSelectChapter ||
      showSettings
    ) {
      setAutoAdvanceCountdown(null);
      return;
    }
    setAutoAdvanceCountdown(2);
    const tick = window.setTimeout(() => setAutoAdvanceCountdown(1), 1000);
    const advance = window.setTimeout(() => {
      handleNextChapter();
    }, 2000);
    return () => {
      window.clearTimeout(tick);
      window.clearTimeout(advance);
    };
  }, [
    handleNextChapter,
    isAtEnd,
    loading,
    nextChapter,
    onSelectChapter,
    pages.length,
    readerSettings.autoAdvance,
    showSettings,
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

  const handleSeekPage = useCallback((page: number) => {
    setCurrentPage(page);
    setSeekSignal((s) => s + 1);
  }, []);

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
            sourceName={resolvedSourceName}
            failedPages={failedPages}
            pageRetries={pageRetries}
            getPageSrc={getPageSrc}
            getPageReferer={getPageReferer}
            onPageError={(rawSrc, idx) => void handlePageError(rawSrc, idx)}
            onRetryPage={retrySinglePage}
            onPageChange={setCurrentPage}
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
