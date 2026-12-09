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

export const DEFAULT_SETTINGS: AccountSettings = {
  birthDate: '1998-05-14',
  isAdult: true,
  sensitiveEnabled: true,
  sensitiveLevel: 'HIDE_EXPLICIT',
  theme: 'DARK',
  viewMode: 'LIST',
  language: 'ES',
  syncInterval: 'MANUAL',
  genrePrefs: {},
  keiyoushiRepoEnabled: true,
  keiyoushiRepoUrl: 'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb',
  autoUpdateExtensions: true,
  wifiOnly: true,
  extensionLang: 'Todos',
  preferredSourceId: 'eternalmangas',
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
const MAX_COVER_CACHE_ENTRIES = 400;
const MAX_EXT_ICON_CACHE_ENTRIES = 80;

const REMOTE_BACKEND_BASE = (
  (import.meta as unknown as { env?: Record<string, string | undefined> }).env?.VITE_API_BASE_URL ||
  'https://bakalist.onrender.com'
)
  .trim()
  .replace(/\/+$/, '');

export function isCapacitorNative(): boolean {
  if (typeof window === 'undefined') return false;
  const cap = (
    window as unknown as {
      Capacitor?: { isNativePlatform?: () => boolean; getPlatform?: () => string };
    }
  ).Capacitor;
  if (cap?.isNativePlatform) return Boolean(cap.isNativePlatform());
  if (cap?.getPlatform && cap.getPlatform() !== 'web') return true;
  const proto = window.location.protocol;
  if (proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:') return true;
  if (
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
    !window.location.port
  ) {
    return true;
  }
  return false;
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

export function normalizeCoverUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed || trimmed.startsWith('/api/demo-cover/')) return null;
  if (trimmed.startsWith('/api/cover?')) {
    try {
      const parsed = new URL(trimmed, 'http://localhost');
      const target = parsed.searchParams.get('url');
      if (target) {
        const ref = parsed.searchParams.get('referer') || 'https://www.mangaupdates.com/';
        return resolveApiUrl(`/api/image-proxy?url=${encodeURIComponent(target)}&referer=${encodeURIComponent(ref)}`);
      }
    } catch {
      return resolveApiUrl(trimmed);
    }
  }
  if (trimmed.startsWith('/api/')) {
    return resolveApiUrl(trimmed);
  }
  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return resolveApiUrl(
      `/api/image-proxy?url=${encodeURIComponent(trimmed)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`,
    );
  }
  return trimmed;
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

function hydrateListCovers<T extends { seriesId: number; coverUrl: string | null }>(items: T[]): T[] {
  const cache = readCoverCache();
  let dirty = false;
  const hydrated = items.map((item) => {
    const norm = normalizeCoverUrl(item.coverUrl);
    if (norm && item.seriesId > 0) {
      if (cache[String(item.seriesId)] !== norm) {
        cache[String(item.seriesId)] = norm;
        dirty = true;
      }
      return norm === item.coverUrl ? item : { ...item, coverUrl: norm };
    }
    const cached = item.seriesId > 0 ? normalizeCoverUrl(cache[String(item.seriesId)]) : null;
    if (cached) {
      return { ...item, coverUrl: cached };
    }
    return norm === item.coverUrl ? item : { ...item, coverUrl: norm };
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
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify(user));
}

export function clearSession() {
  localStorage.removeItem(TOKEN_KEY);
  localStorage.removeItem(USER_KEY);
}

export function loadSettings(): AccountSettings {
  try {
    const raw = localStorage.getItem(SETTINGS_KEY);
    if (!raw) return DEFAULT_SETTINGS;
    const parsed = JSON.parse(raw) as Partial<AccountSettings>;
    const merged: AccountSettings = { ...DEFAULT_SETTINGS, ...parsed };
    if (
      !merged.keiyoushiRepoUrl ||
      merged.keiyoushiRepoUrl.endsWith('/index.min.proto') ||
      merged.keiyoushiRepoUrl.endsWith('/index.min.json')
    ) {
      merged.keiyoushiRepoUrl = DEFAULT_SETTINGS.keiyoushiRepoUrl;
    }
    return merged;
  } catch {
    return DEFAULT_SETTINGS;
  }
}

export function saveSettings(settings: AccountSettings) {
  localStorage.setItem(SETTINGS_KEY, JSON.stringify(settings));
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
  localStorage.setItem(MYLIST_KEY, JSON.stringify(items));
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
  localStorage.setItem(RPG_KEY, JSON.stringify(state));
}

async function readJsonSafe<T>(res: Response, targetUrl: string): Promise<T> {
  const contentType = (res.headers.get('content-type') || '').toLowerCase();
  const isJson = contentType.includes('application/json') || contentType.includes('+json');

  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let message = '';
    if (isJson && body) {
      try {
        const parsed = JSON.parse(body) as { error?: string; reason?: string; message?: string };
        message = parsed.error || parsed.reason || parsed.message || '';
      } catch {
        // Keep fallback message
      }
    }
    if (!message) {
      if (!isJson && /<!doctype|<html/i.test(body)) {
        message = `Error de conexión: el servidor devolvió HTML (HTTP ${res.status}) en lugar de JSON (${targetUrl}).`;
      } else {
        message = body.slice(0, 220) || `HTTP ${res.status}`;
      }
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }

  if (!isJson) {
    const body = await res.text().catch(() => '');
    if (/<!doctype|<html/i.test(body) || !body.trim()) {
      throw new Error(
        `Error de conexión: el servidor devolvió HTML en lugar de JSON (${targetUrl}). Verifica la URL del backend remoto.`,
      );
    }
    try {
      return JSON.parse(body) as T;
    } catch {
      throw new Error(`El servidor no devolvió JSON válido (${contentType || 'sin content-type'}).`);
    }
  }

  return (await res.json()) as T;
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init?.headers);
  if (!headers.has('Content-Type')) {
    headers.set('Content-Type', 'application/json');
  }
  headers.set('Accept', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const targetUrl = resolveApiUrl(path);
  const res = await fetch(targetUrl, { ...init, headers });
  return readJsonSafe<T>(res, targetUrl);
}

async function loginDirectMangaUpdates(
  username: string,
  password: string,
): Promise<{ token: string; user: UserProfile }> {
  const loginUrl = 'https://api.mangaupdates.com/v1/account/login';
  const res = await fetch(loginUrl, {
    method: 'PUT',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
    },
    body: JSON.stringify({ username, password }),
  });
  const data = await readJsonSafe<{
    context?: { session_token?: string; uid?: number };
    reason?: string;
  }>(res, loginUrl);

  const sessionToken = data.context?.session_token;
  if (!sessionToken) {
    throw new Error(data.reason || 'MangaUpdates no devolvió un token de sesión válido.');
  }

  let resolvedUsername = username;
  let resolvedId = data.context?.uid ?? 0;
  let avatarUrl: string | null = null;

  try {
    const profRes = await fetch('https://api.mangaupdates.com/v1/account/profile', {
      headers: {
        Authorization: `Bearer ${sessionToken}`,
        Accept: 'application/json',
      },
    });
    if (profRes.ok) {
      const prof = await readJsonSafe<{
        user_id?: number;
        username?: string;
        avatar?: { url?: string | null };
      }>(profRes, 'https://api.mangaupdates.com/v1/account/profile');
      if (prof.username) resolvedUsername = prof.username;
      if (prof.user_id) resolvedId = prof.user_id;
      avatarUrl = prof.avatar?.url ?? null;
    }
  } catch {
    // Optional profile fetch
  }

  const user: UserProfile = {
    id: resolvedId,
    username: resolvedUsername,
    avatarUrl,
    updatedAt: Date.now(),
  };
  saveSession(sessionToken, user);
  return { token: sessionToken, user };
}

export async function loginWithCredentials(
  username: string,
  password: string,
): Promise<{ token: string; user: UserProfile }> {
  try {
    const res = await apiFetch<{
      sessionToken?: string;
      user?: { user_id?: number; username?: string; avatar?: { url?: string | null } };
    }>('/api/auth/login', {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    });

    if (!res.sessionToken) {
      throw new Error('No se recibió una sesión real válida de MangaUpdates.');
    }

    const user: UserProfile = {
      id: res.user?.user_id ?? 0,
      username: res.user?.username || username,
      avatarUrl: res.user?.avatar?.url ?? null,
      updatedAt: Date.now(),
    };
    saveSession(res.sessionToken, user);
    return { token: res.sessionToken, user };
  } catch (err) {
    const status = (err as { status?: number }).status;
    // In Capacitor native, if the remote backend failed due to network/HTML (not invalid credentials), try direct MU API
    if (isCapacitorNative() && status !== 401 && status !== 400) {
      return loginDirectMangaUpdates(username, password);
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
  try {
    const res = await apiFetch<{
      valid: boolean;
      user?: { id?: number; username?: string; avatarUrl?: string | null };
    }>('/api/auth/session');
    if (res.valid) {
      const current = getStoredUser();
      if (current) {
        const updated: UserProfile = {
          ...current,
          id: res.user?.id || current.id,
          username: res.user?.username || current.username,
          avatarUrl: res.user?.avatarUrl ?? current.avatarUrl,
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
}

export async function fetchReleases(page = 1, forceRefresh = false): Promise<ReleasesResponse> {
  try {
    const qs = new URLSearchParams({ page: String(page) });
    if (forceRefresh) qs.set('refresh', '1');
    const data = await apiFetch<Partial<ReleasesResponse>>(`/api/web/releases?${qs.toString()}`);
    if (Array.isArray(data.results)) {
      return {
        results: hydrateListCovers(data.results),
        page: data.page ?? page,
        totalPages: data.totalPages ?? 1,
        hasMore: Boolean(data.hasMore),
        isOfflineFallback: Boolean(data.isOfflineFallback),
      };
    }
  } catch {
    // Keep empty state with offline flag
  }
  return {
    results: [],
    page: 1,
    totalPages: 1,
    hasMore: false,
    isOfflineFallback: true,
  };
}

export interface ExploreSearchResponse {
  results: SeriesItem[];
  totalHits: number;
  page: number;
  hasMore: boolean;
  isOfflineFallback?: boolean;
}

export async function fetchExploreSeries(query = '', page = 1): Promise<ExploreSearchResponse> {
  const clean = query.trim();
  try {
    const data = await apiFetch<Partial<ExploreSearchResponse>>('/api/web/series/search', {
      method: 'POST',
      body: JSON.stringify({ search: clean || undefined, page, perpage: 50 }),
    });
    if (Array.isArray(data.results)) {
      return {
        results: hydrateListCovers(data.results),
        totalHits: data.totalHits ?? data.results.length,
        page: data.page ?? page,
        hasMore: Boolean(data.hasMore),
        isOfflineFallback: Boolean(data.isOfflineFallback),
      };
    }
  } catch {
    // Keep empty state with offline flag
  }
  return {
    results: [],
    totalHits: 0,
    page: 1,
    hasMore: false,
    isOfflineFallback: true,
  };
}

export async function fetchRanking(mode = 'weekly'): Promise<RankingItem[]> {
  try {
    const data = await apiFetch<{ results?: RankingItem[] }>(`/api/web/ranking?mode=${encodeURIComponent(mode)}`);
    if (Array.isArray(data.results)) {
      return hydrateListCovers(data.results);
    }
  } catch {
    // Keep empty state
  }
  return [];
}

export async function fetchSeriesDetail(seriesId: number, titleHint?: string): Promise<SeriesDetail> {
  const cleanHint = (titleHint ?? '').trim();
  const qs = cleanHint && !/^Serie #\d+$/.test(cleanHint) ? `?title=${encodeURIComponent(cleanHint)}` : '';
  const data = await apiFetch<SeriesDetail>(`/api/web/series/${seriesId}${qs}`);
  if (data && data.seriesId) {
    const normalized = rememberCover(data.seriesId, data.coverUrl);
    const cached = getCachedCover(data.seriesId);
    return {
      ...data,
      coverUrl: normalized ?? cached ?? null,
    };
  }
  throw new Error(`MangaUpdates no devolvió datos para la serie #${seriesId}.`);
}

export async function syncMyListFromServer(): Promise<{ items: MyListItem[]; sessionExpired?: boolean }> {
  const token = getStoredToken();
  if (!token) {
    return { items: loadLocalMyList() };
  }
  try {
    const data = await apiFetch<{ items?: MyListItem[] }>('/api/web/mylist');
    if (Array.isArray(data.items)) {
      const hydrated = hydrateListCovers(data.items);
      saveLocalMyList(hydrated);
      return { items: hydrated };
    }
    return { items: loadLocalMyList() };
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) {
      return { items: loadLocalMyList(), sessionExpired: true };
    }
    return { items: loadLocalMyList() };
  }
}

export async function updateEntryRemote(
  seriesId: number,
  listId: number,
  chapter: number,
  status?: ListStatus,
): Promise<void> {
  const token = getStoredToken();
  if (!token) return;
  try {
    await apiFetch('/api/lists/series/update', {
      method: 'POST',
      body: JSON.stringify([{ series_id: seriesId, list_id: listId, chapter: String(chapter), status }]),
    });
  } catch {
    // Offline-first: keep local update even if network fails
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
  const qs = new URLSearchParams();
  if (params.repoUrl) qs.set('repo', params.repoUrl);
  if (params.lang) qs.set('lang', params.lang);
  if (params.query) qs.set('q', params.query);
  if (params.refresh) qs.set('refresh', '1');
  if (params.enabled === false) qs.set('enabled', '0');

  try {
    const res = await apiFetch<CatalogResponse>(`/api/sources/catalog?${qs.toString()}`);
    return {
      ...res,
      items: hydrateCatalogIcons(res.items),
    };
  } catch {
    return {
      items: hydrateCatalogIcons([
        { id: 'eternalmangas', name: 'EternalMangas', pkg: 'builtin.es.eternalmangas', lang: 'es', baseUrl: 'https://eternalmangas.org', repoOrigin: 'Adaptador integrado', nsfw: 'SFW', adapterSupported: true, adapterKind: 'dedicated' },
        { id: 'mangasin', name: 'Mangas.in', pkg: 'builtin.es.mangasin', lang: 'es', baseUrl: 'https://m440.in', repoOrigin: 'Adaptador integrado', nsfw: 'SFW', adapterSupported: true, adapterKind: 'dedicated' },
        { id: 'anzmanga', name: 'AnzManga', pkg: 'builtin.es.anzmanga', lang: 'es', baseUrl: 'https://www.anzmanga25.com', repoOrigin: 'Adaptador integrado', nsfw: 'SFW', adapterSupported: true, adapterKind: 'dedicated' },
        { id: 'mangapill', name: 'MangaPill', pkg: 'builtin.en.mangapill', lang: 'en', baseUrl: 'https://mangapill.com', repoOrigin: 'Adaptador integrado', nsfw: 'SFW', adapterSupported: true, adapterKind: 'dedicated' },
        { id: 'weebcentral', name: 'WeebCentral', pkg: 'builtin.en.weebcentral', lang: 'en', baseUrl: 'https://weebcentral.com', repoOrigin: 'Adaptador integrado', nsfw: 'SFW', adapterSupported: true, adapterKind: 'dedicated' },
      ]),
      total: 5,
      fetchedAt: Date.now(),
      repoUrl: params.repoUrl || DEFAULT_SETTINGS.keiyoushiRepoUrl,
      offlineFallback: true,
      warning: 'Sin conexión al servidor de fuentes. Verifica la URL del backend remoto.',
    };
  }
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
    return {
      ...item,
      iconUrl: item.iconUrl ? resolveApiUrl(item.iconUrl) : item.iconUrl,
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
  const resolved = resolveApiUrl(iconUrl);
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
  try {
    return await apiFetch(`/api/web/series/resolve-titles?q=${encodeURIComponent(clean)}`);
  } catch {
    return { query: clean, mainTitle: clean, alternativeTitles: [] };
  }
}

export async function searchInSource(params: {
  sourceId: string;
  sourceName?: string;
  lang?: string;
  baseUrl?: string;
  query: string;
  alternativeTitles?: string[];
  customHeaders?: SourceCustomHeaders;
  signal?: AbortSignal;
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
}> {
  const { signal, ...payload } = params;
  const localCtrl = new AbortController();
  let timedOut = false;
  const timer = setTimeout(() => {
    timedOut = true;
    localCtrl.abort();
  }, 11000);
  const onParentAbort = () => localCtrl.abort();
  if (signal) {
    if (signal.aborted) {
      clearTimeout(timer);
      throw new DOMException('Aborted', 'AbortError');
    }
    signal.addEventListener('abort', onParentAbort, { once: true });
  }

  try {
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
    }>('/api/sources/search', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: localCtrl.signal,
    });
    return {
      ...res,
      results: (res.results ?? []).map((r) => ({
        ...r,
        coverUrl: r.coverUrl ? resolveApiUrl(r.coverUrl) : r.coverUrl,
      })),
    };
  } catch (err) {
    if (timedOut) {
      throw new Error(`Tiempo agotado (11s) al consultar ${params.sourceName || params.sourceId}.`);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    if (signal) signal.removeEventListener('abort', onParentAbort);
  }
}

export async function searchGlobalInSources(params: {
  query: string;
  alternativeTitles?: string[];
  sources: CatalogSourceItem[];
  sourceHeaders?: Record<string, SourceCustomHeaders>;
}): Promise<GlobalSourceSearchResponse> {
  return apiFetch<GlobalSourceSearchResponse>('/api/sources/global-search', {
    method: 'POST',
    body: JSON.stringify({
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
    }),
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
}): Promise<SourceChaptersResponse> {
  try {
    const res = await apiFetch<SourceChaptersResponse>('/api/sources/chapters', {
      method: 'POST',
      body: JSON.stringify({
        sourceId: params.sourceId,
        baseUrl: params.baseUrl,
        seriesTitle: params.seriesTitle,
        alternativeTitles: params.alternativeTitles,
        mangaUrl: params.mangaUrl,
        customHeaders: params.customHeaders,
      }),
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
}): Promise<ReaderPagesResult> {
  try {
    const res = await apiFetch<ReaderPagesResult>('/api/sources/pages', {
      method: 'POST',
      body: JSON.stringify({
        sourceId: params.sourceId,
        chapterUrl: params.chapterUrl,
        seriesId: params.seriesId,
        chapter: params.chapter,
        baseUrl: params.baseUrl,
        customHeaders: params.customHeaders,
      }),
    });
    return {
      ...res,
      pages: (res.pages ?? []).map((p) => resolveApiUrl(p)),
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sin conexión con el servidor';
    return {
      pages: [],
      sourceId: params.sourceId,
      sourceName: params.sourceId,
      baseUrl: params.baseUrl,
      error: msg,
    };
  }
}
