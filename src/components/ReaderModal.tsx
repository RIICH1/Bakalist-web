import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowRight,
  Check,
  ChevronLeft,
  ChevronRight,
  Columns2,
  HardDrive,
  RefreshCw,
  Rows3,
  Settings,
  Smartphone,
  X,
} from 'lucide-react';
import { fetchReaderPages } from '../api';
import {
  getCachedCfSession,
  isNativeCfSolverAvailable,
  solveCloudflareOnDevice,
} from '../cloudflareSolver';
import { fetchNativeImageObjectUrl, isNativeRuntime } from '../nativeHttp';
import {
  isBakalistBridgeAvailable,
  openBridgeNativeReader,
  subscribeNativeChapterEnd,
} from '../services/bakalistBridge';
import {
  findBakaUpdatesId,
  updateBakaUpdatesProgress,
} from '../services/baka-updates';
import {
  chapterDownloader,
  type LocalPageAsset,
} from '../services/chapter-downloader';
import {
  formatCleanChapterNumber,
  getReaderSettings,
  saveReaderSettings,
  type ReaderSettings as ReaderSettingsData,
} from '../services/reader-settings';
import { readStoredUserSettings } from '../services/user-settings-storage';
import { getChapterStateKey, useAppStore } from '../store/appStore';
import type { ReaderChapterItem, SourceCustomHeaders } from '../types';
import { getRefererForSource, ProxyImage } from './ProxyImage';
import { ReaderSettings } from './ReaderSettings';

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
  chapters,
  listId,
  customHeaders,
  preferNativeReader,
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
  chapters?: ReaderChapterItem[];
  listId?: number;
  customHeaders?: SourceCustomHeaders;
  preferNativeReader?: boolean;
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
  const [isAtEnd, setIsAtEnd] = useState(false);
  const [autoAdvanceCountdown, setAutoAdvanceCountdown] = useState<number | null>(null);
  const [autoAdvanceCancelled, setAutoAdvanceCancelled] = useState(false);
  const [marked, setMarked] = useState(false);
  const [failedPages, setFailedPages] = useState<Record<number, boolean>>({});
  const [pageRetries, setPageRetries] = useState<Record<number, number>>({});
  const [nativeImageFallbacks, setNativeImageFallbacks] = useState<Record<number, string>>({});
  const [solvingCf, setSolvingCf] = useState(false);
  const [cfProgress, setCfProgress] = useState<{ elapsed: number; total: number } | null>(null);
  const [slowLoadHint, setSlowLoadHint] = useState(false);
  const seriesSettingsKey = mangaKey || String(seriesId);
  const chapterKey = `${seriesSettingsKey}::${chapterId || ''}::${chapterUrl || ''}::${chapter}`;
  const cleanChapter = formatCleanChapterNumber(chapter);
  const [readerSettings, setReaderSettings] = useState<ReaderSettingsData>(() =>
    getReaderSettings(seriesSettingsKey),
  );
  const [showSettings, setShowSettings] = useState(false);
  const [zoomed, setZoomed] = useState(false);
  const [openingNativeReader, setOpeningNativeReader] = useState(false);
  const [nativeReaderNotice, setNativeReaderNotice] = useState<string | null>(null);
  const attemptedNativeRef = useRef<Record<number, boolean>>({});
  const autoOpenedNativeRef = useRef(false);
  const completedChapterRef = useRef<string | null>(null);
  const scrollContainerRef = useRef<HTMLDivElement | null>(null);
  const extensionHeadersRef = useRef<Record<string, string>>({});
  const blobUrlsRef = useRef<string[]>([]);

  const nextChapter = useMemo<ReaderChapterItem | null>(() => {
    if (!chapters || chapters.length === 0) return null;
    const exactIdx = chapters.findIndex(
      (c) =>
        (chapterId && c.chapterId && c.chapterId === chapterId) ||
        (chapterUrl && c.chapterUrl && c.chapterUrl === chapterUrl),
    );
    if (exactIdx >= 0) {
      return chapters[exactIdx + 1] ?? null;
    }
    const higher = chapters.find((c) => c.chapter > chapter);
    return higher ?? null;
  }, [chapter, chapterId, chapterUrl, chapters]);

  useEffect(() => {
    setReaderSettings(getReaderSettings(seriesSettingsKey));
    setZoomed(false);
  }, [seriesSettingsKey]);

  useEffect(() => {
    setMarked(false);
    setIsAtEnd(false);
    setCurrentPage(0);
    setAutoAdvanceCancelled(false);
    setAutoAdvanceCountdown(null);
    setZoomed(false);
    completedChapterRef.current = null;
    if (scrollContainerRef.current) {
      scrollContainerRef.current.scrollTop = 0;
    }
  }, [chapterKey]);

  const isPagedMode =
    readerSettings.readingMode === 'ltr' ||
    readerSettings.readingMode === 'rtl' ||
    readerSettings.readingMode === 'vertical';
  const isRtlMode = readerSettings.readingMode === 'rtl';
  const isWebtoonDivided = readerSettings.readingMode === 'webtoon-divided';
  const sidePaddingPct = Math.round((readerSettings.sidePadding / 100) * 35);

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
    const timer = setTimeout(() => setSlowLoadHint(true), 5000);
    return () => clearTimeout(timer);
  }, [loading]);

  const loadPages = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    setError(undefined);
    setRequiresHeaders(false);
    setIsOfflineMode(false);
    setLocalAssets([]);
    setFailedPages({});
    setPageRetries({});
    setNativeImageFallbacks({});
    setNativeReaderNotice(null);
    attemptedNativeRef.current = {};
    autoOpenedNativeRef.current = false;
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
  }, [seriesId, mangaKey, chapterId, title, chapter, sourceId, sourceName, chapterUrl, baseUrl, customHeaders, revokeBlobUrls]);

  useEffect(() => {
    loadPages();
  }, [loadPages]);

  const buildNativeHeaders = useCallback((sampleUrl?: string): Record<string, string> => {
    const cfTarget = sampleUrl || chapterUrl || baseUrl || '';
    const cfSession = cfTarget ? getCachedCfSession(cfTarget) : null;
    const baseSession = baseUrl ? getCachedCfSession(baseUrl) : null;
    const resolvedSession = cfSession || baseSession;
    const merged: Record<string, string> = {
      ...extensionHeadersRef.current,
    };
    const ref =
      customHeaders?.referer?.trim() ||
      merged.Referer ||
      (baseUrl ? `${baseUrl.replace(/\/+$/, '')}/` : '');
    if (ref) merged.Referer = ref;
    const ua =
      customHeaders?.userAgent?.trim() ||
      resolvedSession?.userAgent ||
      merged['User-Agent'];
    if (ua) merged['User-Agent'] = ua;
    const ck =
      customHeaders?.cookie?.trim() ||
      resolvedSession?.cookie ||
      merged.Cookie;
    if (ck) merged.Cookie = ck;
    return merged;
  }, [baseUrl, chapterUrl, customHeaders]);

  const hasOnlineHttpPages =
    !isOfflineMode && pages.some((u) => /^https?:\/\//i.test(u));
  const canOpenNativeReader =
    isBakalistBridgeAvailable() && hasOnlineHttpPages;

  const handleOpenNativeReader = useCallback(async () => {
    if (!hasOnlineHttpPages || openingNativeReader) return;
    if (!isBakalistBridgeAvailable()) {
      setNativeReaderNotice('El lector nativo requiere el APK Android; continuando en el lector web.');
      return;
    }
    const httpPages = pages.filter((u) => /^https?:\/\//i.test(u));
    if (httpPages.length === 0) return;
    setOpeningNativeReader(true);
    setNativeReaderNotice(null);
    try {
      const opened = await openBridgeNativeReader({
        title,
        chapter: cleanChapter,
        sourceName: resolvedSourceName,
        pages: httpPages,
        headers: buildNativeHeaders(httpPages[0]),
        settings: readerSettings,
      });
      if (!opened) {
        setNativeReaderNotice('No se pudo abrir el lector nativo; continuando en el lector web.');
      }
    } catch (err) {
      console.warn('[ReaderModal] Failed to open native reader, keeping web reader:', err);
      setNativeReaderNotice('No se pudo abrir el lector nativo; continuando en el lector web.');
    } finally {
      setOpeningNativeReader(false);
    }
  }, [buildNativeHeaders, cleanChapter, hasOnlineHttpPages, openingNativeReader, pages, readerSettings, resolvedSourceName, title]);

  useEffect(() => {
    if (!preferNativeReader || loading || !canOpenNativeReader || autoOpenedNativeRef.current) {
      return;
    }
    autoOpenedNativeRef.current = true;
    void handleOpenNativeReader();
  }, [canOpenNativeReader, handleOpenNativeReader, loading, preferNativeReader]);

  const markChapterCompleted = useCallback(async () => {
    if (completedChapterRef.current === chapterKey) return;
    completedChapterRef.current = chapterKey;

    if (mangaKey) {
      const stateKey = getChapterStateKey({
        url: chapterUrl,
        id: chapterId,
        sourceId,
        number: chapter,
        title,
      });
      useAppStore.getState().setChapterState(mangaKey, stateKey, { read: true });
    }
    onMarkRead(seriesId, chapter);
    setMarked(true);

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
  }, [chapter, chapterId, chapterKey, chapterUrl, listId, mangaKey, onMarkRead, seriesId, sourceId, title]);

  const handleNextChapter = useCallback(() => {
    setAutoAdvanceCountdown(null);
    void markChapterCompleted();
    if (nextChapter && onSelectChapter) {
      onSelectChapter(nextChapter);
    }
  }, [markChapterCompleted, nextChapter, onSelectChapter]);

  useEffect(() => {
    if (loading || pages.length === 0) {
      setIsAtEnd(false);
      return;
    }
    if (isPagedMode) {
      setIsAtEnd(currentPage >= pages.length - 1);
    }
  }, [currentPage, isPagedMode, loading, pages.length]);

  const handleScrollProgress = useCallback(() => {
    if (isPagedMode || loading || pages.length === 0) return;
    const el = scrollContainerRef.current;
    if (!el) return;
    const maxScroll = Math.max(0, el.scrollHeight - el.clientHeight);
    if (maxScroll <= 16) {
      setCurrentPage(pages.length - 1);
      setIsAtEnd(true);
      return;
    }
    const ratio = Math.max(0, Math.min(1, el.scrollTop / maxScroll));
    const approxPage = Math.min(pages.length - 1, Math.floor(ratio * pages.length));
    setCurrentPage(approxPage);
    setIsAtEnd(maxScroll - el.scrollTop <= 120);
  }, [isPagedMode, loading, pages.length]);

  useEffect(() => {
    if (isPagedMode || loading || pages.length === 0) return;
    const timer = setTimeout(handleScrollProgress, 250);
    return () => clearTimeout(timer);
  }, [handleScrollProgress, isPagedMode, loading, pages.length]);

  useEffect(() => {
    if (
      !isAtEnd ||
      loading ||
      pages.length === 0 ||
      !readerSettings.autoAdvance ||
      !nextChapter ||
      !onSelectChapter ||
      autoAdvanceCancelled ||
      showSettings
    ) {
      setAutoAdvanceCountdown(null);
      return;
    }
    setAutoAdvanceCountdown(2);
    const tick = setTimeout(() => setAutoAdvanceCountdown(1), 1000);
    const advance = setTimeout(() => {
      handleNextChapter();
    }, 2000);
    return () => {
      clearTimeout(tick);
      clearTimeout(advance);
    };
  }, [
    autoAdvanceCancelled,
    handleNextChapter,
    isAtEnd,
    loading,
    nextChapter,
    onSelectChapter,
    pages.length,
    readerSettings.autoAdvance,
    showSettings,
  ]);

  useEffect(() => {
    return subscribeNativeChapterEnd(() => {
      setIsAtEnd(true);
      void markChapterCompleted();
    });
  }, [markChapterCompleted]);

  function getPageSrc(rawSrc: string, idx: number): string {
    if (nativeImageFallbacks[idx]) return nativeImageFallbacks[idx];
    return rawSrc;
  }

  function getPageReferer(rawSrc: string): string | undefined {
    const customRef = customHeaders?.referer?.trim();
    if (customRef) return customRef;
    return getRefererForSource(resolvedSourceName, baseUrl, rawSrc);
  }

  async function handlePageError(rawSrc: string, idx: number) {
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
      const cfSession = getCachedCfSession(rawSrc) || (baseUrl ? getCachedCfSession(baseUrl) : null);
      const nativeHeaders: Record<string, string> = {
        ...extensionHeadersRef.current,
      };
      const ref =
        customHeaders?.referer?.trim() ||
        nativeHeaders.Referer ||
        getRefererForSource(resolvedSourceName, baseUrl, rawSrc) ||
        '';
      if (ref) nativeHeaders.Referer = ref;
      const ua = customHeaders?.userAgent?.trim() || cfSession?.userAgent || nativeHeaders['User-Agent'];
      if (ua) nativeHeaders['User-Agent'] = ua;
      const ck = customHeaders?.cookie?.trim() || cfSession?.cookie || nativeHeaders.Cookie;
      if (ck) nativeHeaders.Cookie = ck;
      const objUrl = await fetchNativeImageObjectUrl(rawSrc, nativeHeaders);
      if (objUrl) {
        blobUrlsRef.current.push(objUrl);
        setNativeImageFallbacks((prev) => ({ ...prev, [idx]: objUrl }));
        return;
      }
    }
    setFailedPages((prev) => ({ ...prev, [idx]: true }));
  }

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

  function retrySinglePage(idx: number) {
    attemptedNativeRef.current[idx] = false;
    setNativeImageFallbacks((prev) => {
      if (!prev[idx]) return prev;
      const next = { ...prev };
      delete next[idx];
      return next;
    });
    setFailedPages((prev) => ({ ...prev, [idx]: false }));
    setPageRetries((prev) => ({ ...prev, [idx]: (prev[idx] ?? 0) + 1 }));
  }

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0B0F1A]">
      <header className="flex items-center justify-between border-b border-white/[0.06] bg-[#0B0F1A] px-3 py-2.5">
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white hover:bg-[#1A2233]">
          <X className="h-5 w-5" />
        </button>
        <div className="min-w-0 flex-1 px-2 text-center">
          <h2 className="truncate text-sm font-bold text-white">
            {title} · Cap. {cleanChapter}
          </h2>
          <p className="truncate text-[10px] text-[#8A93A6]">
            {resolvedSourceName}
            {pages.length > 0 ? ` · ${currentPage + 1} / ${pages.length}` : ''}
            {isAtEnd && pages.length > 0 && !loading ? (
              <span className="ml-1.5 font-semibold text-[#00D68F]">✓ Completado</span>
            ) : null}
          </p>
        </div>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => void markChapterCompleted()}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
              marked ? 'bg-[#00D68F]/20 text-[#00D68F]' : 'bg-[#2D5BFF] text-white'
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            {marked ? 'Leído' : 'Marcar leído'}
          </button>
          <button
            type="button"
            onClick={() => {
              const nextMode = isPagedMode ? 'webtoon' : 'rtl';
              const next = { ...readerSettings, readingMode: nextMode as ReaderSettingsData['readingMode'] };
              saveReaderSettings(seriesSettingsKey, next);
              setReaderSettings(next);
            }}
            aria-label="Cambiar modo"
            title={isPagedMode ? 'Cambiar a Tira continua' : 'Cambiar a Paginado RTL'}
            className="rounded-lg bg-[#1A2233] p-1.5 text-white"
          >
            {!isPagedMode ? <Columns2 className="h-4 w-4" /> : <Rows3 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={() => setShowSettings(true)}
            aria-label="Configuración del lector"
            title="Configuración del lector"
            className="rounded-lg bg-[#1A2233] p-1.5 text-white hover:bg-[#232D42]"
          >
            <Settings className="h-4 w-4" />
          </button>
        </div>
      </header>

      {!loading && hasOnlineHttpPages && (
        <div className="flex flex-wrap items-center justify-between gap-2 border-b border-white/[0.06] bg-[#111827] px-3 py-1.5 text-[11px]">
          <button
            type="button"
            disabled={openingNativeReader}
            onClick={() => void handleOpenNativeReader()}
            className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A2233] px-2.5 py-1 font-semibold text-[#6EA8FF] hover:bg-[#232D42] disabled:opacity-60"
          >
            <Smartphone className="h-3.5 w-3.5" />
            {openingNativeReader ? 'Abriendo lector nativo...' : 'Abrir en lector nativo'}
          </button>
          {nativeReaderNotice && (
            <div className="flex items-center gap-2 text-[#FFB800]">
              <span>{nativeReaderNotice}</span>
              <button
                type="button"
                onClick={() => setNativeReaderNotice(null)}
                className="text-white/70 hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            </div>
          )}
        </div>
      )}

      {isOfflineMode && (
        <div className="flex items-center justify-between gap-2 border-b border-[#00D68F]/20 bg-[#00D68F]/10 px-3 py-1.5 text-[11px] text-[#00D68F]">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <HardDrive className="h-3.5 w-3.5 shrink-0" />
            Leyendo en modo offline · Guardado localmente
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

      <div
        ref={scrollContainerRef}
        onScroll={handleScrollProgress}
        className="flex-1 overflow-y-auto"
      >
        {loading ? (
          <div className="flex flex-col items-center justify-center gap-3 py-24 text-center">
            <RefreshCw className="h-6 w-6 animate-spin text-[#6EA8FF]" />
            <p className="text-sm text-[#8A93A6]">Cargando imágenes reales desde {resolvedSourceName}...</p>
            {slowLoadHint && (
              <p className="max-w-xs text-xs text-[#6EA8FF]">
                Servidor iniciando o sitio protegido, espera hasta 30–60s...
              </p>
            )}
          </div>
        ) : pages.length === 0 ? (
          <div className="mx-auto max-w-md px-4 py-16 text-center">
            <div className="rounded-2xl border border-[#FFB800]/30 bg-[#1A2233] p-5">
              <AlertTriangle className="mx-auto h-8 w-8 text-[#FFB800]" />
              <h3 className="mt-3 text-sm font-bold text-white">No se pudieron cargar las páginas</h3>
              <p className="mt-1.5 text-xs text-[#8A93A6]">
                {error || 'La fuente no devolvió imágenes para este capítulo.'}
              </p>
              {requiresHeaders && (
                <p className="mt-2 rounded-lg bg-[#0B0F1A] p-2 text-[11px] text-[#6EA8FF]">
                  Esta fuente requiere cabeceras personalizadas (Referer / User-Agent / Cookie). Puedes añadirlas en Cuenta → Configuración de Fuentes o cambiar a EternalMangas / AnzManga / MangaPill / WeebCentral.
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
                  className="inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-semibold text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reintentar
                </button>
              </div>
            </div>
          </div>
        ) : !isPagedMode ? (
          <div
            className={`mx-auto max-w-2xl py-2 ${isWebtoonDivided ? 'space-y-2' : 'space-y-0'}`}
            style={{
              paddingLeft: `${sidePaddingPct}%`,
              paddingRight: `${sidePaddingPct}%`,
            }}
            onDoubleClick={() => {
              if (readerSettings.doubleTapToZoom && !readerSettings.disableZoom) {
                setZoomed((z) => !z);
              }
            }}
          >
            {pages.map((rawSrc, idx) => (
              <div
                key={`${idx}-${rawSrc}`}
                className={`relative overflow-hidden bg-[#111827] ${
                  zoomed && !readerSettings.disableZoom ? 'scale-[1.6] origin-top transition-transform' : 'transition-transform'
                }`}
              >
                {failedPages[idx] ? (
                  <div className="flex flex-col items-center justify-center gap-2 border border-white/10 py-14 text-center">
                    <AlertTriangle className="h-5 w-5 text-[#FFB800]" />
                    <p className="text-xs text-[#8A93A6]">
                      Error al cargar la página {idx + 1} (la fuente no responde o bloqueó hotlink/Referer)
                    </p>
                    <button
                      type="button"
                      onClick={() => retrySinglePage(idx)}
                      className="inline-flex items-center gap-1 rounded-lg bg-[#2D5BFF] px-3 py-1.5 text-xs font-semibold text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reintentar página {idx + 1}
                    </button>
                  </div>
                ) : (
                  <ProxyImage
                    src={getPageSrc(rawSrc, idx)}
                    referer={getPageReferer(rawSrc)}
                    sourceName={resolvedSourceName}
                    alt={`Página ${idx + 1}`}
                    loading={idx < 3 ? 'eager' : 'lazy'}
                    retryCount={pageRetries[idx] ?? 0}
                    onError={() => void handlePageError(rawSrc, idx)}
                    className={`mx-auto block w-full ${readerSettings.cropBorders ? 'object-cover' : ''}`}
                  />
                )}
              </div>
            ))}
          </div>
        ) : (
          <div
            className="flex h-full flex-col items-center justify-center p-4"
            style={{
              paddingLeft: `${sidePaddingPct}%`,
              paddingRight: `${sidePaddingPct}%`,
            }}
            onClick={(e) => {
              if (readerSettings.touchZones === 'disabled') return;
              const rect = e.currentTarget.getBoundingClientRect();
              const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
              const relY = (e.clientY - rect.top) / Math.max(1, rect.height);
              const invertH =
                readerSettings.invertTouchZones === 'horizontal' ||
                readerSettings.invertTouchZones === 'both';
              const invertV =
                readerSettings.invertTouchZones === 'vertical' ||
                readerSettings.invertTouchZones === 'both';
              let action: 'prev' | 'next' | null = null;
              if (readerSettings.touchZones === 'l-shape') {
                action = relY < 0.35 && relX < 0.65 ? 'prev' : relY > 0.65 || relX > 0.65 ? 'next' : null;
              } else if (relX < 0.35) {
                action = isRtlMode ? 'next' : 'prev';
              } else if (relX > 0.65) {
                action = isRtlMode ? 'prev' : 'next';
              }
              if (action && ((invertH && relY >= 0.35 && relY <= 0.65) || (invertV && (relY < 0.35 || relY > 0.65)))) {
                action = action === 'next' ? 'prev' : 'next';
              }
              if (action === 'next') {
                setCurrentPage((p) => Math.min(pages.length - 1, p + 1));
              } else if (action === 'prev') {
                setCurrentPage((p) => Math.max(0, p - 1));
              }
            }}
            onDoubleClick={() => {
              if (readerSettings.doubleTapToZoom && !readerSettings.disableZoom) {
                setZoomed((z) => !z);
              }
            }}
          >
            {failedPages[currentPage] ? (
              <div className="flex max-w-sm flex-col items-center justify-center gap-3 rounded-2xl border border-white/10 bg-[#1A2233] p-6 text-center">
                <AlertTriangle className="h-6 w-6 text-[#FFB800]" />
                <p className="text-xs text-[#8A93A6]">
                  No se pudo cargar la página {currentPage + 1}. Puede requerir cabeceras/Referer o reintento.
                </p>
                <button
                  type="button"
                  onClick={() => retrySinglePage(currentPage)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#2D5BFF] px-3 py-1.5 text-xs font-semibold text-white"
                >
                  <RefreshCw className="h-3.5 w-3.5" />
                  Reintentar página
                </button>
              </div>
            ) : (
              <ProxyImage
                src={getPageSrc(pages[currentPage], currentPage)}
                referer={getPageReferer(pages[currentPage])}
                sourceName={resolvedSourceName}
                alt={`Página ${currentPage + 1}`}
                loading="eager"
                retryCount={pageRetries[currentPage] ?? 0}
                onError={() => void handlePageError(pages[currentPage], currentPage)}
                className={`max-h-[78vh] w-auto rounded-lg object-contain transition-transform ${
                  zoomed && !readerSettings.disableZoom ? 'scale-[1.75]' : ''
                }`}
              />
            )}
            <div
              className="mt-4 flex items-center gap-4"
              onClick={(e) => e.stopPropagation()}
            >
              <button
                type="button"
                disabled={isRtlMode ? currentPage >= pages.length - 1 : currentPage <= 0}
                onClick={() =>
                  setCurrentPage((p) =>
                    isRtlMode ? Math.min(pages.length - 1, p + 1) : Math.max(0, p - 1),
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-3 py-1.5 text-xs text-white disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
                {isRtlMode ? 'Siguiente (RTL)' : 'Anterior'}
              </button>
              <span className="text-xs text-[#8A93A6]">
                Página {currentPage + 1} de {pages.length}
              </span>
              <button
                type="button"
                disabled={isRtlMode ? currentPage <= 0 : currentPage >= pages.length - 1}
                onClick={() =>
                  setCurrentPage((p) =>
                    isRtlMode ? Math.max(0, p - 1) : Math.min(pages.length - 1, p + 1),
                  )
                }
                className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-3 py-1.5 text-xs text-white disabled:opacity-40"
              >
                {isRtlMode ? 'Anterior' : 'Siguiente'}
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>

      {isAtEnd && !loading && pages.length > 0 && (
        <div className="fixed right-0 bottom-0 left-0 z-[60] bg-gradient-to-t from-[#0B0F1A] via-[#0B0F1A]/95 to-transparent px-4 pt-8 pb-4">
          <div className="mx-auto max-w-xl">
            <div className="flex gap-2.5">
              {nextChapter && onSelectChapter ? (
                <button
                  type="button"
                  onClick={handleNextChapter}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] py-3 text-sm font-bold text-white shadow-lg transition hover:bg-[#7C3AED]"
                >
                  <span>
                    {autoAdvanceCountdown !== null
                      ? `Siguiente capítulo (${autoAdvanceCountdown}s)`
                      : `Siguiente capítulo${nextChapter.chapter ? ` · Cap. ${formatCleanChapterNumber(nextChapter.chapter)}` : ''}`}
                  </span>
                  <ArrowRight className="h-4 w-4" />
                </button>
              ) : (
                <button
                  type="button"
                  onClick={() => void markChapterCompleted()}
                  className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#00D68F]/20 py-3 text-sm font-bold text-[#00D68F]"
                >
                  <Check className="h-4 w-4" />
                  <span>{marked ? 'Último capítulo leído' : 'Marcar último como leído'}</span>
                </button>
              )}
              {autoAdvanceCountdown !== null && (
                <button
                  type="button"
                  onClick={() => {
                    setAutoAdvanceCancelled(true);
                    setAutoAdvanceCountdown(null);
                  }}
                  className="rounded-xl bg-[#1A2233] px-3 py-3 text-xs font-semibold text-[#CBD5E1] hover:bg-[#232D42]"
                >
                  Pausar
                </button>
              )}
              <button
                type="button"
                onClick={onClose}
                aria-label="Cerrar lector"
                className="rounded-xl bg-[#1A2233] px-4 py-3 text-sm font-bold text-white hover:bg-[#232D42]"
              >
                <X className="h-4 w-4" />
              </button>
            </div>
            <p className="mt-2 text-center text-[11px] text-[#8A93A6]">
              Capítulo {cleanChapter} completado
              {nextChapter && onSelectChapter
                ? ` · ${readerSettings.autoAdvance && !autoAdvanceCancelled ? 'Auto-avance activo' : 'Toca para continuar'}`
                : ' · No hay más capítulos disponibles'}
            </p>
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
            setAutoAdvanceCancelled(false);
            setZoomed(false);
            setShowSettings(false);
          }}
        />
      )}
    </div>
  );
}
