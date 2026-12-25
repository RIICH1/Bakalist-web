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
import { resolveAniListMediaByTitle } from '../services/anime-relations';
import {
  extractBakaUpdatesId,
  findBakaUpdatesId,
  getSavedBakaUpdatesId,
  saveBakaUpdatesId,
  updateBakaUpdatesProgress,
} from '../services/baka-updates';
import { chapterDownloader } from '../services/chapter-downloader';
import { isChapterRead, markChapterAsRead } from '../services/chapter-progress';
import { getFavoriteSource } from '../services/favorite-source';
import {
  getActiveBakaUpdatesToken,
  queueMuRetry,
} from '../services/mu-sync-queue';
import { findAndAddSequel } from '../services/tracker-sync';
import { addXP, calculateChapterXP, updateStreak } from '../services/user-profile';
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
import { useBackButtonLayer, type BackLayerScope } from '../hooks/useBackButton';
import { getChapterStateKey, useAppStore } from '../store/appStore';
import type { ReaderChapterItem, SourceCustomHeaders } from '../types';
import { getRefererForSource } from './ProxyImage';
import { ReaderSettings } from './ReaderSettings';
import { ReaderPageContainer } from './reader/ReaderPageContainer';
import { ReaderProgressBar } from './reader/ReaderProgressBar';
import { ReaderToolbar } from './reader/ReaderToolbar';
import type { ChapterBlock } from './reader/WebtoonReader';

const makePageKey = (chapterKey: string, idx: number) => `${chapterKey}::${idx}`;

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
  active = true,
  backScope = 'global',
  onSelectChapter,
  onClose,
  onMarkRead,
  onRefreshMyList,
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
  active?: boolean;
  backScope?: BackLayerScope;
  onSelectChapter?: (next: ReaderChapterItem) => void;
  onClose: () => void;
  onMarkRead: (seriesId: number, chapter: number) => void;
  onRefreshMyList?: () => Promise<void> | void;
  onNotify?: (msg: string) => void;
}) {
  const [blocks, setBlocks] = useState<ChapterBlock[]>([]);
  const [activeBlockIdx, setActiveBlockIdx] = useState(0);
  const [loading, setLoading] = useState(true);
  const [loadingMore, setLoadingMore] = useState(false);
  const [error, setError] = useState<string | undefined>(undefined);
  const [requiresHeaders, setRequiresHeaders] = useState(false);
  const [currentPage, setCurrentPage] = useState(0);
  const [seekSignal, setSeekSignal] = useState(0);
  const [restoreSignal, setRestoreSignal] = useState(0);
  const [isAtEnd, setIsAtEnd] = useState(false);
  const [markedKeys, setMarkedKeys] = useState<Record<string, boolean>>({});
  const [failedPages, setFailedPages] = useState<Record<string, boolean>>({});
  const [pageRetries, setPageRetries] = useState<Record<string, number>>({});
  const [nativeImageFallbacks, setNativeImageFallbacks] = useState<Record<string, string>>({});
  const [solvingCf, setSolvingCf] = useState(false);
  const [cfProgress, setCfProgress] = useState<{ elapsed: number; total: number } | null>(null);
  const [slowLoadHint, setSlowLoadHint] = useState(false);
  const [showSettings, setShowSettings] = useState(false);
  const [toolbarVisible, setToolbarVisible] = useState(true);

  const seriesSettingsKey = mangaKey || String(seriesId);
  const initialChapterKey = `${seriesSettingsKey}::${chapterId || ''}::${chapterUrl || ''}::${chapter}`;
  const [readerSettings, setReaderSettings] = useState<ReaderSettingsData>(() =>
    getReaderSettings(seriesSettingsKey),
  );
  useEffect(() => {
    setReaderSettings(getReaderSettings(seriesSettingsKey));
  }, [seriesSettingsKey]);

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

  const isPagedMode =
    effectiveSettings.readingMode === 'ltr' ||
    effectiveSettings.readingMode === 'rtl';
  const isRtlMode = effectiveSettings.readingMode === 'rtl';
  const isWebtoonMode =
    effectiveSettings.readingMode === 'webtoon' ||
    effectiveSettings.readingMode === 'webtoon-divided' ||
    effectiveSettings.readingMode === 'original';

  // Keep refs fresh so async observers & appends always read latest data
  const blocksRef = useRef<ChapterBlock[]>(blocks);
  useEffect(() => {
    blocksRef.current = blocks;
  }, [blocks]);

  const attemptedNativeRef = useRef<Record<string, boolean>>({});
  const finalizedChaptersRef = useRef<Set<string>>(new Set());
  const restoredChapterRef = useRef<string | null>(null);
  const loadingMoreRef = useRef(false);
  const loadingNextPagedRef = useRef(false);
  const failedAppendKeyRef = useRef<string | null>(null);
  const endToastShownRef = useRef<string | null>(null);
  const sequelCheckedRef = useRef<Set<string>>(new Set());
  const completionToastShownRef = useRef<Set<string>>(new Set());
  const blobUrlsRef = useRef<string[]>([]);

  const onSelectChapterRef = useRef(onSelectChapter);
  const onMarkReadRef = useRef(onMarkRead);
  const onRefreshMyListRef = useRef(onRefreshMyList);
  const onNotifyRef = useRef(onNotify);
  useEffect(() => {
    onSelectChapterRef.current = onSelectChapter;
  }, [onSelectChapter]);
  useEffect(() => {
    onMarkReadRef.current = onMarkRead;
  }, [onMarkRead]);
  useEffect(() => {
    onRefreshMyListRef.current = onRefreshMyList;
  }, [onRefreshMyList]);
  useEffect(() => {
    onNotifyRef.current = onNotify;
  }, [onNotify]);

  // Normalize chapters in ascending numeric order
  const sortedChapters = useMemo<ReaderChapterItem[]>(() => {
    if (!chapters || chapters.length === 0) return [];
    return [...chapters].sort((a, b) => a.chapter - b.chapter);
  }, [chapters]);

  const findNextChapterAfter = useCallback(
    (ref: { chapterId?: string; chapterUrl?: string; chapter: number }): ReaderChapterItem | null => {
      if (sortedChapters.length === 0) return null;
      const exactIdx = sortedChapters.findIndex(
        (c) =>
          (ref.chapterId && c.chapterId && c.chapterId === ref.chapterId) ||
          (ref.chapterUrl && c.chapterUrl && c.chapterUrl === ref.chapterUrl),
      );
      if (exactIdx >= 0) {
        return sortedChapters[exactIdx + 1] ?? null;
      }
      const numIdx = sortedChapters.findIndex((c) => c.chapter === ref.chapter);
      if (numIdx >= 0) {
        return sortedChapters[numIdx + 1] ?? null;
      }
      return sortedChapters.find((c) => c.chapter > ref.chapter) ?? null;
    },
    [sortedChapters],
  );

  const findPrevChapterBefore = useCallback(
    (ref: { chapterId?: string; chapterUrl?: string; chapter: number }): ReaderChapterItem | null => {
      if (sortedChapters.length === 0) return null;
      const exactIdx = sortedChapters.findIndex(
        (c) =>
          (ref.chapterId && c.chapterId && c.chapterId === ref.chapterId) ||
          (ref.chapterUrl && c.chapterUrl && c.chapterUrl === ref.chapterUrl),
      );
      if (exactIdx >= 0) {
        return sortedChapters[exactIdx - 1] ?? null;
      }
      const numIdx = sortedChapters.findIndex((c) => c.chapter === ref.chapter);
      if (numIdx >= 0) {
        return sortedChapters[numIdx - 1] ?? null;
      }
      return [...sortedChapters].reverse().find((c) => c.chapter < ref.chapter) ?? null;
    },
    [sortedChapters],
  );

  const activeBlock = blocks[activeBlockIdx] ?? blocks[0] ?? null;
  const lastBlock = blocks[blocks.length - 1] ?? null;
  const hasMoreAfterLast = useMemo(
    () => (lastBlock ? Boolean(findNextChapterAfter(lastBlock)) : false),
    [findNextChapterAfter, lastBlock],
  );
  const prevForActive = useMemo(
    () => (activeBlock ? findPrevChapterBefore(activeBlock) : null),
    [activeBlock, findPrevChapterBefore],
  );
  const nextForActive = useMemo(
    () => (activeBlock ? findNextChapterAfter(activeBlock) : null),
    [activeBlock, findNextChapterAfter],
  );

  // Resolve favorite source (if user favorited one for this series) and prefer its bakaUpdatesId
  const favoriteSourceRecord = useMemo(
    () => getFavoriteSource(seriesSettingsKey) ?? (seriesId > 0 ? getFavoriteSource(String(seriesId)) : null),
    [seriesId, seriesSettingsKey],
  );

  // Audit MangaUpdates series ID & token once per series open
  const resolvedSeriesBuId = useMemo(
    () =>
      extractBakaUpdatesId(favoriteSourceRecord?.bakaUpdatesId) ??
      extractBakaUpdatesId(seriesId > 0 ? seriesId : null) ??
      extractBakaUpdatesId(mangaKey),
    [favoriteSourceRecord?.bakaUpdatesId, mangaKey, seriesId],
  );
  useEffect(() => {
    console.log(
      '[Series] bakaUpdatesId=',
      resolvedSeriesBuId,
      'favoriteSource=',
      favoriteSourceRecord?.sourceId ?? null,
      'title=',
      title,
      'token=',
      Boolean(getActiveBakaUpdatesToken()),
    );
  }, [favoriteSourceRecord?.sourceId, resolvedSeriesBuId, title]);

  useEffect(() => {
    setReaderSettings(getReaderSettings(seriesSettingsKey));
  }, [seriesSettingsKey]);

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

  // Auto-hide toolbar after 3.5s while reading
  useEffect(() => {
    if (!toolbarVisible || showSettings || loading || !activeBlock || activeBlock.pages.length === 0) {
      return;
    }
    const timer = window.setTimeout(() => {
      setToolbarVisible(false);
    }, 3500);
    return () => window.clearTimeout(timer);
  }, [activeBlock, loading, showSettings, toolbarVisible]);

  useEffect(() => {
    if (!loading) {
      setSlowLoadHint(false);
      return;
    }
    const timer = window.setTimeout(() => setSlowLoadHint(true), 5000);
    return () => window.clearTimeout(timer);
  }, [loading]);

  // Flush pending debounced read position on hide / pagehide / unmount
  useEffect(() => {
    const handleFlush = () => flushReadPosition();
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') flushReadPosition();
    };
    window.addEventListener('pagehide', handleFlush);
    document.addEventListener('visibilitychange', handleVisibilityChange);
    return () => {
      window.removeEventListener('pagehide', handleFlush);
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      flushReadPosition();
    };
  }, []);

  const fetchChapterBlock = useCallback(
    async (
      target: ReaderChapterItem,
      forceRefresh = false,
    ): Promise<{
      block: ChapterBlock | null;
      error?: string;
      requiresHeaders?: boolean;
      resolvedSourceName: string;
    }> => {
      const targetStateKey = getChapterStateKey({
        url: target.chapterUrl,
        id: target.chapterId,
        sourceId: target.sourceId,
        number: target.chapter,
        title: target.title || title,
      });
      const targetChapterKey = `${seriesSettingsKey}::${target.chapterId || ''}::${target.chapterUrl || ''}::${target.chapter}`;
      const targetChapterId = target.chapterId || targetStateKey;
      const targetNumber = formatCleanChapterNumber(target.chapter);

      if (!forceRefresh) {
        const localMeta = await chapterDownloader.findLocalChapter({
          mangaId: mangaKey,
          seriesId,
          mangaTitle: title,
          sourceId: target.sourceId,
          chapterNumber: target.chapter,
          chapterId: target.chapterId,
          chapterUrl: target.chapterUrl,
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
            return {
              block: {
                chapterKey: targetChapterKey,
                chapterId: targetChapterId,
                chapterStateKey: targetStateKey,
                chapterNumber: targetNumber,
                chapter: target.chapter,
                sourceId: target.sourceId,
                sourceName: localMeta.sourceName || target.sourceName || target.sourceId,
                chapterUrl: target.chapterUrl,
                baseUrl: target.baseUrl,
                pages: assets.map((a) => a.src),
                localAssets: assets,
                isOfflineMode: true,
              },
              resolvedSourceName: localMeta.sourceName || target.sourceName || target.sourceId,
            };
          }
        }
      }

      const effectiveSourceId = target.sourceId || favoriteSourceRecord?.sourceId || sourceId;
      const effectiveBaseUrl =
        target.baseUrl ||
        (effectiveSourceId === favoriteSourceRecord?.sourceId ? favoriteSourceRecord?.baseUrl : undefined);

      const res = await fetchReaderPages({
        seriesId,
        chapter: target.chapter,
        sourceId: effectiveSourceId,
        chapterUrl: target.chapterUrl,
        baseUrl: effectiveBaseUrl,
        customHeaders,
        forceRefresh,
      });
      const resSourceName =
        res.sourceName ||
        target.sourceName ||
        (effectiveSourceId === favoriteSourceRecord?.sourceId ? favoriteSourceRecord?.sourceName : undefined) ||
        effectiveSourceId;
      if (res.pages.length === 0) {
        return {
          block: null,
          error: res.error,
          requiresHeaders: Boolean(res.requiresHeaders),
          resolvedSourceName: resSourceName,
        };
      }
      return {
        block: {
          chapterKey: targetChapterKey,
          chapterId: targetChapterId,
          chapterStateKey: targetStateKey,
          chapterNumber: targetNumber,
          chapter: target.chapter,
          sourceId: target.sourceId,
          sourceName: resSourceName,
          chapterUrl: target.chapterUrl,
          baseUrl: target.baseUrl,
          pages: res.pages,
          extensionHeaders: res.headers ?? {},
          isOfflineMode: false,
        },
        resolvedSourceName: resSourceName,
      };
    },
    [customHeaders, favoriteSourceRecord, mangaKey, seriesId, seriesSettingsKey, sourceId, title],
  );

  // Initial load for the externally selected chapter
  const loadInitialChapter = useCallback(
    async (forceRefresh = false) => {
      setLoading(true);
      setError(undefined);
      setRequiresHeaders(false);
      setBlocks([]);
      setActiveBlockIdx(0);
      setCurrentPage(0);
      setIsAtEnd(false);
      setToolbarVisible(true);
      setFailedPages({});
      setPageRetries({});
      setNativeImageFallbacks({});
      attemptedNativeRef.current = {};
      loadingNextPagedRef.current = false;
      failedAppendKeyRef.current = null;
      endToastShownRef.current = null;
      revokeBlobUrls();

      try {
        const result = await fetchChapterBlock(
          {
            chapterId,
            chapter,
            title,
            sourceId,
            sourceName,
            chapterUrl,
            baseUrl,
          },
          forceRefresh,
        );
        if (result.block) {
          setBlocks([result.block]);
        } else {
          setRequiresHeaders(Boolean(result.requiresHeaders));
          setError(result.error);
        }
      } finally {
        setLoading(false);
      }
    },
    [
      baseUrl,
      chapter,
      chapterId,
      chapterUrl,
      fetchChapterBlock,
      revokeBlobUrls,
      sourceId,
      sourceName,
      title,
    ],
  );

  useEffect(() => {
    void loadInitialChapter();
  }, [initialChapterKey, loadInitialChapter]);

  // Restore exact saved reading page (online & offline) for the initial opened block
  useEffect(() => {
    const first = blocks[0];
    if (loading || !first) return;
    if (restoredChapterRef.current === first.chapterKey) return;

    let cancelled = false;
    (async () => {
      const saved = await getReadPositionAsync(seriesSettingsKey, first.chapterId);
      if (cancelled || restoredChapterRef.current === first.chapterKey) return;
      restoredChapterRef.current = first.chapterKey;

      const alreadyRead =
        isChapterRead(seriesSettingsKey, first.chapterId) ||
        isChapterRead(seriesSettingsKey, first.chapterStateKey) ||
        (seriesId > 0 && isChapterRead(String(seriesId), first.chapterId)) ||
        (seriesId > 0 && isChapterRead(String(seriesId), first.chapterStateKey));

      if (!alreadyRead && saved && saved.page > 0 && saved.page < first.pages.length) {
        setActiveBlockIdx(0);
        setCurrentPage(saved.page);
        setRestoreSignal((s) => s + 1);
      }
    })();

    return () => {
      cancelled = true;
    };
  }, [blocks, loading, seriesId, seriesSettingsKey]);

  // Mark a chapter block as read locally, clear its saved position, and sync to MangaUpdates immediately
  const finalizeChapter = useCallback(
    async (block: ChapterBlock) => {
      if (finalizedChaptersRef.current.has(block.chapterKey)) return;
      finalizedChaptersRef.current.add(block.chapterKey);

      const readAt = new Date().toISOString();
      const progressPayload = {
        chapterId: block.chapterId,
        chapterNumber: block.chapterNumber,
        readAt,
        pagesRead: block.pages.length,
        totalPages: block.pages.length,
        seriesTitle: title,
      };

      // 1. Mark read locally (both mangaKey and numeric seriesId)
      if (mangaKey) {
        markChapterAsRead({ seriesId: mangaKey, ...progressPayload });
        useAppStore.getState().setChapterState(mangaKey, block.chapterStateKey, { read: true });
      }
      if (seriesId > 0 && String(seriesId) !== mangaKey) {
        markChapterAsRead({ seriesId: String(seriesId), ...progressPayload });
      }

      // 2. Clear saved position so rereading starts from page 1
      clearReadPosition(seriesSettingsKey, block.chapterId);

      // 3. Update local MyList, RPG XP, daily streak, and mark UI badge
      setMarkedKeys((prev) => ({ ...prev, [block.chapterKey]: true }));
      const xpGained = calculateChapterXP({
        pageCount: block.pages.length,
        seriesType,
        countryCode,
      });
      const rpgRes = addXP(xpGained);
      updateStreak();
      console.log(`[RPG] +${xpGained} XP por leer ${title} cap ${block.chapterNumber}`);
      onMarkReadRef.current(seriesId, block.chapter);
      if (rpgRes.leveledUp) {
        onNotifyRef.current?.(`🎉 ¡Subiste al nivel ${rpgRes.profile.level}!`);
      } else {
        onNotifyRef.current?.(`Capítulo ${block.chapterNumber} leído (+${xpGained} XP)`);
      }

      // 4. Auto-sync to MangaUpdates with step-by-step [MU:1]-[MU:6] diagnostics
      const favLatest =
        getFavoriteSource(seriesSettingsKey) ??
        (seriesId > 0 ? getFavoriteSource(String(seriesId)) : null);
      let buId =
        extractBakaUpdatesId(favLatest?.bakaUpdatesId) ??
        resolvedSeriesBuId ??
        getSavedBakaUpdatesId(seriesSettingsKey) ??
        (seriesId > 0 ? getSavedBakaUpdatesId(String(seriesId)) : null);
      const token = getActiveBakaUpdatesToken();

      console.log('[MU:1] finalizeChapter llamado', {
        seriesId,
        seriesSettingsKey,
        seriesTitle: title,
        bakaUpdatesId: buId,
        chapterNumber: block.chapterNumber,
        hasToken: Boolean(token),
        listId,
      });

      if (!buId) {
        console.warn('[MU:2] ❌ bakaUpdatesId es UNDEFINED — resolviendo por título:', title);
        buId = await findBakaUpdatesId(title);
        console.log('[MU:2] resolveBakaUpdatesId=', buId);
        if (buId) {
          saveBakaUpdatesId(seriesSettingsKey, buId);
          if (seriesId > 0) saveBakaUpdatesId(String(seriesId), buId);
        } else {
          console.error('[MU:2] ❌ No se pudo resolver bakaUpdatesId para:', title);
          return;
        }
      }

      if (typeof navigator !== 'undefined' && navigator.onLine === false) {
        console.warn('[MU:3] Offline — encolando sync:', buId, block.chapterNumber);
        queueMuRetry(buId, block.chapterNumber, listId);
        return;
      }

      if (!token) {
        console.error('[MU:3] ❌ Sin token ni sesión MU — usuario debe loguearse');
        queueMuRetry(buId, block.chapterNumber, listId);
        onNotifyRef.current?.('⚠️ Reconectá MangaUpdates en Ajustes');
        return;
      }

      try {
        const res = await updateBakaUpdatesProgress(token, buId, block.chapterNumber, listId);
        if (res.ok) {
          onNotifyRef.current?.(
            res.addedToList
              ? `Capítulo ${block.chapterNumber} añadido a MangaUpdates ✓`
              : `Capítulo ${block.chapterNumber} subido a MangaUpdates ✓`,
          );
          await onRefreshMyListRef.current?.();
        } else if (res.authError) {
          console.error('[MU:6] ❌ Auth error:', res.status, res.error);
          onNotifyRef.current?.('⚠️ Reconectá MangaUpdates en Ajustes');
          queueMuRetry(buId, block.chapterNumber, listId);
        } else {
          console.warn('[MU:6] ❌ Sync no completado, encolado:', res.status, res.error);
          queueMuRetry(buId, block.chapterNumber, listId);
        }
      } catch (e) {
        console.error('[MU:6] ❌ Excepción:', e);
        queueMuRetry(buId, block.chapterNumber, listId);
      }

      // 5. Smart finale: if this is the last chapter, check AniList for a direct MANGA sequel
      const isLastChapter =
        sortedChapters.length > 0 && !findNextChapterAfter(block);
      if (isLastChapter && !sequelCheckedRef.current.has(block.chapterKey)) {
        sequelCheckedRef.current.add(block.chapterKey);
        try {
          const aniListMangaId = await resolveAniListMediaByTitle(title, 'MANGA');
          const sequelResult = aniListMangaId
            ? await findAndAddSequel(aniListMangaId, 'MANGA', 'plan_to_watch')
            : null;
          let msg = `✓ ${title} completado`;
          if (sequelResult?.added) {
            msg += ` · ${sequelResult.sequelTitle} agregado a tu lista`;
          } else if (sequelResult?.alreadyInList) {
            msg += ` · ${sequelResult.sequelTitle} ya está en tu lista`;
          }
          completionToastShownRef.current.add(block.chapterKey);
          onNotifyRef.current?.(msg);
        } catch (e) {
          console.error('[Final] Error buscando secuela manga:', e);
        }
      }
    },
    [
      countryCode,
      findNextChapterAfter,
      listId,
      mangaKey,
      resolvedSeriesBuId,
      seriesId,
      seriesSettingsKey,
      seriesType,
      sortedChapters.length,
      title,
    ],
  );

  // Continuous Mihon-style append triggered by WebtoonReader sentinel (rootMargin 600px) — zero buttons, zero setTimeout
  const appendNextChapter = useCallback(async () => {
    if (loadingMoreRef.current) return;
    const currentBlocks = blocksRef.current;
    const last = currentBlocks[currentBlocks.length - 1];
    if (!last) return;

    const next = findNextChapterAfter(last);
    if (!next) {
      await finalizeChapter(last);
      if (
        endToastShownRef.current !== last.chapterKey &&
        !completionToastShownRef.current.has(last.chapterKey)
      ) {
        endToastShownRef.current = last.chapterKey;
        onNotifyRef.current?.('Fin de la serie ✓');
      }
      return;
    }

    const nextChapterKey = `${seriesSettingsKey}::${next.chapterId || ''}::${next.chapterUrl || ''}::${next.chapter}`;
    if (currentBlocks.some((b) => b.chapterKey === nextChapterKey)) return;
    if (failedAppendKeyRef.current === nextChapterKey) return;

    loadingMoreRef.current = true;
    setLoadingMore(true);
    try {
      const result = await fetchChapterBlock(next);
      if (result.block) {
        setBlocks((prev) =>
          prev.some((b) => b.chapterKey === result.block!.chapterKey)
            ? prev
            : [...prev, result.block!],
        );
      } else {
        failedAppendKeyRef.current = nextChapterKey;
        console.warn('[Reader] no se pudo precargar el siguiente capítulo:', result.error);
      }
    } catch (e) {
      failedAppendKeyRef.current = nextChapterKey;
      console.error('[Reader] append falló', e);
    } finally {
      loadingMoreRef.current = false;
      setLoadingMore(false);
    }
  }, [fetchChapterBlock, finalizeChapter, findNextChapterAfter, seriesSettingsKey]);

  const handleBlockPassed = useCallback(
    (block: ChapterBlock) => {
      void finalizeChapter(block);
    },
    [finalizeChapter],
  );

  const handleVisibleBlockPage = useCallback(
    (blockIdx: number, pageIdx: number) => {
      const block = blocksRef.current[blockIdx];
      if (!block) return;
      setActiveBlockIdx(blockIdx);
      setCurrentPage(pageIdx);

      // Save exact page position per chapter block (localStorage + IndexedDB, debounced 400ms)
      if (
        restoredChapterRef.current &&
        !finalizedChaptersRef.current.has(block.chapterKey)
      ) {
        setReadPosition(
          seriesSettingsKey,
          block.chapterId,
          pageIdx,
          effectiveSettings.readingMode,
        );
      }
    },
    [effectiveSettings.readingMode, seriesSettingsKey],
  );

  // In paged modes (LTR/RTL/Vertical), finalize when reaching last page
  useEffect(() => {
    if (isWebtoonMode || loading || !activeBlock || activeBlock.pages.length === 0) return;
    if (isPagedMode) {
      const atEnd = currentPage >= activeBlock.pages.length - 1;
      setIsAtEnd(atEnd);
      if (atEnd) {
        void finalizeChapter(activeBlock);
      }
    } else if (isAtEnd) {
      void finalizeChapter(activeBlock);
    }
  }, [activeBlock, currentPage, finalizeChapter, isAtEnd, isPagedMode, isWebtoonMode, loading]);

  const handleBackClose = useCallback(() => {
    if (showSettings) {
      setShowSettings(false);
      return;
    }
    console.log('[Reader] Cerrando por back button');
    if (
      activeBlock &&
      restoredChapterRef.current &&
      !finalizedChaptersRef.current.has(activeBlock.chapterKey)
    ) {
      setReadPosition(
        seriesSettingsKey,
        activeBlock.chapterId,
        currentPage,
        effectiveSettings.readingMode,
      );
    }
    flushReadPosition();
    onClose();
  }, [activeBlock, currentPage, effectiveSettings.readingMode, onClose, seriesSettingsKey, showSettings]);

  useBackButtonLayer('reader', active, handleBackClose, backScope);

  // Keyboard navigation
  useEffect(() => {
    if (!active) return;
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        if (showSettings) setShowSettings(false);
        else handleBackClose();
        return;
      }
      if (showSettings || loading || !activeBlock || activeBlock.pages.length === 0) return;
      if (isPagedMode) {
        if (e.key === 'ArrowRight') {
          setCurrentPage((p) =>
            isRtlMode ? Math.max(0, p - 1) : Math.min(activeBlock.pages.length - 1, p + 1),
          );
        } else if (e.key === 'ArrowLeft') {
          setCurrentPage((p) =>
            isRtlMode ? Math.min(activeBlock.pages.length - 1, p + 1) : Math.max(0, p - 1),
          );
        }
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [active, activeBlock, handleBackClose, isPagedMode, isRtlMode, loading, showSettings]);

  const getPageSrc = useCallback(
    (block: ChapterBlock, rawSrc: string, idx: number): string => {
      const pk = makePageKey(block.chapterKey, idx);
      if (nativeImageFallbacks[pk]) return nativeImageFallbacks[pk];
      return rawSrc;
    },
    [nativeImageFallbacks],
  );

  const getPageReferer = useCallback(
    (block: ChapterBlock, rawSrc: string): string | undefined => {
      const customRef = customHeaders?.referer?.trim();
      if (customRef) return customRef;
      return getRefererForSource(block.sourceName, block.baseUrl, rawSrc);
    },
    [customHeaders?.referer],
  );

  const handlePageError = useCallback(
    async (block: ChapterBlock, rawSrc: string, idx: number) => {
      const pk = makePageKey(block.chapterKey, idx);
      if (
        block.isOfflineMode &&
        !attemptedNativeRef.current[pk] &&
        block.localAssets?.[idx]
      ) {
        attemptedNativeRef.current[pk] = true;
        const blobFallback = await chapterDownloader.readLocalPageBlobUrl(
          block.localAssets[idx].path,
          block.localAssets[idx].mimeType,
        );
        if (blobFallback) {
          blobUrlsRef.current.push(blobFallback);
          setNativeImageFallbacks((prev) => ({ ...prev, [pk]: blobFallback }));
          return;
        }
      }

      if (
        isNativeRuntime() &&
        !attemptedNativeRef.current[pk] &&
        rawSrc.startsWith('http')
      ) {
        attemptedNativeRef.current[pk] = true;
        const cfSession =
          getCachedCfSession(rawSrc) ||
          (block.baseUrl ? getCachedCfSession(block.baseUrl) : null);
        const isMdUrl = (() => {
          const lower = rawSrc.toLowerCase();
          return lower.includes('mangadex.org') || lower.includes('mangadex.network');
        })();
        const nativeHeaders: Record<string, string> = {};
        const extHeaders = block.extensionHeaders ?? {};
        let extRef: string | undefined;
        let extUa: string | undefined;
        let extCookie: string | undefined;
        for (const [k, v] of Object.entries(extHeaders)) {
          const lowerK = k.toLowerCase();
          if (lowerK === 'referer') {
            extRef = v;
          } else if (lowerK === 'user-agent') {
            extUa = v;
          } else if (lowerK === 'cookie') {
            extCookie = v;
          } else if (v) {
            nativeHeaders[k] = v;
          }
        }
        const ref = isMdUrl
          ? customHeaders?.referer?.trim() || ''
          : customHeaders?.referer?.trim() ||
            extRef ||
            getRefererForSource(block.sourceName, block.baseUrl, rawSrc) ||
            '';
        if (ref) nativeHeaders.Referer = ref;
        const ua =
          customHeaders?.userAgent?.trim() ||
          cfSession?.userAgent ||
          extUa;
        if (ua) nativeHeaders['User-Agent'] = ua;
        const ck =
          customHeaders?.cookie?.trim() ||
          cfSession?.cookie ||
          extCookie;
        if (ck) nativeHeaders.Cookie = ck;
        const objUrl = await fetchNativeImageObjectUrl(rawSrc, nativeHeaders);
        if (objUrl) {
          blobUrlsRef.current.push(objUrl);
          setNativeImageFallbacks((prev) => ({ ...prev, [pk]: objUrl }));
          return;
        }
      }
      setFailedPages((prev) => ({ ...prev, [pk]: true }));
    },
    [customHeaders],
  );

  const retrySinglePage = useCallback((block: ChapterBlock, idx: number) => {
    const pk = makePageKey(block.chapterKey, idx);
    attemptedNativeRef.current[pk] = false;
    setNativeImageFallbacks((prev) => {
      if (!prev[pk]) return prev;
      const next = { ...prev };
      delete next[pk];
      return next;
    });
    setFailedPages((prev) => ({ ...prev, [pk]: false }));
    setPageRetries((prev) => ({ ...prev, [pk]: (prev[pk] ?? 0) + 1 }));
  }, []);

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
        await loadInitialChapter(true);
      } else if (res.error && !res.cancelled) {
        setError(res.error);
      }
    } finally {
      setSolvingCf(false);
      setCfProgress(null);
    }
  }

  const handleSeekPage = useCallback(
    (page: number) => {
      handleVisibleBlockPage(activeBlockIdx, page);
      setSeekSignal((s) => s + 1);
    },
    [activeBlockIdx, handleVisibleBlockPage],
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

  const handlePrevChapter = useCallback(() => {
    if (prevForActive && onSelectChapterRef.current) {
      onSelectChapterRef.current(prevForActive);
    }
  }, [prevForActive]);

  const handleNextChapter = useCallback(async () => {
    if (loadingNextPagedRef.current) return;
    console.log('[Reader] loadNextChapter', {
      currentChapterId: activeBlock?.chapterId ?? chapterId ?? null,
      currentChapterNumber: activeBlock?.chapterNumber ?? chapter,
      hasNextChapter: Boolean(nextForActive),
      chaptersLength: sortedChapters.length,
    });
    if (!nextForActive) {
      if (activeBlock) {
        await finalizeChapter(activeBlock);
        if (
          endToastShownRef.current !== activeBlock.chapterKey &&
          !completionToastShownRef.current.has(activeBlock.chapterKey)
        ) {
          endToastShownRef.current = activeBlock.chapterKey;
          onNotifyRef.current?.('Fin de la serie ✓');
        }
      }
      return;
    }

    loadingNextPagedRef.current = true;
    try {
      if (activeBlock) {
        await finalizeChapter(activeBlock);
      }
      if (onSelectChapterRef.current) {
        onSelectChapterRef.current(nextForActive);
      } else {
        const res = await fetchChapterBlock(nextForActive);
        if (res.block) {
          setBlocks([res.block]);
          setActiveBlockIdx(0);
          setCurrentPage(0);
          setIsAtEnd(false);
          setSeekSignal((s) => s + 1);
          loadingNextPagedRef.current = false;
        } else {
          onNotifyRef.current?.(res.error || 'No se pudo cargar el siguiente capítulo');
          loadingNextPagedRef.current = false;
        }
      }
    } catch (e) {
      console.error('[Reader] loadNextChapter falló', e);
      loadingNextPagedRef.current = false;
    }
  }, [
    activeBlock,
    chapter,
    chapterId,
    fetchChapterBlock,
    finalizeChapter,
    nextForActive,
    sortedChapters.length,
  ]);

  const toolbarChapter = activeBlock?.chapterNumber ?? formatCleanChapterNumber(chapter);
  const toolbarSource = activeBlock?.sourceName ?? (sourceName || sourceId);
  const toolbarTotalPages = activeBlock?.pages.length ?? 0;
  const toolbarIsOffline = Boolean(activeBlock?.isOfflineMode);
  const toolbarMarked = activeBlock ? Boolean(markedKeys[activeBlock.chapterKey]) : false;
  const toolbarChapterUrl = activeBlock?.chapterUrl ?? chapterUrl;

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-black">
      <ReaderToolbar
        visible={toolbarVisible || loading || toolbarTotalPages === 0}
        title={title}
        cleanChapter={toolbarChapter}
        sourceName={toolbarSource}
        currentPage={currentPage}
        totalPages={toolbarTotalPages}
        isOfflineMode={toolbarIsOffline}
        marked={toolbarMarked}
        isAtEnd={isAtEnd}
        isPagedMode={isPagedMode}
        chapterUrl={toolbarChapterUrl}
        onClose={onClose}
        onMarkRead={() => {
          if (activeBlock) void finalizeChapter(activeBlock);
        }}
        onQuickToggleMode={handleQuickToggleMode}
        onOpenSettings={() => setShowSettings(true)}
      />

      {toolbarIsOffline && toolbarVisible && (
        <div className="fixed top-[68px] right-0 left-0 z-20 flex items-center justify-between gap-2 bg-[#00D68F]/15 px-3 py-1.5 text-[11px] text-[#34D399] backdrop-blur-sm">
          <span className="inline-flex items-center gap-1.5 font-semibold">
            <HardDrive className="h-3.5 w-3.5 shrink-0" />
            Modo offline · Guardado localmente
          </span>
          {toolbarChapterUrl && (
            <button
              type="button"
              onClick={() => void loadInitialChapter(true)}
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
              Cargando imágenes desde {toolbarSource}...
            </p>
            {slowLoadHint && (
              <p className="max-w-xs text-xs text-[#6EA8FF]">
                Servidor iniciando o sitio protegido, espera hasta 30–60s...
              </p>
            )}
          </div>
        ) : blocks.length === 0 ? (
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
                  onClick={() => void loadInitialChapter(true)}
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
            blocks={blocks}
            activeBlockIdx={activeBlockIdx}
            currentPage={currentPage}
            seekSignal={seekSignal}
            restoreSignal={restoreSignal}
            loadingMore={loadingMore}
            hasMoreChapters={hasMoreAfterLast}
            hasPrevChapter={Boolean(prevForActive && onSelectChapter)}
            failedPages={failedPages}
            pageRetries={pageRetries}
            getPageSrc={getPageSrc}
            getPageReferer={getPageReferer}
            onPageError={(block, rawSrc, idx) => void handlePageError(block, rawSrc, idx)}
            onRetryPage={retrySinglePage}
            onVisibleBlockPage={handleVisibleBlockPage}
            onBlockPassed={handleBlockPassed}
            onReachEnd={() => void appendNextChapter()}
            onReachEndChange={setIsAtEnd}
            onNextChapter={() => void handleNextChapter()}
            onPrevChapter={handlePrevChapter}
            onToggleToolbar={handleToggleToolbar}
          />
        )}
      </div>

      {!loading && activeBlock && activeBlock.pages.length > 0 && (
        <ReaderProgressBar
          visible={toolbarVisible}
          current={currentPage}
          total={activeBlock.pages.length}
          isRtl={isRtlMode}
          hasPrevChapter={Boolean(prevForActive && onSelectChapter)}
          hasNextChapter={Boolean(nextForActive && onSelectChapter)}
          onSeek={handleSeekPage}
          onPrevChapter={handlePrevChapter}
          onNextChapter={() => void handleNextChapter()}
        />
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
