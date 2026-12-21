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
