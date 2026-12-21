const memoryCache = new Map<string, { data: unknown; ts: number }>();
const DEFAULT_CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutos
export const RANKING_CACHE_TTL = 24 * 60 * 60 * 1000; // 24 horas

export function getCached<T>(key: string, ttlMs = DEFAULT_CACHE_TTL_MS): T | null {
  const hit = memoryCache.get(key);
  if (hit && Date.now() - hit.ts < ttlMs) {
    return hit.data as T;
  }
  if (hit) {
    memoryCache.delete(key);
  }
  return null;
}

export function setCache<T>(key: string, data: T): void {
  memoryCache.set(key, { data, ts: Date.now() });
}

export function clearCache(prefix?: string): void {
  if (!prefix) {
    memoryCache.clear();
    return;
  }
  for (const key of memoryCache.keys()) {
    if (key.startsWith(prefix)) {
      memoryCache.delete(key);
    }
  }
}
