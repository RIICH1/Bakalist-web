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
import {
  DEFAULT_SETTINGS,
  INITIAL_RPG_STATE,
  SEED_MY_LIST,
  SEED_RANKING,
  SEED_RELEASES,
  SEED_SERIES,
  getSeedSeriesDetail,
} from './mockData';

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

export function normalizeCoverUrl(url: string | null | undefined): string | null {
  if (!url) return null;
  const trimmed = url.trim();
  if (!trimmed) return null;
  if (trimmed.startsWith('/api/cover?')) {
    try {
      const parsed = new URL(trimmed, 'http://localhost');
      const target = parsed.searchParams.get('url');
      if (target) {
        const ref = parsed.searchParams.get('referer') || 'https://www.mangaupdates.com/';
        return `/api/image-proxy?url=${encodeURIComponent(target)}&referer=${encodeURIComponent(ref)}`;
      }
    } catch {
      return trimmed;
    }
  }
  if (trimmed.startsWith('/api/') || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }
  if (/^https?:\/\//i.test(trimmed)) {
    return `/api/image-proxy?url=${encodeURIComponent(trimmed)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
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
  if (!normalized || !seriesId || seriesId <= 0 || normalized.startsWith('/api/demo-cover/')) {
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
    if (norm && !norm.startsWith('/api/demo-cover/') && item.seriesId > 0) {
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
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): UserProfile | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as UserProfile;
    const token = getStoredToken();
    return {
      ...parsed,
      isDemo: token === 'demo-token',
    };
  } catch {
    return null;
  }
}

export function saveSession(token: string, user: UserProfile) {
  localStorage.setItem(TOKEN_KEY, token);
  localStorage.setItem(USER_KEY, JSON.stringify({ ...user, isDemo: token === 'demo-token' }));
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
    const items = raw ? (JSON.parse(raw) as MyListItem[]) : SEED_MY_LIST;
    return hydrateListCovers(items);
  } catch {
    return SEED_MY_LIST;
  }
}

export function saveLocalMyList(items: MyListItem[]) {
  localStorage.setItem(MYLIST_KEY, JSON.stringify(items));
}

export function loadRpgState(): RpgState {
  try {
    const raw = localStorage.getItem(RPG_KEY);
    return raw ? (JSON.parse(raw) as RpgState) : INITIAL_RPG_STATE;
  } catch {
    return INITIAL_RPG_STATE;
  }
}

export function saveRpgState(state: RpgState) {
  localStorage.setItem(RPG_KEY, JSON.stringify(state));
}

async function apiFetch<T>(path: string, init?: RequestInit): Promise<T> {
  const token = getStoredToken();
  const headers = new Headers(init?.headers);
  headers.set('Content-Type', 'application/json');
  if (token) {
    headers.set('Authorization', `Bearer ${token}`);
  }
  const res = await fetch(path, { ...init, headers });
  if (!res.ok) {
    const body = await res.text().catch(() => '');
    let message = body || `HTTP ${res.status}`;
    try {
      const parsed = JSON.parse(body) as { error?: string; reason?: string; message?: string };
      message = parsed.error || parsed.reason || parsed.message || message;
    } catch {
      // Keep raw text
    }
    const err = new Error(message) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

export async function loginWithCredentials(username: string, password: string): Promise<{ token: string; user: UserProfile }> {
  const wasDemo = getStoredToken() === 'demo-token';
  const res = await apiFetch<{ sessionToken?: string; user?: { user_id?: number; username?: string; avatar?: { url?: string | null } } }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    },
  );
  if (!res.sessionToken || res.sessionToken === 'demo-token') {
    throw new Error('No se recibió una sesión real válida de MangaUpdates.');
  }
  if (wasDemo) {
    localStorage.removeItem(MYLIST_KEY);
  }
  const user: UserProfile = {
    id: res.user?.user_id ?? 0,
    username: res.user?.username || username,
    avatarUrl: res.user?.avatar?.url ?? null,
    updatedAt: Date.now(),
    isDemo: false,
  };
  saveSession(res.sessionToken, user);
  return { token: res.sessionToken, user };
}

export async function loginDemo(): Promise<{ token: string; user: UserProfile }> {
  const user: UserProfile = {
    id: 31877332839,
    username: 'RIICHI',
    avatarUrl: null,
    updatedAt: Date.now(),
    isDemo: true,
  };
  saveSession('demo-token', user);
  return { token: 'demo-token', user };
}

export async function verifySession(): Promise<{
  valid: boolean;
  isDemo: boolean;
  user?: Partial<UserProfile>;
}> {
  const token = getStoredToken();
  if (!token) return { valid: false, isDemo: false };
  if (token === 'demo-token') return { valid: true, isDemo: true };
  try {
    const res = await apiFetch<{
      valid: boolean;
      isDemo: boolean;
      user?: { id?: number; username?: string; avatarUrl?: string | null };
    }>('/api/auth/session');
    if (res.valid && !res.isDemo) {
      const current = getStoredUser();
      if (current) {
        const updated: UserProfile = {
          ...current,
          id: res.user?.id || current.id,
          username: res.user?.username || current.username,
          avatarUrl: res.user?.avatarUrl ?? current.avatarUrl,
          updatedAt: Date.now(),
          isDemo: false,
        };
        saveSession(token, updated);
      }
    }
    return res;
  } catch (err) {
    const status = (err as { status?: number }).status;
    if (status === 401) return { valid: false, isDemo: false };
    return { valid: true, isDemo: false };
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
    if (Array.isArray(data.results) && data.results.length > 0) {
      return {
        results: hydrateListCovers(data.results),
        page: data.page ?? page,
        totalPages: data.totalPages ?? 1,
        hasMore: Boolean(data.hasMore),
        isOfflineFallback: Boolean(data.isOfflineFallback),
      };
    }
  } catch {
    // Fallback to seed data
  }
  return {
    results: hydrateListCovers(SEED_RELEASES),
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
    // Fallback to seed data
  }
  const norm = (v: string) => v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
  const q = norm(clean);
  const filtered = q
    ? SEED_SERIES.filter(
        (s) =>
          norm(s.title).includes(q) ||
          s.genres.some((g) => norm(g).includes(q)) ||
          (s.alternativeTitles ?? []).some((a) => norm(a).includes(q)),
      )
    : SEED_SERIES;
  return {
    results: hydrateListCovers(filtered),
    totalHits: filtered.length,
    page: 1,
    hasMore: false,
    isOfflineFallback: true,
  };
}

export async function fetchRanking(mode = 'weekly'): Promise<RankingItem[]> {
  try {
    const data = await apiFetch<{ results?: RankingItem[] }>(`/api/web/ranking?mode=${encodeURIComponent(mode)}`);
    if (Array.isArray(data.results) && data.results.length > 0) {
      return hydrateListCovers(data.results);
    }
  } catch {
    // Fallback to seed data
  }
  return hydrateListCovers(SEED_RANKING);
}

export async function fetchSeriesDetail(seriesId: number, titleHint?: string): Promise<SeriesDetail> {
  try {
    const cleanHint = (titleHint ?? '').trim();
    const qs = cleanHint && !/^Serie #\d+$/.test(cleanHint) ? `?title=${encodeURIComponent(cleanHint)}` : '';
    const data = await apiFetch<SeriesDetail>(`/api/web/series/${seriesId}${qs}`);
    if (data && data.seriesId) {
      const normalized = rememberCover(data.seriesId, data.coverUrl);
      const cached = getCachedCover(data.seriesId);
      return {
        ...data,
        coverUrl: normalized && !normalized.startsWith('/api/demo-cover/') ? normalized : cached ?? normalized,
      };
    }
    throw new Error(`MangaUpdates no devolvió datos para la serie #${seriesId}.`);
  } catch (err) {
    const seed = seriesId > 0 ? getSeedSeriesDetail(seriesId) : null;
    if (seed) {
      const cached = getCachedCover(seriesId);
      return {
        ...seed,
        coverUrl: cached ?? normalizeCoverUrl(seed.coverUrl),
      };
    }
    throw err instanceof Error
      ? err
      : new Error(`No se pudo cargar la serie #${seriesId} desde MangaUpdates.`);
  }
}

export async function syncMyListFromServer(): Promise<{ items: MyListItem[]; sessionExpired?: boolean }> {
  const token = getStoredToken();
  if (!token || token === 'demo-token') {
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
  if (!token || token === 'demo-token') return;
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
      warning: 'Sin conexión al servidor. Mostrando adaptadores locales de respaldo.',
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
    return item;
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
  try {
    const res = await fetch(iconUrl);
    if (!res.ok) return null;
    const blob = await res.blob();
    if (blob.size <= 0 || blob.size > 90_000) return iconUrl;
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
  return iconUrl;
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
    return await apiFetch('/api/sources/search', {
      method: 'POST',
      body: JSON.stringify(payload),
      signal: localCtrl.signal,
    });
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
        iconUrl: s.iconUrl && s.iconUrl.startsWith('/api/') ? s.iconUrl : undefined,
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
    return await apiFetch<SourceChaptersResponse>('/api/sources/chapters', {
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
  } catch (err) {
    // Offline-first fallback when backend/network is unavailable
    let latestChapterText = '8';
    try {
      const detail = await fetchSeriesDetail(params.seriesId);
      if (detail.latestChapter) latestChapterText = detail.latestChapter;
    } catch {
      // Keep default chapter count
    }
    const maxCh = Math.min(12, Math.max(5, Number.parseInt(latestChapterText, 10) || 8));
    const latestNum = Number.parseInt(latestChapterText, 10) || maxCh;
    const fallbackChapters: ChapterInfo[] = [];
    for (let i = 0; i < maxCh; i++) {
      const num = latestNum - i;
      if (num <= 0) break;
      fallbackChapters.push({
        number: num,
        title: `Capítulo ${num} (Respaldo offline)`,
        date: 'Modo offline',
        group: 'Respaldo local',
        sourceId: params.sourceId,
      });
    }
    return {
      sourceId: params.sourceId,
      sourceName: params.sourceId,
      baseUrl: params.baseUrl || '',
      matchedManga: null,
      chapters: fallbackChapters,
      isFallback: true,
      error: `Sin conexión con la fuente (${err instanceof Error ? err.message : 'offline'}). Mostrando respaldo local.`,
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
  allowOfflineFallback?: boolean;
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
    if (res.pages.length > 0 || !params.allowOfflineFallback) {
      return res;
    }
    return {
      ...res,
      pages: Array.from({ length: 6 }, (_, idx) => `/api/demo-page/${params.seriesId}/${params.chapter}/${idx + 1}`),
      isFallback: true,
    };
  } catch (err) {
    const msg = err instanceof Error ? err.message : 'Sin conexión con el servidor';
    if (params.allowOfflineFallback) {
      return {
        pages: Array.from({ length: 6 }, (_, idx) => `/api/demo-page/${params.seriesId}/${params.chapter}/${idx + 1}`),
        sourceId: params.sourceId,
        sourceName: params.sourceId,
        baseUrl: params.baseUrl,
        isFallback: true,
        error: `Modo offline activo: ${msg}`,
      };
    }
    return {
      pages: [],
      sourceId: params.sourceId,
      sourceName: params.sourceId,
      baseUrl: params.baseUrl,
      error: msg,
    };
  }
}

