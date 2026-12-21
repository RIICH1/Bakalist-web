import { idbClearPos, idbGetPos, idbSavePos } from './idb';

// Permanent user progress key — explicitly protected in safeStorage.ts
const KEY = 'bakalist-read-position';

export interface ReadPos {
  page: number; // 0-based page index (works identically online and offline)
  mode: string; // 'webtoon' | 'webtoon-divided' | 'rtl' | 'ltr' | 'vertical'
  ts: number; // timestamp
}

interface PendingWrite {
  seriesId: string;
  chapterId: string;
  page: number;
  mode: string;
}

const posKey = (seriesId: string, chapterId: string) => `${seriesId}::${chapterId}`;

function readAll(): Record<string, ReadPos> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(KEY) || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, ReadPos>) : {};
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, ReadPos>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors — IndexedDB backup remains intact
  }
}

export function getReadPosition(seriesId: string, chapterId: string): ReadPos | null {
  if (!seriesId || !chapterId) return null;
  const entry = readAll()[posKey(seriesId, chapterId)];
  if (!entry || typeof entry.page !== 'number' || !Number.isFinite(entry.page)) {
    return null;
  }
  return entry;
}

/**
 * Reads saved position from localStorage first, falling back to IndexedDB
 * if the OS or WebView evicted localStorage.
 */
export async function getReadPositionAsync(
  seriesId: string,
  chapterId: string,
): Promise<ReadPos | null> {
  const fromLocal = getReadPosition(seriesId, chapterId);
  if (fromLocal) return fromLocal;
  const fromIdb = await idbGetPos(seriesId, chapterId);
  if (fromIdb && typeof fromIdb.page === 'number' && Number.isFinite(fromIdb.page)) {
    // Re-hydrate localStorage so subsequent reads are instant
    const map = readAll();
    map[posKey(seriesId, chapterId)] = fromIdb;
    writeAll(map);
    return fromIdb;
  }
  return null;
}

let debounceTimer: ReturnType<typeof setTimeout> | null = null;
let pendingWrite: PendingWrite | null = null;

function commitWrite(entry: PendingWrite): void {
  const safePage = Math.max(0, Math.floor(entry.page));
  const map = readAll();
  map[posKey(entry.seriesId, entry.chapterId)] = {
    page: safePage,
    mode: entry.mode,
    ts: Date.now(),
  };
  writeAll(map);
  void idbSavePos(entry.seriesId, entry.chapterId, safePage, entry.mode);
}

/**
 * Saves the exact reading page index with a 400ms debounce so scrolling
 * doesn't thrash localStorage or IndexedDB on every pixel.
 */
export function setReadPosition(
  seriesId: string,
  chapterId: string,
  page: number,
  mode: string,
): void {
  if (!seriesId || !chapterId) return;
  pendingWrite = { seriesId, chapterId, page, mode };
  if (debounceTimer) clearTimeout(debounceTimer);
  debounceTimer = setTimeout(() => {
    const toCommit = pendingWrite;
    pendingWrite = null;
    debounceTimer = null;
    if (toCommit) {
      commitWrite(toCommit);
    }
  }, 400);
}

/**
 * Immediately flushes any pending debounced read position (call on modal close,
 * tab hide, or pagehide so killing the app never loses the latest page).
 */
export function flushReadPosition(): void {
  if (debounceTimer) {
    clearTimeout(debounceTimer);
    debounceTimer = null;
  }
  if (pendingWrite) {
    const toCommit = pendingWrite;
    pendingWrite = null;
    commitWrite(toCommit);
  }
}

export function clearReadPosition(seriesId: string, chapterId: string): void {
  if (!seriesId || !chapterId) return;
  if (
    pendingWrite &&
    pendingWrite.seriesId === seriesId &&
    pendingWrite.chapterId === chapterId
  ) {
    if (debounceTimer) {
      clearTimeout(debounceTimer);
      debounceTimer = null;
    }
    pendingWrite = null;
  }
  const map = readAll();
  delete map[posKey(seriesId, chapterId)];
  writeAll(map);
  void idbClearPos(seriesId, chapterId);
}
