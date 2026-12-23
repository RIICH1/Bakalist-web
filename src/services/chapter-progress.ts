const PROGRESS_KEY = 'bakalist-chapter-progress';
// Permanent per-series last-chapter summary key — protected in safeStorage.ts
const SERIES_PROGRESS_KEY = 'bakalist-series-progress';

export interface ChapterProgress {
  seriesId: string;
  chapterId: string;
  chapterNumber: string;
  readAt: string; // ISO date
  pagesRead: number;
  totalPages: number;
  seriesTitle?: string;
}

export interface SeriesProgressEntry {
  lastChapter: number;
  lastReadAt: string; // ISO date
  title?: string;
}

type ProgressMap = Record<string, Record<string, ChapterProgress>>;
type SeriesProgressMap = Record<string, SeriesProgressEntry>;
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

function readAllSeriesProgress(): SeriesProgressMap {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(SERIES_PROGRESS_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as SeriesProgressMap) : {};
  } catch {
    return {};
  }
}

function writeAllSeriesProgress(map: SeriesProgressMap): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SERIES_PROGRESS_KEY, JSON.stringify(map));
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

export function saveSeriesProgress(
  seriesId: string,
  chapterNumber: string | number,
  title?: string,
): void {
  if (!seriesId) return;
  const parsed = Number.parseFloat(String(chapterNumber ?? '0'));
  if (!Number.isFinite(parsed) || parsed <= 0) return;

  const map = readAllSeriesProgress();
  const prev = map[seriesId];
  const nextChapter = Math.max(prev?.lastChapter ?? 0, parsed);
  map[seriesId] = {
    lastChapter: nextChapter,
    lastReadAt: new Date().toISOString(),
    title: title?.trim() || prev?.title,
  };
  writeAllSeriesProgress(map);
}

export function getLocalSeriesProgress(seriesId: string): SeriesProgressEntry | null {
  if (!seriesId) return null;
  const map = readAllSeriesProgress();
  return map[seriesId] ?? null;
}

export function markChapterAsRead(progress: ChapterProgress): void {
  if (!progress.seriesId || !progress.chapterId) return;
  const all = readAll();
  if (!all[progress.seriesId]) {
    all[progress.seriesId] = {};
  }
  all[progress.seriesId][progress.chapterId] = progress;
  saveSeriesProgress(progress.seriesId, progress.chapterNumber, progress.seriesTitle);
  writeAll(all);
  console.log(
    '[Progress] Guardado local:',
    progress.seriesTitle || progress.seriesId,
    'cap',
    progress.chapterNumber,
  );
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
 * Returns the highest known local chapter progress for a series, taking the max of:
 * - `bakalist-series-progress[seriesId].lastChapter`
 * - highest `chapterNumber` inside `bakalist-chapter-progress[seriesId]`
 * - count of locally marked chapters
 */
export function getMaxLocalChapter(seriesId: string): number {
  if (!seriesId) return 0;
  let maxCh = 0;

  const summary = getLocalSeriesProgress(seriesId);
  if (summary && Number.isFinite(summary.lastChapter) && summary.lastChapter > maxCh) {
    maxCh = summary.lastChapter;
  }

  const all = readAll();
  const entries = Object.values(all[seriesId] || {});
  if (entries.length > maxCh) {
    maxCh = entries.length;
  }
  for (const e of entries) {
    const n = Number.parseFloat(String(e?.chapterNumber ?? '0'));
    if (Number.isFinite(n) && n > maxCh) {
      maxCh = n;
    }
  }
  return Math.floor(maxCh);
}

/**
 * Returns the effective displayed progress: always max(local, remote).
 */
export function getEffectiveProgress(seriesId: string, remoteChapters = 0): number {
  const localMax = getMaxLocalChapter(seriesId);
  const safeRemote = Number.isFinite(remoteChapters) && remoteChapters > 0 ? Math.floor(remoteChapters) : 0;
  return Math.max(localMax, safeRemote);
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
    const summary = getLocalSeriesProgress(id);
    if (summary && summary.lastChapter > maxReadNum) {
      maxReadNum = summary.lastChapter;
    }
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
