export type MangaOrigin =
  | 'JP'
  | 'KR'
  | 'CN'
  | 'TW'
  | 'US'
  | 'ES'
  | 'FR'
  | 'ID'
  | 'TH'
  | 'PH'
  | 'UNKNOWN';

export type ListStatus = 'READING' | 'TO_READ' | 'COMPLETED' | 'DROPPED' | 'ON_HOLD' | 'PLANNED';

export type ViewMode = 'LIST' | 'GRID';

export type SensitiveLevel = 'SHOW_ALL' | 'HIDE_EXPLICIT' | 'HIDE_ALL';

export type GenrePref = 'NEUTRAL' | 'FAVORITE' | 'HIDDEN';

export interface UserProfile {
  id: number;
  username: string;
  avatarUrl?: string | null;
  birthDate?: string | null;
  muAge?: number | null;
  ageVerifiedFromMu?: boolean;
  updatedAt: number;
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
  categories?: string[];
  inMyList?: boolean;
  favorite?: boolean;
  seriesUrl?: string | null;
  hasSeriesPage?: boolean;
  isRegistered?: boolean;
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
  alternativeTitles?: string[];
  description?: string | null;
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
  categories?: string[];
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
  categories?: string[];
  type: string;
  publishers: string[];
  magazines: string[];
  rating: number | null;
  votes: number | null;
  readingCount: number | null;
  inMyList?: boolean;
  favorite?: boolean;
}

export interface SeriesPreview {
  seriesId: number;
  title: string;
  coverUrl?: string | null;
  origin?: MangaOrigin;
  type?: string | null;
  bayesianRating?: number | null;
  genres?: string[];
  categories?: string[];
  latestChapter?: string | null;
  seriesUrl?: string | null;
  hasSeriesPage?: boolean;
  skipDetails?: boolean;
}

export interface SeriesRecommendation {
  id: number;
  title: string;
  coverUrl: string | null;
  weight?: number | null;
}

export interface SeriesLatestRelease {
  id?: number;
  chapter: string | null;
  volume?: string | null;
  date: string;
  group: string;
}

export interface SeriesCategoryVote {
  name: string;
  votes: number;
  votesPlus?: number;
  votesMinus?: number;
}

export interface SeriesActivityStats {
  week: number | null;
  weekOld: number | null;
  month: number | null;
  monthOld: number | null;
  threeMonths: number | null;
  threeMonthsOld: number | null;
  sixMonths: number | null;
  sixMonthsOld: number | null;
  year: number | null;
  yearOld: number | null;
}

export interface SeriesListStats {
  reading: number | null;
  wish: number | null;
  complete: number | null;
  unfinished: number | null;
  custom: number | null;
}

export interface SeriesDetail {
  seriesId: number;
  title: string;
  url?: string | null;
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
  readingUsers?: number | null;
  anime?: string | null;
  lastUpdated?: string | null;
  forum?: { id: number; name?: string | null; url?: string | null } | null;
  genres: string[];
  tags: string[];
  categoryDetails?: SeriesCategoryVote[];
  authors: string[];
  authorsOnly?: string[];
  artistsOnly?: string[];
  publishers: string[];
  originalPublishers?: string[];
  englishPublishers?: string[];
  publications: string[];
  alternativeTitles: string[];
  related: { id: number; title: string; relation: string }[];
  groups: string[];
  latestReleases?: SeriesLatestRelease[];
  recommendations?: SeriesRecommendation[];
  categoryRecommendations?: SeriesRecommendation[];
  activityStats?: SeriesActivityStats | null;
  listStats?: SeriesListStats | null;
  comments: {
    subject: string;
    author: string;
    date: string;
    content: string;
    rating?: number | null;
    useful?: number | null;
  }[];
}

export interface SourceCustomHeaders {
  referer?: string;
  userAgent?: string;
  cookie?: string;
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
  offlineMaxMb?: number;
  extensionLang: string;
  favoriteSources?: Record<string, string | null>;
  sourceHeaders?: Record<string, SourceCustomHeaders>;
}

export interface CatalogSourceItem {
  id: string;
  name: string;
  pkg: string;
  lang: string;
  baseUrl: string;
  iconUrl?: string | null;
  version?: string;
  versionCode?: number;
  apkUrl?: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
  hasNativeApk?: boolean;
  nsfw?: 'SFW' | 'MIXED' | '18+';
  repoOrigin?: string;
  installedAt?: number;
  pinned?: boolean;
  adapterSupported: boolean;
  adapterKind: 'dedicated' | 'generic';
  note?: string;
}

export interface ExtensionUpdate {
  packageName: string;
  sourceName: string;
  installedVersion: string;
  latestVersion: string;
  installedVersionCode?: number;
  latestVersionCode?: number;
  apkUrl: string;
  lang: string;
  iconUrl?: string | null;
}

export interface SourceMangaResult {
  id: string;
  title: string;
  url: string;
  coverUrl: string | null;
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
}

export type GlobalSourceSearchStatus =
  | 'ok'
  | 'empty'
  | 'cloudflare'
  | 'dns'
  | 'parse'
  | 'error';

export interface GlobalSourceSearchGroup {
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
  iconUrl?: string | null;
  status: GlobalSourceSearchStatus;
  results: SourceMangaResult[];
  matchedQuery?: string;
  testedQueries?: string[];
  requiresHeaders?: boolean;
  error?: string;
  durationMs: number;
  runtime?: 'native' | 'js' | 'server';
  viaCloudflareFallback?: boolean;
}

export interface GlobalSourceSearchResponse {
  query: string;
  testedQueries?: string[];
  groups: GlobalSourceSearchGroup[];
  totalResults: number;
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
  id?: string;
  number: number;
  title: string;
  url?: string;
  date: string;
  dateUpload?: number;
  group: string;
  scanlator?: string;
  lang?: string;
  sourceId: string;
  sourceName?: string;
  baseUrl?: string;
}

export interface Chapter {
  url: string;
  name: string;
  chapterNumber: number;
  dateUpload: number;
  read: boolean;
  downloaded: boolean;
  bookmark: boolean;
  scanlator?: string;
}

export type ChapterSortBy = 'number' | 'date' | 'alpha' | 'source';
export type ChapterSortDirection = 'asc' | 'desc';

export interface ChapterFilterPrefs {
  hideRead: boolean;
  hideDownloaded: boolean;
  hideReadAndDownloaded: boolean;
  onlyBookmarked: boolean;
  scanlatorFilter: string | null;
  sortBy: ChapterSortBy;
  sortDir: ChapterSortDirection;
  showChapterNumberOnly: boolean;
  showUploadDate: boolean;
  showScanlator: boolean;
}

export interface PersistedChapterState {
  read?: boolean;
  downloaded?: boolean;
  bookmark?: boolean;
  updatedAt: number;
}

export interface ReaderPagesResult {
  pages: string[];
  sourceId: string;
  sourceName: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  runtime?: 'native' | 'js' | 'server';
  isFallback?: boolean;
  requiresHeaders?: boolean;
  error?: string;
}

export interface ReaderChapterItem {
  chapterId?: string;
  chapter: number;
  title?: string;
  sourceId: string;
  sourceName?: string;
  chapterUrl?: string;
  baseUrl?: string;
}

export interface ReaderOpenPayload {
  seriesId: number;
  mangaKey?: string;
  chapterId?: string;
  title: string;
  chapter: number;
  sourceId: string;
  sourceName?: string;
  chapterUrl?: string;
  baseUrl?: string;
  countryCode?: string;
  seriesType?: string;
  chapters?: ReaderChapterItem[];
}

export type TopDestination =
  | 'releases'
  | 'database'
  | 'mylist'
  | 'rpg'
  | 'ranking'
  | 'calendar'
  | 'account';

