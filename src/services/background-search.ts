import { resolveAlternativeTitles, searchInSource } from '../api';
import type {
  CatalogSourceItem,
  GlobalSourceSearchGroup,
  GlobalSourceSearchStatus,
  SourceCustomHeaders,
} from '../types';

export type SearchStatus = 'pending' | 'running' | 'completed' | 'failed' | 'cancelled';

export interface SearchProgress {
  total: number;
  completed: number;
  failed: number;
  currentSource?: string;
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

const COMPLETED_JOB_TTL_MS = 45 * 60 * 1000;
const BG_SEARCH_STORAGE_KEY = 'bakalist_bg_search_cache_v1';
const MAX_PERSISTED_JOBS = 8;

interface PersistedSearchJob {
  id: string;
  mangaId: string;
  mangaTitle: string;
  query: string;
  alternativeTitles: string[];
  scopedSourceIds: string[];
  status: SearchStatus;
  progress: SearchProgress;
  groupsById: Record<string, GlobalSourceSearchGroup>;
  totalResults: number;
  error?: string;
  createdAt: number;
  startedAt?: number;
  completedAt?: number;
}

function computeTotalResults(groupsById: Record<string, GlobalSourceSearchGroup>): number {
  let sum = 0;
  for (const group of Object.values(groupsById)) {
    sum += group.results.length;
  }
  return sum;
}

function isErrorStatus(status: GlobalSourceSearchStatus | undefined): boolean {
  return (
    status === 'cloudflare' ||
    status === 'dns' ||
    status === 'parse' ||
    status === 'error'
  );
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
    this.hydrateFromStorage();
  }

  private hydrateFromStorage() {
    try {
      if (typeof localStorage === 'undefined') return;
      const raw = localStorage.getItem(BG_SEARCH_STORAGE_KEY);
      if (!raw) return;
      const parsed = JSON.parse(raw) as PersistedSearchJob[];
      if (!Array.isArray(parsed)) return;
      const now = Date.now();
      for (const item of parsed) {
        if (!item?.id || !item?.mangaId) continue;
        const completedAt = item.completedAt ?? item.createdAt ?? 0;
        if (now - completedAt > COMPLETED_JOB_TTL_MS) continue;
        const job: SearchJob = {
          ...item,
          status: item.status === 'running' || item.status === 'pending' ? 'cancelled' : item.status,
          loadingIds: {},
          resolvingAlts: false,
          abortController: new AbortController(),
        };
        this.jobs.set(job.id, job);
      }
      if (this.jobs.size > 0) {
        const all = Array.from(this.jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
        this.cachedAllJobs = all;
        this.cachedActiveJobs = [];
        this.cachedCompletedJobs = all.filter((j) => j.status === 'completed');
      }
    } catch {
      // Ignore malformed storage
    }
  }

  private persistToStorage() {
    try {
      if (typeof localStorage === 'undefined') return;
      const now = Date.now();
      const serializable: PersistedSearchJob[] = Array.from(this.jobs.values())
        .filter((j) => j.status === 'completed' && now - (j.completedAt ?? j.createdAt) <= COMPLETED_JOB_TTL_MS)
        .sort((a, b) => b.createdAt - a.createdAt)
        .slice(0, MAX_PERSISTED_JOBS)
        .map((j) => ({
          id: j.id,
          mangaId: j.mangaId,
          mangaTitle: j.mangaTitle,
          query: j.query,
          alternativeTitles: j.alternativeTitles,
          scopedSourceIds: j.scopedSourceIds,
          status: j.status,
          progress: { ...j.progress, currentSource: undefined },
          groupsById: j.groupsById,
          totalResults: j.totalResults,
          error: j.error,
          createdAt: j.createdAt,
          startedAt: j.startedAt,
          completedAt: j.completedAt,
        }));
      localStorage.setItem(BG_SEARCH_STORAGE_KEY, JSON.stringify(serializable));
    } catch {
      // Ignore quota errors
    }
  }

  private notify() {
    this.snapshotVersion += 1;
    const all = Array.from(this.jobs.values()).sort((a, b) => b.createdAt - a.createdAt);
    this.cachedAllJobs = all;
    this.cachedActiveJobs = all.filter(
      (j) => j.status === 'running' || j.status === 'pending',
    );
    this.cachedCompletedJobs = all.filter((j) => j.status === 'completed');
    this.persistToStorage();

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
      if (job && job.status !== 'running' && job.status !== 'pending') {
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

  startSearch(params: StartBackgroundSearchParams): SearchJob {
    const cleanQuery = params.query.trim();
    const targetSources = [...params.sources];

    // Cancel any existing running/pending search for this same manga
    for (const existing of this.jobs.values()) {
      if (
        existing.mangaId === params.mangaId &&
        (existing.status === 'running' || existing.status === 'pending')
      ) {
        existing.abortController.abort();
        existing.status = 'cancelled';
        existing.loadingIds = {};
        existing.completedAt = Date.now();
        this.scheduleCleanup(existing.id);
      }
    }

    const jobId = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
    const controller = new AbortController();
    const initialAlts = (params.alternativeTitles ?? [])
      .filter((t) => Boolean(t && t.trim()) && t.trim().toLowerCase() !== cleanQuery.toLowerCase())
      .slice(0, 4);

    const loadingIds: Record<string, boolean> = {};
    for (const src of targetSources) {
      loadingIds[src.id] = true;
    }

    const job: SearchJob = {
      id: jobId,
      mangaId: params.mangaId,
      mangaTitle: params.mangaTitle.trim() || cleanQuery,
      query: cleanQuery,
      alternativeTitles: initialAlts,
      scopedSourceIds: targetSources.map((s) => s.id),
      status: targetSources.length === 0 || !cleanQuery ? 'completed' : 'running',
      progress: {
        total: targetSources.length,
        completed: 0,
        failed: 0,
      },
      groupsById: {},
      loadingIds,
      totalResults: 0,
      resolvingAlts: false,
      createdAt: Date.now(),
      startedAt: Date.now(),
      abortController: controller,
    };

    this.jobs.set(jobId, job);
    this.notify();

    if (targetSources.length > 0 && cleanQuery) {
      void this.executeSearchJob(job, targetSources, params);
    } else {
      job.completedAt = Date.now();
      job.loadingIds = {};
      this.scheduleCleanup(jobId);
      this.notify();
    }

    return job;
  }

  private async executeSearchJob(
    job: SearchJob,
    targetSources: CatalogSourceItem[],
    params: StartBackgroundSearchParams,
  ): Promise<void> {
    const controller = job.abortController;
    const searchFn = params.searchFn ?? searchInSource;
    const resolveFn = params.resolveTitlesFn ?? resolveAlternativeTitles;

    try {
      let activeAlts = [...job.alternativeTitles];
      const cleanLower = job.query.toLowerCase();

      if (!params.skipAltResolution && activeAlts.length === 0) {
        job.resolvingAlts = true;
        this.notify();
        try {
          const resolved = await resolveFn(job.query);
          if (controller.signal.aborted) return;
          activeAlts = resolved.alternativeTitles
            .filter((t) => t.trim().toLowerCase() !== cleanLower)
            .slice(0, 4);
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

      if (controller.signal.aborted) return;

      const poolSize = Math.min(4, targetSources.length);
      let cursor = 0;

      const worker = async () => {
        while (cursor < targetSources.length && !controller.signal.aborted) {
          const src = targetSources[cursor++];
          job.progress = {
            ...job.progress,
            currentSource: src.name,
          };
          this.notify();

          const started = Date.now();
          try {
            const res = await searchFn({
              sourceId: src.id,
              sourceName: src.name,
              lang: src.lang,
              baseUrl: src.baseUrl,
              query: job.query,
              alternativeTitles: activeAlts,
              customHeaders: params.sourceHeaders?.[src.id],
              mangaId: job.mangaId,
              signal: controller.signal,
            });
            if (controller.signal.aborted) return;

            const status: GlobalSourceSearchStatus =
              res.status ??
              (res.results.length > 0
                ? 'ok'
                : res.requiresHeaders
                  ? 'cloudflare'
                  : res.error
                    ? 'error'
                    : 'empty');

            const group: GlobalSourceSearchGroup = {
              sourceId: src.id,
              sourceName: src.name,
              lang: src.lang,
              baseUrl: src.baseUrl,
              iconUrl: src.iconUrl ?? null,
              status,
              results: res.results.map((r) => ({ ...r, sourceId: src.id, sourceName: src.name })),
              matchedQuery: res.matchedQuery,
              testedQueries: res.testedQueries,
              requiresHeaders: res.requiresHeaders,
              error: res.error,
              durationMs: Date.now() - started,
            };

            job.groupsById = {
              ...job.groupsById,
              [src.id]: group,
            };
            job.loadingIds = {
              ...job.loadingIds,
              [src.id]: false,
            };
            job.progress = {
              ...job.progress,
              completed: job.progress.completed + 1,
              failed: job.progress.failed + (isErrorStatus(status) ? 1 : 0),
            };
            job.totalResults = computeTotalResults(job.groupsById);
            this.notify();
          } catch (err) {
            if (controller.signal.aborted) return;
            const group: GlobalSourceSearchGroup = {
              sourceId: src.id,
              sourceName: src.name,
              lang: src.lang,
              baseUrl: src.baseUrl,
              iconUrl: src.iconUrl ?? null,
              status: 'error',
              results: [],
              error: err instanceof Error ? err.message : `Error al consultar ${src.name}`,
              durationMs: Date.now() - started,
            };
            job.groupsById = {
              ...job.groupsById,
              [src.id]: group,
            };
            job.loadingIds = {
              ...job.loadingIds,
              [src.id]: false,
            };
            job.progress = {
              ...job.progress,
              completed: job.progress.completed + 1,
              failed: job.progress.failed + 1,
            };
            job.totalResults = computeTotalResults(job.groupsById);
            this.notify();
          }
        }
      };

      await Promise.all(Array.from({ length: poolSize }, () => worker()));

      if (!controller.signal.aborted) {
        job.status = 'completed';
        job.completedAt = Date.now();
        job.loadingIds = {};
        job.progress = {
          ...job.progress,
          currentSource: undefined,
        };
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
        };
        this.scheduleCleanup(job.id);
        this.notify();
        return;
      }
      job.status = 'failed';
      job.error = err instanceof Error ? err.message : 'Error en la búsqueda';
      job.completedAt = Date.now();
      job.loadingIds = {};
      job.progress = {
        ...job.progress,
        currentSource: undefined,
      };
      this.scheduleCleanup(job.id);
      this.notify();
    }
  }

  async retrySingleSource(params: RetrySingleSourceParams): Promise<GlobalSourceSearchGroup | null> {
    const clean = params.query.trim();
    if (!clean) return null;

    const searchFn = params.searchFn ?? searchInSource;
    let job = this.getJobByManga(params.mangaId);
    if (!job) {
      const id = `bg_${Date.now()}_${Math.random().toString(36).slice(2, 8)}`;
      job = {
        id,
        mangaId: params.mangaId,
        mangaTitle: params.mangaTitle?.trim() || clean,
        query: clean,
        alternativeTitles: (params.alternativeTitles ?? []).slice(0, 4),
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
    try {
      const res = await searchFn({
        sourceId: params.source.id,
        sourceName: params.source.name,
        lang: params.source.lang,
        baseUrl: params.source.baseUrl,
        query: clean,
        alternativeTitles: (params.alternativeTitles ?? job.alternativeTitles).slice(0, 4),
        customHeaders: params.customHeaders,
        mangaId: params.mangaId,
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
        error: res.error,
        durationMs: Date.now() - started,
      };

      const prevWasError = isErrorStatus(job.groupsById[params.source.id]?.status);
      const nowIsError = isErrorStatus(status);
      const nextFailed = Math.max(
        0,
        job.progress.failed - (prevWasError ? 1 : 0) + (nowIsError ? 1 : 0),
      );
      const wasCounted = Boolean(job.groupsById[params.source.id]);

      job.groupsById = { ...job.groupsById, [params.source.id]: group };
      job.loadingIds = { ...job.loadingIds, [params.source.id]: false };
      job.progress = {
        ...job.progress,
        completed: wasCounted ? job.progress.completed : job.progress.completed + 1,
        failed: nextFailed,
      };
      job.totalResults = computeTotalResults(job.groupsById);
      this.notify();
      return group;
    } catch (err) {
      const group: GlobalSourceSearchGroup = {
        sourceId: params.source.id,
        sourceName: params.source.name,
        lang: params.source.lang,
        baseUrl: params.source.baseUrl,
        iconUrl: params.source.iconUrl ?? null,
        status: 'error',
        results: [],
        error: err instanceof Error ? err.message : 'Error al consultar la fuente',
        durationMs: Date.now() - started,
      };
      job.groupsById = { ...job.groupsById, [params.source.id]: group };
      job.loadingIds = { ...job.loadingIds, [params.source.id]: false };
      job.totalResults = computeTotalResults(job.groupsById);
      this.notify();
      return group;
    }
  }

  cancelSearch(jobIdOrMangaId: string): boolean {
    let cancelled = false;
    const direct = this.jobs.get(jobIdOrMangaId);
    const targets = direct
      ? [direct]
      : Array.from(this.jobs.values()).filter(
          (j) => j.mangaId === jobIdOrMangaId && (j.status === 'running' || j.status === 'pending'),
        );

    for (const job of targets) {
      if (job.status === 'running' || job.status === 'pending') {
        job.abortController.abort();
        job.status = 'cancelled';
        job.completedAt = Date.now();
        job.loadingIds = {};
        job.progress = { ...job.progress, currentSource: undefined };
        this.scheduleCleanup(job.id);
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
    if (existing.status === 'running' || existing.status === 'pending') {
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
      if (job.status !== 'running' && job.status !== 'pending') {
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
