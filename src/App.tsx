import { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { BookOpen, ChevronRight, Clapperboard, Download, Settings, X } from 'lucide-react';
import {
  cacheExtensionIcon,
  clearSession,
  fetchExploreSeries,
  fetchRanking,
  fetchReleases,
  getStoredToken,
  getStoredUser,
  loadInstalledSources,
  loadLocalMyList,
  loadRpgState,
  loadSettings,
  safeExternalUrl,
  saveInstalledSources,
  saveLocalMyList,
  saveRpgState,
  saveSettings,
  syncMyListFromServer,
  updateEntryRemote,
  verifySession,
} from './api';
import { useBackButton, type BackLayerScope } from './hooks/useBackButton';
import { useActiveBackgroundSearches } from './hooks/useBackgroundSearch';
import { useExtensionUpdates } from './hooks/useExtensionUpdates';
import { useMode, type AppMode } from './hooks/useMode';
import { isSensitiveExtension, rememberCachedExtension } from './keiyoushiClient';
import { queryClient } from './lib/queryClient';
import { loadOfflinePayload } from './muClient';
import { isNativeRuntime } from './nativeHttp';
import { getOriginFlag } from './origin';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from './sensitive';
import type { SearchJob } from './services/background-search';
import { loadBakalistBridgeExtensions } from './services/bakalistBridge';
import { saveSeriesProgress } from './services/chapter-progress';
import { enrichSourcesWithNativeApkMetadata } from './services/extension-discovery';
import { removeSourceFromFavorites } from './services/manga-sources';
import { bulkSyncMangaUpdates } from './services/mu-bulk-sync';
import { isSeriesUnregistered } from './services/releases';
import { useAppStore } from './store/appStore';
import {
  autoCleanupResidualApksOnStartup,
  checkGithubLatestRelease,
  downloadAndLaunchApkInstaller,
  formatVersionDisplay,
  notifyUpdateAvailableLocal,
  subscribeUpdateNotificationTap,
  type ReleaseCheckResult,
} from './updater';
import { OfflineIndicator } from './components/OfflineIndicator';
import type {
  AccountSettings,
  CatalogSourceItem,
  MyListItem,
  RankingItem,
  ReaderChapterItem,
  ReaderOpenPayload,
  ReleaseItem,
  RpgState,
  SeriesDetail,
  SeriesItem,
  SeriesPreview,
  UserProfile,
  ViewMode,
} from './types';
import { flushMuQueue } from './services/mu-sync-queue';
import { migrateAddedAt, setAddedAt } from './services/mylist-storage';
import { migrateLocalTrackerToOnline } from './services/tracker-migrate';
import { cleanupDisposableCaches } from './utils/safeStorage';
import { AccountScreen } from './components/AccountScreen';
import { AgendaScreen } from './components/AgendaScreen';
import { AnimeAdded } from './components/AnimeAdded';
import { AnimeDiscover } from './components/AnimeDiscover';
import { AnimeCalendar } from './components/AnimeCalendar';
import { AnimeRanking } from './components/AnimeRanking';
import { AnimeUpcoming } from './components/AnimeUpcoming';
import { BackgroundSearchIndicator } from './components/BackgroundSearchIndicator';
import { BottomNav, type AnimeTabId } from './components/BottomNav';
import { ExploreScreen } from './components/ExploreScreen';
import { LoginScreen } from './components/LoginScreen';
import { MyListScreen } from './components/MyListScreen';
import { RankingScreen } from './components/RankingScreen';
import { ReaderModal } from './components/ReaderModal';
import { ReleasesScreen } from './components/ReleasesScreen';
import { RpgScreen } from './components/RpgScreen';
import { SeriesDetailModal } from './components/SeriesDetailModal';
import { SettingsTab } from './components/SettingsTab';
import { SourcesManagerModal } from './components/SourcesManagerModal';

export function App() {
  const { mode, setMode } = useMode();
  const isAnimeMode = mode === 'anime';
  const [animeTab, setAnimeTab] = useState<AnimeTabId>('added');
  const [visitedAnimeTabs, setVisitedAnimeTabs] = useState<Set<AnimeTabId>>(
    () => new Set<AnimeTabId>(['added']),
  );
  const [visitedModes, setVisitedModes] = useState<Set<AppMode>>(
    () => new Set<AppMode>([mode]),
  );
  const [modeFadedIn, setModeFadedIn] = useState(true);
  const backStack = useBackButton();
  const modeRef = useRef<AppMode>(mode);
  modeRef.current = mode;
  const animeTabRef = useRef<AnimeTabId>(animeTab);
  animeTabRef.current = animeTab;
  const scrollPositionsRef = useRef<Record<string, number>>({});
  const activeScrollKeyRef = useRef<string>(`${mode}:${mode === 'anime' ? animeTab : 'releases'}`);
  const nativeBridgeSyncedRef = useRef(false);
  const mangaStartupLoadedForUserRef = useRef<string | number | null>(null);

  const [user, setUser] = useState<UserProfile | null>(() => {
    const token = getStoredToken();
    const u = getStoredUser();
    return token && u ? u : null;
  });

  const dest = useAppStore((s) => s.activeDest);
  const setDest = useAppStore((s) => s.setActiveDest);
  const accountSection = useAppStore((s) => s.accountSection);
  const setAccountSection = useAppStore((s) => s.setAccountSection);
  const rankingMode = useAppStore((s) => s.rankingMode);
  const setRankingMode = useAppStore((s) => s.setRankingMode);
  const exploreQuery = useAppStore((s) => s.exploreQuery);
  const setExploreQuery = useAppStore((s) => s.setExploreQuery);
  const detailSeriesId = useAppStore((s) => s.detailSeriesId);
  const detailInitialTab = useAppStore((s) => s.detailInitialTab);
  const detailSkipInfo = useAppStore((s) => s.detailSkipInfo);
  const clickedReleasePreview = useAppStore((s) => s.clickedReleasePreview);
  const directSourceManga = useAppStore((s) => s.directSourceManga);
  const setDetailState = useAppStore((s) => s.setDetailState);
  const clearDetailState = useAppStore((s) => s.clearDetailState);
  const setScrollPosition = useAppStore((s) => s.setScrollPosition);
  const markFeedLoaded = useAppStore((s) => s.markFeedLoaded);
  const resetNavigationState = useAppStore((s) => s.resetNavigationState);

  const setDetailSeriesId = useCallback(
    (id: number | null) => setDetailState({ detailSeriesId: id, detailSkipInfo: false }),
    [setDetailState],
  );

  const [settings, setSettings] = useState<AccountSettings>(() => loadSettings());
  const [installedSources, setInstalledSources] = useState<CatalogSourceItem[]>(() => loadInstalledSources());
  const [sourcesManagerState, setSourcesManagerState] = useState<{
    open: boolean;
    tab: 'installed' | 'catalog';
  }>({ open: false, tab: 'installed' });

  const reloadInstalledSourcesFromStorage = useCallback(() => {
    setInstalledSources(loadInstalledSources());
  }, []);

  useEffect(() => {
    if (isAnimeMode || !isNativeRuntime() || nativeBridgeSyncedRef.current) return;
    nativeBridgeSyncedRef.current = true;
    let cancelled = false;
    void loadBakalistBridgeExtensions(false);
    if (installedSources.length > 0) {
      enrichSourcesWithNativeApkMetadata(installedSources).then(({ items, changed }) => {
        if (!cancelled && changed) {
          setInstalledSources(items);
          saveInstalledSources(items);
        }
      });
    }
    return () => {
      cancelled = true;
    };
    // Sync native APK metadata and Fase 1 bridge once on startup
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAnimeMode]);

  const { pendingUpdates: pendingExtUpdates } = useExtensionUpdates({
    repoUrl: settings.keiyoushiRepoUrl,
    installedSources,
    autoCheck: !isAnimeMode && Boolean(user),
    onSourcesChanged: reloadInstalledSourcesFromStorage,
  });
  const pendingExtUpdatesCount = pendingExtUpdates.length;

  const {
    activeCount: activeBgSearchCount,
    completedJobs: completedBgJobs,
  } = useActiveBackgroundSearches();
  const notifiedBgJobIdsRef = useRef<Set<string>>(new Set());

  const [releases, setReleases] = useState<ReleaseItem[]>([]);
  const [releasesPage, setReleasesPage] = useState(1);
  const [releasesHasMore, setReleasesHasMore] = useState(true);
  const [releasesOffline, setReleasesOffline] = useState(false);
  const [releasesError, setReleasesError] = useState<string | null>(null);

  const [exploreSeries, setExploreSeries] = useState<SeriesItem[]>(
    () => loadOfflinePayload<SeriesItem[]>('bakalist_cache_explore_v1') ?? [],
  );
  const [explorePage, setExplorePage] = useState(1);
  const [exploreHasMore, setExploreHasMore] = useState(true);
  const [exploreOffline, setExploreOffline] = useState(false);
  const [exploreError, setExploreError] = useState<string | null>(null);
  const [loadingExplore, setLoadingExplore] = useState(false);

  const [ranking, setRanking] = useState<RankingItem[]>(
    () => loadOfflinePayload<RankingItem[]>(`bakalist_cache_ranking_${rankingMode}`) ?? [],
  );
  const [rankingError, setRankingError] = useState<string | null>(null);
  const [myList, setMyList] = useState<MyListItem[]>(
    () =>
      queryClient.getQueryData<MyListItem[]>(['bakaupdates', 'mylist']) ??
      loadLocalMyList(),
  );
  const [myListError, setMyListError] = useState<string | null>(null);
  const [rpg, setRpg] = useState<RpgState>(() => loadRpgState());

  const [loadingReleases, setLoadingReleases] = useState(false);
  const [loadingMoreReleases, setLoadingMoreReleases] = useState(false);
  const [loadingRanking, setLoadingRanking] = useState(false);
  const [syncingList, setSyncingList] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);
  const [releaseCheck, setReleaseCheck] = useState<ReleaseCheckResult | null>(null);
  const [updateBannerDismissed, setUpdateBannerDismissed] = useState(false);
  const [bannerDownloading, setBannerDownloading] = useState(false);
  const [bannerProgress, setBannerProgress] = useState(0);
  const [bannerStage, setBannerStage] = useState<string | null>(null);
  const [bannerError, setBannerError] = useState<string | null>(null);

  const [readerState, setReaderState] = useState<ReaderOpenPayload | null>(null);
  const [readerScope, setReaderScope] = useState<BackLayerScope>('manga');
  const [toast, setToast] = useState<string | null>(null);

  const openReaderWithScope = useCallback((payload: ReaderOpenPayload, scope: BackLayerScope) => {
    setReaderScope(scope);
    setReaderState(payload);
  }, []);

  const destRef = useRef(dest);
  destRef.current = dest;

  // Marcar modos y tabs visitados para mantenerlos montados (sin unmount)
  useEffect(() => {
    setVisitedModes((prev) => {
      if (prev.has(mode)) return prev;
      const next = new Set(prev);
      next.add(mode);
      return next;
    });
    setModeFadedIn(false);
    const rafId = window.requestAnimationFrame(() => {
      setModeFadedIn(true);
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [mode]);

  useEffect(() => {
    if (!isAnimeMode) return;
    setVisitedAnimeTabs((prev) => {
      if (prev.has(animeTab)) return prev;
      const next = new Set(prev);
      next.add(animeTab);
      return next;
    });
  }, [animeTab, isAnimeMode]);

  // Botón ← (back) nativo de Android vía Capacitor: lector → modal → settings → tab principal → minimizar
  useEffect(() => {
    if (!isNativeRuntime()) return;
    const listenerPromise = CapacitorApp.addListener('backButton', () => {
      const currentMode = modeRef.current;
      console.log('[Back] Botón atrás presionado en modo:', currentMode);

      if (backStack.isAnythingOpen(currentMode)) {
        backStack.closeTop(currentMode);
        return;
      }

      if (currentMode === 'anime') {
        if (animeTabRef.current !== 'added') {
          setAnimeTab('added');
          return;
        }
      } else {
        if (destRef.current !== 'releases') {
          setDest('releases');
          return;
        }
      }

      void CapacitorApp.minimizeApp().catch(() => undefined);
    });

    return () => {
      void listenerPromise.then((handle) => handle.remove());
    };
  }, [backStack, setDest]);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2600);
  }, []);

  const refreshReleases = useCallback(async (force = false) => {
    setLoadingReleases(true);
    setReleasesError(null);
    try {
      const data = await fetchReleases(1, force);
      setReleases((prev) =>
        data.results.length > 0 || !data.isOfflineFallback || prev.length === 0
          ? data.results
          : prev,
      );
      setReleasesPage(data.page);
      setReleasesHasMore(data.hasMore);
      setReleasesOffline(Boolean(data.isOfflineFallback));
      setReleasesError(data.error ?? null);
      if (data.results.length > 0 && !data.isOfflineFallback) {
        markFeedLoaded('releases');
      }
    } finally {
      setLoadingReleases(false);
    }
  }, [markFeedLoaded]);

  const loadMoreReleases = useCallback(async () => {
    if (loadingMoreReleases || !releasesHasMore) return;
    setLoadingMoreReleases(true);
    try {
      const nextPage = releasesPage + 1;
      const data = await fetchReleases(nextPage);
      setReleases((prev) => {
        const seen = new Set(prev.map((x) => x.id));
        return [...prev, ...data.results.filter((x) => !seen.has(x.id))];
      });
      setReleasesPage(data.page);
      setReleasesHasMore(data.hasMore);
      if (data.error) setReleasesError(data.error);
    } finally {
      setLoadingMoreReleases(false);
    }
  }, [loadingMoreReleases, releasesHasMore, releasesPage]);

  const searchExplore = useCallback(async (query: string) => {
    setExploreQuery(query);
    setLoadingExplore(true);
    setExploreError(null);
    try {
      const data = await fetchExploreSeries(query, 1);
      setExploreSeries((prev) => {
        if (data.results.length > 0 || query.trim() || prev.length === 0) {
          return data.results;
        }
        return prev;
      });
      setExplorePage(data.page);
      setExploreHasMore(data.hasMore);
      setExploreOffline(Boolean(data.isOfflineFallback));
      setExploreError(data.error ?? null);
      if (!query.trim() && data.results.length > 0 && !data.isOfflineFallback) {
        markFeedLoaded('explore');
      }
    } finally {
      setLoadingExplore(false);
    }
  }, [markFeedLoaded, setExploreQuery]);

  const loadMoreExplore = useCallback(async () => {
    if (loadingExplore || !exploreHasMore) return;
    setLoadingExplore(true);
    try {
      const nextPage = explorePage + 1;
      const data = await fetchExploreSeries(exploreQuery, nextPage);
      setExploreSeries((prev) => {
        const seen = new Set(prev.map((x) => x.seriesId));
        return [...prev, ...data.results.filter((x) => !seen.has(x.seriesId))];
      });
      setExplorePage(data.page);
      setExploreHasMore(data.hasMore);
      if (data.error) setExploreError(data.error);
    } finally {
      setLoadingExplore(false);
    }
  }, [loadingExplore, exploreHasMore, explorePage, exploreQuery]);

  const refreshRanking = useCallback(async (mode: string) => {
    const cachedForMode = loadOfflinePayload<RankingItem[]>(`bakalist_cache_ranking_${mode}`);
    if (cachedForMode && cachedForMode.length > 0) {
      setRanking(cachedForMode);
    }
    setLoadingRanking(true);
    setRankingError(null);
    try {
      const data = await fetchRanking(mode);
      setRanking((prev) => (data.results.length > 0 || prev.length === 0 ? data.results : prev));
      setRankingError(data.error ?? null);
      if (data.results.length > 0 && !data.isOfflineFallback) {
        markFeedLoaded('ranking', mode);
      }
    } finally {
      setLoadingRanking(false);
    }
  }, [markFeedLoaded]);

  const syncList = useCallback(async () => {
    setSyncingList(true);
    setMyListError(null);
    try {
      const [res, sessionStatus] = await Promise.all([
        syncMyListFromServer(),
        verifySession().catch(() => ({ valid: true })),
      ]);
      setMyList(res.items);
      if (res.items.length > 0) {
        migrateAddedAt(res.items);
      }
      setSessionExpired(Boolean(res.sessionExpired || sessionStatus.valid === false));
      setMyListError(res.error ?? null);
      if (!res.error) {
        markFeedLoaded('mylist');
      }
      const refreshedUser = getStoredUser();
      if (refreshedUser) {
        setUser({ ...refreshedUser, updatedAt: Date.now() });
      }
    } finally {
      setSyncingList(false);
    }
  }, [markFeedLoaded]);

  useEffect(() => {
    cleanupDisposableCaches();
    autoCleanupResidualApksOnStartup();
    void flushMuQueue();
    void migrateLocalTrackerToOnline();
    const handleOnline = () => {
      void flushMuQueue();
    };
    window.addEventListener('online', handleOnline);

    checkGithubLatestRelease()
      .then((res) => {
        setReleaseCheck(res);
        if (res.hasUpdate) {
          notifyUpdateAvailableLocal(res);
        }
      })
      .catch(() => undefined);

    let cleanupTap: () => void = () => {};
    subscribeUpdateNotificationTap(() => {
      setDest('account');
      setAccountSection('main');
      setUpdateBannerDismissed(false);
    }).then((unsub) => {
      cleanupTap = unsub;
    });

    return () => {
      window.removeEventListener('online', handleOnline);
      cleanupTap();
    };
  }, []);

  useEffect(() => {
    if (myList.length > 0) {
      migrateAddedAt(myList);
    }
  }, [myList.length]);

  const handleBannerDownloadUpdate = useCallback(async () => {
    if (!releaseCheck?.downloadUrl) return;
    setBannerDownloading(true);
    setBannerProgress(0);
    setBannerError(null);
    try {
      const outcome = await downloadAndLaunchApkInstaller({
        downloadUrl: releaseCheck.downloadUrl,
        assetName: releaseCheck.assetName,
        targetVersion: releaseCheck.latestVersion,
        onProgress: (pct, stage) => {
          setBannerProgress(pct);
          setBannerStage(stage);
        },
      });
      if (outcome.status === 'needs_permission') {
        setBannerStage(null);
        setBannerError(
          'Activa "Instalar aplicaciones desconocidas" en Cuenta → Acerca de para completar la actualización.',
        );
        setAccountSection('main');
        setDest('account');
        return;
      }
      if (outcome.status === 'conflict') {
        setBannerStage(null);
        setBannerError(
          'Conflicto de firma detectado antes de instalar. Revisa las opciones de copia de seguridad en Cuenta → Acerca de.',
        );
        setAccountSection('main');
        setDest('account');
        return;
      }
      setBannerStage('Instalador abierto. Pulsa Instalar / Actualizar.');
    } catch (err) {
      setBannerError(err instanceof Error ? err.message : 'No se pudo descargar el APK.');
    } finally {
      setBannerDownloading(false);
    }
  }, [releaseCheck]);

  const handleBackupRestored = useCallback(() => {
    setSettings(loadSettings());
    setInstalledSources(loadInstalledSources());
    setMyList(loadLocalMyList());
    setRpg(loadRpgState());
    showToast('Copia de seguridad restaurada');
  }, [showToast]);

  useEffect(() => {
    if (isAnimeMode || !user) return;
    if (mangaStartupLoadedForUserRef.current === user.id) return;
    mangaStartupLoadedForUserRef.current = user.id;

    const FEED_TTL_MS = 20 * 60 * 1000;
    const storeState = useAppStore.getState();
    const now = Date.now();

    verifySession().then((status) => {
      if (!status.valid) {
        setSessionExpired(true);
      } else {
        const refreshed = getStoredUser();
        if (refreshed) setUser(refreshed);
      }
    });

    // Releases always refresh on startup — never reuse yesterday's release list
    void refreshReleases(true);
    if (
      exploreSeries.length === 0 ||
      Boolean(exploreQuery.trim()) ||
      now - storeState.lastLoadedExploreAt > FEED_TTL_MS
    ) {
      void searchExplore(exploreQuery);
    }
    if (
      ranking.length === 0 ||
      now - (storeState.lastLoadedRankingAt[rankingMode] ?? 0) > FEED_TTL_MS
    ) {
      void refreshRanking(rankingMode);
    }
    if (myList.length === 0 || now - storeState.lastSyncedMyListAt > 15 * 60 * 1000) {
      void syncList();
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [isAnimeMode, user?.id]);

  const saveCurrentViewScroll = useCallback(() => {
    if (typeof window === 'undefined') return;
    const y = window.scrollY;
    const key = activeScrollKeyRef.current;
    scrollPositionsRef.current[key] = y;
    if (key.startsWith('manga:')) {
      setScrollPosition(destRef.current, y);
    }
  }, [setScrollPosition]);

  // Preservar posición de scroll al cambiar de app, ocultar pestaña o navegar entre modos/tabs
  useEffect(() => {
    const handleVisibilityChange = () => {
      if (document.visibilityState === 'hidden') {
        saveCurrentViewScroll();
      }
    };

    document.addEventListener('visibilitychange', handleVisibilityChange);
    window.addEventListener('pagehide', saveCurrentViewScroll);
    return () => {
      document.removeEventListener('visibilitychange', handleVisibilityChange);
      window.removeEventListener('pagehide', saveCurrentViewScroll);
    };
  }, [saveCurrentViewScroll]);

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const nextKey = isAnimeMode ? `anime:${animeTab}` : `manga:${dest}`;
    if (activeScrollKeyRef.current !== nextKey) {
      activeScrollKeyRef.current = nextKey;
    }
    const targetY =
      scrollPositionsRef.current[nextKey] ??
      (!isAnimeMode ? (useAppStore.getState().scrollPositions[dest] ?? 0) : 0);
    const rafId = window.requestAnimationFrame(() => {
      window.scrollTo({ top: targetY, behavior: 'auto' });
    });
    return () => window.cancelAnimationFrame(rafId);
  }, [animeTab, dest, isAnimeMode]);

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const blockedSeriesIds = useMemo(() => {
    const blocked = new Set<number>();
    for (const r of releases) {
      if (r.seriesId > 0 && isSeriesBlockedByPolicy(r, sensitivePolicy)) blocked.add(r.seriesId);
    }
    for (const s of exploreSeries) {
      if (s.seriesId > 0 && isSeriesBlockedByPolicy(s, sensitivePolicy)) blocked.add(s.seriesId);
    }
    for (const m of myList) {
      if (m.seriesId > 0 && isSeriesBlockedByPolicy(m, sensitivePolicy)) blocked.add(m.seriesId);
    }
    for (const rk of ranking) {
      if (rk.seriesId > 0 && isSeriesBlockedByPolicy(rk, sensitivePolicy)) blocked.add(rk.seriesId);
    }
    return blocked;
  }, [releases, exploreSeries, myList, ranking, sensitivePolicy]);

  const myListSeriesIds = useMemo(() => new Set(myList.map((m) => m.seriesId)), [myList]);

  const detailPreview = useMemo<SeriesPreview | null>(() => {
    if (clickedReleasePreview && (detailSeriesId === clickedReleasePreview.seriesId || detailSeriesId === 0)) {
      return clickedReleasePreview;
    }
    if (!detailSeriesId || detailSeriesId <= 0) return null;
    const fromExplore = exploreSeries.find((s) => s.seriesId === detailSeriesId);
    if (fromExplore) {
      return {
        seriesId: fromExplore.seriesId,
        title: fromExplore.title,
        coverUrl: fromExplore.coverUrl,
        origin: fromExplore.origin,
        type: fromExplore.type,
        bayesianRating: fromExplore.bayesianRating,
        genres: fromExplore.genres,
        categories: fromExplore.categories,
        latestChapter: fromExplore.latestChapter,
      };
    }
    const fromMyList = myList.find((m) => m.seriesId === detailSeriesId);
    if (fromMyList) {
      return {
        seriesId: fromMyList.seriesId,
        title: fromMyList.title,
        coverUrl: fromMyList.coverUrl,
        origin: fromMyList.origin,
        type: fromMyList.type,
        bayesianRating: fromMyList.ratingMangaUpdates,
        genres: fromMyList.genres,
        categories: fromMyList.categories,
        latestChapter: fromMyList.totalChapters ? String(fromMyList.totalChapters) : null,
      };
    }
    const fromRelease = releases.find((r) => r.seriesId === detailSeriesId);
    if (fromRelease) {
      return {
        seriesId: fromRelease.seriesId,
        title: fromRelease.seriesTitle,
        coverUrl: fromRelease.coverUrl,
        origin: fromRelease.origin,
        type: fromRelease.type,
        bayesianRating: fromRelease.rating,
        genres: fromRelease.genres,
        categories: fromRelease.categories,
        latestChapter: fromRelease.chapter,
      };
    }
    const fromRanking = ranking.find((rk) => rk.seriesId === detailSeriesId);
    if (fromRanking) {
      return {
        seriesId: fromRanking.seriesId,
        title: fromRanking.title,
        coverUrl: fromRanking.coverUrl,
        origin: fromRanking.origin,
        type: fromRanking.type,
        bayesianRating: fromRanking.rating,
        genres: fromRanking.genres,
        categories: fromRanking.categories,
        latestChapter: null,
      };
    }
    return null;
  }, [clickedReleasePreview, detailSeriesId, exploreSeries, myList, releases, ranking]);

  const applyReadingProgressToRpg = useCallback((genres: string[], chaptersDelta = 1) => {
    setRpg((prev) => {
      const nextGenres = { ...prev.genreChapters };
      for (const g of genres) {
        nextGenres[g] = (nextGenres[g] ?? 0) + chaptersDelta;
      }
      let nextXp = prev.xp + 25 * chaptersDelta;
      let nextLevel = prev.level;
      let nextMaxXp = prev.maxXp;
      while (nextXp >= nextMaxXp) {
        nextXp -= nextMaxXp;
        nextLevel += 1;
        nextMaxXp = Math.round(nextMaxXp * 1.15);
      }
      const next: RpgState = {
        ...prev,
        level: nextLevel,
        xp: nextXp,
        maxXp: nextMaxXp,
        gold: prev.gold + 15 * chaptersDelta,
        genreChapters: nextGenres,
      };
      saveRpgState(next);
      return next;
    });
  }, []);

  function handleIncrementChapter(item: MyListItem) {
    const nextCap = item.readChapters + 1;
    saveSeriesProgress(String(item.seriesId), nextCap, item.title);
    const updated = myList.map((m) =>
      m.id === item.id ? { ...m, readChapters: nextCap, updatedAt: Date.now() } : m,
    );
    setMyList(updated);
    saveLocalMyList(updated);
    updateEntryRemote(item.seriesId, item.listId, nextCap, item.statusInMyList);
    applyReadingProgressToRpg(item.genres, 1);
    showToast(`${item.title}: Cap. ${nextCap} (+25 XP)`);
  }

  function handleUpdateRating(itemId: string, rating: number | null) {
    const updated = myList.map((m) => (m.id === itemId ? { ...m, myRating: rating, updatedAt: Date.now() } : m));
    setMyList(updated);
    saveLocalMyList(updated);
    showToast('Nota guardada');
  }

  function handleQuickAddSeries(seriesId: number) {
    if (blockedSeriesIds.has(seriesId)) {
      showToast('Serie no disponible');
      return;
    }
    if (myListSeriesIds.has(seriesId)) {
      setDetailSeriesId(seriesId);
      return;
    }
    const foundRelease = releases.find((r) => r.seriesId === seriesId);
    const foundSeries = exploreSeries.find((s) => s.seriesId === seriesId);
    if (
      isSeriesBlockedByPolicy(foundRelease, sensitivePolicy) ||
      isSeriesBlockedByPolicy(foundSeries, sensitivePolicy)
    ) {
      showToast('Serie no disponible');
      return;
    }
    const newItem: MyListItem = {
      id: `1-${seriesId}`,
      listId: 1,
      seriesId,
      title: foundRelease?.seriesTitle ?? foundSeries?.title ?? `Serie #${seriesId}`,
      coverUrl: foundRelease?.coverUrl ?? foundSeries?.coverUrl ?? null,
      origin: getOriginFlag(foundRelease ?? foundSeries ?? { origin: 'UNKNOWN' }),
      type: foundRelease?.type ?? foundSeries?.type ?? 'Manga',
      genres: foundRelease?.genres ?? foundSeries?.genres ?? [],
      ratingMangaUpdates: foundRelease?.rating ?? foundSeries?.bayesianRating ?? null,
      myRating: null,
      statusInMyList: 'READING',
      readChapters: 0,
      totalChapters: Number.parseInt(foundRelease?.chapter ?? foundSeries?.latestChapter ?? '0', 10) || null,
      readVolumes: 0,
      updatedAt: Date.now(),
    };
    setAddedAt(seriesId);
    const next = [newItem, ...myList];
    setMyList(next);
    saveLocalMyList(next);
    showToast(`Añadido a Mi Lista: ${newItem.title}`);
  }

  function handleAddFromDetail(detail: SeriesDetail) {
    if (isSeriesBlockedByPolicy(detail, sensitivePolicy)) return;
    if (myListSeriesIds.has(detail.seriesId)) return;
    const newItem: MyListItem = {
      id: `1-${detail.seriesId}`,
      listId: 1,
      seriesId: detail.seriesId,
      title: detail.title,
      coverUrl: detail.coverUrl,
      origin: getOriginFlag(detail),
      type: detail.type ?? 'Manga',
      genres: detail.genres,
      ratingMangaUpdates: detail.bayesianRating,
      myRating: null,
      statusInMyList: 'READING',
      readChapters: 0,
      totalChapters: Number.parseInt(detail.latestChapter ?? '0', 10) || null,
      readVolumes: 0,
      updatedAt: Date.now(),
    };
    setAddedAt(detail.seriesId);
    const next = [newItem, ...myList];
    setMyList(next);
    saveLocalMyList(next);
    showToast(`Añadido a Mi Lista: ${detail.title}`);
  }

  function handleMarkReadFromReader(seriesId: number, chapter: number) {
    const existing = myList.find((m) => m.seriesId === seriesId);
    if (existing) {
      const nextCap = Math.max(existing.readChapters, chapter);
      saveSeriesProgress(String(seriesId), nextCap, existing.title);
      const updated = myList.map((m) =>
        m.seriesId === seriesId
          ? { ...m, readChapters: Math.max(m.readChapters, chapter), updatedAt: Date.now() }
          : m,
      );
      setMyList(updated);
      saveLocalMyList(updated);
      updateEntryRemote(seriesId, existing.listId, nextCap, existing.statusInMyList);
      applyReadingProgressToRpg(existing.genres, 1);
    } else {
      if (seriesId > 0) saveSeriesProgress(String(seriesId), chapter);
      applyReadingProgressToRpg(['Action'], 1);
    }
  }

  const handleSelectChapterFromReader = useCallback((next: ReaderChapterItem) => {
    setReaderState((prev) =>
      prev
        ? {
            ...prev,
            chapterId: next.chapterId,
            chapter: next.chapter,
            sourceId: next.sourceId,
            sourceName: next.sourceName,
            chapterUrl: next.chapterUrl,
            baseUrl: next.baseUrl,
          }
        : prev,
    );
  }, []);

  function handleSyncReadProgressOnOpen(seriesId: number, chapter: number) {
    if (!seriesId || chapter <= 0) return;
    const existing = myList.find((m) => m.seriesId === seriesId);
    if (!existing || existing.readChapters >= chapter) return;
    const updated = myList.map((m) =>
      m.seriesId === seriesId
        ? { ...m, readChapters: Math.max(m.readChapters, chapter), updatedAt: Date.now() }
        : m,
    );
    setMyList(updated);
    saveLocalMyList(updated);
    updateEntryRemote(seriesId, existing.listId, Math.max(existing.readChapters, chapter), existing.statusInMyList);
  }

  function handleSelectRpgSeries(item: MyListItem) {
    const next: RpgState = {
      ...rpg,
      activeMonster: {
        seriesId: item.seriesId,
        title: item.title,
        coverUrl: item.coverUrl,
        hp: 0,
        maxHp: 0,
        difficulty: 1,
        genres: item.genres,
      },
    };
    setRpg(next);
    saveRpgState(next);
  }

  function handleClearRpgSeries() {
    const next: RpgState = { ...rpg, activeMonster: null };
    setRpg(next);
    saveRpgState(next);
  }

  const handleUpdateSettings = useCallback((next: AccountSettings) => {
    setSettings(next);
    saveSettings(next);
  }, []);

  const handleUpdateInstalledSources = useCallback((items: CatalogSourceItem[]) => {
    setInstalledSources(items);
    saveInstalledSources(items);
  }, []);

  const handleInstallSourcesBatch = useCallback(
    (items: CatalogSourceItem[]) => {
      const allowed = sensitivePolicy.mustBlockAllSensitive
        ? items.filter((item) => !isSensitiveExtension(item))
        : items;
      if (allowed.length === 0) return;

      const now = Date.now();
      const entries = allowed.map((src) => {
        const entry: CatalogSourceItem = { ...src, installedAt: now };
        rememberCachedExtension(entry);
        return entry;
      });

      setInstalledSources((prev) => {
        const incomingIds = new Set(entries.map((e) => e.id));
        const filtered = prev.filter((item) => !incomingIds.has(item.id));
        const next = [...entries, ...filtered];
        saveInstalledSources(next);
        return next;
      });

      showToast(
        entries.length === 1
          ? `Extensión instalada: ${entries[0].name}`
          : `${entries.length} extensiones agregadas a tus fuentes`,
      );

      for (const src of entries) {
        if (!src.iconUrl) continue;
        cacheExtensionIcon(src.id, src.iconUrl).then((cachedDataUrl) => {
          if (!cachedDataUrl || cachedDataUrl === src.iconUrl) return;
          setInstalledSources((prev) => {
            const next = prev.map((item) =>
              item.id === src.id ? { ...item, iconUrl: cachedDataUrl } : item,
            );
            saveInstalledSources(next);
            return next;
          });
        });
      }
    },
    [sensitivePolicy.mustBlockAllSensitive, showToast],
  );

  const handleInstallSource = useCallback(
    (src: CatalogSourceItem) => {
      handleInstallSourcesBatch([src]);
    },
    [handleInstallSourcesBatch],
  );

  const handleUninstallSource = useCallback(
    (sourceId: string) => {
      const removed = installedSources.find((s) => s.id === sourceId);
      const next = installedSources.filter((s) => s.id !== sourceId);
      setInstalledSources(next);
      saveInstalledSources(next);

      const cleanedSettings = removeSourceFromFavorites(sourceId, settings);
      if (cleanedSettings) {
        handleUpdateSettings(cleanedSettings);
      }
      if (removed) {
        showToast(`Extensión desinstalada: ${removed.name}`);
      }
    },
    [installedSources, settings, handleUpdateSettings, showToast],
  );

  useEffect(() => {
    for (const job of completedBgJobs) {
      if (notifiedBgJobIdsRef.current.has(job.id)) continue;
      notifiedBgJobIdsRef.current.add(job.id);
      if (job.progress.total > 0) {
        showToast(
          `Búsqueda completada: ${job.mangaTitle} · ${job.totalResults} ${
            job.totalResults === 1 ? 'resultado' : 'resultados'
          }`,
        );
      }
    }
  }, [completedBgJobs, showToast]);

  const handleOpenBackgroundSearchJob = useCallback((job: SearchJob) => {
    if (/^\d+$/.test(job.mangaId) && Number(job.mangaId) > 0) {
      setDetailState({
        clickedReleasePreview: null,
        directSourceManga: null,
        detailInitialTab: 'sources',
        detailSkipInfo: false,
        detailSeriesId: Number(job.mangaId),
      });
      return;
    }
    setAccountSection('fuentes');
    setDest('account');
  }, [setAccountSection, setDest, setDetailState]);

  const handleTogglePinSource = useCallback(
    (sourceId: string) => {
      setInstalledSources((prev) => {
        const next = prev.map((item) =>
          item.id === sourceId ? { ...item, pinned: !item.pinned } : item,
        );
        saveInstalledSources(next);
        const updated = next.find((item) => item.id === sourceId);
        if (updated) {
          showToast(updated.pinned ? `Anclada: ${updated.name}` : `Desanclada: ${updated.name}`);
        }
        return next;
      });
    },
    [showToast],
  );

  const handleOpenSourcesManager = useCallback((tab: 'installed' | 'catalog' = 'installed') => {
    setSourcesManagerState({ open: true, tab });
  }, []);

  function handleViewModeChange(vm: ViewMode) {
    handleUpdateSettings({ ...settings, viewMode: vm });
  }

  function handleLogout() {
    mangaStartupLoadedForUserRef.current = null;
    clearSession();
    resetNavigationState();
    setUser(null);
  }

  const isAccountVisible =
    (isAnimeMode && animeTab === 'account') || (!isAnimeMode && user !== null && dest === 'account');

  const handleModeSwitch = useCallback(
    (nextMode: AppMode) => {
      if (nextMode === mode) return;
      saveCurrentViewScroll();
      setMode(nextMode);
    },
    [mode, saveCurrentViewScroll, setMode],
  );

  const animeContainerVisible = isAnimeMode;
  const mangaContainerVisible = !isAnimeMode;
  const isReaderVisible = Boolean(
    readerState && (readerScope === 'global' || readerScope === mode),
  );

  return (
    <div className="min-h-screen bg-[#0B0F1A] text-white">
      {/* Modo Anime (permanece montado con hidden cuando está inactivo) */}
      {(visitedModes.has('anime') || isAnimeMode) && (
        <div
          className={
            animeContainerVisible
              ? `block transition-opacity duration-200 ${modeFadedIn ? 'opacity-100' : 'opacity-0'}`
              : 'hidden'
          }
        >
          {(visitedAnimeTabs.has('added') || animeTab === 'added') && (
            <div className={animeTab === 'added' ? 'block' : 'hidden'}>
              <AnimeAdded onGoToDiscover={() => {
                saveCurrentViewScroll();
                setAnimeTab('discover');
              }} />
            </div>
          )}
          {(visitedAnimeTabs.has('discover') || animeTab === 'discover') && (
            <div className={animeTab === 'discover' ? 'block' : 'hidden'}>
              <AnimeDiscover />
            </div>
          )}
          {(visitedAnimeTabs.has('calendar') || animeTab === 'calendar') && (
            <div className={animeTab === 'calendar' ? 'block' : 'hidden'}>
              <AnimeCalendar />
            </div>
          )}
          {(visitedAnimeTabs.has('rpg') || animeTab === 'rpg') && (
            <div className={animeTab === 'rpg' ? 'block' : 'hidden'}>
              <RpgScreen
                mode="anime"
                rpg={rpg}
                myList={myList}
                settings={settings}
                user={user}
                username={user?.username ?? 'Invitado'}
                onSelectSeries={handleSelectRpgSeries}
                onClearSeries={handleClearRpgSeries}
                onOpenReader={(payload) => openReaderWithScope(payload, 'manga')}
                onOpenSeries={setDetailSeriesId}
                onNotify={showToast}
              />
            </div>
          )}
          {(visitedAnimeTabs.has('upcoming') || animeTab === 'upcoming') && (
            <div className={animeTab === 'upcoming' ? 'block' : 'hidden'}>
              <AnimeUpcoming />
            </div>
          )}
          {(visitedAnimeTabs.has('ranking') || animeTab === 'ranking') && (
            <div className={animeTab === 'ranking' ? 'block' : 'hidden'}>
              <AnimeRanking />
            </div>
          )}

          {!user && (
            <div className={animeTab === 'account' ? 'block' : 'hidden'}>
              {accountSection === 'settings' ? (
                <SettingsTab
                  active={isAnimeMode && animeTab === 'account' && accountSection === 'settings'}
                  onBack={() => setAccountSection('main')}
                />
              ) : (
                <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
                  <div className="mb-4">
                    <h1 className="text-xl font-bold text-white sm:text-2xl">
                      Cuenta y Preferencias
                    </h1>
                    <p className="text-xs text-[#8A93A6]">
                      Selector de modo y configuración personal
                    </p>
                  </div>
                  <div className="space-y-4">
                    <div className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
                      <h2 className="mb-3 text-[11px] font-bold uppercase tracking-wide text-[#8A93A6]">
                        Modo de app
                      </h2>
                      <div className="grid grid-cols-2 gap-2">
                        <button
                          type="button"
                          onClick={() => handleModeSwitch('manga')}
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#0B0F1A] py-3 text-sm font-bold text-[#8A93A6] transition hover:text-white"
                        >
                          <BookOpen className="h-4 w-4" />
                          Manga
                        </button>
                        <button
                          type="button"
                          className="inline-flex items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] py-3 text-sm font-bold text-white transition"
                        >
                          <Clapperboard className="h-4 w-4" />
                          Anime
                        </button>
                      </div>
                      <p className="mt-2.5 text-[11px] text-[#8A93A6]">
                        Tracker anime: Added, Discover, Calendar, Upcoming y Ranking.
                      </p>
                    </div>

                    <button
                      type="button"
                      onClick={() => setAccountSection('settings')}
                      className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] px-4 py-3.5 text-left transition hover:border-[#8B5CF6]/40 hover:bg-[#20293d]"
                    >
                      <div className="flex min-w-0 items-center gap-3">
                        <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA]">
                          <Settings className="h-4 w-4" />
                        </div>
                        <div className="min-w-0">
                          <p className="text-sm font-bold text-white">Settings</p>
                          <p className="truncate text-xs text-[#8A93A6]">
                            TMDB API Key, región de streaming y cuenta ANN
                          </p>
                        </div>
                      </div>
                      <ChevronRight className="h-4 w-4 shrink-0 text-[#8A93A6]" />
                    </button>
                  </div>
                </div>
              )}
            </div>
          )}
        </div>
      )}

      {/* Modo Manga (permanece montado con hidden cuando está inactivo) */}
      {(visitedModes.has('manga') || !isAnimeMode) && (
        <div
          className={
            mangaContainerVisible
              ? `block transition-opacity duration-200 ${modeFadedIn ? 'opacity-100' : 'opacity-0'}`
              : 'hidden'
          }
        >
          {!user ? (
            <LoginScreen onAuthenticated={(u) => setUser(u)} />
          ) : (
            <>

      {/* Contenido de Manga (envuelto arriba en mangaContainerVisible) */}
      {releaseCheck?.hasUpdate && !updateBannerDismissed && (
        <div className="mx-auto max-w-4xl px-4 pt-3">
          <div className="rounded-xl border border-[#2D5BFF]/40 bg-[#1A2233] p-3 shadow-lg">
            <div className="flex items-start justify-between gap-2.5">
              <div className="min-w-0 flex-1">
                <div className="flex items-center gap-2">
                  <span className="h-2 w-2 shrink-0 rounded-full bg-[#EF4444]" />
                  <p className="truncate text-xs font-bold text-white">
                    Nueva actualización disponible ({formatVersionDisplay(releaseCheck.latestVersion)})
                  </p>
                </div>
                <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                  {bannerStage ||
                    `${releaseCheck.assetName || 'BakaList-web.apk'}${
                      releaseCheck.assetSizeBytes
                        ? ` · ${(releaseCheck.assetSizeBytes / (1024 * 1024)).toFixed(1)} MB`
                        : ''
                    }`}
                </p>
                {bannerError && (
                  <p className="mt-1 text-[11px] text-[#FCA5A5]">{bannerError}</p>
                )}
              </div>
              <button
                type="button"
                aria-label="Ocultar aviso de actualización"
                onClick={() => setUpdateBannerDismissed(true)}
                className="rounded-lg p-1 text-[#8A93A6] hover:bg-white/5 hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            {bannerDownloading && (
              <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F1A]">
                <div
                  className="h-full rounded-full bg-[#2D5BFF] transition-all"
                  style={{ width: `${Math.max(4, bannerProgress)}%` }}
                />
              </div>
            )}

            {safeExternalUrl(releaseCheck.downloadUrl) && (
              <div className="mt-2.5 flex items-center gap-2">
                {isNativeRuntime() ? (
                  <button
                    type="button"
                    disabled={bannerDownloading}
                    onClick={handleBannerDownloadUpdate}
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2D5BFF] px-3 py-2 text-xs font-bold text-white hover:bg-[#254CE0] disabled:opacity-50"
                  >
                    <Download className="h-3.5 w-3.5" />
                    {bannerDownloading
                      ? `Descargando (${bannerProgress}%)...`
                      : 'Descargar actualización'}
                  </button>
                ) : (
                  <a
                    href={safeExternalUrl(releaseCheck.downloadUrl)}
                    download={releaseCheck.assetName || 'BakaList-web.apk'}
                    rel="noopener noreferrer"
                    className="inline-flex flex-1 items-center justify-center gap-1.5 rounded-lg bg-[#2D5BFF] px-3 py-2 text-xs font-bold text-white hover:bg-[#254CE0]"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Descargar actualización
                  </a>
                )}
                <button
                  type="button"
                  onClick={() => {
                    setAccountSection('main');
                    setDest('account');
                  }}
                  className="rounded-lg bg-[#0B0F1A] px-3 py-2 text-xs font-semibold text-[#A3AFC4] hover:text-white"
                >
                  Novedades
                </button>
              </div>
            )}
          </div>
        </div>
      )}

      <div className={dest === 'releases' ? 'block' : 'hidden'}>
        <ReleasesScreen
          releases={releases}
          myListSeriesIds={myListSeriesIds}
          loading={loadingReleases}
          loadingMore={loadingMoreReleases}
          hasMore={releasesHasMore}
          isOfflineFallback={releasesOffline}
          error={releasesError}
          settings={settings}
          user={user}
          username={user.username}
          onRefresh={() => refreshReleases(true)}
          onLoadMore={loadMoreReleases}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={(sid, rel, skipDetails) => {
            const shouldSkip = Boolean(skipDetails || (rel && isSeriesUnregistered(rel)));
            setDetailState({
              detailSeriesId: sid,
              detailInitialTab: shouldSkip ? 'sources' : undefined,
              detailSkipInfo: shouldSkip,
              directSourceManga: null,
              clickedReleasePreview: rel
                ? {
                    seriesId: sid,
                    title: rel.seriesTitle || rel.title,
                    coverUrl: rel.coverUrl,
                    origin: rel.origin,
                    type: rel.type,
                    bayesianRating: rel.rating,
                    genres: rel.genres,
                    categories: rel.categories,
                    latestChapter: rel.chapter,
                    seriesUrl: rel.seriesUrl,
                    hasSeriesPage: rel.hasSeriesPage,
                    skipDetails: shouldSkip,
                  }
                : null,
            });
          }}
          onQuickAdd={handleQuickAddSeries}
        />
      </div>

      <div className={dest === 'database' ? 'block' : 'hidden'}>
        <ExploreScreen
          series={exploreSeries}
          activeRemoteQuery={exploreQuery}
          loading={loadingExplore}
          hasMore={exploreHasMore}
          isOfflineFallback={exploreOffline}
          error={exploreError}
          settings={settings}
          user={user}
          username={user.username}
          pendingExtUpdatesCount={pendingExtUpdatesCount}
          onSearchRemote={searchExplore}
          onLoadMore={loadMoreExplore}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={setDetailSeriesId}
          onOpenExtensions={() => handleOpenSourcesManager('installed')}
        />
      </div>

      <div className={dest === 'mylist' ? 'block' : 'hidden'}>
        <MyListScreen
          items={myList}
          syncing={syncingList}
          sessionExpired={sessionExpired}
          syncError={myListError}
          settings={settings}
          user={user}
          username={user.username}
          onSync={syncList}
          onBulkSyncMu={async () => {
            await bulkSyncMangaUpdates(myList, showToast);
            await syncList();
          }}
          onRelogin={handleLogout}
          onViewModeChange={handleViewModeChange}
          onIncrement={handleIncrementChapter}
          onUpdateRating={handleUpdateRating}
          onOpenSeries={setDetailSeriesId}
        />
      </div>

      <div className={dest === 'rpg' ? 'block' : 'hidden'}>
        <RpgScreen
          mode="manga"
          rpg={rpg}
          myList={myList}
          settings={settings}
          user={user}
          username={user.username}
          onSelectSeries={handleSelectRpgSeries}
          onClearSeries={handleClearRpgSeries}
          onOpenReader={(payload) => openReaderWithScope(payload, 'manga')}
          onOpenSeries={setDetailSeriesId}
          onNotify={showToast}
        />
      </div>

      <div className={dest === 'ranking' ? 'block' : 'hidden'}>
        <RankingScreen
          items={ranking}
          loading={loadingRanking}
          mode={rankingMode}
          error={rankingError}
          settings={settings}
          user={user}
          username={user.username}
          myListSeriesIds={myListSeriesIds}
          onSelectMode={(m) => {
            setRankingMode(m);
            refreshRanking(m);
          }}
          onRefresh={() => refreshRanking(rankingMode)}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={setDetailSeriesId}
        />
      </div>

      <div className={dest === 'calendar' ? 'block' : 'hidden'}>
        <AgendaScreen
          releases={releases}
          myList={myList}
          loading={loadingReleases}
          settings={settings}
          user={user}
          username={user.username}
          onRefresh={refreshReleases}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={setDetailSeriesId}
        />
      </div>

      {detailSeriesId == null && (
        <BackgroundSearchIndicator
          hasToastAbove={Boolean(toast)}
          onOpenJob={handleOpenBackgroundSearchJob}
        />
      )}

      {detailSeriesId != null && (
        <SeriesDetailModal
          key={`${detailSeriesId}-${clickedReleasePreview?.title ?? ''}-${directSourceManga?.url ?? ''}`}
          seriesId={detailSeriesId}
          preview={detailPreview}
          directSourceManga={directSourceManga}
          myListItem={myList.find((m) => m.seriesId === detailSeriesId)}
          settings={settings}
          user={user}
          blockedSeriesIds={blockedSeriesIds}
          installedSources={installedSources}
          initialTab={detailInitialTab}
          skipDetails={Boolean(detailSkipInfo || detailPreview?.skipDetails)}
          active={!isAnimeMode}
          onUpdateSettings={handleUpdateSettings}
          onOpenSourcesManager={handleOpenSourcesManager}
          onTogglePin={handleTogglePinSource}
          onClose={() => {
            clearDetailState();
          }}
          onAddToList={handleAddFromDetail}
          onIncrementChapter={handleIncrementChapter}
          onOpenReader={(payload) => openReaderWithScope(payload, 'manga')}
          onSyncReadProgress={handleSyncReadProgressOnOpen}
          onNotify={showToast}
          onSelectRelated={(id) => {
            setDetailState({
              clickedReleasePreview: null,
              directSourceManga: null,
              detailInitialTab: undefined,
              detailSkipInfo: false,
              detailSeriesId: id,
            });
          }}
        />
      )}

      {sourcesManagerState.open && (
        <SourcesManagerModal
          installedSources={installedSources}
          settings={settings}
          user={user}
          initialTab={sourcesManagerState.tab}
          active={!isAnimeMode}
          onClose={() => setSourcesManagerState((prev) => ({ ...prev, open: false }))}
          onInstall={handleInstallSource}
          onInstallBatch={handleInstallSourcesBatch}
          onUninstall={handleUninstallSource}
          onTogglePin={handleTogglePinSource}
          onUpdateInstalled={handleUpdateInstalledSources}
          onUpdateSettings={handleUpdateSettings}
          onOpenGlobalSearch={() => {
            setAccountSection('fuentes');
            setDest('account');
          }}
        />
      )}
            </>
          )}
        </div>
      )}

      {/* AccountScreen único compartido entre ambos modos cuando el usuario está autenticado */}
      {user && (
        <div className={isAccountVisible ? 'block' : 'hidden'}>
          <AccountScreen
            user={user}
            settings={settings}
            installedSources={installedSources}
            syncing={syncingList}
            section={accountSection}
            active={isAccountVisible}
            initialReleaseCheck={releaseCheck}
            pendingExtUpdatesCount={pendingExtUpdatesCount}
            onReleaseChecked={setReleaseCheck}
            onSectionChange={setAccountSection}
            onSwitchMode={handleModeSwitch}
            onSync={syncList}
            onLogout={handleLogout}
            onUpdateSettings={handleUpdateSettings}
            onOpenSourcesManager={handleOpenSourcesManager}
            onTogglePin={handleTogglePinSource}
            onOpenReader={(payload) => openReaderWithScope(payload, 'global')}
            onBackupRestored={handleBackupRestored}
            onNotify={showToast}
          />
        </div>
      )}

      {/* BottomNav único y persistente entre ambos modos */}
      {(isAnimeMode || user) && (
        <BottomNav
          mode={mode}
          current={dest}
          animeCurrent={animeTab}
          hasAppUpdate={Boolean(releaseCheck?.hasUpdate)}
          pendingExtUpdatesCount={pendingExtUpdatesCount}
          activeSearchesCount={activeBgSearchCount}
          onSelect={(nextDest) => {
            saveCurrentViewScroll();
            if (nextDest === 'account' && dest === 'account') {
              setAccountSection('main');
            }
            setDest(nextDest);
          }}
          onSelectAnime={(nextTab) => {
            saveCurrentViewScroll();
            if (nextTab === 'account' && animeTab === 'account') {
              setAccountSection('main');
            }
            setAnimeTab(nextTab);
          }}
        />
      )}

      {readerState && (
        <div className={isReaderVisible ? 'block' : 'hidden'}>
          <ReaderModal
            seriesId={readerState.seriesId}
            mangaKey={readerState.mangaKey}
            chapterId={readerState.chapterId}
            title={readerState.title}
            chapter={readerState.chapter}
            sourceId={readerState.sourceId}
            sourceName={readerState.sourceName}
            chapterUrl={readerState.chapterUrl}
            baseUrl={readerState.baseUrl}
            countryCode={readerState.countryCode}
            seriesType={readerState.seriesType}
            chapters={readerState.chapters}
            listId={myList.find((m) => m.seriesId === readerState.seriesId)?.listId}
            customHeaders={settings.sourceHeaders?.[readerState.sourceId]}
            active={isReaderVisible}
            backScope={readerScope}
            onSelectChapter={handleSelectChapterFromReader}
            onClose={() => setReaderState(null)}
            onMarkRead={handleMarkReadFromReader}
            onRefreshMyList={syncList}
            onNotify={showToast}
          />
        </div>
      )}

      <OfflineIndicator />

      {toast && (
        <div className="fixed right-4 bottom-20 left-4 z-[70] mx-auto max-w-sm rounded-xl border border-[#2D5BFF]/40 bg-[#1A2233] px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
