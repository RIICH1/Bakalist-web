import { requestJson, HttpStatusError } from '../nativeHttp';
import { idbClear, idbGet, idbGetAllKeys, idbSet } from './idb';

export const INDEX_MIN_YEAR = 1917;
export const SEASON_KEY_PREFIX = 'season:';
export const DOTS_INDEX_KEY = 'meta:dots-by-month-v1';
export const YEAR_COUNTS_KEY = 'meta:counts-by-year-v1';
export const INDEX_META_KEY = 'meta:status-v1';
const SEASON_MONTHS = ['01', '04', '07', '10'] as const;

export interface SeasonMetaItem {
  id: number;
  title: string;
  format: string; // TV, TV_SHORT, ONA, OVA, MOVIE, SPECIAL, MUSIC
  start: string;  // YYYY-MM-DD (or '')
  end: string;    // YYYY-MM-DD (or '')
}

export type DotsByMonthMap = Record<string, number[]>; // { "1981-12": [19, 25] }

export interface SeasonIndexState {
  running: boolean;
  done: number;
  total: number;
  indexedSeasons: number;
  currentCode: string;
  error: string | null;
  completedNotice: string | null;
}

interface AniListSeasonMetaResponse {
  data?: {
    Page?: {
      pageInfo?: { hasNextPage?: boolean };
      media?: Array<{
        id: number;
        title?: { romaji?: string | null; english?: string | null } | null;
        format?: string | null;
        startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
        endDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
      }>;
    };
  };
  errors?: Array<{ message?: string }>;
}

const SEASON_META_QUERY = `
query ($page: Int!, $perPage: Int!, $startGreater: FuzzyDateInt!, $startLesser: FuzzyDateInt!) {
  Page(page: $page, perPage: $perPage) {
    pageInfo {
      hasNextPage
    }
    media(
      type: ANIME
      format_in: [TV, TV_SHORT, ONA, OVA, MOVIE, SPECIAL, MUSIC]
      startDate_greater: $startGreater
      startDate_lesser: $startLesser
      sort: POPULARITY_DESC
    ) {
      id
      title { romaji english }
      format
      startDate { year month day }
      endDate { year month day }
    }
  }
}
`;

function formatDateInt(y: number, m: number, d: number): number {
  return y * 10000 + m * 100 + d;
}

function fuzzyToYmd(fd?: { year?: number | null; month?: number | null; day?: number | null } | null): string {
  if (!fd?.year || !fd?.month || !fd?.day) return '';
  return `${fd.year}-${String(fd.month).padStart(2, '0')}-${String(fd.day).padStart(2, '0')}`;
}

export function getQuarterBounds(code: string): { startGreater: number; startLesser: number } {
  const [yStr, mStr] = code.split('-');
  const y = Number(yStr);
  const m = Number(mStr);
  const startDt = new Date(y, m - 1, 0); // day before quarter start
  const endDt = new Date(y, m + 2, 1);   // first day of next quarter
  return {
    startGreater: formatDateInt(startDt.getFullYear(), startDt.getMonth() + 1, startDt.getDate()),
    startLesser: formatDateInt(endDt.getFullYear(), endDt.getMonth() + 1, endDt.getDate()),
  };
}

export function buildAllSeasonCodes(startYear = INDEX_MIN_YEAR, endYear = new Date().getFullYear()): string[] {
  const codes: string[] = [];
  for (let y = startYear; y <= endYear; y++) {
    for (const m of SEASON_MONTHS) {
      codes.push(`${y}-${m}`);
    }
  }
  return codes;
}

export function getSeasonCodeForMonth(year: number, monthIndex0: number): string {
  const m = monthIndex0 + 1;
  const q = m <= 3 ? '01' : m <= 6 ? '04' : m <= 9 ? '07' : '10';
  return `${year}-${q}`;
}

function addDateToDotsMap(target: Map<string, Set<number>>, ymd: string): void {
  if (!ymd || ymd.length !== 10) return;
  const ym = ymd.slice(0, 7);
  const day = Number(ymd.slice(8, 10));
  if (!Number.isFinite(day) || day < 1 || day > 31) return;
  let set = target.get(ym);
  if (!set) {
    set = new Set<number>();
    target.set(ym, set);
  }
  set.add(day);
}

function serializeDotsMap(map: Map<string, Set<number>>): DotsByMonthMap {
  const obj: DotsByMonthMap = {};
  for (const [ym, set] of map.entries()) {
    obj[ym] = Array.from(set).sort((a, b) => a - b);
  }
  return obj;
}

function deserializeDotsMap(raw?: DotsByMonthMap): Map<string, Set<number>> {
  const map = new Map<string, Set<number>>();
  if (!raw || typeof raw !== 'object') return map;
  for (const [ym, days] of Object.entries(raw)) {
    if (Array.isArray(days)) {
      map.set(ym, new Set(days));
    }
  }
  return map;
}

async function fetchAniListWithRetry(
  variables: Record<string, unknown>,
  token?: string,
): Promise<AniListSeasonMetaResponse> {
  const headers: Record<string, string> = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };
  const cleanToken = token?.trim();
  if (cleanToken) {
    headers.Authorization = `Bearer ${cleanToken}`;
  }

  for (let attempt = 0; attempt < 2; attempt++) {
    try {
      const res = await requestJson<AniListSeasonMetaResponse>('https://graphql.anilist.co', {
        method: 'POST',
        headers,
        body: { query: SEASON_META_QUERY, variables },
        timeoutMs: 15000,
      });
      if (res?.errors?.length) {
        const msg = res.errors.map((e) => e.message || 'GraphQL error').join(' · ');
        if (/too many requests/i.test(msg) && attempt === 0) {
          await new Promise((r) => setTimeout(r, 3500));
          continue;
        }
        throw new Error(msg);
      }
      return res;
    } catch (err) {
      if (err instanceof HttpStatusError && err.status === 429 && attempt === 0) {
        await new Promise((r) => setTimeout(r, 3500));
        continue;
      }
      throw err;
    }
  }
  return {};
}

export async function getCachedSeasonMeta(code: string): Promise<SeasonMetaItem[] | null> {
  const cached = await idbGet<SeasonMetaItem[]>(`${SEASON_KEY_PREFIX}${code}`);
  return Array.isArray(cached) ? cached : null;
}

export async function getYearAnimeCounts(): Promise<Record<number, number>> {
  const cached = await idbGet<Record<string, number>>(YEAR_COUNTS_KEY);
  if (cached && typeof cached === 'object' && Object.keys(cached).length > 0) {
    const out: Record<number, number> = {};
    for (const [k, v] of Object.entries(cached)) {
      const y = Number(k);
      if (Number.isFinite(y) && typeof v === 'number' && v > 0) out[y] = v;
    }
    return out;
  }

  // Fallback: compute once from any already-indexed season records in IndexedDB
  const keys = (await idbGetAllKeys()).filter((k) => k.startsWith(SEASON_KEY_PREFIX));
  if (keys.length === 0) return {};
  const counts: Record<number, number> = {};
  for (const key of keys) {
    const code = key.slice(SEASON_KEY_PREFIX.length);
    const year = Number(code.split('-')[0]);
    if (!Number.isFinite(year)) continue;
    const list = await idbGet<SeasonMetaItem[]>(key);
    if (Array.isArray(list)) {
      counts[year] = (counts[year] || 0) + list.length;
    }
  }
  if (Object.keys(counts).length > 0) {
    try {
      await idbSet(YEAR_COUNTS_KEY, counts);
    } catch {
      // Ignore storage errors
    }
  }
  return counts;
}

export async function loadSeasonMeta(code: string, token?: string): Promise<SeasonMetaItem[]> {
  const existing = await getCachedSeasonMeta(code);
  if (existing) return existing;

  const { startGreater, startLesser } = getQuarterBounds(code);
  const out: SeasonMetaItem[] = [];
  let page = 1;
  let hasMore = true;

  while (hasMore && page <= 10) {
    const res = await fetchAniListWithRetry(
      { page, perPage: 50, startGreater, startLesser },
      token,
    );
    const mediaList = res?.data?.Page?.media ?? [];
    for (const m of mediaList) {
      if (!m?.id) continue;
      out.push({
        id: m.id,
        title: m.title?.english?.trim() || m.title?.romaji?.trim() || '',
        format: m.format || 'TV',
        start: fuzzyToYmd(m.startDate),
        end: fuzzyToYmd(m.endDate),
      });
    }
    hasMore = Boolean(res?.data?.Page?.pageInfo?.hasNextPage);
    page += 1;
  }

  await idbSet(`${SEASON_KEY_PREFIX}${code}`, out);
  return out;
}

type Listener = () => void;
const listeners = new Set<Listener>();
let cancelRequested = false;

let state: SeasonIndexState = {
  running: false,
  done: 0,
  total: buildAllSeasonCodes().length,
  indexedSeasons: 0,
  currentCode: '',
  error: null,
  completedNotice: null,
};

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber error
    }
  }
}

function setState(patch: Partial<SeasonIndexState>): void {
  state = { ...state, ...patch };
  emit();
}

export const seasonIndexStore = {
  getState(): SeasonIndexState {
    return state;
  },

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  async refreshCounts(): Promise<void> {
    const keys = await idbGetAllKeys();
    const indexedSeasons = keys.filter((k) => k.startsWith(SEASON_KEY_PREFIX)).length;
    const total = buildAllSeasonCodes().length;
    setState({ indexedSeasons, total });
  },

  stopDownload(): void {
    cancelRequested = true;
  },

  async clearIndex(): Promise<void> {
    if (state.running) return;
    await idbClear();
    setState({
      done: 0,
      indexedSeasons: 0,
      currentCode: '',
      error: null,
      completedNotice: 'Índice histórico eliminado.',
    });
  },

  async startDownload(token?: string): Promise<void> {
    if (state.running) return;
    cancelRequested = false;

    const codes = buildAllSeasonCodes(INDEX_MIN_YEAR, new Date().getFullYear());
    const existingKeys = new Set(await idbGetAllKeys());
    const rawDots = await idbGet<DotsByMonthMap>(DOTS_INDEX_KEY);
    const dotsMap = deserializeDotsMap(rawDots);
    const yearCounts: Record<number, number> = {
      ...((await idbGet<Record<number, number>>(YEAR_COUNTS_KEY)) || {}),
    };
    const recountYears = Object.keys(yearCounts).length === 0 && existingKeys.size > 0;

    let alreadyIndexed = 0;
    for (const c of codes) {
      if (existingKeys.has(`${SEASON_KEY_PREFIX}${c}`)) alreadyIndexed += 1;
    }

    setState({
      running: true,
      done: alreadyIndexed,
      total: codes.length,
      indexedSeasons: alreadyIndexed,
      currentCode: '',
      error: null,
      completedNotice: null,
    });

    let failedCount = 0;
    let sinceFlush = 0;

    for (let i = 0; i < codes.length; i++) {
      if (cancelRequested) break;
      const code = codes[i];
      if (existingKeys.has(`${SEASON_KEY_PREFIX}${code}`)) {
        // Ensure dotsMap / yearCounts include cached seasons stored before upgrade
        if (!rawDots || recountYears) {
          const cached = await getCachedSeasonMeta(code);
          if (cached) {
            if (recountYears) {
              const yr = Number(code.split('-')[0]);
              if (Number.isFinite(yr)) yearCounts[yr] = (yearCounts[yr] || 0) + cached.length;
            }
            if (!rawDots) {
              for (const item of cached) {
                if (item.start) addDateToDotsMap(dotsMap, item.start);
                if (item.end) addDateToDotsMap(dotsMap, item.end);
              }
            }
          }
        }
        continue;
      }

      setState({ currentCode: code });
      try {
        const items = await loadSeasonMeta(code, token);
        existingKeys.add(`${SEASON_KEY_PREFIX}${code}`);
        alreadyIndexed += 1;
        const yr = Number(code.split('-')[0]);
        if (Number.isFinite(yr)) yearCounts[yr] = (yearCounts[yr] || 0) + items.length;
        for (const item of items) {
          if (item.start) addDateToDotsMap(dotsMap, item.start);
          if (item.end) addDateToDotsMap(dotsMap, item.end);
        }
        sinceFlush += 1;
        setState({ done: alreadyIndexed, indexedSeasons: alreadyIndexed });

        if (sinceFlush >= 10) {
          await idbSet(DOTS_INDEX_KEY, serializeDotsMap(dotsMap));
          await idbSet(YEAR_COUNTS_KEY, yearCounts);
          sinceFlush = 0;
        }
      } catch (err) {
        failedCount += 1;
        console.warn(`[SeasonIndex] Failed season ${code}:`, err);
      }

      // Respect AniList rate limit (~700ms between seasons)
      if (i < codes.length - 1 && !cancelRequested) {
        await new Promise((r) => setTimeout(r, 700));
      }
    }

    try {
      await idbSet(DOTS_INDEX_KEY, serializeDotsMap(dotsMap));
      await idbSet(YEAR_COUNTS_KEY, yearCounts);
      await idbSet(INDEX_META_KEY, { updatedAt: Date.now(), indexedSeasons: alreadyIndexed });
    } catch {
      // Ignore storage errors
    }

    setState({
      running: false,
      currentCode: '',
      done: alreadyIndexed,
      indexedSeasons: alreadyIndexed,
      error:
        failedCount > 0
          ? `${failedCount} temporadas no respondieron. Puedes pulsar de nuevo para reanudar.`
          : null,
      completedNotice: cancelRequested
        ? `Descarga pausada (${alreadyIndexed}/${codes.length} temporadas guardadas).`
        : 'Índice histórico listo. El calendario ya muestra puntos en cualquier mes.',
    });
  },
};
