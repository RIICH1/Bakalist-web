// Permanent immutable "added at" timestamp map — protected in safeStorage.ts
const MYLIST_ADDED_AT_KEY = 'bakalist-mylist-added-at';

function readMap(): Record<string, number> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(MYLIST_ADDED_AT_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, number>) : {};
  } catch {
    return {};
  }
}

function writeMap(map: Record<string, number>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(MYLIST_ADDED_AT_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function getAddedAt(seriesId: string | number): number {
  const key = String(seriesId ?? '').trim();
  if (!key) return 0;
  const val = readMap()[key];
  return typeof val === 'number' && Number.isFinite(val) ? val : 0;
}

/**
 * Records the immutable timestamp when a series is FIRST added to MyList.
 * Never overwrites an existing entry so remote MU syncs can't scramble sort order.
 */
export function setAddedAt(seriesId: string | number, timestamp = Date.now()): void {
  const key = String(seriesId ?? '').trim();
  if (!key) return;
  const map = readMap();
  if (!map[key]) {
    map[key] = timestamp;
    writeMap(map);
  }
}

/**
 * One-time migration: assigns a fixed addedAt timestamp to any existing series
 * that does not have one yet (preserves initial relative updatedAt order).
 */
export function migrateAddedAt(
  seriesList: Array<{ seriesId?: number; id?: string | number; updatedAt?: number }>,
): void {
  if (!Array.isArray(seriesList) || seriesList.length === 0) return;
  const map = readMap();
  let changed = false;
  const now = Date.now();
  for (const item of seriesList) {
    const key = String(item.seriesId ?? item.id ?? '').trim();
    if (!key || map[key]) continue;
    map[key] =
      typeof item.updatedAt === 'number' && Number.isFinite(item.updatedAt) && item.updatedAt > 0
        ? item.updatedAt
        : now;
    changed = true;
  }
  if (changed) {
    writeMap(map);
  }
}
