export type MangaOrigin = 'JP' | 'KR' | 'CN' | 'UNKNOWN';

export type ListStatus = 'READING' | 'TO_READ' | 'COMPLETED' | 'DROPPED' | 'ON_HOLD' | 'PLANNED';

export type ViewMode = 'LIST' | 'GRID';

export type SensitiveLevel = 'SHOW_ALL' | 'HIDE_EXPLICIT' | 'HIDE_ALL';

export type GenrePref = 'NEUTRAL' | 'FAVORITE' | 'HIDDEN';

export interface UserProfile {
  id: number;
  username: string;
  avatarUrl?: string | null;
  updatedAt: number;
  isDemo?: boolean;
}

export interface ReleaseItem {
  id: number;
  seriesId: number;
  title: string;
  seriesTitle: string;
  chapter: string | null;
  volume?: string | null;
  publishedAt: string;
  origin: MangaOrigin;
  type: string;
  groupName: string | null;
  publisher: string | null;
  completed: boolean;
  rating: number | null;
  coverUrl: string | null;
  genres: string[];
  inMyList?: boolean;
  favorite?: boolean;
}

export interface SeriesItem {
  seriesId: number;
  title: string;
  coverUrl: string | null;
  type: string;
  origin: MangaOrigin;
  year: string | null;
  publisher: string | null;
  genres: string[];
  categories: string[];
  latestChapter: string | null;
  bayesianRating: number | null;
  ratingVotes?: number | null;
  status: 'ONGOING' | 'COMPLETED' | 'HIATUS' | 'DROPPED';
  completed: boolean;
  licensed: boolean;
  favorite?: boolean;
}

export interface MyListItem {
  id: string;
  listId: number;
  seriesId: number;
  title: string;
  coverUrl: string | null;
  origin: MangaOrigin;
  type: string;
  genres: string[];
  ratingMangaUpdates: number | null;
  myRating: number | null;
  statusInMyList: ListStatus;
  readChapters: number;
  totalChapters: number | null;
  readVolumes: number;
  updatedAt: number;
  hasNewChapter?: boolean;
}

export interface RankingItem {
  seriesId: number;
  rank: number;
  previousRank: number | null;
  title: string;
  coverUrl: string | null;
  origin: MangaOrigin;
  isNovel: boolean;
  genres: string[];
  type: string;
  publishers: string[];
  magazines: string[];
  rating: number | null;
  votes: number | null;
  readingCount: number | null;
  inMyList?: boolean;
  favorite?: boolean;
}

export interface SeriesDetail {
  seriesId: number;
  title: string;
  coverUrl: string | null;
  origin: MangaOrigin;
  description: string | null;
  type: string | null;
  year: string | null;
  status: string | null;
  completed: boolean;
  licensed: boolean;
  bayesianRating: number | null;
  ratingVotes: number | null;
  rank: number | null;
  latestChapter: string | null;
  genres: string[];
  tags: string[];
  authors: string[];
  publishers: string[];
  publications: string[];
  alternativeTitles: string[];
  related: { id: number; title: string; relation: string }[];
  groups: string[];
  comments: { subject: string; author: string; date: string; content: string }[];
}

export interface AccountSettings {
  birthDate: string;
  isAdult: boolean;
  sensitiveEnabled: boolean;
  sensitiveLevel: SensitiveLevel;
  theme: 'DARK' | 'LIGHT';
  viewMode: ViewMode;
  language: 'ES' | 'EN';
  syncInterval: 'MANUAL' | 'MIN_5' | 'MIN_15';
  genrePrefs: Record<string, GenrePref>;
  keiyoushiRepoEnabled: boolean;
  keiyoushiRepoUrl: string;
  autoUpdateExtensions: boolean;
  wifiOnly: boolean;
  extensionLang: string;
}

export interface RpgState {
  level: number;
  xp: number;
  maxXp: number;
  gold: number;
  energy: number;
  genreChapters: Record<string, number>;
  tagChapters: Record<string, number>;
  monstersDefeated: number;
  completedDungeons: string[];
  activeMonster: {
    seriesId: number;
    title: string;
    coverUrl: string | null;
    hp: number;
    maxHp: number;
    difficulty: number;
    genres: string[];
  } | null;
}

export interface ChapterInfo {
  number: number;
  title: string;
  date: string;
  group: string;
  sourceId: string;
}

export type TopDestination =
  | 'releases'
  | 'database'
  | 'mylist'
  | 'rpg'
  | 'ranking'
  | 'calendar'
  | 'account';
