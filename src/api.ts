import type {
  AccountSettings,
  ChapterInfo,
  ListStatus,
  MyListItem,
  RankingItem,
  ReleaseItem,
  RpgState,
  SeriesDetail,
  SeriesItem,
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

export function getStoredToken(): string | null {
  return localStorage.getItem(TOKEN_KEY);
}

export function getStoredUser(): UserProfile | null {
  try {
    const raw = localStorage.getItem(USER_KEY);
    return raw ? (JSON.parse(raw) as UserProfile) : null;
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
    return raw ? { ...DEFAULT_SETTINGS, ...(JSON.parse(raw) as Partial<AccountSettings>) } : DEFAULT_SETTINGS;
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
    return raw ? (JSON.parse(raw) as MyListItem[]) : SEED_MY_LIST;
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
    const err = new Error(body || `HTTP ${res.status}`) as Error & { status?: number };
    err.status = res.status;
    throw err;
  }
  return (await res.json()) as T;
}

export async function loginWithCredentials(username: string, password: string): Promise<{ token: string; user: UserProfile }> {
  const res = await apiFetch<{ sessionToken: string; user: { user_id: number; username: string; avatar?: { url?: string | null } } }>(
    '/api/auth/login',
    {
      method: 'POST',
      body: JSON.stringify({ username, password }),
    },
  );
  const user: UserProfile = {
    id: res.user.user_id,
    username: res.user.username,
    avatarUrl: res.user.avatar?.url ?? null,
    updatedAt: Date.now(),
    isDemo: res.sessionToken === 'demo-token',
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

export async function fetchReleases(page = 0): Promise<ReleaseItem[]> {
  try {
    const data = await apiFetch<{ results?: ReleaseItem[] }>(`/api/web/releases?page=${page}`);
    if (Array.isArray(data.results) && data.results.length > 0) return data.results;
  } catch {
    // Fallback to seed data
  }
  return SEED_RELEASES;
}

export async function fetchExploreSeries(query = ''): Promise<SeriesItem[]> {
  try {
    const data = await apiFetch<{ results?: SeriesItem[] }>('/api/web/series/search', {
      method: 'POST',
      body: JSON.stringify({ search: query || undefined, page: 1, perpage: 100 }),
    });
    if (Array.isArray(data.results) && data.results.length > 0) return data.results;
  } catch {
    // Fallback to seed data
  }
  if (!query.trim()) return SEED_SERIES;
  const q = query.trim().toLowerCase();
  return SEED_SERIES.filter(
    (s) =>
      s.title.toLowerCase().includes(q) ||
      s.genres.some((g) => g.toLowerCase().includes(q)),
  );
}

export async function fetchRanking(mode = 'weekly'): Promise<RankingItem[]> {
  try {
    const data = await apiFetch<{ results?: RankingItem[] }>(`/api/web/ranking?mode=${encodeURIComponent(mode)}`);
    if (Array.isArray(data.results) && data.results.length > 0) return data.results;
  } catch {
    // Fallback to seed data
  }
  return SEED_RANKING;
}

export async function fetchSeriesDetail(seriesId: number): Promise<SeriesDetail> {
  try {
    const data = await apiFetch<SeriesDetail>(`/api/web/series/${seriesId}`);
    if (data && data.seriesId) return data;
  } catch {
    // Fallback to seed data
  }
  return getSeedSeriesDetail(seriesId);
}

export async function syncMyListFromServer(): Promise<{ items: MyListItem[]; sessionExpired?: boolean }> {
  const token = getStoredToken();
  if (!token || token === 'demo-token') {
    return { items: loadLocalMyList() };
  }
  try {
    const data = await apiFetch<{ items?: MyListItem[] }>('/api/web/mylist');
    if (Array.isArray(data.items) && data.items.length > 0) {
      saveLocalMyList(data.items);
      return { items: data.items };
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

export async function fetchSourceChapters(seriesId: number, sourceId = 'mangadex'): Promise<ChapterInfo[]> {
  const detail = await fetchSeriesDetail(seriesId);
  const maxCh = Math.min(20, Math.max(5, Number.parseInt(detail.latestChapter ?? '12', 10) || 12));
  const latestNum = Number.parseInt(detail.latestChapter ?? String(maxCh), 10) || maxCh;
  const list: ChapterInfo[] = [];
  for (let i = 0; i < maxCh; i++) {
    const num = latestNum - i;
    if (num <= 0) break;
    list.push({
      number: num,
      title: `Capítulo ${num}`,
      date: i === 0 ? 'Hoy' : `Hace ${i * 7} días`,
      group: detail.groups[0] ?? 'Scan Oficial',
      sourceId,
    });
  }
  return list;
}

export async function fetchReaderPages(seriesId: number, chapter: number): Promise<string[]> {
  return Array.from({ length: 8 }, (_, idx) => `/api/demo-page/${seriesId}/${chapter}/${idx + 1}`);
}
