import { searchInSource } from '../api';
import type {
  CatalogSourceItem,
  GlobalSourceSearchGroup,
  GlobalSourceSearchStatus,
  SourceCustomHeaders,
} from '../types';
import {
  AUTO_DISABLED_MESSAGE,
  getSourcePriorityScore,
  isSourceAutoDisabled,
  recordSourceFailure,
  recordSourceSuccess,
} from './source-reliability';

export const DEFAULT_SEARCH_CONCURRENCY = 8;
export const MAX_SEARCH_CONCURRENCY = 10;
export const DEFAULT_SOURCE_TIMEOUT_MS = 15_000;

export type SourceSearchExecutor = typeof searchInSource;

export interface PartialSourceSearchEvent {
  group: GlobalSourceSearchGroup;
  completed: number;
  total: number;
  failed: number;
}

export interface SearchMangaWithFallbackParams {
  mangaId: string;
  query: string;
  alternativeTitles?: string[];
  sources: CatalogSourceItem[];
  sourceHeaders?: Record<string, SourceCustomHeaders>;
  concurrency?: number;
  timeoutMs?: number;
  signal?: AbortSignal;
  skipDisabled?: boolean;
  nativeMatchedIds?: Set<string>;
  searchFn?: SourceSearchExecutor;
  onSourceStart?: (source: CatalogSourceItem) => void;
  onPartialResult?: (event: PartialSourceSearchEvent) => void;
}

export interface SearchMangaWithFallbackResult {
  query: string;
  groups: GlobalSourceSearchGroup[];
  groupsById: Record<string, GlobalSourceSearchGroup>;
  skippedDisabledIds: string[];
  totalResults: number;
  completed: number;
  total: number;
  failed: number;
  durationMs: number;
}

export function isSearchGroupFailureStatus(
  status: GlobalSourceSearchStatus | undefined,
): boolean {
  return (
    status === 'cloudflare' ||
    status === 'dns' ||
    status === 'parse' ||
    status === 'error'
  );
}

function linkAbortSignals(
  parentSignal: AbortSignal | undefined,
  childController: AbortController,
): () => void {
  if (!parentSignal) return () => {};
  if (parentSignal.aborted) {
    childController.abort();
    return () => {};
  }
  const onAbort = () => {
    childController.abort();
  };
  parentSignal.addEventListener('abort', onAbort, { once: true });
  return () => {
    parentSignal.removeEventListener('abort', onAbort);
  };
}

async function runWithSourceTimeout<T>(
  task: Promise<T>,
  timeoutMs: number,
  timeoutController: AbortController,
  onTimeout: () => T,
): Promise<{ value: T; timedOut: boolean }> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  let timedOut = false;
  try {
    const value = await Promise.race([
      task,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => {
          timedOut = true;
          timeoutController.abort();
          resolve(onTimeout());
        }, timeoutMs);
      }),
    ]);
    return { value, timedOut };
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export function chunkArray<T>(items: T[], chunkSize: number): T[][] {
  const size = Math.max(1, Math.floor(chunkSize));
  const chunks: T[][] = [];
  for (let i = 0; i < items.length; i += size) {
    chunks.push(items.slice(i, i + size));
  }
  return chunks;
}

/**
 * Queries multiple manga sources in parallel chunks of 8–10 with a 15s hard timeout
 * per source, reliability-based ordering, automatic skipping of broken sources (>=3 failures),
 * and real-time partial result streaming.
 */
export async function searchMangaWithFallback(
  params: SearchMangaWithFallbackParams,
): Promise<SearchMangaWithFallbackResult> {
  const startedAll = Date.now();
  const cleanQuery = params.query.trim();
  const skipDisabled = params.skipDisabled ?? true;
  const concurrency = Math.min(
    MAX_SEARCH_CONCURRENCY,
    Math.max(1, Math.floor(params.concurrency ?? DEFAULT_SEARCH_CONCURRENCY)),
  );
  const timeoutMs = Math.max(1000, Math.floor(params.timeoutMs ?? DEFAULT_SOURCE_TIMEOUT_MS));
  const searchFn = params.searchFn ?? searchInSource;

  if (!cleanQuery || params.sources.length === 0) {
    return {
      query: cleanQuery,
      groups: [],
      groupsById: {},
      skippedDisabledIds: [],
      totalResults: 0,
      completed: 0,
      total: 0,
      failed: 0,
      durationMs: 0,
    };
  }

  const skippedDisabledIds: string[] = [];
  const activeSources: CatalogSourceItem[] = [];
  for (const src of params.sources) {
    if (skipDisabled && isSourceAutoDisabled(src.id)) {
      skippedDisabledIds.push(src.id);
    } else {
      activeSources.push(src);
    }
  }

  const orderedActive = [...activeSources].sort((a, b) => {
    const aNative = params.nativeMatchedIds?.has(a.id) ? 1 : 0;
    const bNative = params.nativeMatchedIds?.has(b.id) ? 1 : 0;
    if (bNative !== aNative) return bNative - aNative;
    const scoreDiff = getSourcePriorityScore(b.id) - getSourcePriorityScore(a.id);
    if (scoreDiff !== 0) return scoreDiff;
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    return a.name.localeCompare(b.name);
  });

  const groupsById: Record<string, GlobalSourceSearchGroup> = {};

  for (const disabledId of skippedDisabledIds) {
    const src = params.sources.find((s) => s.id === disabledId);
    if (!src) continue;
    groupsById[disabledId] = {
      sourceId: src.id,
      sourceName: src.name,
      lang: src.lang,
      baseUrl: src.baseUrl,
      iconUrl: src.iconUrl ?? null,
      status: 'error',
      results: [],
      error: AUTO_DISABLED_MESSAGE,
      durationMs: 0,
      runtime: params.nativeMatchedIds?.has(src.id) ? 'native' : 'js',
    };
  }

  const total = orderedActive.length;
  let completed = 0;
  let failed = 0;

  const chunks = chunkArray(orderedActive, concurrency);
  console.log(
    `[SearchFallback] Iniciando búsqueda "${cleanQuery}" en ${total} fuentes activas (chunks de ${concurrency}, timeout ${timeoutMs}ms, omitidas: ${skippedDisabledIds.length})`,
  );

  for (const chunk of chunks) {
    if (params.signal?.aborted) break;

    await Promise.all(
      chunk.map(async (src) => {
        if (params.signal?.aborted) return;

        params.onSourceStart?.(src);
        const sourceStarted = Date.now();
        const perSourceController = new AbortController();
        const unlink = linkAbortSignals(params.signal, perSourceController);
        const hasNativeApk = Boolean(params.nativeMatchedIds?.has(src.id));

        let group: GlobalSourceSearchGroup;
        try {
          const searchPromise = searchFn({
            sourceId: src.id,
            pkg: src.pkg,
            apkPath: src.apkPath,
            sourceClassName: src.sourceClassName,
            nativeSourceId: src.nativeSourceId,
            sourceName: src.name,
            lang: src.lang,
            baseUrl: src.baseUrl,
            query: cleanQuery,
            alternativeTitles: params.alternativeTitles,
            customHeaders: params.sourceHeaders?.[src.id],
            mangaId: params.mangaId,
            timeoutMs,
            signal: perSourceController.signal,
          });

          const { value: res, timedOut } = await runWithSourceTimeout(
            searchPromise,
            timeoutMs,
            perSourceController,
            () => ({
              sourceId: src.id,
              sourceName: src.name,
              lang: src.lang,
              baseUrl: src.baseUrl,
              status: 'error' as GlobalSourceSearchStatus,
              results: [],
              error: `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al consultar ${src.name}. Puedes reintentar.`,
              runtime: hasNativeApk ? ('native' as const) : ('js' as const),
            }),
          );

          if (params.signal?.aborted) return;

          const durationMs = Date.now() - sourceStarted;
          const status: GlobalSourceSearchStatus =
            res.status ??
            (res.results.length > 0
              ? 'ok'
              : res.requiresHeaders
                ? 'cloudflare'
                : res.error
                  ? 'error'
                  : 'empty');

          const resolvedRuntime = res.runtime ?? (hasNativeApk ? 'native' : 'js');
          group = {
            sourceId: src.id,
            sourceName: src.name,
            lang: src.lang,
            baseUrl: src.baseUrl,
            iconUrl: src.iconUrl ?? null,
            status,
            results: (res.results ?? []).map((r) => ({
              ...r,
              sourceId: src.id,
              sourceName: src.name,
            })),
            matchedQuery: res.matchedQuery,
            testedQueries: res.testedQueries,
            requiresHeaders: res.requiresHeaders,
            error: res.error,
            durationMs,
            runtime: resolvedRuntime,
            nativeError: res.nativeError,
          };

          if (isSearchGroupFailureStatus(status) || timedOut) {
            recordSourceFailure(src.id, group.error, durationMs);
          } else {
            recordSourceSuccess(src.id, group.results.length, durationMs);
          }

          console.log(
            `[SearchFallback] ${resolvedRuntime === 'native' ? '⚡ Nativo' : '🌐 Web'} | ${src.name} -> ${status} (${group.results.length} resultados, ${durationMs}ms)${timedOut ? ' [TIMEOUT]' : ''}`,
          );
        } catch (err) {
          if (params.signal?.aborted) return;
          const durationMs = Date.now() - sourceStarted;
          const errMessage =
            err instanceof Error ? err.message : `Error al consultar ${src.name}`;
          recordSourceFailure(src.id, errMessage, durationMs);
          console.warn(
            `[SearchFallback] ❌ Error | ${src.name} (${durationMs}ms): ${errMessage}`,
          );
          group = {
            sourceId: src.id,
            sourceName: src.name,
            lang: src.lang,
            baseUrl: src.baseUrl,
            iconUrl: src.iconUrl ?? null,
            status: 'error',
            results: [],
            error: errMessage,
            durationMs,
            runtime: hasNativeApk ? 'native' : 'js',
          };
        } finally {
          unlink();
        }

        if (params.signal?.aborted) return;

        groupsById[src.id] = group;
        completed += 1;
        if (isSearchGroupFailureStatus(group.status)) {
          failed += 1;
        }

        params.onPartialResult?.({
          group,
          completed,
          total,
          failed,
        });
      }),
    );
  }

  const orderedGroups = params.sources
    .map((s) => groupsById[s.id])
    .filter((g): g is GlobalSourceSearchGroup => Boolean(g));
  const totalResults = orderedGroups.reduce((acc, g) => acc + g.results.length, 0);
  const durationMs = Date.now() - startedAll;

  console.log(
    `[SearchFallback] ✅ Finalizado "${cleanQuery}": ${completed}/${total} fuentes en ${durationMs}ms (${totalResults} resultados, ${failed} errores)`,
  );

  return {
    query: cleanQuery,
    groups: orderedGroups,
    groupsById,
    skippedDisabledIds,
    totalResults,
    completed,
    total,
    failed,
    durationMs,
  };
}
