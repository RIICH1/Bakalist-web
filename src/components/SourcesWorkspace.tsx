import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BookOpen,
  Download,
  ExternalLink,
  Globe,
  Heart,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  ShieldAlert,
  Square,
  X,
} from 'lucide-react';
import {
  fetchSourceChapters,
  safeExternalUrl,
} from '../api';
import {
  isNativeCfSolverAvailable,
  solveCloudflareOnDevice,
} from '../cloudflareSolver';
import { useBackgroundSearch } from '../hooks/useBackgroundSearch';
import {
  isBakalistBridgeAvailable,
  isSourceMatchedInBridgeState,
  loadBakalistBridgeExtensions,
  useBakalistBridgeState,
} from '../services/bakalistBridge';
import { chapterDownloader } from '../services/chapter-downloader';
import {
  getFavoriteSource,
  getMangaKey,
  setFavoriteSource,
  sortSourcesForManga,
} from '../services/manga-sources';
import {
  AUTO_DISABLED_MESSAGE,
  reactivateSource,
  useSourceReliability,
} from '../services/source-reliability';
import { useAppStore } from '../store/appStore';
import type {
  AccountSettings,
  CatalogSourceItem,
  ChapterInfo,
  SourceMangaResult,
} from '../types';
import { ExtensionIcon, MangaCover } from './Common';
import { ChapterDownloadButton } from './ChapterDownloadButton';
import { SearchDiagnostics } from './SearchDiagnostics';
import { SourceCard, type SourceCardStatus } from './SourceCard';
import {
  clearSearchDiagnosticLogs,
  useSearchDiagnosticLogs,
} from '../services/search-diagnostics';

export type WorkspaceLangFilter = 'ALL' | 'es' | 'en' | 'ja';
type SourceResultFilterTab = 'ALL' | 'WITH_RESULTS' | 'ERRORS' | 'PINNED';

function normalizeLangCode(raw?: string): string {
  const v = (raw || '').toLowerCase().trim();
  if (v === 'jp' || v.startsWith('ja')) return 'ja';
  if (v.startsWith('es')) return 'es';
  if (v.startsWith('en')) return 'en';
  if (v === 'all' || v === 'multi' || !v) return 'all';
  return v;
}

function matchesChapterLang(rawLang: string | undefined, filter: WorkspaceLangFilter): boolean {
  if (filter === 'ALL') return true;
  const code = normalizeLangCode(rawLang);
  if (code === 'all') return true;
  return code === filter;
}

function formatLangLabel(filter: WorkspaceLangFilter): string {
  if (filter === 'es') return 'Español';
  if (filter === 'en') return 'English';
  if (filter === 'ja') return '日本語';
  return 'Todos';
}

export function SourcesWorkspace({
  seriesId = 0,
  initialQuery = '',
  initialAlternativeTitles = [],
  directSourceManga = null,
  installedSources,
  settings,
  pendingExtUpdatesCount = 0,
  onUpdateSettings,
  onTogglePin,
  onOpenSourcesManager,
  onOpenReader,
  onChaptersCountChange,
}: {
  seriesId?: number;
  initialQuery?: string;
  initialAlternativeTitles?: string[];
  directSourceManga?: SourceMangaResult | null;
  installedSources: CatalogSourceItem[];
  settings: AccountSettings;
  pendingExtUpdatesCount?: number;
  onUpdateSettings?: (next: AccountSettings) => void;
  onTogglePin?: (sourceId: string) => void;
  onOpenSourcesManager?: (tab?: 'installed' | 'catalog') => void;
  onOpenReader: (payload: {
    seriesId: number;
    mangaKey?: string;
    chapterId?: string;
    title: string;
    chapter: number;
    sourceId: string;
    sourceName?: string;
    chapterUrl?: string;
    baseUrl?: string;
  }) => void;
  onChaptersCountChange?: (count: number) => void;
}) {
  const availableSources = useMemo<CatalogSourceItem[]>(() => {
    if (
      directSourceManga &&
      !installedSources.some((s) => s.id === directSourceManga.sourceId)
    ) {
      return [
        {
          id: directSourceManga.sourceId,
          name: directSourceManga.sourceName,
          pkg: `direct.${directSourceManga.sourceId}`,
          lang: directSourceManga.lang,
          baseUrl: directSourceManga.baseUrl,
          adapterSupported: true,
          adapterKind: 'generic',
        },
        ...installedSources,
      ];
    }
    return installedSources;
  }, [installedSources, directSourceManga]);

  const mangaKey = useMemo(
    () =>
      getMangaKey({
        seriesId,
        directSourceManga,
        title: initialQuery,
      }),
    [seriesId, directSourceManga, initialQuery],
  );
  const favoriteSourceId = useMemo(
    () => getFavoriteSource(mangaKey, settings),
    [mangaKey, settings],
  );

  const {
    job: bgJob,
    isSearching: searching,
    startSearch: startBgSearch,
    retrySingleSource: retryBgSingleSource,
    cancelSearch: cancelBgSearch,
  } = useBackgroundSearch(mangaKey);

  const savedWorkspace = useAppStore((s) => s.workspaceByManga[mangaKey]);
  const saveWorkspaceSnapshot = useAppStore((s) => s.saveWorkspaceSnapshot);

  const [query, setQuery] = useState(() => savedWorkspace?.query || bgJob?.query || initialQuery);
  const [alternativeTitles, setAlternativeTitles] = useState<string[]>(() =>
    (bgJob?.alternativeTitles?.length ? bgJob.alternativeTitles : initialAlternativeTitles)
      .filter(Boolean)
      .slice(0, 8),
  );
  const [customAltInput, setCustomAltInput] = useState('');

  // Unified language filter for sources & chapters
  const [langFilter, setLangFilter] = useState<WorkspaceLangFilter>('ALL');
  // Scope selector: 'ALL' (search across all installed) or specific sourceId
  const [searchScope, setSearchScope] = useState<string>('ALL');
  const [resultFilterTab, setResultFilterTab] = useState<SourceResultFilterTab>('ALL');

  const [retryingIds, setRetryingIds] = useState<Record<string, boolean>>({});
  const [showSearchResults, setShowSearchResults] = useState(
    () =>
      savedWorkspace?.showSearchResults ??
      (Boolean(bgJob && (bgJob.status === 'running' || Object.keys(bgJob.groupsById).length > 0)) || !directSourceManga),
  );

  const submittedQuery = bgJob?.query ?? '';
  const groupsById = bgJob?.groupsById ?? {};
  const loadingIds = bgJob?.loadingIds ?? {};
  const searchTotalCount = bgJob?.progress.total ?? 0;
  const resolvingAlts = bgJob?.resolvingAlts ?? false;

  // Selected manga & chapters state (all inline on same screen, only loaded on explicit user selection)
  const [selectedSourceId, setSelectedSourceId] = useState<string>(() => {
    if (savedWorkspace?.selectedSourceId) return savedWorkspace.selectedSourceId;
    if (directSourceManga?.sourceId) return directSourceManga.sourceId;
    return '';
  });
  const [linkedManga, setLinkedManga] = useState<SourceMangaResult | null>(
    () => savedWorkspace?.linkedManga ?? directSourceManga ?? null,
  );
  const [chapters, setChapters] = useState<ChapterInfo[]>(() => savedWorkspace?.chapters ?? []);
  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [chaptersError, setChaptersError] = useState<string | undefined>(undefined);
  const [requiresHeaders, setRequiresHeaders] = useState(false);
  const [solvingCfId, setSolvingCfId] = useState<string | null>(null);
  const [cfProgress, setCfProgress] = useState<{ elapsed: number; total: number } | null>(null);
  const [slowLoadHint, setSlowLoadHint] = useState(false);
  const canUseNativeCfSolver = isNativeCfSolverAvailable();

  const mountedRef = useRef(true);
  const lastInitialQueryRef = useRef<string>(initialQuery);
  const lastAltResolvedQueryRef = useRef<string>(
    initialAlternativeTitles.length > 0 ? initialQuery.trim().toLowerCase() : '',
  );
  const initialChapterBootedRef = useRef(false);
  const bridgeState = useBakalistBridgeState();
  const reliabilityMap = useSourceReliability();
  const diagnosticLogs = useSearchDiagnosticLogs();
  const [downloadSyncTick, setDownloadSyncTick] = useState(0);

  useEffect(() => {
    mountedRef.current = true;
    if (isBakalistBridgeAvailable() && !bridgeState.initialized && !bridgeState.loading) {
      void loadBakalistBridgeExtensions(false);
    }
    void chapterDownloader.listDownloadedChapters();
    const unsubDownloads = chapterDownloader.subscribe(() => {
      if (mountedRef.current) {
        setDownloadSyncTick((v) => v + 1);
      }
    });
    return () => {
      mountedRef.current = false;
      unsubDownloads();
    };
  }, [bridgeState.initialized, bridgeState.loading]);

  useEffect(() => {
    if (!searching && !chaptersLoading) {
      setSlowLoadHint(false);
      return;
    }
    const timer = setTimeout(() => setSlowLoadHint(true), 5000);
    return () => clearTimeout(timer);
  }, [searching, chaptersLoading]);

  // Sync incoming initialQuery / alternativeTitles when series detail resolves
  useEffect(() => {
    if (initialQuery && initialQuery !== lastInitialQueryRef.current) {
      lastInitialQueryRef.current = initialQuery;
      setQuery((curr) => (curr.trim() ? curr : initialQuery));
    }
  }, [initialQuery]);

  useEffect(() => {
    if (bgJob?.alternativeTitles && bgJob.alternativeTitles.length > 0 && alternativeTitles.length === 0) {
      setAlternativeTitles(bgJob.alternativeTitles.slice(0, 8));
      return;
    }
    if (initialAlternativeTitles.length > 0 && alternativeTitles.length === 0) {
      setAlternativeTitles(initialAlternativeTitles.filter(Boolean).slice(0, 8));
      if (initialQuery.trim()) {
        lastAltResolvedQueryRef.current = initialQuery.trim().toLowerCase();
      }
    }
  }, [bgJob?.alternativeTitles, initialAlternativeTitles, initialQuery, alternativeTitles.length]);

  useEffect(() => {
    onChaptersCountChange?.(chapters.length);
  }, [chapters.length, onChaptersCountChange]);

  useEffect(() => {
    if (!selectedSourceId && !linkedManga && chapters.length === 0) return;
    saveWorkspaceSnapshot(mangaKey, {
      selectedSourceId,
      linkedManga,
      chapters,
      showSearchResults,
      query,
    });
  }, [
    mangaKey,
    selectedSourceId,
    linkedManga,
    chapters,
    showSearchResults,
    query,
    saveWorkspaceSnapshot,
  ]);

  const orderedSources = useMemo(() => {
    void reliabilityMap;
    return sortSourcesForManga(availableSources, mangaKey, settings, langFilter);
  }, [availableSources, mangaKey, settings, langFilter, reliabilityMap]);

  const sourceLangCounts = useMemo(() => {
    const counts: Record<WorkspaceLangFilter, number> = {
      ALL: orderedSources.length,
      es: 0,
      en: 0,
      ja: 0,
    };
    for (const src of orderedSources) {
      const code = normalizeLangCode(src.lang);
      if (code === 'es' || code === 'all') counts.es += 1;
      if (code === 'en' || code === 'all') counts.en += 1;
      if (code === 'ja' || code === 'all') counts.ja += 1;
    }
    return counts;
  }, [orderedSources]);

  const scopedSources = useMemo(() => {
    const byScope =
      searchScope === 'ALL'
        ? orderedSources
        : orderedSources.filter((s) => s.id === searchScope);
    if (langFilter === 'ALL' || searchScope !== 'ALL') return byScope;
    return byScope.filter((src) => {
      const code = normalizeLangCode(src.lang);
      return code === langFilter || code === 'all';
    });
  }, [orderedSources, searchScope, langFilter]);

  const handleToggleMangaFavoriteSource = useCallback(
    (sourceId: string) => {
      const currentFav = getFavoriteSource(mangaKey, settings);
      const nextFav = currentFav === sourceId ? null : sourceId;
      const updated = setFavoriteSource(mangaKey, nextFav, settings);
      onUpdateSettings?.(updated);
    },
    [mangaKey, settings, onUpdateSettings],
  );

  const loadChapters = useCallback(
    async (srcId: string, overrideManga?: SourceMangaResult, forceRefresh = false) => {
      if (!srcId) return;
      const srcMeta = availableSources.find((s) => s.id === srcId);
      if (!srcMeta) return;
      const searchTitle = (overrideManga?.title || initialQuery || query).trim();
      if (!searchTitle) return;

      setSelectedSourceId(srcId);
      if (overrideManga) {
        setLinkedManga(overrideManga);
      }
      setChaptersLoading(true);
      setChaptersError(undefined);
      setRequiresHeaders(false);

      try {
        const res = await fetchSourceChapters({
          seriesId,
          seriesTitle: searchTitle,
          alternativeTitles: alternativeTitles.slice(0, 8),
          sourceId: srcId,
          baseUrl: srcMeta.baseUrl || overrideManga?.baseUrl,
          mangaUrl: overrideManga?.url,
          customHeaders: settings.sourceHeaders?.[srcId],
          forceRefresh,
          mangaId: mangaKey,
        });
        if (!mountedRef.current) return;
        setChapters(res.chapters);
        if (res.matchedManga) setLinkedManga(res.matchedManga);
        setChaptersError(res.error);
        setRequiresHeaders(Boolean(res.requiresHeaders));
      } finally {
        if (mountedRef.current) {
          setChaptersLoading(false);
        }
      }
    },
    [availableSources, initialQuery, query, seriesId, alternativeTitles, settings.sourceHeaders, mangaKey],
  );

  async function handleSolveCloudflare(
    src: { id: string; baseUrl: string },
    mode: 'search' | 'chapters',
    targetUrl?: string,
  ) {
    const urlToSolve = (targetUrl || src.baseUrl || '').trim();
    if (!urlToSolve) return;
    setSolvingCfId(src.id);
    setCfProgress({ elapsed: 0, total: 60 });
    try {
      const solved = await solveCloudflareOnDevice(urlToSolve, {
        interactive: true,
        timeoutMs: 60000,
        userAgent: settings.sourceHeaders?.[src.id]?.userAgent,
        onProgress: (elapsed, total) => setCfProgress({ elapsed, total }),
      });
      if (solved.solved) {
        if (mode === 'search') {
          const catalogSrc = availableSources.find((item) => item.id === src.id);
          if (catalogSrc) await retrySingleSource(catalogSrc);
        } else {
          await loadChapters(src.id, linkedManga ?? undefined, true);
        }
      } else if (solved.error && !solved.cancelled && mode === 'chapters') {
        setChaptersError(solved.error);
      }
    } finally {
      setSolvingCfId(null);
      setCfProgress(null);
    }
  }

  // Only load chapters automatically if opened directly from an explicit source manga link
  useEffect(() => {
    if (initialChapterBootedRef.current) return;
    if (savedWorkspace && savedWorkspace.chapters.length > 0) {
      initialChapterBootedRef.current = true;
      return;
    }
    if (directSourceManga) {
      initialChapterBootedRef.current = true;
      loadChapters(directSourceManga.sourceId, directSourceManga);
    }
  }, [savedWorkspace, directSourceManga, loadChapters]);

  const runSearch = useCallback(
    (
      e?: React.FormEvent,
      overrideQuery?: string,
      overrideAlts?: string[],
      forceRefresh = false,
    ) => {
      e?.preventDefault();
      const clean = (overrideQuery ?? query).trim();
      const targetSources = scopedSources;
      if (!clean || targetSources.length === 0) return;

      const cleanLower = clean.toLowerCase();
      const activeAlts = (overrideAlts ?? alternativeTitles)
        .filter((t) => Boolean(t && t.trim()) && t.trim().toLowerCase() !== cleanLower)
        .slice(0, 8);
      const skipAltResolution =
        Boolean(overrideAlts) ||
        (activeAlts.length > 0 && lastAltResolvedQueryRef.current === cleanLower);

      setShowSearchResults(true);
      setResultFilterTab('ALL');
      lastAltResolvedQueryRef.current = cleanLower;

      startBgSearch({
        mangaTitle: initialQuery.trim() || clean,
        query: clean,
        alternativeTitles: activeAlts,
        sources: targetSources,
        sourceHeaders: settings.sourceHeaders,
        skipAltResolution,
        forceRefresh,
      });
    },
    [
      query,
      scopedSources,
      alternativeTitles,
      initialQuery,
      settings.sourceHeaders,
      startBgSearch,
    ],
  );

  async function retrySingleSource(src: CatalogSourceItem, customQ?: string) {
    const clean = (customQ ?? (submittedQuery || query)).trim();
    if (!clean) return;

    setRetryingIds((prev) => ({ ...prev, [src.id]: true }));
    try {
      await retryBgSingleSource({
        mangaTitle: initialQuery.trim() || clean,
        source: src,
        query: clean,
        alternativeTitles: alternativeTitles.slice(0, 8),
        customHeaders: settings.sourceHeaders?.[src.id],
      });
    } finally {
      if (mountedRef.current) {
        setRetryingIds((prev) => ({ ...prev, [src.id]: false }));
      }
    }
  }

  function handleReactivateSource(src: CatalogSourceItem) {
    reactivateSource(src.id);
    if ((submittedQuery || query).trim()) {
      void retrySingleSource(src);
    }
  }

  function handleStopSearch() {
    cancelBgSearch();
  }

  function handleSelectResultManga(manga: SourceMangaResult) {
    setLinkedManga(manga);
    setSelectedSourceId(manga.sourceId);
    setShowSearchResults(false);
    loadChapters(manga.sourceId, manga);
  }

  function handleAddCustomAlt() {
    const clean = customAltInput.trim();
    if (!clean || alternativeTitles.length >= 8) return;
    if (
      clean.toLowerCase() === query.trim().toLowerCase() ||
      alternativeTitles.some((a) => a.toLowerCase() === clean.toLowerCase())
    ) {
      setCustomAltInput('');
      return;
    }
    setAlternativeTitles((prev) => [...prev, clean].slice(0, 8));
    setCustomAltInput('');
  }

  const completedCount = useMemo(
    () =>
      scopedSources.filter(
        (s) =>
          Boolean(groupsById[s.id]) &&
          !loadingIds[s.id] &&
          groupsById[s.id]?.error !== AUTO_DISABLED_MESSAGE,
      ).length,
    [scopedSources, groupsById, loadingIds],
  );
  const withResultsCount = useMemo(
    () => scopedSources.filter((s) => (groupsById[s.id]?.results.length ?? 0) > 0).length,
    [scopedSources, groupsById],
  );
  const errorSourcesCount = useMemo(
    () =>
      scopedSources.filter((s) => {
        if (reliabilityMap[s.id]?.disabled) return true;
        const st = groupsById[s.id]?.status;
        return st === 'cloudflare' || st === 'dns' || st === 'parse' || st === 'error';
      }).length,
    [scopedSources, groupsById, reliabilityMap],
  );
  const autoDisabledCount = useMemo(
    () => scopedSources.filter((s) => Boolean(reliabilityMap[s.id]?.disabled)).length,
    [scopedSources, reliabilityMap],
  );
  const pinnedCount = useMemo(
    () => scopedSources.filter((s) => Boolean(s.pinned)).length,
    [scopedSources],
  );
  const totalFoundResults = useMemo(
    () => scopedSources.reduce((acc, s) => acc + (groupsById[s.id]?.results.length ?? 0), 0),
    [scopedSources, groupsById],
  );

  const visibleResultSources = useMemo(() => {
    return scopedSources.filter((src) => {
      if (resultFilterTab === 'PINNED') return Boolean(src.pinned);
      if (resultFilterTab === 'WITH_RESULTS') return (groupsById[src.id]?.results.length ?? 0) > 0;
      if (resultFilterTab === 'ERRORS') {
        if (reliabilityMap[src.id]?.disabled) return true;
        const st = groupsById[src.id]?.status;
        return st === 'cloudflare' || st === 'dns' || st === 'parse' || st === 'error';
      }
      return true;
    });
  }, [scopedSources, resultFilterTab, groupsById, reliabilityMap]);

  // Real client-side chapter language filtering (instant, no reload)
  const chapterLangCounts = useMemo(() => {
    const counts = { ALL: chapters.length, es: 0, en: 0, ja: 0 };
    for (const ch of chapters) {
      const c = normalizeLangCode(ch.lang);
      if (c === 'es') counts.es += 1;
      else if (c === 'en') counts.en += 1;
      else if (c === 'ja') counts.ja += 1;
    }
    return counts;
  }, [chapters]);

  const filteredChapters = useMemo(() => {
    return chapters.filter((ch) => matchesChapterLang(ch.lang, langFilter));
  }, [chapters, langFilter]);

  const selectedSourceMeta = useMemo(
    () => availableSources.find((s) => s.id === selectedSourceId) ?? null,
    [availableSources, selectedSourceId],
  );

  const hasSearchActivity = Boolean(
    submittedQuery || searching || Object.keys(groupsById).length > 0,
  );

  function resolveSourceCardStatus(srcId: string): SourceCardStatus {
    if (loadingIds[srcId] || retryingIds[srcId]) return 'searching';
    const group = groupsById[srcId];
    if (!group) return 'idle';
    if (group.status === 'ok' && group.results.length > 0) return 'found';
    if (group.status === 'empty') return 'not-found';
    return 'error';
  }

  if (availableSources.length === 0) {
    return (
      <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#1A2233] px-6 py-12 text-center">
        <Puzzle className="h-10 w-10 text-[#6EA8FF]/80" />
        <p className="mt-3 text-sm font-bold text-white">No hay extensiones instaladas</p>
        <p className="mt-1 max-w-sm text-xs text-[#8A93A6]">
          Instala extensiones desde el catálogo de Keiyoushi (como MangaDex, Mangas.in, EternalMangas, MangaPill o WeebCentral) para buscar series y leer capítulos directamente aquí.
        </p>
        {onOpenSourcesManager && (
          <button
            type="button"
            onClick={() => onOpenSourcesManager('catalog')}
            className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2.5 text-xs font-bold text-white"
          >
            <Download className="h-3.5 w-3.5" />
            Instalar extensiones desde Keiyoushi
          </button>
        )}
      </div>
    );
  }

  return (
    <div className="space-y-3">
      {/* Search, scope, language & alternative titles controls (ALL inline, no overlay modal) */}
      <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex min-w-0 items-center gap-2">
            <Globe className="h-4 w-4 shrink-0 text-[#6EA8FF]" />
            <select
              value={searchScope}
              onChange={(e) => setSearchScope(e.target.value)}
              className="min-w-0 max-w-[230px] rounded-lg border border-white/10 bg-[#0B0F1A] px-2.5 py-1.5 text-xs font-semibold text-white"
            >
              <option value="ALL">Todas mis fuentes ({orderedSources.length})</option>
              {orderedSources.map((s) => (
                <option key={s.id} value={s.id}>
                  {s.name} ({s.lang.toUpperCase()})
                </option>
              ))}
            </select>
          </div>

          <div className="flex items-center gap-1.5">
            {onOpenSourcesManager && (
              <button
                type="button"
                onClick={() => onOpenSourcesManager('installed')}
                className="inline-flex items-center gap-1.5 whitespace-nowrap rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[11px] font-semibold text-[#8A93A6] hover:text-white"
              >
                <Puzzle className="h-3.5 w-3.5 text-[#6EA8FF]" />
                Gestionar ({installedSources.length})
                {pendingExtUpdatesCount > 0 && (
                  <span className="inline-flex h-4 min-w-[16px] items-center justify-center rounded-full bg-[#EF4444] px-1 text-[10px] font-bold tabular-nums text-white">
                    {pendingExtUpdatesCount}
                  </span>
                )}
              </button>
            )}
          </div>
        </div>

        {/* Search input bar */}
        <form onSubmit={(e) => runSearch(e)} className="flex items-center gap-2">
          <div className="relative min-w-0 flex-1">
            <Search className="absolute top-2.5 left-3 h-3.5 w-3.5 text-[#8A93A6]" />
            <input
              type="text"
              value={query}
              onChange={(e) => {
                const val = e.target.value;
                setQuery(val);
                if (val.trim().toLowerCase() !== lastAltResolvedQueryRef.current) {
                  setAlternativeTitles([]);
                }
              }}
              placeholder="Buscar serie en ES, EN, romaji o japonés..."
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] py-2 pr-8 pl-8 text-xs text-white focus:border-[#2D5BFF] focus:outline-none"
            />
            {query && (
              <button
                type="button"
                onClick={() => {
                  setQuery('');
                  setAlternativeTitles([]);
                }}
                className="absolute top-2 right-2.5 rounded p-0.5 text-[#8A93A6] hover:text-white"
              >
                <X className="h-3.5 w-3.5" />
              </button>
            )}
          </div>

          {searching ? (
            <button
              type="button"
              onClick={handleStopSearch}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#EF4444]/85 px-3.5 py-2 text-xs font-bold text-white"
            >
              <Square className="h-3 w-3 fill-white" />
              Detener ({completedCount}/{searchTotalCount})
            </button>
          ) : (
            <button
              type="submit"
              disabled={!query.trim()}
              className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-bold text-white disabled:opacity-50"
            >
              <Search className="h-3.5 w-3.5" />
              Buscar
            </button>
          )}
        </form>

        {/* Language selector (filters sources BEFORE searching AND filters chapters once opened) */}
        <div className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8A93A6]">
            {showSearchResults || chapters.length === 0 ? 'Idioma de fuentes:' : 'Idioma de capítulos:'}
          </span>
          <div className="flex flex-wrap items-center gap-1">
            {(
              [
                ['ALL', 'Todos'],
                ['es', 'Español'],
                ['en', 'English'],
                ['ja', '日本語'],
              ] as Array<[WorkspaceLangFilter, string]>
            ).map(([code, label]) => {
              const count =
                !showSearchResults && chapters.length > 0
                  ? chapterLangCounts[code]
                  : sourceLangCounts[code];
              return (
                <button
                  key={code}
                  type="button"
                  onClick={() => setLangFilter(code)}
                  className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition ${
                    langFilter === code
                      ? 'border-[#2D5BFF] bg-[#2D5BFF] text-white'
                      : 'border-white/10 bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
                  }`}
                >
                  {label} ({count})
                </button>
              );
            })}
          </div>
        </div>

        {/* Alternative titles chips (up to 8) */}
        {(resolvingAlts || alternativeTitles.length > 0 || Boolean(query.trim())) && (
          <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#0B0F1A]/70 p-2.5">
            <div className="flex flex-wrap items-center justify-between gap-1">
              <span className="text-[10px] font-semibold uppercase tracking-wider text-[#8A93A6]">
                {resolvingAlts
                  ? 'Resolviendo variantes de título en MangaUpdates...'
                  : `Títulos alternativos (${alternativeTitles.length}/8 · se prueban en cada fuente):`}
              </span>
            </div>
            {alternativeTitles.length > 0 && (
              <div className="flex flex-wrap items-center gap-1.5">
                {alternativeTitles.map((alt) => (
                  <div
                    key={alt}
                    className="inline-flex items-center gap-1 rounded-lg border border-white/10 bg-[#1A2233] px-2 py-1 text-[11px]"
                  >
                    <button
                      type="button"
                      onClick={() => {
                        setQuery(alt);
                        runSearch(
                          undefined,
                          alt,
                          [
                            query.trim(),
                            ...alternativeTitles.filter((x) => x !== alt),
                          ]
                            .filter(Boolean)
                            .slice(0, 8),
                        );
                      }}
                      className="max-w-[200px] truncate font-medium text-[#B8C0D2] hover:text-white"
                      title={`Buscar usando "${alt}"`}
                    >
                      {alt}
                    </button>
                    <button
                      type="button"
                      onClick={() =>
                        setAlternativeTitles((prev) => prev.filter((item) => item !== alt))
                      }
                      className="text-[#8A93A6] hover:text-white"
                      title="Quitar variante"
                    >
                      <X className="h-3 w-3" />
                    </button>
                  </div>
                ))}
              </div>
            )}

            {alternativeTitles.length < 8 && (
              <div className="flex items-center gap-1.5">
                <input
                  type="text"
                  value={customAltInput}
                  onChange={(e) => setCustomAltInput(e.target.value)}
                  onKeyDown={(e) => {
                    if (e.key === 'Enter') {
                      e.preventDefault();
                      handleAddCustomAlt();
                    }
                  }}
                  placeholder="Añadir título (romaji, inglés, español...)"
                  className="min-h-[34px] min-w-0 flex-1 rounded-lg border border-white/10 bg-[#0B0F1A] px-2.5 py-1 text-[11px] text-white placeholder:text-[#5F6B80] focus:border-[#2D5BFF] focus:outline-none"
                />
                <button
                  type="button"
                  onClick={handleAddCustomAlt}
                  disabled={!customAltInput.trim()}
                  className="inline-flex min-h-[34px] shrink-0 items-center gap-1 rounded-lg bg-[#2D5BFF]/25 px-2.5 py-1 text-[11px] font-semibold text-[#6EA8FF] transition hover:bg-[#2D5BFF] hover:text-white disabled:opacity-40"
                >
                  <Plus className="h-3.5 w-3.5" />
                  Añadir
                </button>
              </div>
            )}
          </div>
        )}
      </div>

      {/* Compact top progress / status bar */}
      {hasSearchActivity ? (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2D5BFF]/25 bg-[#1A2233] px-3 py-2 text-xs">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            {searching ? (
              <>
                <RefreshCw className="mt-0.5 h-3.5 w-3.5 shrink-0 animate-spin text-[#6EA8FF]" />
                <div className="min-w-0 flex-1">
                  <p className="truncate font-semibold tabular-nums text-white">
                    Fuentes: {completedCount}/{searchTotalCount} · {totalFoundResults} resultados
                  </p>
                  {bgJob?.progress.currentAttempt && (
                    <p className="truncate text-[11px] text-[#8A93A6]">
                      Probando "{bgJob.progress.currentAttempt.title}" en {bgJob.progress.currentAttempt.sourceName}
                    </p>
                  )}
                </div>
              </>
            ) : (
              <div className="flex flex-wrap items-center gap-2">
                <span className="font-semibold tabular-nums text-[#B8C0D2]">
                  Consultadas {completedCount}/{searchTotalCount || completedCount} fuentes · {totalFoundResults} resultados en {withResultsCount} fuentes
                  {errorSourcesCount > 0 ? ` · ${errorSourcesCount} con error` : ''}
                  {autoDisabledCount > 0 ? ` · ${autoDisabledCount} desactivadas` : ''}
                  {bgJob?.fromCache ? ' · En caché (<1h)' : ''}
                </span>
                {bgJob?.refreshingInBackground && (
                  <span className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6EA8FF]">
                    <RefreshCw className="h-3 w-3 animate-spin" />
                    Actualizando en segundo plano...
                  </span>
                )}
                {submittedQuery && !bgJob?.refreshingInBackground && (
                  <button
                    type="button"
                    onClick={() => runSearch(undefined, submittedQuery, undefined, true)}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-2 py-0.5 text-[10px] font-semibold text-[#6EA8FF] hover:text-white"
                  >
                    <RefreshCw className="h-3 w-3" />
                    Actualizar
                  </button>
                )}
              </div>
            )}
          </div>

          {linkedManga && (
            <button
              type="button"
              onClick={() => setShowSearchResults((v) => !v)}
              className="shrink-0 rounded-lg bg-[#0B0F1A] px-2.5 py-1 text-[11px] font-semibold text-[#6EA8FF] hover:text-white"
            >
              {showSearchResults ? 'Ver capítulos cargados' : `Ver fuentes (${scopedSources.length})`}
            </button>
          )}
        </div>
      ) : (
        <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#1A2233] px-3 py-2 text-xs">
          <span className="font-medium tabular-nums text-[#8A93A6]">
            {scopedSources.length} {scopedSources.length === 1 ? 'fuente lista' : 'fuentes listas'} · Elige idioma y pulsa <strong className="text-white">Buscar</strong>
          </span>
          {linkedManga && !showSearchResults && (
            <button
              type="button"
              onClick={() => setShowSearchResults(true)}
              className="shrink-0 rounded-lg bg-[#0B0F1A] px-2.5 py-1 text-[11px] font-semibold text-[#6EA8FF] hover:text-white"
            >
              Ver fuentes ({scopedSources.length})
            </button>
          )}
        </div>
      )}

      {/* Real-time diagnostics console (visible on mobile without adb logcat) */}
      <SearchDiagnostics logs={diagnosticLogs} onClear={clearSearchDiagnosticLogs} />

      {/* COMPACT SOURCES LIST (IDLE + LIVE SEARCH RESULTS) */}
      {showSearchResults && (
        <div className="space-y-2.5">
          <div className="flex flex-wrap items-center gap-1.5">
            {(hasSearchActivity
              ? ([
                  ['ALL', `Todas (${scopedSources.length})`],
                  ['WITH_RESULTS', `Con resultados (${withResultsCount})`],
                  ['ERRORS', `Errores (${errorSourcesCount})`],
                  ['PINNED', `Ancladas (${pinnedCount})`],
                ] as Array<[SourceResultFilterTab, string]>)
              : ([
                  ['ALL', `Todas (${scopedSources.length})`],
                  ['PINNED', `Ancladas (${pinnedCount})`],
                ] as Array<[SourceResultFilterTab, string]>)
            ).map(([key, label]) => (
              <button
                key={key}
                type="button"
                onClick={() => setResultFilterTab(key)}
                className={`min-h-[36px] rounded-lg border px-2.5 py-1 text-[11px] font-semibold tabular-nums transition ${
                  resultFilterTab === key
                    ? 'border-[#2D5BFF] bg-[#2D5BFF] text-white'
                    : 'border-white/10 bg-[#1A2233] text-[#8A93A6] hover:text-white'
                }`}
              >
                {label}
              </button>
            ))}
          </div>

          {scopedSources.length === 0 ? (
            <div className="space-y-2 rounded-xl border border-dashed border-white/10 bg-[#1A2233] px-4 py-8 text-center text-xs text-[#8A93A6]">
              <p>No tienes fuentes instaladas para el idioma seleccionado ({formatLangLabel(langFilter)}).</p>
              <button
                type="button"
                onClick={() => setLangFilter('ALL')}
                className="min-h-[40px] rounded-lg bg-[#2D5BFF] px-3.5 text-xs font-bold text-white"
              >
                Ver todas las fuentes ({orderedSources.length})
              </button>
            </div>
          ) : visibleResultSources.length === 0 ? (
            <div className="rounded-xl border border-dashed border-white/10 bg-[#1A2233] py-8 text-center text-xs text-[#8A93A6]">
              No hay fuentes en esta categoría de filtro.
            </div>
          ) : (
            <div className="space-y-2">
              {visibleResultSources.map((src) => (
                <SourceCard
                  key={src.id}
                  source={src}
                  status={resolveSourceCardStatus(src.id)}
                  group={groupsById[src.id]}
                  submittedQuery={submittedQuery}
                  linkedMangaUrl={linkedManga?.url}
                  isFavorite={favoriteSourceId === src.id}
                  isNativeLoaded={isSourceMatchedInBridgeState(bridgeState, src)}
                  reliability={reliabilityMap[src.id]}
                  isSolvingCf={solvingCfId === src.id}
                  cfProgress={cfProgress}
                  canUseNativeCfSolver={canUseNativeCfSolver}
                  onToggleFavorite={handleToggleMangaFavoriteSource}
                  onTogglePin={onTogglePin}
                  onSelectManga={handleSelectResultManga}
                  onRetry={(s) => void retrySingleSource(s)}
                  onReactivate={handleReactivateSource}
                  onSolveCloudflare={(s) => void handleSolveCloudflare(s, 'search')}
                  onOpenSourcesManager={onOpenSourcesManager}
                />
              ))}
            </div>
          )}
        </div>
      )}

      {/* INLINE SELECTED SERIES & CHAPTERS SECTION */}
      {(linkedManga || chaptersLoading || chapters.length > 0 || chaptersError) && (
        <div className="space-y-3 rounded-xl border border-white/[0.08] bg-[#1A2233] p-3">
          {/* Active source / linked manga bar */}
          <div className="flex flex-wrap items-center gap-3 border-b border-white/[0.06] pb-3">
            {linkedManga && (
              <MangaCover
                url={linkedManga.coverUrl}
                title={linkedManga.title}
                className="h-16 w-11 shrink-0"
              />
            )}
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-1.5">
                {selectedSourceMeta && (
                  <ExtensionIcon
                    iconUrl={selectedSourceMeta.iconUrl}
                    name={selectedSourceMeta.name}
                    sourceId={selectedSourceMeta.id}
                    size="sm"
                  />
                )}
                <span className="text-xs font-bold text-[#6EA8FF]">
                  {linkedManga?.sourceName || selectedSourceMeta?.name || selectedSourceId}
                </span>
                {safeExternalUrl(linkedManga?.url) && (
                  <a
                    href={safeExternalUrl(linkedManga?.url)}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-0.5 text-[10px] text-[#8A93A6] hover:text-white"
                  >
                    <ExternalLink className="h-3 w-3" />
                    Web
                  </a>
                )}
              </div>
              <p className="mt-0.5 truncate text-sm font-bold text-white">
                {linkedManga?.title || initialQuery || query}
              </p>
              <p className="text-[11px] text-[#8A93A6]">
                {chapters.length} capítulos totales · Mostrando {filteredChapters.length} ({formatLangLabel(langFilter)})
              </p>
            </div>

            <div className="flex shrink-0 items-center gap-1.5">
              {selectedSourceId && (
                <button
                  type="button"
                  onClick={() => handleToggleMangaFavoriteSource(selectedSourceId)}
                  title={
                    favoriteSourceId === selectedSourceId
                      ? 'Quitar favorita de este manga'
                      : 'Usar como fuente favorita para este manga'
                  }
                  className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold transition ${
                    favoriteSourceId === selectedSourceId
                      ? 'bg-[#EF4444]/20 text-[#FCA5A5]'
                      : 'bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
                  }`}
                >
                  <Heart
                    className={`h-3 w-3 ${
                      favoriteSourceId === selectedSourceId ? 'fill-[#EF4444] text-[#EF4444]' : ''
                    }`}
                  />
                  Favorita
                </button>
              )}
              {!showSearchResults && (
                <button
                  type="button"
                  onClick={() => setShowSearchResults(true)}
                  className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[11px] font-semibold text-[#B8C0D2] hover:text-white"
                >
                  <ArrowLeft className="h-3 w-3" />
                  Fuentes
                </button>
              )}
              <button
                type="button"
                onClick={() => loadChapters(selectedSourceId, linkedManga ?? undefined, true)}
                disabled={chaptersLoading || !selectedSourceId}
                className="inline-flex items-center gap-1 rounded-lg bg-[#2D5BFF] px-2.5 py-1.5 text-[11px] font-semibold text-white disabled:opacity-50"
              >
                <RefreshCw className={`h-3 w-3 ${chaptersLoading ? 'animate-spin' : ''}`} />
                Recargar
              </button>
            </div>
          </div>

          {chaptersError && (
            <div className="rounded-xl border border-[#FFB800]/30 bg-[#FFB800]/10 p-3 text-xs text-[#FFB800]">
              <div className="flex items-start gap-2">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <div className="flex-1">
                  <p>{chaptersError}</p>
                  {requiresHeaders && (
                    <div className="mt-2 flex flex-wrap items-center gap-2">
                      {canUseNativeCfSolver && selectedSourceMeta && (
                        <button
                          type="button"
                          disabled={solvingCfId === selectedSourceMeta.id}
                          onClick={() =>
                            void handleSolveCloudflare(
                              selectedSourceMeta,
                              'chapters',
                              linkedManga?.url || selectedSourceMeta.baseUrl,
                            )
                          }
                          className="inline-flex items-center gap-1 rounded-lg bg-[#FFB800] px-2.5 py-1 text-[11px] font-bold text-[#0B0F1A] disabled:opacity-60"
                        >
                          <ShieldAlert className="h-3.5 w-3.5" />
                          {solvingCfId === selectedSourceMeta.id
                            ? `Resolviendo Cloudflare... ${cfProgress?.elapsed ?? 0}s/${cfProgress?.total ?? 60}s`
                            : 'Resolver Cloudflare'}
                        </button>
                      )}
                      <span className="text-[11px] text-white/80">
                        Tip: También puedes configurar Referer/Cookie en Gestionar extensiones → Cabeceras o probar otra fuente.
                      </span>
                    </div>
                  )}
                </div>
              </div>
            </div>
          )}

          {chaptersLoading ? (
            <div className="flex flex-col items-center justify-center gap-2 py-10 text-center text-xs text-[#8A93A6]">
              <RefreshCw className="h-5 w-5 animate-spin text-[#6EA8FF]" />
              <span>
                Cargando capítulos desde {linkedManga?.sourceName || selectedSourceMeta?.name || selectedSourceId}...
              </span>
              {slowLoadHint && (
                <span className="max-w-xs text-[11px] text-[#6EA8FF]">
                  Despertando servidor o resolviendo protección (puede tardar 30–60s)...
                </span>
              )}
            </div>
          ) : chapters.length === 0 ? (
            <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-5 text-center text-xs text-[#8A93A6]">
              No se encontraron capítulos en {selectedSourceMeta?.name ?? 'esta fuente'}. Usa el buscador arriba para consultar todas tus fuentes instaladas.
            </div>
          ) : filteredChapters.length === 0 ? (
            <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-5 text-center text-xs text-[#8A93A6]">
              <p>
                No hay capítulos en <strong>{formatLangLabel(langFilter)}</strong> en esta fuente (hay{' '}
                {chapters.length} en otros idiomas).
              </p>
              <button
                type="button"
                onClick={() => setLangFilter('ALL')}
                className="rounded-lg bg-[#2D5BFF] px-3 py-1.5 text-[11px] font-bold text-white"
              >
                Ver todos los idiomas ({chapters.length})
              </button>
            </div>
          ) : (
            <div className="space-y-1.5">
              {filteredChapters.map((ch, idx) => {
                const mangaTitle = linkedManga?.title || initialQuery || query || 'Lectura';
                const chapterNum = ch.number || idx + 1;
                const isOfflineDownloaded =
                  downloadSyncTick >= 0 &&
                  chapterDownloader.isChapterDownloadedSync({
                    mangaId: mangaKey,
                    seriesId,
                    mangaTitle,
                    sourceId: ch.sourceId,
                    chapterNumber: chapterNum,
                    chapterId: ch.id,
                    chapterUrl: ch.url,
                  });
                return (
                  <div
                    key={`${ch.id || ch.number}-${ch.lang || ''}-${idx}`}
                    className={`flex w-full items-center gap-1 rounded-xl border bg-[#0B0F1A] pr-1.5 transition hover:border-[#2D5BFF] ${
                      isOfflineDownloaded ? 'border-[#00D68F]/25' : 'border-white/[0.06]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() =>
                        onOpenReader({
                          seriesId,
                          mangaKey,
                          chapterId: ch.id,
                          title: mangaTitle,
                          chapter: chapterNum,
                          sourceId: ch.sourceId,
                          sourceName: ch.sourceName,
                          chapterUrl: ch.url,
                          baseUrl: ch.baseUrl,
                        })
                      }
                      className="flex min-h-[48px] min-w-0 flex-1 items-center justify-between px-3.5 py-2.5 text-left"
                    >
                      <div className="min-w-0 flex-1 pr-2">
                        <div className="flex items-center gap-1.5">
                          {ch.lang && (
                            <span className="shrink-0 rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] font-bold uppercase text-[#6EA8FF]">
                              {ch.lang}
                            </span>
                          )}
                          {isOfflineDownloaded && (
                            <span className="shrink-0 rounded bg-[#00D68F]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#00D68F]">
                              Offline
                            </span>
                          )}
                          <p className="truncate text-xs font-bold text-white sm:text-sm">{ch.title}</p>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                          {ch.group} · {ch.date}
                        </p>
                      </div>
                      <BookOpen className="h-4 w-4 shrink-0 text-[#6EA8FF]" />
                    </button>
                    <ChapterDownloadButton
                      mangaId={mangaKey}
                      seriesId={seriesId}
                      mangaTitle={mangaTitle}
                      chapterId={ch.id}
                      chapterTitle={ch.title}
                      chapterNumber={chapterNum}
                      sourceId={ch.sourceId}
                      sourceName={ch.sourceName || selectedSourceMeta?.name || ch.sourceId}
                      chapterUrl={ch.url}
                      baseUrl={ch.baseUrl || selectedSourceMeta?.baseUrl}
                      customHeaders={settings.sourceHeaders?.[ch.sourceId]}
                    />
                  </div>
                );
              })}
            </div>
          )}
        </div>
      )}
    </div>
  );
}
