import { resolveAlternativeTitles, searchInSource } from '../api';
import type {
  CatalogSourceItem,
  GlobalSourceSearchGroup,
  GlobalSourceSearchStatus,
  SourceCustomHeaders,
} from '../types';
import {
  getBakalistBridgeState,
  isBakalistBridgeAvailable,
  isSourceMatchedInBridgeState,
  loadBakalistBridgeExtensions,
} from './bakalistBridge';
import { searchCache } from './search-cache';
import {
  DEFAULT_SEARCH_CONCURRENCY,
  DEFAULT_SOURCE_TIMEOUT_MS,
  isSearchGroupFailureStatus,
  searchMangaWithFallback,
} from './search-orchestrator';
import {
  AUTO_DISABLED_MESSAGE,
  isSourceAutoDisabled,
  reactivateSource,
  recordSourceFailure,
  recordSourceSuccess,
} from './source-reliability';
import { addSearchDiagnosticLog } from './search-diagnostics';

export type SearchStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface SearchProgress {
  total: number;
  completed: number;
  failed: number;
  currentSource?: string;
  currentAttempt?: {
    sourceName: string;
    title: string;
  };
}

export interface SearchJob {
  id: string;
  mangaId: string;
  mangaTitle: string;
  query: string;
  alternativeTitles: string[];
  scopedSourceIds: string[];
  status: SearchStatus;
  progress: SearchProgress;
  groupsById: Record<string, GlobalSourceSearchGroup>;
  loadingIds: Record<string, boolean>;
  totalResults: number;
  resolvingAlts: boolean;
  fromCache?: boolean;
  refreshingInBackground?: boolean;
  skippedDisabledCount?: number;
  cachedAt?: number;
  error?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
  abortController: AbortController;
}

export type StartBackgroundSearchParams = {
  mangaId: string;
  mangaTitle: string;
  query: string;
  alternativeTitles?: string[];
  sources: CatalogSourceItem[];
  sourceHeaders?: Record<string, SourceCustomHeaders>;
  skipAltResolution?: boolean;
  forceRefresh?: boolean;
  searchFn?: typeof searchInSource;
  resolveTitlesFn?: typeof resolveAlternativeTitles;
};

export type RetrySingleSourceParams = {
  mangaId: string;
  mangaTitle?: string;
  source: CatalogSourceItem;
  query: string;
  alternativeTitles?: string[];
  customHeaders?: SourceCustomHeaders;
  searchFn?: typeof searchInSource;
};

type Listener = () => void;

const COMPLETED_JOB_TTL_MS = 60 * 60 * 1000;
const MAX_IN_MEMORY_JOBS = 12;

function computeTotalResults(groupsById: Record<string, GlobalSourceSearchGroup>): number {
  let sum = 0;
  for (const group of Object.values(groupsById)) {
    sum += group.results.length;
  }
  return sum;
}

function computeFailedCount(groupsById: Record<string, GlobalSourceSearchGroup>): number {
  let failed = 0;
  for (const group of Object.values(groupsById)) {
    if (isSearchGroupFailureStatus(group.status)) {
      failed += 1;
    }
  }
  return failed;
}

function buildDisabledGroup(
  src: CatalogSourceItem,
  _isNativeLoaded: boolean,
): GlobalSourceSearchGroup {
  return {
    sourceId: src.id,
    sourceName: src.name,
    lang: src.lang,
    baseUrl: src.baseUrl,
    iconUrl: src.iconUrl ?? null,
    status: 'error',
    results: [],
    error: AUTO_DISABLED_MESSAGE,
    durationMs: 0,
    runtime: 'js',
  };
}

export class BackgroundSearchService {
  private jobs = new Map<string, SearchJob>();
  private listeners = new Set<Listener>();
  private cleanupTimers = new Map<string, ReturnType<typeof setTimeout>>();
  private snapshotVersion = 0;
  private cachedAllJobs: SearchJob[] = [];
  private cachedActiveJobs: SearchJob[] = [];
  private cachedCompletedJobs: SearchJob[] = [];

  subscribe = (listener: Listener): (() => void) => {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  };

  getSnapshotVersion = (): number => {
    return this.snapshotVersion;
  };

  constructor() {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.removeItem('bakalist_bg_search_cache_v1');
      }
    } catch {
      // Ignore storage cleanup errors
    }
  }

  private trimInMemoryJobs() {
    if (this.jobs.size <= MAX_IN_MEMORY_JOBS) return;
    const completed = Array.from(this.jobs.values())
      .filter((j) => j.status !== 'running' && j.status !== 'pending' && !j.refreshingInBackground)
      .sort((a, b) => a.createdAt - b.createdAt);
    while (this.jobs.size > MAX_IN_MEMORY_JOBS && completed.length > 0) {
      const oldest = completed.shift();
      if (!oldest) break;
      const timer = this.cleanupTimers.get(oldest.id);
      if (timer) {
        clearTimeout(timer);
        this.cleanupTimers.delete(oldest.id);
      }
      this.jobs.delete(oldest.id);
    }
  }

  private notify() {
    this.trimInMemoryJobs();
    this.snapshotVersion += 1;
    const all = Array.from(this.jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
    this.cachedAllJobs = all;
    this.cachedActiveJobs = all.filter(
      (j) => j.status === 'running' || j.status === 'pending',
    );
    this.cachedCompletedJobs = all.filter((j) => j.status === 'completed');

    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber error
      }
    }
  }

  private scheduleCleanup(jobId: string) {
    const existing = this.cleanupTimers.get(jobId);
    if (existing) {
      clearTimeout(existing);
    }
    const timer = setTimeout(() => {
      this.cleanupTimers.delete(jobId);
      const job = this.jobs.get(jobId);
      if (job && job.status !== 'running' && job.status !== 'pending' && !job.refreshingInBackground) {
        this.jobs.delete(jobId);
        this.notify();
      }
    }, COMPLETED_JOB_TTL_MS);

    if (typeof timer === 'object' && timer && 'unref' in timer && typeof timer.unref === 'function') {
      timer.unref();
    }
    this.cleanupTimers.set(jobId, timer);
  }

  getJob(jobId: string): SearchJob | undefined {
    return this.jobs.get(jobId);
  }

  getJobByManga(mangaId: string): SearchJob | undefined {
    if (!mangaId) return undefined;
    let activeMatch: SearchJob | undefined;
    let latestMatch: SearchJob | undefined;

    for (const job of this.jobs.values()) {
      if (job.mangaId !== mangaId) continue;
      if (job.status === 'running' || job.status === 'pending') {
        if (!activeMatch || job.createdAt > activeMatch.createdAt) {
          activeMatch = job;
        }
      }
      if (!latestMatch || job.createdAt > latestMatch.createdAt) {
        latestMatch = job;
      }
    }
    return activeMatch ?? latestMatch;
  }

  getActiveJobs = (): SearchJob[] => {
    return this.cachedActiveJobs;
  };

  getCompletedJobs = (): SearchJob[] => {
    return this.cachedCompletedJobs;
  };

  getAllJobs = (): SearchJob[] => {
    return this.cachedAllJobs;
  };

  private async prepareBridgeAndAlts(
    job: SearchJob,
    params: StartBackgroundSearchParams,
  ): Promise<{ activeAlts: string[]; nativeMatchedIds: Set<string> }> {
    const controller = job.abortController;
    const resolveFn = params.resolveTitlesFn ?? resolveAlternativeTitles;
    let activeAlts = [...job.alternativeTitles];
    const cleanLower = job.query.toLowerCase();

    if (!params.skipAltResolution && activeAlts.length === 0) {
      job.resolvingAlts = true;
      this.notify();
      try {
        const resolved = await resolveFn(job.query);
        if (controller.signal.aborted) {
          return { activeAlts, nativeMatchedIds: new Set() };
        }
        activeAlts = resolved.alternativeTitles
          .filter((t) => t.trim().toLowerCase() !== cleanLower)
          .slice(0, 8);
        job.alternativeTitles = activeAlts;
      } catch {
        // Alternative titles lookup is optional
      } finally {
        job.resolvingAlts = false;
        if (!controller.signal.aborted) {
          this.notify();
        }
      }
    }

    if (isBakalistBridgeAvailable()) {
      try {
        const bridgeSummary = await loadBakalistBridgeExtensions(false);
        const msg = `Bridge nativo listo: ${bridgeSummary.loadedCount} extensiones, ${bridgeSummary.sources.length} fuentes`;
        console.log(`[SourcesSearch] ${msg}`);
        addSearchDiagnosticLog('info', msg);
      } catch (err) {
        const msg = err instanceof Error ? err.message : 'Error inicializando bridge nativo';
        addSearchDiagnosticLog('warn', `Bridge nativo no disponible (${msg}), usando JS scraper`);
      }
    } else {
      addSearchDiagnosticLog('info', 'Bridge nativo no detectado en este host; usando JS scraper');
    }

    const bridgeState = getBakalistBridgeState();
    const nativeMatchedIds = new Set<string>();
    for (const src of params.sources) {
      if (isSourceMatchedInBridgeState(bridgeState, src)) {
        nativeMatchedIds.add(src.id);
      }
    }

    return { activeAlts, nativeMatchedIds };
  }

  startSearch(params: StartBackgroundSearchParams): SearchJob {
    const cleanQuery = params.query.trim();
    const targetSources = [...params.sources];

    // Cancel any existing running/pending search (or background refresh) for this same manga
    for (const existing of this.jobs.values()) {
      if (
        existing.mangaId === params.mangaId &&
        (existing.status === 'running' || existing.status === 'pending' || existing.refreshingInBackground)
      ) {
        existing.abortController.abort();
        if (existing.status === 'running' || existing.status === 'pending') {
          existing.status = 'cancelled';
          existing.completedAt = Date.now();
        }
        existing.refreshingInBackground = false;
        existing.loadingIds = {};
        this.scheduleCleanup(existing.id);
      }
    }

    const jobId = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    const initialAlts = (params.alternativeTitles ?? [])
      .filter((t) => Boolean(t && t.trim()) && t.trim().toLowerCase() !== cleanQuery.toLowerCase())
      .slice(0, 8);

    const activeSources = targetSources.filter((src) => !isSourceAutoDisabled(src.id));
    const disabledSources = targetSources.filter((src) => isSourceAutoDisabled(src.id));
    const bridgeState = getBakalistBridgeState();

    // 1. Check 1h search cache first: show immediately AND refresh silently in background
    if (!params.forceRefresh && targetSources.length > 0 && cleanQuery) {
      const cached = searchCache.getCachedSearch(params.mangaId, cleanQuery, targetSources);
      if (cached) {
        const scopedGroups: Record<string, GlobalSourceSearchGroup> = {};
        for (const src of targetSources) {
          if (isSourceAutoDisabled(src.id)) {
            scopedGroups[src.id] = buildDisabledGroup(
              src,
              isSourceMatchedInBridgeState(bridgeState, src),
            );
            continue;
          }
          const g = cached.groupsById[src.id];
          if (g) {
            scopedGroups[src.id] = g;
          }
        }
        const now = Date.now();
        console.log(
          `[SourcesSearch] ⚡ Cache hit (<1h) para "${cleanQuery}" (${Math.round((now - cached.cachedAt) / 1000)}s de antigüedad) — actualizando en segundo plano`,
        );
        const cachedJob: SearchJob = {
          id: jobId,
          mangaId: params.mangaId,
          mangaTitle: params.mangaTitle.trim() || cleanQuery,
          query: cleanQuery,
          alternativeTitles:
            cached.alternativeTitles.length > 0 ? cached.alternativeTitles : initialAlts,
          scopedSourceIds: targetSources.map((s) => s.id),
          status: 'completed',
          progress: {
            total: activeSources.length,
            completed: activeSources.filter((s) => Boolean(scopedGroups[s.id])).length,
            failed: computeFailedCount(scopedGroups),
          },
          groupsById: scopedGroups,
          loadingIds: {},
          totalResults: computeTotalResults(scopedGroups),
          resolvingAlts: false,
          fromCache: true,
          refreshingInBackground: activeSources.length > 0,
          skippedDisabledCount: disabledSources.length,
          cachedAt: cached.cachedAt,
          createdAt: now,
          startedAt: now,
          completedAt: now,
          abortController: controller,
        };
        this.jobs.set(jobId, cachedJob);
        this.notify();

        if (activeSources.length > 0) {
          void this.refreshCachedJobInBackground(cachedJob, targetSources, params);
        } else {
          this.scheduleCleanup(jobId);
        }
        return cachedJob;
      }
    }

    const loadingIds: Record<string, boolean> = {};
    const initialGroups: Record<string, GlobalSourceSearchGroup> = {};
    for (const src of activeSources) {
      loadingIds[src.id] = true;
    }
    for (const disabledSrc of disabledSources) {
      loadingIds[disabledSrc.id] = false;
      initialGroups[disabledSrc.id] = buildDisabledGroup(
        disabledSrc,
        isSourceMatchedInBridgeState(bridgeState, disabledSrc),
      );
    }

    const job: SearchJob = {
      id: jobId,
      mangaId: params.mangaId,
      mangaTitle: params.mangaTitle.trim() || cleanQuery,
      query: cleanQuery,
      alternativeTitles: initialAlts,
      scopedSourceIds: targetSources.map((s) => s.id),
      status: activeSources.length === 0 || !cleanQuery ? 'completed' : 'running',
      progress: {
        total: activeSources.length,
        completed: 0,
        failed: disabledSources.length,
      },
      groupsById: initialGroups,
      loadingIds,
      totalResults: 0,
      resolvingAlts: false,
      fromCache: false,
      refreshingInBackground: false,
      skippedDisabledCount: disabledSources.length,
      createdAt: Date.now(),
      startedAt: Date.now(),
      abortController: controller,
    };

    this.jobs.set(jobId, job);
    this.notify();

    if (activeSources.length > 0 && cleanQuery) {
      void this.executeSearchJob(job, targetSources, params);
    } else {
      job.completedAt = Date.now();
      job.loadingIds = {};
      this.scheduleCleanup(jobId);
      this.notify();
    }

    return job;
  }

  private async refreshCachedJobInBackground(
    job: SearchJob,
    targetSources: CatalogSourceItem[],
    params: StartBackgroundSearchParams,
  ): Promise<void> {
    const controller = job.abortController;
    const searchFn = params.searchFn ?? searchInSource;

    try {
      const { activeAlts, nativeMatchedIds } = await this.prepareBridgeAndAlts(job, {
        ...params,
        skipAltResolution: true,
      });
      if (controller.signal.aborted) return;

      await searchMangaWithFallback({
        mangaId: job.mangaId,
        query: job.query,
        alternativeTitles: activeAlts,
        sources: targetSources,
        sourceHeaders: params.sourceHeaders,
        concurrency: DEFAULT_SEARCH_CONCURRENCY,
        timeoutMs: DEFAULT_SOURCE_TIMEOUT_MS,
        signal: controller.signal,
        skipDisabled: true,
        nativeMatchedIds,
        searchFn,
        onPartialResult: ({ group }) => {
          if (controller.signal.aborted) return;
          const prev = job.groupsById[group.sourceId];
          const shouldPreservePrevResults =
            isSearchGroupFailureStatus(group.status) && (prev?.results.length ?? 0) > 0;

          if (!shouldPreservePrevResults) {
            job.groupsById = {
              ...job.groupsById,
              [group.sourceId]: group,
            };
          }
          job.totalResults = computeTotalResults(job.groupsById);
          job.progress = {
            ...job.progress,
            failed: computeFailedCount(job.groupsById),
          };
          this.notify();
        },
      });

      if (controller.signal.aborted) return;

      const refreshedAt = Date.now();
      job.refreshingInBackground = false;
      job.cachedAt = refreshedAt;
      job.completedAt = refreshedAt;
      searchCache.setCachedSearch({
        mangaId: job.mangaId,
        query: job.query,
        scopedSourceIds: job.scopedSourceIds,
        alternativeTitles: job.alternativeTitles,
        groupsById: job.groupsById,
        cachedAt: refreshedAt,
      });
      this.scheduleCleanup(job.id);
      this.notify();
    } catch {
      if (!controller.signal.aborted) {
        job.refreshingInBackground = false;
        this.scheduleCleanup(job.id);
        this.notify();
      }
    }
  }

  private async executeSearchJob(
    job: SearchJob,
    targetSources: CatalogSourceItem[],
    params: StartBackgroundSearchParams,
  ): Promise<void> {
    const controller = job.abortController;
    const searchFn = params.searchFn ?? searchInSource;

    try {
      const { activeAlts, nativeMatchedIds } = await this.prepareBridgeAndAlts(job, params);
      if (controller.signal.aborted) return;

      const activeCount = targetSources.filter((s) => !isSourceAutoDisabled(s.id)).length;
      const totalTitleCount = activeAlts.length + 1;
      addSearchDiagnosticLog(
        'info',
        `Iniciando búsqueda: "${job.query}" | Títulos alternativos (${activeAlts.length}): ${activeAlts.length > 0 ? activeAlts.join(' | ') : '(ninguno)'}`,
      );
      addSearchDiagnosticLog(
        'info',
        `Fuentes totales: ${activeCount} activas (${job.skippedDisabledCount ?? 0} desactivadas) | Requests potenciales máx: ${activeCount * totalTitleCount} (concurrencia=${DEFAULT_SEARCH_CONCURRENCY}, timeouts=20s nativo / 25s JS)`,
      );

      const orchestratorResult = await searchMangaWithFallback({
        mangaId: job.mangaId,
        query: job.query,
        alternativeTitles: activeAlts,
        sources: targetSources,
        sourceHeaders: params.sourceHeaders,
        concurrency: DEFAULT_SEARCH_CONCURRENCY,
        timeoutMs: DEFAULT_SOURCE_TIMEOUT_MS,
        signal: controller.signal,
        skipDisabled: true,
        nativeMatchedIds,
        searchFn,
        onSourceStart: (src) => {
          if (controller.signal.aborted) return;
          job.progress = {
            ...job.progress,
            currentSource: src.name,
          };
        },
        onAttempt: (attempt) => {
          if (controller.signal.aborted) return;
          job.progress = {
            ...job.progress,
            currentSource: attempt.sourceName,
            currentAttempt: {
              sourceName: attempt.sourceName,
              title: attempt.title,
            },
          };
          this.notify();
        },
        onPartialResult: ({ group, completed, total, failed }) => {
          if (controller.signal.aborted) return;
          job.groupsById = {
            ...job.groupsById,
            [group.sourceId]: group,
          };
          job.loadingIds = {
            ...job.loadingIds,
            [group.sourceId]: false,
          };
          job.progress = {
            ...job.progress,
            total,
            completed,
            failed: failed + (job.skippedDisabledCount ?? 0),
          };
          job.totalResults = computeTotalResults(job.groupsById);

          const runtimeTag =
            group.runtime === 'native'
              ? 'nativo OK'
              : group.viaCloudflareFallback
                ? 'JS fallback'
                : (group.runtime ?? 'js');

          if (group.results.length > 0) {
            addSearchDiagnosticLog(
              'info',
              `${group.sourceName} [${runtimeTag}]: ${group.results.length} resultados con "${group.matchedQuery ?? job.query}" (${group.durationMs}ms)`,
            );
          } else if (group.viaCloudflareFallback) {
            addSearchDiagnosticLog(
              'warn',
              `${group.sourceName} [JS fallback]: ${group.status} — ${group.error || 'requiere Cloudflare (sin resultados)'} (${group.durationMs}ms)`,
            );
          } else if (isSearchGroupFailureStatus(group.status)) {
            addSearchDiagnosticLog(
              group.status === 'error' ? 'error' : 'warn',
              `${group.sourceName} [${runtimeTag}]: ${group.status} — ${group.error || 'sin detalle'} (${group.durationMs}ms)`,
            );
          }
          if (completed > 0 && completed % 15 === 0 && completed < total) {
            addSearchDiagnosticLog(
              'info',
              `Progreso: ${completed}/${total} fuentes procesadas (${failed} fallidas)`,
            );
          }

          this.notify();
        },
      });

      if (!controller.signal.aborted) {
        const finishedAt = Date.now();
        job.status = 'completed';
        job.completedAt = finishedAt;
        job.cachedAt = finishedAt;
        job.loadingIds = {};
        job.progress = {
          ...job.progress,
          total: orchestratorResult.total,
          completed: orchestratorResult.completed,
          failed: orchestratorResult.failed + orchestratorResult.skippedDisabledIds.length,
          currentSource: undefined,
          currentAttempt: undefined,
        };
        job.totalResults = computeTotalResults(job.groupsById);
        addSearchDiagnosticLog(
          'info',
          `Búsqueda completada "${job.query}": ${orchestratorResult.totalResults} resultados en ${orchestratorResult.completed}/${orchestratorResult.total} fuentes (${Math.round(orchestratorResult.durationMs / 1000)}s, ${orchestratorResult.failed} errores)`,
        );
        searchCache.setCachedSearch({
          mangaId: job.mangaId,
          query: job.query,
          scopedSourceIds: job.scopedSourceIds,
          alternativeTitles: job.alternativeTitles,
          groupsById: job.groupsById,
          cachedAt: finishedAt,
        });
        this.scheduleCleanup(job.id);
        this.notify();
      }
    } catch (err) {
      if (controller.signal.aborted) {
        job.status = 'cancelled';
        job.completedAt = Date.now();
        job.loadingIds = {};
        job.progress = {
          ...job.progress,
          currentSource: undefined,
          currentAttempt: undefined,
        };
        this.scheduleCleanup(job.id);
        this.notify();
        return;
      }
      const errMsg = err instanceof Error ? err.message : 'Error en la búsqueda';
      const stack = err instanceof Error && err.stack ? ` | ${err.stack.split('\n').slice(0, 3).join(' <- ')}` : '';
      addSearchDiagnosticLog('error', `CRASH en búsqueda "${job.query}": ${errMsg}${stack}`);
      job.status = 'failed';
      job.error = errMsg;
      job.completedAt = Date.now();
      job.loadingIds = {};
      job.progress = {
        ...job.progress,
        currentSource: undefined,
        currentAttempt: undefined,
      };
      this.scheduleCleanup(job.id);
      this.notify();
    }
  }

  async retrySingleSource(params: RetrySingleSourceParams): Promise<GlobalSourceSearchGroup | null> {
    const clean = params.query.trim();
    if (!clean) return null;

    // Manual retry/reactivation clears the 3-failure auto-disable state
    reactivateSource(params.source.id);

    const searchFn = params.searchFn ?? searchInSource;
    let job = this.getJobByManga(params.mangaId);
    if (!job) {
      const id = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      job = {
        id,
        mangaId: params.mangaId,
        mangaTitle: params.mangaTitle?.trim() || clean,
        query: clean,
        alternativeTitles: (params.alternativeTitles ?? []).slice(0, 8),
        scopedSourceIds: [params.source.id],
        status: 'completed',
        progress: { total: 1, completed: 0, failed: 0 },
        groupsById: {},
        loadingIds: {},
        totalResults: 0,
        resolvingAlts: false,
        createdAt: Date.now(),
        completedAt: Date.now(),
        abortController: new AbortController(),
      };
      this.jobs.set(id, job);
    }

    job.loadingIds = { ...job.loadingIds, [params.source.id]: true };
    this.notify();

    const started = Date.now();
    const retryController = new AbortController();
    const timeoutTimer = setTimeout(() => retryController.abort(), DEFAULT_SOURCE_TIMEOUT_MS);
    addSearchDiagnosticLog('info', `Reintentando "${clean}" en ${params.source.name}`);

    try {
      const res = await searchFn({
        sourceId: params.source.id,
        pkg: params.source.pkg,
        apkPath: params.source.apkPath,
        sourceClassName: params.source.sourceClassName,
        nativeSourceId: params.source.nativeSourceId,
        sourceName: params.source.name,
        lang: params.source.lang,
        baseUrl: params.source.baseUrl,
        query: clean,
        alternativeTitles: (params.alternativeTitles ?? job.alternativeTitles).slice(0, 8),
        customHeaders: params.customHeaders,
        mangaId: params.mangaId,
        timeoutMs: DEFAULT_SOURCE_TIMEOUT_MS,
        signal: retryController.signal,
        onTitleAttempt: (title) => {
          job.progress = {
            ...job.progress,
            currentSource: params.source.name,
            currentAttempt: { sourceName: params.source.name, title },
          };
          this.notify();
        },
      });

      const status: GlobalSourceSearchStatus =
        res.status ??
        (res.results.length > 0
          ? 'ok'
          : res.requiresHeaders
            ? 'cloudflare'
            : res.error
              ? 'error'
              : 'empty');

      const durationMs = Date.now() - started;
      const resolvedRuntime = res.runtime ?? 'js';
      const runtimeTag =
        resolvedRuntime === 'native'
          ? 'nativo OK'
          : res.viaCloudflareFallback
            ? 'JS fallback'
            : resolvedRuntime;
      console.log(
        `[SourcesSearch] Retry ${resolvedRuntime === 'native' ? '⚡ Nativo' : res.viaCloudflareFallback ? '🔄 JS fallback' : '🌐 Web'} | ${params.source.name} -> ${status} (${res.results.length} resultados, ${durationMs}ms)`,
      );

      if (isSearchGroupFailureStatus(status)) {
        recordSourceFailure(params.source.id, res.error, durationMs);
        addSearchDiagnosticLog(
          'warn',
          `Reintento ${params.source.name} [${runtimeTag}]: ${status} — ${res.error || 'sin detalle'} (${durationMs}ms)`,
        );
      } else {
        recordSourceSuccess(params.source.id, res.results.length, durationMs);
        addSearchDiagnosticLog(
          'info',
          `Reintento ${params.source.name} [${runtimeTag}]: ${res.results.length} resultados (${durationMs}ms)`,
        );
      }

      const group: GlobalSourceSearchGroup = {
        sourceId: params.source.id,
        sourceName: params.source.name,
        lang: params.source.lang,
        baseUrl: params.source.baseUrl,
        iconUrl: params.source.iconUrl ?? null,
        status,
        results: res.results.map((r) => ({
          ...r,
          sourceId: params.source.id,
          sourceName: params.source.name,
        })),
        matchedQuery: res.matchedQuery,
        testedQueries: res.testedQueries,
        requiresHeaders: res.requiresHeaders,
        viaCloudflareFallback: res.viaCloudflareFallback,
        error: res.error,
        durationMs,
        runtime: resolvedRuntime,
      };

      const wasCounted = Boolean(job.groupsById[params.source.id]);
      job.groupsById = { ...job.groupsById, [params.source.id]: group };
      job.loadingIds = { ...job.loadingIds, [params.source.id]: false };
      job.progress = {
        ...job.progress,
        completed: wasCounted ? job.progress.completed : job.progress.completed + 1,
        failed: computeFailedCount(job.groupsById),
      };
      job.totalResults = computeTotalResults(job.groupsById);
      if (job.status === 'completed') {
        searchCache.setCachedSearch({
          mangaId: job.mangaId,
          query: job.query,
          scopedSourceIds: job.scopedSourceIds,
          alternativeTitles: job.alternativeTitles,
          groupsById: job.groupsById,
        });
      }
      this.notify();
      return group;
    } catch (err) {
      const durationMs = Date.now() - started;
      const errMsg = err instanceof Error ? err.message : 'Error al consultar la fuente';
      recordSourceFailure(params.source.id, errMsg, durationMs);
      addSearchDiagnosticLog('error', `CRASH en reintento ${params.source.name}: ${errMsg}`);

      const group: GlobalSourceSearchGroup = {
        sourceId: params.source.id,
        sourceName: params.source.name,
        lang: params.source.lang,
        baseUrl: params.source.baseUrl,
        iconUrl: params.source.iconUrl ?? null,
        status: 'error',
        results: [],
        error: errMsg,
        durationMs,
        runtime: 'js',
      };
      job.groupsById = { ...job.groupsById, [params.source.id]: group };
      job.loadingIds = { ...job.loadingIds, [params.source.id]: false };
      job.progress = {
        ...job.progress,
        failed: computeFailedCount(job.groupsById),
      };
      job.totalResults = computeTotalResults(job.groupsById);
      this.notify();
      return group;
    } finally {
      clearTimeout(timeoutTimer);
    }
  }

  cancelSearch(jobIdOrMangaId: string): boolean {
    let cancelled = false;
    const direct = this.jobs.get(jobIdOrMangaId);
    const targets = direct
      ? [direct]
      : Array.from(this.jobs.values()).filter(
          (j) =>
            j.mangaId === jobIdOrMangaId &&
            (j.status === 'running' || j.status === 'pending' || j.refreshingInBackground),
        );

    for (const job of targets) {
      if (job.status === 'running' || job.status === 'pending' || job.refreshingInBackground) {
        job.abortController.abort();
        if (job.status === 'running' || job.status === 'pending') {
          job.status = 'cancelled';
          job.completedAt = Date.now();
        }
        job.refreshingInBackground = false;
        job.loadingIds = {};
        job.progress = { ...job.progress, currentSource: undefined, currentAttempt: undefined };
        this.scheduleCleanup(job.id);
        addSearchDiagnosticLog('warn', `Búsqueda cancelada para "${job.query}"`);
        cancelled = true;
      }
    }

    if (cancelled) {
      this.notify();
    }
    return cancelled;
  }

  dismissJob(jobId: string): void {
    const existing = this.jobs.get(jobId);
    if (!existing) return;
    if (existing.status === 'running' || existing.status === 'pending' || existing.refreshingInBackground) {
      existing.abortController.abort();
    }
    const timer = this.cleanupTimers.get(jobId);
    if (timer) {
      clearTimeout(timer);
      this.cleanupTimers.delete(jobId);
    }
    this.jobs.delete(jobId);
    this.notify();
  }

  clearFinished(): void {
    let changed = false;
    for (const [id, job] of this.jobs.entries()) {
      if (job.status !== 'running' && job.status !== 'pending' && !job.refreshingInBackground) {
        const timer = this.cleanupTimers.get(id);
        if (timer) {
          clearTimeout(timer);
          this.cleanupTimers.delete(id);
        }
        this.jobs.delete(id);
        changed = true;
      }
    }
    if (changed) {
      this.notify();
    }
  }
}

export const backgroundSearch = new BackgroundSearchService();
