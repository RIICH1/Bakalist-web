const PROGRESS_KEY = 'bakalist-chapter-progress';

export interface ChapterProgress {
  seriesId: string;
  chapterId: string;
  chapterNumber: string;
  readAt: string; // ISO date
  pagesRead: number;
  totalPages: number;
}

type ProgressMap = Record<string, Record<string, ChapterProgress>>;
type Listener = () => void;

const listeners = new Set<Listener>();

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

function readAll(): ProgressMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as ProgressMap) : {};
  } catch {
    return {};
  }
}

function writeAll(all: ProgressMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PROGRESS_KEY, JSON.stringify(all));
    emitChange();
  } catch {
    // Ignore storage quota errors
  }
}

export function subscribeChapterProgress(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getChapterProgress(seriesId: string): Map<string, ChapterProgress> {
  if (!seriesId) return new Map();
  const all = readAll();
  return new Map(Object.entries(all[seriesId] || {}));
}

export function markChapterAsRead(progress: ChapterProgress): void {
  if (!progress.seriesId || !progress.chapterId) return;
  const all = readAll();
  if (!all[progress.seriesId]) {
    all[progress.seriesId] = {};
  }
  all[progress.seriesId][progress.chapterId] = progress;
  writeAll(all);
}

export function isChapterRead(seriesId: string, chapterId: string): boolean {
  if (!seriesId || !chapterId) return false;
  const all = readAll();
  return Boolean(all[seriesId]?.[chapterId]);
}

export function getReadChaptersCount(seriesId: string): number {
  if (!seriesId) return 0;
  const all = readAll();
  return Object.keys(all[seriesId] || {}).length;
}

/**
 * Returns the highest-numbered chapter marked as read for a series (or null if none).
 */
export function getLastReadChapter(seriesId: string): ChapterProgress | null {
  const progress = getChapterProgress(seriesId);
  const entries = Array.from(progress.values());
  if (entries.length === 0) return null;
  entries.sort((a, b) => {
    const numA = parseFloat(a.chapterNumber) || 0;
    const numB = parseFloat(b.chapterNumber) || 0;
    if (numB !== numA) return numB - numA;
    return Date.parse(b.readAt || '') - Date.parse(a.readAt || '');
  });
  return entries[0];
}

/**
 * Resolves the next pending (unread) chapter given a series' chapter list,
 * consulting both local chapter-progress entries and an optional numeric fallback (e.g. MyList readChapters).
 */
export function getNextPendingChapter<
  T extends { chapterId?: string; chapter: number },
>(
  seriesIds: string[],
  chapters: T[],
  minCompletedChapterNumber = 0,
): T | null {
  if (chapters.length === 0) return null;
  const sorted = [...chapters].sort((a, b) => a.chapter - b.chapter);

  const readIds = new Set<string>();
  let maxReadNum = Math.max(0, minCompletedChapterNumber || 0);
  for (const id of seriesIds) {
    if (!id) continue;
    const progress = getChapterProgress(id);
    for (const [chapterId, entry] of progress.entries()) {
      readIds.add(chapterId);
      const parsed = parseFloat(entry.chapterNumber);
      if (Number.isFinite(parsed) && parsed > maxReadNum) {
        maxReadNum = parsed;
      }
    }
  }

  // First try the chapter immediately after the highest read chapter
  if (maxReadNum > 0) {
    const afterMax = sorted.find(
      (c) => c.chapter > maxReadNum && !(c.chapterId && readIds.has(c.chapterId)),
    );
    return afterMax ?? null;
  }

  // Otherwise return the first unread chapter (chapter 1 by default)
  const firstUnread = sorted.find((c) => !(c.chapterId && readIds.has(c.chapterId)));
  return firstUnread ?? null;
}
