import {
  clearBakaUpdatesPersistedCache,
  queryClient,
} from './lib/queryClient';
import {
  DEFAULT_KEIYOUSHI_REPO,
  fetchKeiyoushiCatalogDirect,
  normalizeKeiyoushiRepoUrl,
} from './keiyoushiClient';
import {
  loadOfflinePayload,
  muFetchRankingDirect,
  muFetchReleasesDirect,
  muFetchSeriesDetailDirect,
  muLoginDirect,
  muResolveTitlesDirect,
  muSearchSeriesDirect,
  muSyncMyListDirect,
  muUpdateEntryDirect,
  muVerifySessionDirect,
  saveOfflinePayload,
} from './muClient';
import { HttpStatusError, isNativeRuntime, requestJson } from './nativeHttp';
import { getOriginFlag } from './origin';
import { extractMuAvatarUrl } from './sensitive';
import { safeRemoveItem, safeSetItem } from './utils/safeStorage';
import { extractCoverUrl } from './services/bakaupdates-covers';
import { updateBakaUpdatesProgress } from './services/baka-updates';
import { getMaxLocalChapter, saveSeriesProgress } from './services/chapter-progress';
import {
  getCachedMangaInfo,
  setCachedMangaInfo,
} from './services/manga-info-cache';
import {
  fetchReaderPagesDirect,
  fetchSourceChaptersDirect,
  globalSearchSourcesDirect,
  searchSourceDirect,
} from './sourcesClient';
import type {
  AccountSettings,
  CatalogSourceItem,
  ChapterInfo,
  GlobalSourceSearchResponse,
  GlobalSourceSearchStatus,
  ListStatus,
  MyListItem,
  RankingItem,
  ReaderPagesResult,
  ReleaseItem,
  RpgState,
  SeriesDetail,
  SeriesItem,
  SourceCustomHeaders,
  SourceMangaResult,
  UserProfile,
} from './types';

const ENV_META = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};

export const DEFAULT_SETTINGS: AccountSettings = {
  birthDate: '',
  isAdult: false,
  sensitiveEnabled: true,
  sensitiveLevel: 'HIDE_ALL',
  theme: 'DARK',
  viewMode: 'LIST',
  language: 'ES',
  syncInterval: 'MANUAL',
  genrePrefs: {},
  keiyoushiRepoEnabled: true,
  keiyoushiRepoUrl: DEFAULT_KEIYOUSHI_REPO,
  autoUpdateExtensions: true,
  wifiOnly: true,
  offlineMaxMb: 500,
  extensionLang: 'Todos',
  favoriteSources: {},
  sourceHeaders: {},
};

const CLEAN_RPG_STATE: RpgState = {
  level: 1,
  xp: 0,
  maxXp: 100,
  gold: 0,
  energy: 100,
  genreChapters: {},
  tagChapters: {},
  monstersDefeated: 0,
  completedDungeons: [],
  activeMonster: null,
};

const TOKEN_KEY = 'bakalist_session_token';
const USER_KEY = 'bakalist_user';
const SETTINGS_KEY = 'bakalist_settings';
const MYLIST_KEY = 'bakalist_mylist';
const RPG_KEY = 'bakalist_rpg';
const COVER_CACHE_KEY = 'bakalist_cover_cache';
const INSTALLED_SOURCES_KEY = 'bakalist_installed_sources';
const EXT_ICON_CACHE_KEY = 'bakalist_ext_icon_cache';
const EXPLORE_CACHE_KEY = 'bakalist_cache_explore_v1';
const RANKING_CACHE_PREFIX = 'bakalist_cache_ranking_';
const DETAIL_CACHE_PREFIX = 'bakalist_cache_detail_';
const MAX_COVER_CACHE_ENTRIES = 400;
const MAX_EXT_ICON_CACHE_ENTRIES = 80;

const REMOTE_BACKEND_BASE = (ENV_META.VITE_API_BASE_URL || 'https://bakalist.onrender.com')
  .trim()
  .replace(/\/+$/, '');

export function isCapacitorNative(): boolean {
  return isNativeRuntime();
}

export function resolveApiUrl(path: string): string {
  if (!path) return path;
  if (/^https?:\/\//i.test(path) || path.startsWith('data:') || path.startsWith('blob:')) {
    return path;
  }
  const cleanPath = path.startsWith('/') ? path : `/${path}`;
  if (isCapacitorNative()) {
    return `${REMOTE_BACKEND_BASE}${cleanPath}`;
  }
  return cleanPath;
}

export function safeExternalUrl(raw?: string | null): string | undefined {
  if (!raw) return undefined;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
  } catch {
    // Reject malformed or dangerous schemes (javascript:, data:, file:, etc.)
  }
  return undefined;
}

function unwrapProxyImageUrl(trimmed: string): string | null {
  try {
    const parsed = new URL(trimmed, 'http://localhost');
    const target = parsed.searchParams.get('url');
    if (target && /^https?:\/\//i.test(target)) {
      return target;
    }
  } catch {
    // Ignore parse error
  }
  return null;
}

export function normalizeCoverUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('/api/demo-cover/')) return null;

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  if (
    trimmed.startsWith('/api/cover?') ||
    trimmed.startsWith('/api/proxy/cover?') ||
    trimmed.startsWith('/api/image-proxy?')
  ) {
    const rawUnwrapped = unwrapProxyImageUrl(trimmed);
    const unwrapped = rawUnwrapped ? extractCoverUrl(rawUnwrapped) : null;
    if (rawUnwrapped && !unwrapped) {
      return null;
    }
    if (isCapacitorNative()) {
      return unwrapped;
    }
    if ((trimmed.startsWith('/api/cover?') || trimmed.startsWith('/api/proxy/cover?')) && unwrapped) {
      return `/api/image-proxy?url=${encodeURIComponent(unwrapped)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
    }
    return resolveApiUrl(trimmed);
  }

  if (trimmed.startsWith('/api/')) {
    return resolveApiUrl(trimmed);
  }

  const abs = extractCoverUrl(trimmed);
  if (!abs) return null;

  if (/^https?:\/\//i.test(abs)) {
    if (isCapacitorNative()) {
      return abs;
    }
    return `/api/image-proxy?url=${encodeURIComponent(abs)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
  }

  return null;
}

function readCoverCache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(COVER_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeCoverCache(cache: Record<string, string>) {
  try {
    const keys = Object.keys(cache);
    if (keys.length > MAX_COVER_CACHE_ENTRIES) {
      const trimmed: Record<string, string> = {};
      for (const k of keys.slice(keys.length - MAX_COVER_CACHE_ENTRIES)) {
        trimmed[k] = cache[k];
      }
      localStorage.setItem(COVER_CACHE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(COVER_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedCover(seriesId: number): string | null {
  if (!seriesId || seriesId <= 0) return null;
  const cache = readCoverCache();
  return normalizeCoverUrl(cache[String(seriesId)]);
}

export function rememberCover(seriesId: number, coverUrl: string | null | undefined): string | null {
  const normalized = normalizeCoverUrl(coverUrl);
  if (!normalized || !seriesId || seriesId <= 0) {
    return normalized;
  }
  const cache = readCoverCache();
  if (cache[String(seriesId)] !== normalized) {
    cache[String(seriesId)] = normalized;
    writeCoverCache(cache);
  }
  return normalized;
}

function hydrateListCovers<
  T extends {
    seriesId: number;
    coverUrl: string | null;
    type?: string | null;
    publisher?: string | null;
    publishers?: string[];
    title?: string | null;
    seriesTitle?: string | null;
    alternativeTitles?: string[];
    genres?: string[];
    origin?: import('./types').MangaOrigin;
    rating?: number | null;
    completed?: boolean;
  },
>(items: T[]): T[] {
  const cache = readCoverCache();
  let dirty = false;
  const hydrated = items.map((item) => {
    const cachedManga = item.seriesId > 0 ? getCachedMangaInfo(item.seriesId) : null;
    const norm = normalizeCoverUrl(item.coverUrl);
    const cachedNorm = cachedManga?.coverUrl ? normalizeCoverUrl(cachedManga.coverUrl) : null;
    let nextCover = item.coverUrl;
    if (norm && item.seriesId > 0) {
      if (cache[String(item.seriesId)] !== norm) {
        cache[String(item.seriesId)] = norm;
        dirty = true;
      }
      nextCover = norm;
    } else {
      const legacyCached = item.seriesId > 0 ? normalizeCoverUrl(cache[String(item.seriesId)]) : null;
      nextCover = cachedNorm ?? legacyCached ?? norm;
    }

    const nextGenres =
      Array.isArray(item.genres) && item.genres.length > 0
        ? item.genres
        : cachedManga?.genres ?? item.genres;
    const nextPublisher = item.publisher ?? cachedManga?.publisher ?? null;
    const nextType = item.type || cachedManga?.type || item.type;
    const nextRating =
      item.rating !== undefined ? (item.rating ?? cachedManga?.rating ?? null) : item.rating;
    const nextOrigin = getOriginFlag({
      ...item,
      type: nextType,
      publisher: nextPublisher,
      genres: nextGenres,
    });

    if (item.seriesId > 0) {
      const resolvedTitle = (item.seriesTitle || item.title || '').trim();
      if (resolvedTitle) {
        setCachedMangaInfo(item.seriesId, {
          coverUrl: nextCover,
          title: resolvedTitle,
          genres: nextGenres,
          type: nextType ?? undefined,
          publisher: nextPublisher,
          rating: nextRating ?? undefined,
          status: item.completed ? 'Completado' : cachedManga?.status,
          origin: nextOrigin,
        });
      }
    }

    if (
      nextCover === item.coverUrl &&
      nextGenres === item.genres &&
      nextPublisher === item.publisher &&
      nextType === item.type &&
      nextRating === item.rating &&
      (!item.origin || nextOrigin === item.origin)
    ) {
      return item;
    }
    return {
      ...item,
      coverUrl: nextCover,
      ...(item.genres !== undefined ? { genres: nextGenres } : {}),
      ...(item.publisher !== undefined ? { publisher: nextPublisher } : {}),
      ...(item.type !== undefined ? { type: nextType } : {}),
      ...(item.rating !== undefined ? { rating: nextRating } : {}),
      ...(item.origin !== undefined ? { origin: nextOrigin } : {}),
    };
  });
  if (dirty) {
    writeCoverCache(cache);
  }
  return hydrated;
}

export function getStoredToken(): string | null {
  const token = localStorage.getItem(TOKEN_KEY);
  if (!token || token === 'demo-token') {
    if (token === 'demo-token') {
      clearSession();
    }
    return null;
  }
  return token;
}

export function getStoredUser(): UserProfile | null {
  try {
    const token = getStoredToken();
    if (!token) return null;
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    return JSON.parse(raw) as UserProfile;
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: UserProfile) {
  safeSetItem(TOKEN_KEY, token);
  safeSetItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
  clearBakaUpdatesPersistedCache(queryClient);
}

export function loadSettings(): AccountSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AccountSettings> & { preferredSourceId?: unknown };
    const rawParsed = parsed;
    const cleanFavoriteSources: Record<string, string | null> = {};
    if (rawParsed.favoriteSources && typeof rawParsed.favoriteSources === 'object') {
      for (const [k, v] of Object.entries(rawParsed.favoriteSources)) {
        if (typeof v === 'string' && v.trim()) {
          cleanFavoriteSources[k] = v.trim();
        }
      }
    }
    const merged: AccountSettings = {
      ...DEFAULT_SETTINGS,
      ...rawParsed,
      favoriteSources: cleanFavoriteSources,
      // Fail-closed: never trust client-stored local birthdate or isAdult flag
      birthDate: '',
      isAdult: false,
    };
    delete (merged as { preferredSourceId?: unknown }).preferredSourceId;
    if (
      !merged.keiyoushiRepoUrl ||
      merged.keiyoushiRepoUrl.endsWith('/index.min.proto') ||
      merged.keiyoushiRepoUrl.endsWith('/index.min.json')
    ) {
      merged.keiyoushiRepoUrl = DEFAULT_KEIYOUSHI_REPO;
    } else {
      merged.keiyoushiRepoUrl = normalizeKeiyoushiRepoUrl(merged.keiyoushiRepoUrl);
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AccountSettings) {
  safeSetItem(
    SETTINGS_KEY,
    JSON.stringify({
      ...settings,
      birthDate: '',
      isAdult: false,
    }),
  );
}

export function loadLocalMyList(): MyListItem[] {
  try {
    const raw = localStorage.getItem(MYLIST_KEY);
    if (!raw) return [];
    const items = JSON.parse(raw) as MyListItem[];
    if (!Array.isArray(items)) return [];
    const cleaned = items.filter((item) => !(item.coverUrl && item.coverUrl.includes('/api/demo-cover/')));
    return hydrateListCovers(cleaned);
  } catch {
    return [];
  }
}

export function saveLocalMyList(items: MyListItem[]) {
  safeSetItem(MYLIST_KEY, JSON.stringify(items));
}

export function loadRpgState(): RpgState {
  try {
    const raw = localStorage.getItem(RPG_KEY);
    if (!raw) return CLEAN_RPG_STATE;
    const parsed = JSON.parse(raw) as RpgState;
    if (parsed.activeMonster?.coverUrl?.includes('/api/demo-cover/')) {
      return {
        ...parsed,
        activeMonster: { ...parsed.activeMonster, coverUrl: null },
      };
    }
    return parsed;
  } catch {
    return CLEAN_RPG_STATE;
  }
}

export function saveRpgState(state: RpgState) {
  safeSetItem(RPG_KEY, JSON.stringify(state));
}

async function apiFetch<T>(
  path: string,
  init?: {
    method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
    headers?: Record<string, string>;
    body?: unknown;
    timeoutMs?: number;
    signal?: AbortSignal;
  },
): Promise<T> {
  const token = getStoredToken();
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...init?.headers,
  };
  if (token) {
    headers.Authorization = `Bearer ${token}`;
  }
  const targetUrl = resolveApiUrl(path);
  return requestJson<T>(targetUrl, {
    method: init?.method || 'GET',
    headers,
    body: init?.body,
    timeoutMs: init?.timeoutMs,
    signal: init?.signal,
  });
}

function formatErr(err: unknown, fallback: string): string {
  if (err instanceof Error && err.message) return err.message;
  return fallback;
}

export async function loginWithCredentials(
  username: string,
  password: string,
): Promise<{ token: string; user: UserProfile }> {
  if (isCapacitorNative()) {
    try {
      const direct = await muLoginDirect(username, password);
      saveSession(direct.token, direct.user);
      return direct;
    } catch (err) {
      if (err instanceof HttpStatusError && (err.status === 400 || err.status === 401 || err.status === 403)) {
        throw err;
      }
      // Fallback to remote backend login if direct connection failed due to network block
    }
  }

  try {
    const res = await apiFetch<{
      sessionToken?: string;
      user?: {
        user_id?: number;
        username?: string;
        avatar?: unknown;
        avatarUrl?: string | null;
        birth_date?: string | null;
        mu_age?: number | null;
        age_verified_from_mu?: boolean;
      };
    }>('/api/auth/login', {
      method: 'POST',
      body: { username, password },
      timeoutMs: 15000,
    });

    if (!res.sessionToken) {
      throw new Error('No se recibió una sesión real válida de MangaUpdates.');
    }

    const muAge =
      typeof res.user?.mu_age === 'number' && Number.isFinite(res.user.mu_age)
        ? res.user.mu_age
        : null;
    const ageVerifiedFromMu = Boolean(
      res.user?.age_verified_from_mu && muAge !== null && muAge >= 18,
    );

    const user: UserProfile = {
      id: res.user?.user_id ?? 0,
      username: res.user?.username || username,
      avatarUrl: extractMuAvatarUrl(res.user),
      birthDate: res.user?.birth_date ?? null,
      muAge,
      ageVerifiedFromMu,
      updatedAt: Date.now(),
    };
    saveSession(res.sessionToken, user);
    return { token: res.sessionToken, user };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (isCapacitorNative() && status !== 401 && status !== 400) {
      const direct = await muLoginDirect(username, password);
      saveSession(direct.token, direct.user);
      return direct;
    }
    throw err;
  }
}

export async function verifySession(): Promise<{
  valid: boolean;
  user?: Partial<UserProfile>;
}> {
  const token = getStoredToken();
  if (!token) return { valid: false };

  const current = getStoredUser();

  if (isCapacitorNative()) {
    const res = await muVerifySessionDirect(token, current?.id);
    if (res.valid && res.user) {
      if (current) {
        saveSession(token, {
          ...current,
          id: res.user.id || current.id,
          username: res.user.username || current.username,
          avatarUrl:
            res.user.avatarUrl !== undefined
              ? extractMuAvatarUrl(res.user.avatarUrl)
              : current.avatarUrl,
          birthDate: res.user.birthDate ?? null,
          muAge: res.user.muAge ?? null,
          ageVerifiedFromMu: Boolean(res.user.ageVerifiedFromMu),
          updatedAt: Date.now(),
        });
      }
    }
    return res;
  }

  try {
    const qs = current?.id && current.id > 0 ? `?uid=${encodeURIComponent(String(current.id))}` : '';
    const res = await apiFetch<{
      valid: boolean;
      offline?: boolean;
      user?: {
        id?: number;
        username?: string;
        avatarUrl?: string | null;
        birthDate?: string | null;
        muAge?: number | null;
        ageVerifiedFromMu?: boolean;
      };
    }>(`/api/auth/session${qs}`);
    if (res.valid && res.user) {
      const current = getStoredUser();
      if (current) {
        const muAge =
          typeof res.user.muAge === 'number' && Number.isFinite(res.user.muAge)
            ? res.user.muAge
            : null;
        const ageVerifiedFromMu = Boolean(
          res.user.ageVerifiedFromMu && muAge !== null && muAge >= 18,
        );
        const updated: UserProfile = {
          ...current,
          id: res.user.id || current.id,
          username: res.user.username || current.username,
          avatarUrl:
            res.user.avatarUrl !== undefined
              ? extractMuAvatarUrl(res.user.avatarUrl)
              : current.avatarUrl,
          birthDate: res.user.birthDate ?? null,
          muAge,
          ageVerifiedFromMu,
          updatedAt: Date.now(),
        };
        saveSession(token, updated);
      }
    }
    return res;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) return { valid: false };
    return { valid: true };
  }
}

export interface ReleasesResponse {
  results: ReleaseItem[];
  page: number;
  totalPages: number;
  hasMore: boolean;
  isOfflineFallback?: boolean;
  error?: string;
}

export async function fetchReleases(page = 1, forceRefresh = false): Promise<ReleasesResponse> {
  // Purge legacy date-cached releases list if present
  safeRemoveItem('bakalist_cache_releases_v1');

  if (isCapacitorNative()) {
    try {
      const data = await muFetchReleasesDirect(page);
      const hydrated = hydrateListCovers(data.results);
      return {
        results: hydrated,
        page: data.page,
        totalPages: data.totalPages,
        hasMore: data.hasMore,
      };
    } catch (err) {
      return {
        results: [],
        page: 1,
        totalPages: 1,
        hasMore: false,
        isOfflineFallback: true,
        error: formatErr(err, 'No se pudo cargar Releases desde MangaUpdates.'),
      };
    }
  }

  try {
    const qs = new URLSearchParams({ page: String(page) });
    if (forceRefresh) qs.set('refresh', '1');
    const data = await apiFetch<Partial<ReleasesResponse>>(`/api/web/releases?${qs.toString()}`);
    if (Array.isArray(data.results) && !data.isOfflineFallback) {
      const hydrated = hydrateListCovers(data.results);
      return {
        results: hydrated,
        page: data.page ?? page,
        totalPages: data.totalPages ?? 1,
        hasMore: Boolean(data.hasMore),
        isOfflineFallback: false,
      };
    }
    throw new Error('MangaUpdates no devolvió lanzamientos recientes.');
  } catch (err) {
    return {
      results: [],
      page: 1,
      totalPages: 1,
      hasMore: false,
      isOfflineFallback: true,
      error: formatErr(err, 'Sin conexión con MangaUpdates.'),
    };
  }
}

export interface ExploreSearchResponse {
  results: SeriesItem[];
  totalHits: number;
  page: number;
  hasMore: boolean;
  isOfflineFallback?: boolean;
  error?: string;
}

export async function fetchExploreSeries(query = '', page = 1): Promise<ExploreSearchResponse> {
  const clean = query.trim();
  if (isCapacitorNative()) {
    try {
      const data = await muSearchSeriesDirect(clean, page, 50);
      const hydrated = hydrateListCovers(data.results);
      if (!clean && page === 1 && hydrated.length > 0) {
        saveOfflinePayload(EXPLORE_CACHE_KEY, hydrated);
      }
      return {
        results: hydrated,
        totalHits: data.totalHits,
        page: data.page,
        hasMore: data.hasMore,
      };
    } catch (err) {
      const cached = !clean && page === 1 ? loadOfflinePayload<SeriesItem[]>(EXPLORE_CACHE_KEY) : null;
      return {
        results: cached ? hydrateListCovers(cached) : [],
        totalHits: cached?.length ?? 0,
        page: 1,
        hasMore: false,
        isOfflineFallback: true,
        error: formatErr(err, 'No se pudo consultar la base de datos de MangaUpdates.'),
      };
    }
  }

  try {
    const data = await apiFetch<Partial<ExploreSearchResponse>>('/api/web/series/search', {
      method: 'POST',
      body: { search: clean || undefined, page, perpage: 50 },
    });
    if (Array.isArray(data.results) && !data.isOfflineFallback) {
      const hydrated = hydrateListCovers(data.results);
      if (!clean && page === 1 && hydrated.length > 0) {
        saveOfflinePayload(EXPLORE_CACHE_KEY, hydrated);
      }
      return {
        results: hydrated,
        totalHits: data.totalHits ?? hydrated.length,
        page: data.page ?? page,
        hasMore: Boolean(data.hasMore),
        isOfflineFallback: false,
      };
    }
    throw new Error('MangaUpdates no respondió a la búsqueda.');
  } catch (err) {
    const cached = !clean && page === 1 ? loadOfflinePayload<SeriesItem[]>(EXPLORE_CACHE_KEY) : null;
    return {
      results: cached ? hydrateListCovers(cached) : [],
      totalHits: cached?.length ?? 0,
      page: 1,
      hasMore: false,
      isOfflineFallback: true,
      error: formatErr(err, 'No se pudo buscar en MangaUpdates.'),
    };
  }
}

export interface RankingResponse {
  results: RankingItem[];
  isOfflineFallback?: boolean;
  error?: string;
}

export async function fetchRanking(mode = 'weekly'): Promise<RankingResponse> {
  if (isCapacitorNative()) {
    try {
      const items = await muFetchRankingDirect(mode, REMOTE_BACKEND_BASE);
      const hydrated = hydrateListCovers(items);
      if (hydrated.length > 0) {
        saveOfflinePayload(`${RANKING_CACHE_PREFIX}${mode}`, hydrated);
      }
      return { results: hydrated };
    } catch (err) {
      const cached = loadOfflinePayload<RankingItem[]>(`${RANKING_CACHE_PREFIX}${mode}`);
      return {
        results: cached ? hydrateListCovers(cached) : [],
        isOfflineFallback: true,
        error: formatErr(err, 'No se pudo cargar el ranking desde MangaUpdates.'),
      };
    }
  }

  try {
    const data = await apiFetch<{ results?: RankingItem[] }>(`/api/web/ranking?mode=${encodeURIComponent(mode)}`);
    if (Array.isArray(data.results) && data.results.length > 0) {
      const hydrated = hydrateListCovers(data.results);
      saveOfflinePayload(`${RANKING_CACHE_PREFIX}${mode}`, hydrated);
      return { results: hydrated };
    }
    return { results: [] };
  } catch (err) {
    const cached = loadOfflinePayload<RankingItem[]>(`${RANKING_CACHE_PREFIX}${mode}`);
    return {
      results: cached ? hydrateListCovers(cached) : [],
      isOfflineFallback: true,
      error: formatErr(err, 'No se pudo cargar el ranking.'),
    };
  }
}

export async function fetchSeriesDetail(seriesId: number, titleHint?: string): Promise<SeriesDetail> {
  const cleanHint = (titleHint ?? '').trim();
  if (isCapacitorNative()) {
    try {
      const detail = await muFetchSeriesDetailDirect(seriesId, cleanHint);
      const normalized = rememberCover(detail.seriesId, detail.coverUrl);
      const cachedCover = getCachedCover(detail.seriesId);
      const cachedManga = getCachedMangaInfo(detail.seriesId);
      const finalDetail: SeriesDetail = {
        ...detail,
        origin: getOriginFlag(detail),
        coverUrl: normalized ?? cachedCover ?? cachedManga?.coverUrl ?? null,
      };
      setCachedMangaInfo(finalDetail.seriesId, {
        coverUrl: finalDetail.coverUrl,
        title: finalDetail.title,
        author: finalDetail.authors?.join(', '),
        genres: finalDetail.genres,
        status: finalDetail.status ?? undefined,
        type: finalDetail.type,
        publisher: finalDetail.publishers?.[0] ?? null,
        rating: finalDetail.bayesianRating ?? undefined,
        origin: finalDetail.origin,
      });
      saveOfflinePayload(`${DETAIL_CACHE_PREFIX}${finalDetail.seriesId}`, finalDetail);
      return finalDetail;
    } catch (err) {
      if (seriesId > 0) {
        const cached = loadOfflinePayload<SeriesDetail>(`${DETAIL_CACHE_PREFIX}${seriesId}`);
        if (cached) {
          return {
            ...cached,
            origin: getOriginFlag(cached),
            coverUrl:
              normalizeCoverUrl(cached.coverUrl) ??
              getCachedCover(seriesId) ??
              getCachedMangaInfo(seriesId)?.coverUrl ??
              null,
          };
        }
      }
      throw err;
    }
  }

  const qs = cleanHint && !/^Serie #\d+$/.test(cleanHint) ? `?title=${encodeURIComponent(cleanHint)}` : '';
  try {
    const data = await apiFetch<SeriesDetail>(`/api/web/series/${seriesId}${qs}`);
    if (data && data.seriesId) {
      const normalized = rememberCover(data.seriesId, data.coverUrl);
      const cached = getCachedCover(data.seriesId);
      const cachedManga = getCachedMangaInfo(data.seriesId);
      const finalDetail: SeriesDetail = {
        ...data,
        origin: getOriginFlag(data),
        coverUrl: normalized ?? cached ?? cachedManga?.coverUrl ?? null,
      };
      setCachedMangaInfo(finalDetail.seriesId, {
        coverUrl: finalDetail.coverUrl,
        title: finalDetail.title,
        author: finalDetail.authors?.join(', '),
        genres: finalDetail.genres,
        status: finalDetail.status ?? undefined,
        type: finalDetail.type,
        publisher: finalDetail.publishers?.[0] ?? null,
        rating: finalDetail.bayesianRating ?? undefined,
        origin: finalDetail.origin,
      });
      saveOfflinePayload(`${DETAIL_CACHE_PREFIX}${finalDetail.seriesId}`, finalDetail);
      return finalDetail;
    }
    throw new Error(`MangaUpdates no devolvió datos para la serie #${seriesId}.`);
  } catch (err) {
    if (seriesId > 0) {
      const cached = loadOfflinePayload<SeriesDetail>(`${DETAIL_CACHE_PREFIX}${seriesId}`);
      if (cached) {
        return {
          ...cached,
          origin: getOriginFlag(cached),
          coverUrl:
            normalizeCoverUrl(cached.coverUrl) ??
            getCachedCover(seriesId) ??
            getCachedMangaInfo(seriesId)?.coverUrl ??
            null,
        };
      }
    }
    throw err;
  }
}

function mergeWithLocalProgress(
  remoteItems: MyListItem[],
  token: string,
): MyListItem[] {
  const localById = new Map<number, MyListItem>();
  for (const l of loadLocalMyList()) {
    localById.set(l.seriesId, l);
  }

  return remoteItems.map((remote) => {
    const prevLocal = localById.get(remote.seriesId);
    const localMax = Math.max(
      prevLocal?.readChapters ?? 0,
      getMaxLocalChapter(String(remote.seriesId)),
    );
    const remoteMax = Math.max(0, Math.floor(remote.readChapters || 0));

    if (localMax > remoteMax) {
      console.log(
        '[Sync] Local más reciente:',
        remote.title,
        localMax,
        '>',
        remoteMax,
      );
      void updateBakaUpdatesProgress(token, remote.seriesId, localMax, remote.listId).catch(
        (e) => console.warn('[Sync] Falló subir progreso local:', remote.title, e),
      );
      return {
        ...remote,
        readChapters: localMax,
        updatedAt: Math.max(remote.updatedAt, prevLocal?.updatedAt ?? 0),
      };
    }

    if (remoteMax > localMax) {
      saveSeriesProgress(String(remote.seriesId), remoteMax, remote.title);
    }
    return remote;
  });
}

export async function syncMyListFromServer(): Promise<{
  items: MyListItem[];
  sessionExpired?: boolean;
  error?: string;
}> {
  const token = getStoredToken();
  if (!token) {
    return { items: loadLocalMyList() };
  }

  if (isCapacitorNative()) {
    try {
      const items = await muSyncMyListDirect(token);
      const merged = mergeWithLocalProgress(items, token);
      const hydrated = hydrateListCovers(merged);
      saveLocalMyList(hydrated);
      queryClient.setQueryData(['bakaupdates', 'mylist'], hydrated);
      return { items: hydrated };
    } catch (err) {
      if (err instanceof HttpStatusError && err.status === 401) {
        return { items: loadLocalMyList(), sessionExpired: true };
      }
      return {
        items: loadLocalMyList(),
        error: formatErr(err, 'No se pudo sincronizar tu lista con MangaUpdates.'),
      };
    }
  }

  try {
    const data = await apiFetch<{ items?: MyListItem[] }>('/api/web/mylist');
    if (Array.isArray(data.items)) {
      const merged = mergeWithLocalProgress(data.items, token);
      const hydrated = hydrateListCovers(merged);
      saveLocalMyList(hydrated);
      queryClient.setQueryData(['bakaupdates', 'mylist'], hydrated);
      return { items: hydrated };
    }
    return { items: loadLocalMyList() };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) {
      return { items: loadLocalMyList(), sessionExpired: true };
    }
    return {
      items: loadLocalMyList(),
      error: formatErr(err, 'No se pudo sincronizar tu lista con MangaUpdates.'),
    };
  }
}

export async function updateEntryRemote(
  seriesId: number,
  listId: number,
  chapter: number,
  _status?: ListStatus,
): Promise<void> {
  const token = getStoredToken();
  if (!token) {
    console.warn('[MU] updateEntryRemote omitido: sin token');
    return;
  }
  const numericChapter = Math.max(0, Math.floor(chapter));
  const payload = [
    {
      series: { id: seriesId },
      list_id: listId,
      status: { chapter: numericChapter },
    },
  ];
  try {
    if (isCapacitorNative()) {
      await muUpdateEntryDirect(token, payload);
      console.log('[MU] updateEntryRemote directo ok:', { seriesId, listId, chapter: numericChapter });
      return;
    }
    const res = await apiFetch('/api/lists/series/update', {
      method: 'POST',
      body: payload,
    });
    console.log('[MU] updateEntryRemote proxy ok:', { seriesId, listId, chapter: numericChapter, res });
  } catch (err) {
    console.error('[MU] updateEntryRemote falló:', { seriesId, listId, chapter: numericChapter }, err);
  }
}

export interface CatalogResponse {
  items: CatalogSourceItem[];
  total: number;
  fetchedAt: number;
  repoUrl: string;
  offlineFallback?: boolean;
  warning?: string;
}

export async function fetchSourcesCatalog(params: {
  repoUrl?: string;
  lang?: string;
  query?: string;
  refresh?: boolean;
  enabled?: boolean;
}): Promise<CatalogResponse> {
  const res = await fetchKeiyoushiCatalogDirect(params);
  return {
    ...res,
    items: hydrateCatalogIcons(res.items),
  };
}

function readExtIconCache(): Record<string, string> {
  try {
    const raw = localStorage.getItem(EXT_ICON_CACHE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeExtIconCache(cache: Record<string, string>) {
  try {
    const keys = Object.keys(cache);
    if (keys.length > MAX_EXT_ICON_CACHE_ENTRIES) {
      const trimmed: Record<string, string> = {};
      for (const k of keys.slice(keys.length - MAX_EXT_ICON_CACHE_ENTRIES)) {
        trimmed[k] = cache[k];
      }
      localStorage.setItem(EXT_ICON_CACHE_KEY, JSON.stringify(trimmed));
      return;
    }
    localStorage.setItem(EXT_ICON_CACHE_KEY, JSON.stringify(cache));
  } catch {
    // Ignore storage quota errors
  }
}

export function getCachedExtensionIcon(sourceId: string): string | null {
  if (!sourceId) return null;
  const cache = readExtIconCache();
  return cache[sourceId] || null;
}

export function hydrateCatalogIcons(items: CatalogSourceItem[]): CatalogSourceItem[] {
  const cache = readExtIconCache();
  return items.map((item) => {
    const cached = cache[item.id];
    if (cached && cached.startsWith('data:')) {
      return { ...item, iconUrl: cached };
    }
    const rawIcon = item.iconUrl;
    if (!rawIcon) return item;
    if (isCapacitorNative() && (rawIcon.startsWith('/api/image-proxy?') || rawIcon.startsWith('/api/cover?'))) {
      return { ...item, iconUrl: unwrapProxyImageUrl(rawIcon) || null };
    }
    return {
      ...item,
      iconUrl: resolveApiUrl(rawIcon),
    };
  });
}

export async function cacheExtensionIcon(sourceId: string, iconUrl: string | null | undefined): Promise<string | null> {
  if (!sourceId || !iconUrl) return null;
  if (iconUrl.startsWith('data:')) {
    const cache = readExtIconCache();
    cache[sourceId] = iconUrl;
    writeExtIconCache(cache);
    return iconUrl;
  }
  const resolved =
    isCapacitorNative() && (iconUrl.startsWith('/api/image-proxy?') || iconUrl.startsWith('/api/cover?'))
      ? unwrapProxyImageUrl(iconUrl) || ''
      : resolveApiUrl(iconUrl);
  if (!resolved) return null;
  try {
    const res = await fetch(resolved);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size <= 0 || blob.size > 90_000) return resolved;
    const dataUrl = await new Promise<string | null>((resolve) => {
      const reader = new FileReader();
      reader.onloadend = () => resolve(typeof reader.result === 'string' ? reader.result : null);
      reader.onerror = () => resolve(null);
      reader.readAsDataURL(blob);
    });
    if (dataUrl) {
      const cache = readExtIconCache();
      cache[sourceId] = dataUrl;
      writeExtIconCache(cache);
      return dataUrl;
    }
  } catch {
    // Ignore icon caching network error
  }
  return resolved;
}

export function loadInstalledSources(): CatalogSourceItem[] {
  try {
    const raw = localStorage.getItem(INSTALLED_SOURCES_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as CatalogSourceItem[];
    if (!Array.isArray(parsed)) return [];
    return hydrateCatalogIcons(parsed);
  } catch {
    return [];
  }
}

export function saveInstalledSources(items: CatalogSourceItem[]) {
  try {
    localStorage.setItem(INSTALLED_SOURCES_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

export async function resolveAlternativeTitles(query: string): Promise<{
  query: string;
  mainTitle: string;
  alternativeTitles: string[];
}> {
  const clean = query.trim();
  if (!clean) return { query: '', mainTitle: '', alternativeTitles: [] };
  if (isCapacitorNative()) {
    try {
      return await muResolveTitlesDirect(clean);
    } catch {
      return { query: clean, mainTitle: clean, alternativeTitles: [] };
    }
  }
  try {
    return await apiFetch(`/api/web/series/resolve-titles?q=${encodeURIComponent(clean)}`);
  } catch {
    return { query: clean, mainTitle: clean, alternativeTitles: [] };
  }
}

let remoteSearchCooldownUntil = 0;

export async function searchInSource(params: {
  sourceId: string;
  pkg?: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
  sourceName?: string;
  lang?: string;
  baseUrl?: string;
  query: string;
  alternativeTitles?: string[];
  customHeaders?: SourceCustomHeaders;
  mangaId?: string;
  timeoutMs?: number;
  signal?: AbortSignal;
  onTitleAttempt?: (title: string) => void;
}): Promise<{
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
  status?: GlobalSourceSearchStatus;
  results: SourceMangaResult[];
  matchedQuery?: string;
  testedQueries?: string[];
  requiresHeaders?: boolean;
  error?: string;
  runtime?: 'native' | 'js' | 'server';
  viaCloudflareFallback?: boolean;
}> {
  const { signal, pkg, apkPath, sourceClassName, nativeSourceId, timeoutMs, onTitleAttempt, ...serverPayload } = params;
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const effectiveTimeoutMs = Math.max(1000, timeoutMs ?? 25_000);
  if (isCapacitorNative()) {
    const installedMatch = loadInstalledSources().find((s) => s.id === params.sourceId);
    const directRes = await searchSourceDirect({
      ...serverPayload,
      pkg: pkg ?? installedMatch?.pkg,
      apkPath: apkPath ?? installedMatch?.apkPath,
      sourceClassName: sourceClassName ?? installedMatch?.sourceClassName,
      nativeSourceId: nativeSourceId ?? installedMatch?.nativeSourceId,
      timeoutMs: effectiveTimeoutMs,
      signal,
      onTitleAttempt,
    });
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (directRes.results.length > 0 || directRes.status !== 'cloudflare') {
      return directRes;
    }
    if (Date.now() < remoteSearchCooldownUntil) {
      return directRes;
    }
    try {
      const remoteTimeoutMs = Math.min(3500, Math.max(1500, effectiveTimeoutMs));
      const fallbackRes = await apiFetch<typeof directRes>('/api/sources/search', {
        method: 'POST',
        body: { ...serverPayload, timeoutMs: remoteTimeoutMs },
        timeoutMs: remoteTimeoutMs,
        signal,
      });
      if (fallbackRes.results.length > 0) {
        return {
          ...fallbackRes,
          runtime: fallbackRes.runtime ?? 'server',
          viaCloudflareFallback: directRes.viaCloudflareFallback || fallbackRes.viaCloudflareFallback,
          results: fallbackRes.results.map((r) => ({
            ...r,
            coverUrl: r.coverUrl ? resolveApiUrl(r.coverUrl) : r.coverUrl,
          })),
        };
      }
    } catch {
      remoteSearchCooldownUntil = Date.now() + 60_000;
    }
    return directRes;
  }
  const res = await apiFetch<{
    sourceId: string;
    sourceName: string;
    lang: string;
    baseUrl: string;
    status?: GlobalSourceSearchStatus;
    results: SourceMangaResult[];
    matchedQuery?: string;
    testedQueries?: string[];
    requiresHeaders?: boolean;
    error?: string;
    runtime?: 'native' | 'js' | 'server';
  }>('/api/sources/search', {
    method: 'POST',
    body: { ...serverPayload, timeoutMs: effectiveTimeoutMs },
    timeoutMs: effectiveTimeoutMs + 2000,
    signal,
  });
  return {
    ...res,
    runtime: res.runtime ?? 'js',
    results: (res.results ?? []).map((r) => ({
      ...r,
      coverUrl: r.coverUrl ? resolveApiUrl(r.coverUrl) : r.coverUrl,
    })),
  };
}

export async function searchGlobalInSources(params: {
  query: string;
  alternativeTitles?: string[];
  sources: CatalogSourceItem[];
  sourceHeaders?: Record<string, SourceCustomHeaders>;
  mangaId?: string;
}): Promise<GlobalSourceSearchResponse> {
  if (isCapacitorNative()) {
    return globalSearchSourcesDirect({
      query: params.query,
      alternativeTitles: params.alternativeTitles,
      sources: params.sources,
      sourceHeaders: params.sourceHeaders,
      mangaId: params.mangaId,
    });
  }
  return apiFetch<GlobalSourceSearchResponse>('/api/sources/global-search', {
    method: 'POST',
    timeoutMs: 95000,
    body: {
      query: params.query,
      alternativeTitles: params.alternativeTitles,
      sources: params.sources.map((s) => ({
        id: s.id,
        name: s.name,
        pkg: s.pkg,
        lang: s.lang,
        baseUrl: s.baseUrl,
        iconUrl: s.iconUrl && s.iconUrl.includes('/api/') ? s.iconUrl : undefined,
        pinned: s.pinned,
        adapterSupported: s.adapterSupported,
        adapterKind: s.adapterKind,
      })),
      sourceHeaders: params.sourceHeaders,
    },
  });
}

export interface SourceChaptersResponse {
  sourceId: string;
  sourceName: string;
  baseUrl: string;
  matchedManga: SourceMangaResult | null;
  chapters: ChapterInfo[];
  requiresHeaders?: boolean;
  isFallback?: boolean;
  error?: string;
}

export async function fetchSourceChapters(params: {
  seriesId: number;
  seriesTitle: string;
  alternativeTitles?: string[];
  sourceId: string;
  baseUrl?: string;
  mangaUrl?: string;
  customHeaders?: SourceCustomHeaders;
  forceRefresh?: boolean;
  mangaId?: string;
  signal?: AbortSignal;
}): Promise<SourceChaptersResponse> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  try {
    if (isCapacitorNative()) {
      const installedMatch = loadInstalledSources().find((s) => s.id === params.sourceId);
      const directRes = await fetchSourceChaptersDirect({
        sourceId: params.sourceId,
        pkg: installedMatch?.pkg,
        apkPath: installedMatch?.apkPath,
        sourceClassName: installedMatch?.sourceClassName,
        nativeSourceId: installedMatch?.nativeSourceId,
        baseUrl: params.baseUrl,
        seriesTitle: params.seriesTitle,
        alternativeTitles: params.alternativeTitles,
        mangaUrl: params.mangaUrl,
        customHeaders: params.customHeaders,
        forceRefresh: params.forceRefresh,
      });
      if (directRes.chapters.length > 0 || !directRes.requiresHeaders || params.signal?.aborted) {
        return directRes;
      }
      try {
        const fallbackRes = await apiFetch<SourceChaptersResponse>('/api/sources/chapters', {
          method: 'POST',
          timeoutMs: 45000,
          signal: params.signal,
          body: {
            sourceId: params.sourceId,
            baseUrl: params.baseUrl,
            seriesTitle: params.seriesTitle,
            alternativeTitles: params.alternativeTitles,
            mangaUrl: params.mangaUrl,
            customHeaders: params.customHeaders,
            forceRefresh: params.forceRefresh,
          },
        });
        if (fallbackRes.chapters.length > 0) {
          return {
            ...fallbackRes,
            matchedManga: fallbackRes.matchedManga
              ? {
                  ...fallbackRes.matchedManga,
                  coverUrl: fallbackRes.matchedManga.coverUrl
                    ? resolveApiUrl(fallbackRes.matchedManga.coverUrl)
                    : fallbackRes.matchedManga.coverUrl,
                }
              : null,
          };
        }
      } catch {
        // Keep local Android result when remote fallback is unavailable
      }
      return directRes;
    }
    const res = await apiFetch<SourceChaptersResponse>('/api/sources/chapters', {
      method: 'POST',
      timeoutMs: 85000,
      signal: params.signal,
      body: {
        sourceId: params.sourceId,
        baseUrl: params.baseUrl,
        seriesTitle: params.seriesTitle,
        alternativeTitles: params.alternativeTitles,
        mangaUrl: params.mangaUrl,
        customHeaders: params.customHeaders,
        forceRefresh: params.forceRefresh,
      },
    });
    return {
      ...res,
      matchedManga: res.matchedManga
        ? {
            ...res.matchedManga,
            coverUrl: res.matchedManga.coverUrl ? resolveApiUrl(res.matchedManga.coverUrl) : res.matchedManga.coverUrl,
          }
        : null,
    };
  } catch (err) {
    return {
      sourceId: params.sourceId,
      sourceName: params.sourceId,
      baseUrl: params.baseUrl || '',
      matchedManga: null,
      chapters: [],
      error: err instanceof Error ? err.message : 'No se pudieron obtener capítulos desde la fuente.',
    };
  }
}

export async function fetchReaderPages(params: {
  seriesId: number;
  chapter: number;
  sourceId: string;
  chapterUrl?: string;
  baseUrl?: string;
  customHeaders?: SourceCustomHeaders;
  forceRefresh?: boolean;
}): Promise<ReaderPagesResult> {
  try {
    if (isCapacitorNative()) {
      const installedMatch = loadInstalledSources().find((s) => s.id === params.sourceId);
      const directRes = await fetchReaderPagesDirect({
        sourceId: params.sourceId,
        pkg: installedMatch?.pkg,
        apkPath: installedMatch?.apkPath,
        sourceClassName: installedMatch?.sourceClassName,
        nativeSourceId: installedMatch?.nativeSourceId,
        chapterUrl: params.chapterUrl,
        seriesId: params.seriesId,
        chapter: params.chapter,
        baseUrl: params.baseUrl,
        customHeaders: params.customHeaders,
        forceRefresh: params.forceRefresh,
      });
      if (directRes.pages.length > 0 || !directRes.requiresHeaders) {
        return directRes;
      }
      try {
        const fallbackRes = await apiFetch<ReaderPagesResult>('/api/sources/pages', {
          method: 'POST',
          timeoutMs: 45000,
          body: {
            sourceId: params.sourceId,
            chapterUrl: params.chapterUrl,
            seriesId: params.seriesId,
            chapter: params.chapter,
            baseUrl: params.baseUrl,
            customHeaders: params.customHeaders,
            forceRefresh: params.forceRefresh,
          },
        });
        if (fallbackRes.pages.length > 0) {
          return {
            ...fallbackRes,
            pages: fallbackRes.pages.map((p) => resolveApiUrl(p)),
          };
        }
      } catch {
        // Keep local Android result when remote fallback is unavailable
      }
      return directRes;
    }
    const res = await apiFetch<ReaderPagesResult>('/api/sources/pages', {
      method: 'POST',
      timeoutMs: 65000,
      body: {
        sourceId: params.sourceId,
        chapterUrl: params.chapterUrl,
        seriesId: params.seriesId,
        chapter: params.chapter,
        baseUrl: params.baseUrl,
        customHeaders: params.customHeaders,
        forceRefresh: params.forceRefresh,
      },
    });
    return {
      ...res,
      pages: (res.pages ?? []).map((p) => resolveApiUrl(p)),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Error de red al obtener páginas de la fuente.';
    return {
      pages: [],
      sourceId: params.sourceId,
      sourceName: params.sourceId,
      baseUrl: params.baseUrl,
      error: msg,
    };
  }
}
