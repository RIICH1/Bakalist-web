// Permanent user RPG profile key — explicitly protected in safeStorage.ts
const PROFILE_KEY = 'bakalist-rpg-profile';

export interface UserRpgProfile {
  level: number;
  xp: number;
  xpToNextLevel: number;
  chaptersRead: number;
  episodesWatched: number;
  streak: number;
  lastReadDate: string; // Local YYYY-MM-DD
}

const DEFAULT_PROFILE: UserRpgProfile = {
  level: 1,
  xp: 0,
  xpToNextLevel: 100,
  chaptersRead: 0,
  episodesWatched: 0,
  streak: 0,
  lastReadDate: '',
};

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

export function subscribeUserProfile(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function localDateKey(d = new Date()): string {
  const y = d.getFullYear();
  const m = String(d.getMonth() + 1).padStart(2, '0');
  const day = String(d.getDate()).padStart(2, '0');
  return `${y}-${m}-${day}`;
}

export function getUserProfile(): UserRpgProfile {
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_PROFILE };
    const raw = localStorage.getItem(PROFILE_KEY);
    if (!raw) return { ...DEFAULT_PROFILE };
    const parsed = JSON.parse(raw) as Partial<UserRpgProfile> | null;
    if (!parsed || typeof parsed !== 'object') return { ...DEFAULT_PROFILE };
    return {
      level: typeof parsed.level === 'number' && parsed.level >= 1 ? Math.floor(parsed.level) : 1,
      xp: typeof parsed.xp === 'number' && parsed.xp >= 0 ? Math.floor(parsed.xp) : 0,
      xpToNextLevel:
        typeof parsed.xpToNextLevel === 'number' && parsed.xpToNextLevel >= 10
          ? Math.floor(parsed.xpToNextLevel)
          : 100,
      chaptersRead:
        typeof parsed.chaptersRead === 'number' && parsed.chaptersRead >= 0
          ? Math.floor(parsed.chaptersRead)
          : 0,
      episodesWatched:
        typeof parsed.episodesWatched === 'number' && parsed.episodesWatched >= 0
          ? Math.floor(parsed.episodesWatched)
          : 0,
      streak: typeof parsed.streak === 'number' && parsed.streak >= 0 ? Math.floor(parsed.streak) : 0,
      lastReadDate: typeof parsed.lastReadDate === 'string' ? parsed.lastReadDate : '',
    };
  } catch {
    return { ...DEFAULT_PROFILE };
  }
}

export function saveUserProfile(profile: UserRpgProfile): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(PROFILE_KEY, JSON.stringify(profile));
    emitChange();
  } catch {
    // Ignore storage quota errors
  }
}

/**
 * Calculates XP awarded for finishing a chapter:
 * - Base: 10 XP
 * - Bonus: +5 XP for long chapters (>20 pages)
 * - Bonus: +10 XP for manhwa/manhua (webtoon)
 */
export function calculateChapterXP(opts: {
  pageCount?: number;
  seriesType?: string;
  countryCode?: string;
}): number {
  let xp = 10;
  if (typeof opts.pageCount === 'number' && opts.pageCount > 20) {
    xp += 5;
  }
  const typeNorm = (opts.seriesType || '').trim().toLowerCase();
  const countryNorm = (opts.countryCode || '').trim().toUpperCase();
  if (
    typeNorm.includes('manhwa') ||
    typeNorm.includes('manhua') ||
    countryNorm === 'KR' ||
    countryNorm === 'CN' ||
    countryNorm === 'TW' ||
    countryNorm === 'HK'
  ) {
    xp += 10;
  }
  return xp;
}

/**
 * Calculates XP awarded for watching an anime episode:
 * - Base: 15 XP
 * - Bonus: +5 XP for long episodes (>24 min)
 * - Bonus: +10 XP for MOVIE or OVA
 */
export function calculateAnimeXP(opts: {
  format?: string;
  duration?: number;
}): number {
  let xp = 15;
  if (typeof opts.duration === 'number' && opts.duration > 24) {
    xp += 5;
  }
  const formatNorm = (opts.format || '').trim().toUpperCase();
  if (formatNorm === 'MOVIE' || formatNorm === 'OVA') {
    xp += 10;
  }
  return xp;
}

function applyXpDelta(
  amount: number,
  kind: 'manga' | 'anime',
): { profile: UserRpgProfile; leveledUp: boolean } {
  const safeAmount = Math.max(0, Math.floor(amount || 0));
  const user = getUserProfile();
  user.xp += safeAmount;
  if (kind === 'anime') {
    user.episodesWatched += 1;
  } else {
    user.chaptersRead += 1;
  }

  let leveledUp = false;
  while (user.xp >= user.xpToNextLevel) {
    user.level += 1;
    user.xp -= user.xpToNextLevel;
    user.xpToNextLevel = Math.floor(user.xpToNextLevel * 1.5);
    leveledUp = true;
  }

  saveUserProfile(user);
  return { profile: user, leveledUp };
}

export function addXP(amount: number): { profile: UserRpgProfile; leveledUp: boolean } {
  return applyXpDelta(amount, 'manga');
}

export function addMangaXP(amount: number): { profile: UserRpgProfile; leveledUp: boolean } {
  return applyXpDelta(amount, 'manga');
}

export function addAnimeXP(amount: number): { profile: UserRpgProfile; leveledUp: boolean } {
  return applyXpDelta(amount, 'anime');
}

export function updateStreak(): UserRpgProfile {
  const user = getUserProfile();
  const today = localDateKey(new Date());
  const yesterday = localDateKey(new Date(Date.now() - 86400000));

  if (user.lastReadDate === today) return user;
  if (user.lastReadDate === yesterday) {
    user.streak += 1;
  } else {
    user.streak = 1;
  }
  user.lastReadDate = today;
  saveUserProfile(user);
  return user;
}
