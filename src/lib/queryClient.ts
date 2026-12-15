import { QueryClient } from '@tanstack/react-query';
import { safeSetItem } from '../utils/safeStorage';

export const BAKAUPDATES_STALE_TIME_MS = 12 * 60 * 60 * 1000; // 12 horas
export const BAKAUPDATES_GC_TIME_MS = 7 * 24 * 60 * 60 * 1000; // 7 días
const PERSIST_STORAGE_KEY = 'bakalist_rq_bakaupdates_v1';
const MAX_PERSISTED_QUERIES = 120;

interface PersistedQueryRecord {
  queryKey: readonly unknown[];
  data: unknown;
  dataUpdatedAt: number;
}

interface PersistedQueryPayload {
  version: 1;
  entries: Record<string, PersistedQueryRecord>;
}

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      staleTime: BAKAUPDATES_STALE_TIME_MS,
      gcTime: BAKAUPDATES_GC_TIME_MS,
      refetchOnWindowFocus: false,
      refetchOnReconnect: false,
      refetchOnMount: false,
      retry: 2,
    },
  },
});

export function isBakaUpdatesQueryKey(queryKey: readonly unknown[]): boolean {
  return Array.isArray(queryKey) && queryKey[0] === 'bakaupdates';
}

export function isPersistableBakaUpdatesQueryKey(queryKey: readonly unknown[]): boolean {
  if (!isBakaUpdatesQueryKey(queryKey)) return false;
  // Never persist daily releases feed across sessions — only persist stable manga/list metadata
  if (queryKey[1] === 'releases') return false;
  return true;
}

function canUseLocalStorage(): boolean {
  try {
    return typeof window !== 'undefined' && typeof window.localStorage !== 'undefined';
  } catch {
    return false;
  }
}

export function hydrateBakaUpdatesCache(targetClient: QueryClient = queryClient): number {
  if (!canUseLocalStorage()) return 0;
  try {
    const raw = window.localStorage.getItem(PERSIST_STORAGE_KEY);
    if (!raw) return 0;
    const parsed = JSON.parse(raw) as Partial<PersistedQueryPayload>;
    if (!parsed || typeof parsed !== 'object' || !parsed.entries) return 0;

    const cutoff = Date.now() - BAKAUPDATES_GC_TIME_MS;
    let restored = 0;

    for (const entry of Object.values(parsed.entries)) {
      if (
        !entry ||
        !Array.isArray(entry.queryKey) ||
        !isPersistableBakaUpdatesQueryKey(entry.queryKey) ||
        entry.data === undefined ||
        typeof entry.dataUpdatedAt !== 'number' ||
        entry.dataUpdatedAt < cutoff
      ) {
        continue;
      }

      // Preserve fresher in-memory cache if already populated
      const existingState = targetClient.getQueryState(entry.queryKey);
      if (existingState?.dataUpdatedAt && existingState.dataUpdatedAt >= entry.dataUpdatedAt) {
        continue;
      }

      targetClient.setQueryData(entry.queryKey, entry.data, {
        updatedAt: entry.dataUpdatedAt,
      });
      restored += 1;
    }

    return restored;
  } catch {
    return 0;
  }
}

export function persistBakaUpdatesCacheNow(targetClient: QueryClient = queryClient): void {
  if (!canUseLocalStorage()) return;
  try {
    const cutoff = Date.now() - BAKAUPDATES_GC_TIME_MS;
    const queries = targetClient
      .getQueryCache()
      .getAll()
      .filter(
        (q) =>
          isPersistableBakaUpdatesQueryKey(q.queryKey) &&
          q.state.status === 'success' &&
          q.state.data !== undefined &&
          q.state.dataUpdatedAt >= cutoff,
      );

    // Prioritize primary feeds (mylist) + most recently updated series details
    queries.sort((a, b) => {
      const aIsFeed = a.queryKey[1] === 'mylist' ? 1 : 0;
      const bIsFeed = b.queryKey[1] === 'mylist' ? 1 : 0;
      if (aIsFeed !== bIsFeed) return bIsFeed - aIsFeed;
      return b.state.dataUpdatedAt - a.state.dataUpdatedAt;
    });

    const trimmed = queries.slice(0, MAX_PERSISTED_QUERIES);
    const entries: Record<string, PersistedQueryRecord> = {};
    for (const q of trimmed) {
      entries[JSON.stringify(q.queryKey)] = {
        queryKey: q.queryKey,
        data: q.state.data,
        dataUpdatedAt: q.state.dataUpdatedAt,
      };
    }

    const payload: PersistedQueryPayload = { version: 1, entries };
    try {
      window.localStorage.setItem(PERSIST_STORAGE_KEY, JSON.stringify(payload));
    } catch {
      // Storage quota tight: shrink to feeds + top 40 most recent entries
      const compactEntries: Record<string, PersistedQueryRecord> = {};
      for (const q of trimmed.slice(0, 40)) {
        compactEntries[JSON.stringify(q.queryKey)] = {
          queryKey: q.queryKey,
          data: q.state.data,
          dataUpdatedAt: q.state.dataUpdatedAt,
        };
      }
      safeSetItem(
        PERSIST_STORAGE_KEY,
        JSON.stringify({ version: 1, entries: compactEntries }),
      );
    }
  } catch {
    // Ignore persistence errors
  }
}

export function clearBakaUpdatesPersistedCache(targetClient: QueryClient = queryClient): void {
  try {
    targetClient.removeQueries({ queryKey: ['bakaupdates'] });
  } catch {
    // Ignore
  }
  if (!canUseLocalStorage()) return;
  try {
    window.localStorage.removeItem(PERSIST_STORAGE_KEY);
  } catch {
    // Ignore
  }
}

let persistenceInitialized = false;
let persistTimer: ReturnType<typeof setTimeout> | null = null;

export function setupBakaUpdatesPersistence(targetClient: QueryClient = queryClient): void {
  if (persistenceInitialized) return;
  persistenceInitialized = true;

  hydrateBakaUpdatesCache(targetClient);

  const schedulePersist = () => {
    if (persistTimer !== null) clearTimeout(persistTimer);
    persistTimer = setTimeout(() => {
      persistTimer = null;
      persistBakaUpdatesCacheNow(targetClient);
    }, 150);
  };

  targetClient.getQueryCache().subscribe((event) => {
    if (!event?.query) return;
    if (!isBakaUpdatesQueryKey(event.query.queryKey)) return;
    if (
      event.type === 'updated' ||
      event.type === 'added' ||
      event.type === 'removed'
    ) {
      if (event.query.state.status === 'success' || event.type === 'removed') {
        schedulePersist();
      }
    }
  });

  if (typeof document !== 'undefined') {
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'hidden') {
        if (persistTimer !== null) {
          clearTimeout(persistTimer);
          persistTimer = null;
        }
        persistBakaUpdatesCacheNow(targetClient);
      }
    });
  }

  if (typeof window !== 'undefined') {
    window.addEventListener('pagehide', () => {
      if (persistTimer !== null) {
        clearTimeout(persistTimer);
        persistTimer = null;
      }
      persistBakaUpdatesCacheNow(targetClient);
    });
  }
}

setupBakaUpdatesPersistence(queryClient);
