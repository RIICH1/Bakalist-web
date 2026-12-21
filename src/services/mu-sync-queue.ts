import { getStoredToken } from '../api';
import { updateBakaUpdatesProgress } from './baka-updates';
import { readStoredUserSettings } from './user-settings-storage';

// Permanent offline retry queue key — explicitly protected in safeStorage.ts
const QKEY = 'bakalist-mu-sync-queue';

export interface MuSyncQueueItem {
  buId: string;
  chapter: string;
  listId?: number;
  ts: number;
}

function readQueue(): MuSyncQueueItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const parsed = JSON.parse(localStorage.getItem(QKEY) || '[]');
    return Array.isArray(parsed) ? (parsed as MuSyncQueueItem[]) : [];
  } catch {
    return [];
  }
}

function writeQueue(items: MuSyncQueueItem[]): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(QKEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export function getActiveBakaUpdatesToken(): string | null {
  const explicit = readStoredUserSettings().bakaUpdatesToken?.trim();
  if (explicit) return explicit;
  const session = getStoredToken()?.trim();
  return session || null;
}

export function queueMuRetry(
  buId: string | number,
  chapter: string | number,
  listId?: number,
): void {
  const cleanId = String(buId ?? '').trim();
  const cleanChapter = String(chapter ?? '').trim();
  if (!cleanId || !cleanChapter) return;
  const q = readQueue();
  if (q.some((x) => x.buId === cleanId && x.chapter === cleanChapter)) {
    return;
  }
  q.push({ buId: cleanId, chapter: cleanChapter, listId, ts: Date.now() });
  writeQueue(q);
}

export function getMuQueueCount(): number {
  return readQueue().length;
}

let flushing = false;

/**
 * Retries all queued MangaUpdates chapter-read updates (called on startup and
 * whenever the browser regains connectivity via the window 'online' event).
 */
export async function flushMuQueue(): Promise<{ synced: number; remaining: number }> {
  if (flushing) {
    return { synced: 0, remaining: readQueue().length };
  }
  if (typeof navigator !== 'undefined' && navigator.onLine === false) {
    return { synced: 0, remaining: readQueue().length };
  }
  const q = readQueue();
  if (q.length === 0) {
    return { synced: 0, remaining: 0 };
  }
  const token = getActiveBakaUpdatesToken();
  if (!token) {
    return { synced: 0, remaining: q.length };
  }

  flushing = true;
  let synced = 0;
  const remaining: MuSyncQueueItem[] = [];
  try {
    for (const item of q) {
      try {
        const res = await updateBakaUpdatesProgress(
          token,
          item.buId,
          item.chapter,
          item.listId,
        );
        if (res.ok) {
          synced += 1;
        } else {
          remaining.push(item);
        }
      } catch {
        remaining.push(item);
      }
    }
    writeQueue(remaining);
  } finally {
    flushing = false;
  }
  return { synced, remaining: remaining.length };
}
