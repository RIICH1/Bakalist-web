import { HttpStatusError, requestJson } from './nativeHttp';
import { getOriginFlag } from './origin';
import { extractMuAgeVerification, extractMuAvatarUrl } from './sensitive';
import { extractCoverUrl } from './services/bakaupdates-covers';
import type {
  ListStatus,
  MangaOrigin,
  MyListItem,
  RankingItem,
  ReleaseItem,
  SeriesCategoryVote,
  SeriesDetail,
  SeriesItem,
  SeriesLatestRelease,
  SeriesRecommendation,
  UserProfile,
} from './types';

const MU_API_BASE = 'https://api.mangaupdates.com/v1';

export function extractMuDirectCoverUrl(raw: unknown): string | null {
  return extractCoverUrl(raw);
}

function parseSeriesId(raw: unknown): number | null {
  if (typeof raw === 'number') {
    return Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : null;
  }
  if (typeof raw !== 'string') return null;
  let s = raw.trim();
  if (!s || s === '0') return null;
  const urlMatch = s.match(/\/series\/([0-9a-zA-Z]+)(?:\/|$|\?)/);
  if (urlMatch?.[1]) s = urlMatch[1];
  if (/^\d+$/.test(s)) {
    const n = Number(s);
    return Number.isFinite(n) && n > 0 ? Math.trunc(n) : null;
  }
  if (/^[0-9a-zA-Z]{5,9}$/.test(s)) {
    const decoded = Number.parseInt(s.toLowerCase(), 36);
    return Number.isFinite(decoded) && decoded > 0 ? decoded : null;
  }
  return null;
}

function normTitle(v: string): string {
  return v
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

interface DirectMetaEntry {
  coverUrl: string | null;
  type: string;
  genres: string[];
  categories: string[];
  rating: number | null;
  publisher: string | null;
  origin: MangaOrigin;
  completed: boolean;
  cachedAt: number;
}

const directMetaCache = new Map<number, DirectMetaEntry>();
const META_TTL_MS = 12 * 60 * 60 * 1000;
const META_STORAGE_KEY = 'bakalist_mu_meta_cache_v1';
const META_MAX_ENTRIES = 600;
let directMetaLoaded = false;

function ensureDirectMetaLoaded(): void {
  if (directMetaLoaded) return;
  directMetaLoaded = true;
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(META_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, DirectMetaEntry>;
    if (!parsed || typeof parsed !== 'object') return;
    const cutoff = Date.now() - META_TTL_MS;
    for (const [key, entry] of Object.entries(parsed)) {
      const sid = Number(key);
      if (!Number.isFinite(sid) || sid <= 0 || !entry || entry.cachedAt < cutoff) continue;
      directMetaCache.set(sid, entry);
    }
  } catch {
    // Ignore storage read errors
  }
}

function persistDirectMeta(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const cutoff = Date.now() - META_TTL_MS;
    const entries = Array.from(directMetaCache.entries())
      .filter(([, v]) => v && v.cachedAt >= cutoff)
      .sort((a, b) => b[1].cachedAt - a[1].cachedAt)
      .slice(0, META_MAX_ENTRIES);
    const out: Record<string, DirectMetaEntry> = {};
    for (const [sid, meta] of entries) {
      out[String(sid)] = meta;
    }
    localStorage.setItem(META_STORAGE_KEY, JSON.stringify(out));
  } catch {
    // Ignore storage quota errors
  }
}

async function enrichMuSeriesMetaBatch(seriesIds: number[], maxCount = 120): Promise<void> {
  ensureDirectMetaLoaded();
  const now = Date.now();
  const seen = new Set<number>();
  const targets: number[] = [];

  for (const sid of seriesIds) {
    if (!sid || sid <= 0 || seen.has(sid)) continue;
    const cached = directMetaCache.get(sid);
    if (!cached || now - cached.cachedAt >= META_TTL_MS || !cached.coverUrl) {
      seen.add(sid);
      targets.push(sid);
      if (targets.length >= maxCount) break;
    }
  }

  if (targets.length === 0) return;

  for (let i = 0; i < targets.length; i += 15) {
    const batch = targets.slice(i, i + 15);
    await Promise.all(
      batch.map(async (sid) => {
        try {
          const s = await requestJson<{
            image?: unknown;
            type?: string;
            genres?: Array<{ genre?: string } | string>;
            categories?: Array<{ category?: string } | string>;
            bayesian_rating?: number;
            completed?: boolean;
            publishers?: Array<{ publisher_name?: string; type?: string }>;
            publications?: Array<{ publisher_name?: string }>;
            original_publisher?: string;
          }>(`${MU_API_BASE}/series/${sid}`, { timeoutMs: 7500 });
          const publisher =
            s.original_publisher ??
            s.publishers?.find((p) => p.type === 'Original')?.publisher_name ??
            s.publishers?.[0]?.publisher_name ??
            null;
          const resolvedGenres = (s.genres ?? [])
            .map((g) => (typeof g === 'string' ? g : g.genre))
            .filter((g): g is string => Boolean(g));
          const resolvedCategories = (s.categories ?? [])
            .map((c) => (typeof c === 'string' ? c : c.category))
            .filter((c): c is string => Boolean(c));
          const resolvedType = s.type?.trim() || 'Manga';
          const prev = directMetaCache.get(sid);
          directMetaCache.set(sid, {
            coverUrl: extractMuDirectCoverUrl(s.image) ?? extractMuDirectCoverUrl(s) ?? prev?.coverUrl ?? null,
            type: resolvedType,
            genres: resolvedGenres,
            categories: resolvedCategories,
            rating: typeof s.bayesian_rating === 'number' && s.bayesian_rating > 0 ? s.bayesian_rating : null,
            publisher,
            origin: getOriginFlag({
              type: s.type ?? resolvedType,
              publisher,
              publications: (s.publications ?? []).map((p) => p.publisher_name ?? ''),
              genres: resolvedGenres,
            }),
            completed: Boolean(s.completed),
            cachedAt: Date.now(),
          });
        } catch {
          // Skip individual failure
        }
      }),
    );
  }
  persistDirectMeta();
}

export function saveOfflinePayload(key: string, data: unknown) {
  try {
    localStorage.setItem(key, JSON.stringify({ savedAt: Date.now(), data }));
  } catch {
    // Ignore storage quota errors
  }
}

export function loadOfflinePayload<T>(key: string): T | null {
  try {
    const raw = localStorage.getItem(key);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as { savedAt?: number; data?: T };
    return parsed?.data ?? null;
  } catch {
    return null;
  }
}

async function fetchMuAuthenticatedProfileDirect(
  token: string,
  knownUserId?: number,
): Promise<{
  id: number;
  username?: string;
  avatarUrl: string | null;
  birthDate: string | null;
  muAge: number | null;
  ageVerifiedFromMu: boolean;
}> {
  const prof = await requestJson<Record<string, unknown>>(`${MU_API_BASE}/account/profile`, {
    headers: { Authorization: `Bearer ${token}` },
    timeoutMs: 9000,
  });

  const resolvedId =
    typeof prof.user_id === 'number' && prof.user_id > 0
      ? prof.user_id
      : typeof knownUserId === 'number' && knownUserId > 0
        ? knownUserId
        : 0;
  let resolvedUsername =
    typeof prof.username === 'string' && prof.username ? prof.username : undefined;
  let avatarUrl = extractMuAvatarUrl(prof);
  let ageMeta = extractMuAgeVerification(prof);

  if ((!avatarUrl || ageMeta.muAge === null) && resolvedId > 0) {
    try {
      const memberProf = await requestJson<Record<string, unknown>>(
        `${MU_API_BASE}/members/${resolvedId}`,
        {
          headers: { Authorization: `Bearer ${token}` },
          timeoutMs: 8000,
        },
      );
      if (!resolvedUsername && typeof memberProf.username === 'string' && memberProf.username) {
        resolvedUsername = memberProf.username;
      }
      if (!avatarUrl) {
        avatarUrl = extractMuAvatarUrl(memberProf);
      }
      if (ageMeta.muAge === null) {
        const memberAgeMeta = extractMuAgeVerification(memberProf);
        if (memberAgeMeta.muAge !== null) {
          ageMeta = memberAgeMeta;
        }
      }
    } catch {
      // Optional member endpoint fallback; keep profile values
    }
  }

  return {
    id: resolvedId,
    username: resolvedUsername,
    avatarUrl,
    birthDate: ageMeta.birthDate,
    muAge: ageMeta.muAge,
    ageVerifiedFromMu: ageMeta.ageVerifiedFromMu,
  };
}

export async function muLoginDirect(
  username: string,
  password: string,
): Promise<{ token: string; user: UserProfile }> {
  const data = await requestJson<{
    context?: { session_token?: string; uid?: number };
    reason?: string;
  }>(`${MU_API_BASE}/account/login`, {
    method: 'PUT',
    body: { username, password },
  });

  const sessionToken = data.context?.session_token;
  if (!sessionToken) {
    throw new Error(data.reason || 'MangaUpdates no devolvió un token de sesión válido.');
  }

  let resolvedUsername = username;
  let resolvedId = data.context?.uid ?? 0;
  let avatarUrl: string | null = null;
  let birthDate: string | null = null;
  let muAge: number | null = null;
  let ageVerifiedFromMu = false;

  try {
    const profile = await fetchMuAuthenticatedProfileDirect(sessionToken, resolvedId);
    if (profile.username) resolvedUsername = profile.username;
    if (profile.id > 0) resolvedId = profile.id;
    avatarUrl = profile.avatarUrl;
    birthDate = profile.birthDate;
    muAge = profile.muAge;
    ageVerifiedFromMu = profile.ageVerifiedFromMu;
  } catch {
    // Fail-closed: if profile could not be verified, age remains unverified
  }

  return {
    token: sessionToken,
    user: {
      id: resolvedId,
      username: resolvedUsername,
      avatarUrl,
      birthDate,
      muAge,
      ageVerifiedFromMu,
      updatedAt: Date.now(),
    },
  };
}

export async function muVerifySessionDirect(
  token: string,
  knownUserId?: number,
): Promise<{
  valid: boolean;
  user?: Partial<UserProfile>;
}> {
  try {
    const profile = await fetchMuAuthenticatedProfileDirect(token, knownUserId);
    return {
      valid: true,
      user: {
        id: profile.id > 0 ? profile.id : undefined,
        username: profile.username,
        avatarUrl: profile.avatarUrl,
        birthDate: profile.birthDate,
        muAge: profile.muAge,
        ageVerifiedFromMu: profile.ageVerifiedFromMu,
      },
    };
  } catch (err) {
    if (err instanceof HttpStatusError && err.status === 401) {
      return { valid: false };
    }
    return { valid: true };
  }
}

export async function muFetchReleasesDirect(page = 1): Promise<{
  results: ReleaseItem[];
  page: number;
  totalPages: number;
  hasMore: boolean;
}> {
  type MuReleaseResp = {
    page?: number;
    total_pages?: number;
    results?: Array<{
      record?: {
        id?: number;
        title?: string;
        chapter?: string;
        volume?: string | null;
        groups?: Array<{ name?: string }>;
        time_added?: { timestamp?: number };
        release_date?: string;
      };
      metadata?: {
        series?: {
          series_id?: number;
          title?: string;
          url?: string;
          type?: string;
          genres?: string[];
          original_publisher?: string;
        };
        user_list?: { list_type?: string | null };
      };
    }>;
  };

  const json = await requestJson<MuReleaseResp>(
    `${MU_API_BASE}/releases/days?page=${page}&perpage=100&include_metadata=true`,
    { timeoutMs: 15000 },
  );

  const items: ReleaseItem[] = (json.results ?? []).map((entry, idx) => {
    const rec = entry.record ?? {};
    const metaSeries = entry.metadata?.series ?? {};
    const ts = rec.time_added?.timestamp;
    const publishedAt = ts
      ? new Date(ts > 1_000_000_000_000 ? ts : ts * 1000).toISOString()
      : rec.release_date || new Date().toISOString();
    const sid =
      parseSeriesId(metaSeries.series_id) ??
      parseSeriesId(metaSeries.url) ??
      0;

    const rawType = metaSeries.type?.trim() || null;
    const seriesTitle = metaSeries.title ?? rec.title ?? 'Sin título';
    const genres = Array.isArray(metaSeries.genres) ? metaSeries.genres : [];

    return {
      id: rec.id ?? 10000 + idx + page * 1000,
      seriesId: sid,
      title: rec.title ?? metaSeries.title ?? 'Sin título',
      seriesTitle,
      chapter: rec.chapter ?? null,
      volume: rec.volume ?? null,
      publishedAt,
      origin: getOriginFlag({
        type: rawType,
        publisher: metaSeries.original_publisher ?? null,
        title: seriesTitle,
        genres,
      }),
      type: rawType ?? 'Manga',
      groupName: rec.groups?.[0]?.name ?? null,
      publisher: metaSeries.original_publisher ?? null,
      completed: false,
      rating: null,
      coverUrl: extractMuDirectCoverUrl(metaSeries) ?? extractMuDirectCoverUrl(entry),
      genres,
      inMyList: Boolean(entry.metadata?.user_list?.list_type),
    };
  });

  ensureDirectMetaLoaded();

  // Enrich all distinct series IDs (prioritizing missing genres/covers first)
  const orderedIds: number[] = [];
  const seenNeedIds = new Set<number>();
  const sortedForEnrich = [...items].sort((a, b) => Number(a.genres.length > 0) - Number(b.genres.length > 0));
  for (const x of sortedForEnrich) {
    if (x.seriesId <= 0 || seenNeedIds.has(x.seriesId)) continue;
    seenNeedIds.add(x.seriesId);
    orderedIds.push(x.seriesId);
  }
  await enrichMuSeriesMetaBatch(orderedIds, 120);

  // Resolve up to 8 unlinked (seriesId === 0) items by title so their covers appear too
  const unlinkedTitles = Array.from(
    new Set(
      items
        .filter((x) => x.seriesId <= 0 && x.seriesTitle && x.seriesTitle !== 'Sin título')
        .map((x) => x.seriesTitle),
    ),
  ).slice(0, 8);
  const titleMatches = new Map<string, { seriesId: number; coverUrl: string | null }>();
  if (unlinkedTitles.length > 0) {
    await Promise.all(
      unlinkedTitles.map(async (title) => {
        try {
          const searchRes = await muSearchSeriesDirect(title, 1, 3);
          const key = normTitle(title);
          const match =
            searchRes.results.find((r) => normTitle(r.title) === key) ??
            searchRes.results.find((r) => (r.alternativeTitles ?? []).some((a) => normTitle(a) === key)) ??
            searchRes.results[0];
          if (match?.seriesId) {
            titleMatches.set(key, { seriesId: match.seriesId, coverUrl: match.coverUrl });
          }
        } catch {
          // Optional lookup
        }
      }),
    );
  }

  const enriched = items.map((item) => {
    let working = item;
    if (working.seriesId <= 0 && working.seriesTitle) {
      const hit = titleMatches.get(normTitle(working.seriesTitle));
      if (hit && hit.seriesId > 0) {
        working = {
          ...working,
          seriesId: hit.seriesId,
          coverUrl: working.coverUrl ?? hit.coverUrl,
        };
      }
    }
    if (working.seriesId <= 0) return working;
    const meta = directMetaCache.get(working.seriesId);
    if (!meta) return working;
    const finalType = meta.type || working.type;
    const finalPublisher = working.publisher ?? meta.publisher;
    const finalGenres = working.genres.length > 0 ? working.genres : meta.genres;
    const finalCategories =
      working.categories && working.categories.length > 0 ? working.categories : meta.categories;
    return {
      ...working,
      coverUrl: working.coverUrl ?? meta.coverUrl,
      type: finalType,
      genres: finalGenres,
      categories: finalCategories,
      rating: working.rating ?? meta.rating,
      publisher: finalPublisher,
      origin: getOriginFlag({
        type: finalType,
        publisher: finalPublisher,
        title: working.seriesTitle,
        genres: finalGenres,
        origin: meta.origin !== 'UNKNOWN' ? meta.origin : working.origin,
      }),
      completed: working.completed || meta.completed,
    };
  });

  const totalPages = json.total_pages ?? 100;
  return {
    results: enriched,
    page: json.page ?? page,
    totalPages,
    hasMore: (json.page ?? page) < totalPages && enriched.length > 0,
  };
}

type MuSearchRecord = {
  series_id: number;
  title?: string;
  description?: string;
  image?: unknown;
  type?: string;
  genres?: Array<{ genre?: string } | string>;
  categories?: Array<{ category?: string } | string>;
  associated?: Array<{ title?: string }>;
  latest_chapter?: string | number;
  bayesian_rating?: number;
  rating_votes?: number;
  year?: string;
  completed?: boolean;
  licensed?: boolean;
  original_publisher?: string;
  serialized_in?: Array<{ publisher_name?: string }>;
};

export async function muSearchSeriesDirect(
  query = '',
  page = 1,
  perpage = 50,
  orderby?: string,
): Promise<{
  results: SeriesItem[];
  totalHits: number;
  page: number;
  hasMore: boolean;
}> {
  const payload: Record<string, unknown> = { page, perpage };
  const clean = query.trim();
  if (clean) payload.search = clean;
  if (orderby) payload.orderby = orderby;

  const json = await requestJson<{
    total_hits?: number;
    page?: number;
    results?: Array<{ record?: MuSearchRecord }>;
  }>(`${MU_API_BASE}/series/search`, {
    method: 'POST',
    body: payload,
    timeoutMs: 14000,
  });

  const results: SeriesItem[] = (json.results ?? [])
    .map((r) => r.record)
    .filter((r): r is MuSearchRecord => Boolean(r?.series_id))
    .map((r) => {
      const genres = (r.genres ?? [])
        .map((g) => (typeof g === 'string' ? g : g.genre))
        .filter((g): g is string => Boolean(g));
      const alternativeTitles = (r.associated ?? [])
        .map((a) => a.title)
        .filter((t): t is string => Boolean(t));
      const publisher = r.original_publisher ?? r.serialized_in?.[0]?.publisher_name ?? null;
      const type = r.type ?? 'Manga';
      const title = r.title ?? 'Sin título';
      return {
        seriesId: r.series_id,
        title,
        coverUrl: extractMuDirectCoverUrl(r.image),
        type,
        origin: getOriginFlag({
          type,
          publisher,
          publishers: (r.serialized_in ?? []).map((x) => x.publisher_name ?? ''),
          title,
          alternativeTitles,
          genres,
        }),
        year: r.year ?? null,
        publisher,
        genres,
        categories: (r.categories ?? [])
          .map((c) => (typeof c === 'string' ? c : c.category))
          .filter((c): c is string => Boolean(c)),
        latestChapter: r.latest_chapter != null ? String(r.latest_chapter) : null,
        bayesianRating: r.bayesian_rating ?? null,
        ratingVotes: r.rating_votes ?? null,
        status: r.completed ? 'COMPLETED' : 'ONGOING',
        completed: Boolean(r.completed),
        licensed: Boolean(r.licensed),
        alternativeTitles,
        description: r.description ?? null,
      };
    });

  return {
    results,
    totalHits: json.total_hits ?? results.length,
    page: json.page ?? page,
    hasMore: results.length >= Math.min(perpage, 25),
  };
}

export async function muFetchRankingDirect(
  mode: string,
  remoteBackendBase: string,
): Promise<RankingItem[]> {
  try {
    const upstreamJson = await requestJson<{
      results?: Array<{
        series_id?: number;
        rank?: number;
        previous_rank?: number;
        title?: string;
        type?: string;
        genres?: string[];
        bayesian_average?: number;
        total_votes?: number;
        reading_count?: number;
        cover?: { original?: string; thumb?: string };
        publishers?: string[];
        magazines?: string[];
      }>;
    }>(`${remoteBackendBase}/api/ranking?mode=${encodeURIComponent(mode)}`, {
      timeoutMs: 7000,
    });
    if (Array.isArray(upstreamJson.results) && upstreamJson.results.length > 0) {
      return upstreamJson.results
        .filter((r) => Boolean(r.series_id))
        .map((r, idx) => ({
          seriesId: r.series_id as number,
          rank: r.rank ?? idx + 1,
          previousRank: r.previous_rank ?? null,
          title: r.title ?? 'Sin título',
          coverUrl: extractMuDirectCoverUrl(r.cover?.original ?? r.cover?.thumb),
          origin: getOriginFlag({
            type: r.type ?? 'Manga',
            publishers: r.publishers ?? [],
            title: r.title ?? null,
            genres: r.genres ?? [],
          }),
          isNovel: r.type === 'Novel',
          genres: r.genres ?? [],
          type: r.type ?? 'Manga',
          publishers: r.publishers ?? [],
          magazines: r.magazines ?? [],
          rating: r.bayesian_average ?? null,
          votes: r.total_votes ?? null,
          readingCount: r.reading_count ?? null,
        }));
    }
  } catch {
    // Fallback to direct MangaUpdates REST v1 series/search ranking
  }

  const orderby = mode === 'year' ? 'year' : 'rating';
  const search = await muSearchSeriesDirect('', 1, 50, orderby);
  return search.results.map((s, idx) => ({
    seriesId: s.seriesId,
    rank: idx + 1,
    previousRank: null,
    title: s.title,
    coverUrl: s.coverUrl,
    origin: s.origin,
    isNovel: s.type === 'Novel',
    genres: s.genres,
    categories: s.categories,
    type: s.type,
    publishers: s.publisher ? [s.publisher] : [],
    magazines: [],
    rating: s.bayesianRating,
    votes: s.ratingVotes ?? null,
    readingCount: null,
  }));
}

export async function muFetchSeriesDetailDirect(
  rawId: number,
  titleHint?: string,
): Promise<SeriesDetail> {
  let id = Number.isFinite(rawId) && rawId > 0 ? Math.trunc(rawId) : 0;

  if (!id && titleHint?.trim()) {
    const clean = titleHint.trim();
    const searchRes = await muSearchSeriesDirect(clean, 1, 6);
    const key = normTitle(clean);
    const match =
      searchRes.results.find((r) => normTitle(r.title) === key) ??
      searchRes.results.find((r) => (r.alternativeTitles ?? []).some((a) => normTitle(a) === key)) ??
      searchRes.results[0];
    if (match?.seriesId) id = match.seriesId;
  }

  if (!id || id <= 0) {
    throw new Error(
      titleHint
        ? `No se encontró ficha en MangaUpdates para "${titleHint}".`
        : 'ID de serie inválido en MangaUpdates.',
    );
  }

  type MuReleaseEntry = {
    id?: number;
    chapter?: string | null;
    volume?: string | null;
    release_date?: string;
    time_added?: { as_string?: string };
    groups?: Array<{ name?: string }>;
  };

  type MuRecommendation = {
    series_id?: number;
    series_name?: string;
    series_image?: unknown;
    weight?: number;
  };

  type MuSeriesPayload = {
    series_id: number;
    title?: string;
    url?: string;
    image?: unknown;
    description?: string;
    type?: string;
    year?: string;
    status?: string;
    status_in_country_of_origin?: string;
    completed?: boolean;
    licensed?: boolean;
    bayesian_rating?: number;
    rating_votes?: number;
    forum_id?: number | null;
    last_updated?: { as_string?: string };
    rank?: {
      year?: number;
      week?: number;
      position?: {
        week?: number | null;
        month?: number | null;
        three_months?: number | null;
        six_months?: number | null;
        year?: number | null;
      };
      old_position?: {
        week?: number | null;
        month?: number | null;
        three_months?: number | null;
        six_months?: number | null;
        year?: number | null;
      };
      lists?: {
        reading?: number | null;
        wish?: number | null;
        complete?: number | null;
        unfinished?: number | null;
        custom?: number | null;
      };
    };
    latest_chapter?: string | number;
    anime?: { start?: string | null; end?: string | null };
    genres?: Array<{ genre?: string } | string>;
    categories?: Array<{ category?: string; votes?: number; votes_plus?: number; votes_minus?: number } | string>;
    authors?: Array<{ name?: string; type?: string }>;
    publishers?: Array<{ publisher_name?: string; type?: string; notes?: string }>;
    publications?: Array<{ publication_name?: string; publisher_name?: string }>;
    associated?: Array<{ title?: string }>;
    related_series?: Array<{ related_series_id?: number; related_series_name?: string; relation_type?: string }>;
    recommendations?: MuRecommendation[];
    category_recommendations?: MuRecommendation[];
    original_publisher?: string;
  };

  type MuCommentEntry = {
    record?: {
      subject?: string;
      content?: string;
      useful?: number;
      author?: { name?: string };
      time_added?: { as_string?: string };
    };
    metadata?: { author_series_rating?: number | null };
  };

  const s = await requestJson<MuSeriesPayload>(`${MU_API_BASE}/series/${id}`, { timeoutMs: 14000 });
  if (!s?.series_id) {
    throw new Error(`MangaUpdates no devolvió datos para la serie #${id}.`);
  }

  const [grpJson, cmtJson, forumJson] = await Promise.all([
    requestJson<{ group_list?: Array<{ name?: string }>; release_list?: MuReleaseEntry[] }>(
      `${MU_API_BASE}/series/${id}/groups`,
      { timeoutMs: 8000 },
    ).catch(() => null),
    requestJson<{ results?: MuCommentEntry[] }>(`${MU_API_BASE}/series/${id}/comments/search`, {
      method: 'POST',
      body: { page: 1, perpage: 10 },
      timeoutMs: 8000,
    }).catch(() => null),
    s.forum_id
      ? requestJson<{ forum_id?: number; name?: string; url?: string }>(
          `${MU_API_BASE}/forums/${s.forum_id}`,
          { timeoutMs: 6000 },
        ).catch(() => null)
      : Promise.resolve(null),
  ]);

  let rawReleases = grpJson?.release_list ?? [];
  if (rawReleases.length === 0) {
    const relFallback = await requestJson<{ results?: Array<{ record?: MuReleaseEntry }> }>(
      `${MU_API_BASE}/releases/search`,
      {
        method: 'POST',
        body: { search: String(id), search_type: 'series', page: 1, perpage: 10 },
        timeoutMs: 6000,
      },
    ).catch(() => null);
    rawReleases = (relFallback?.results ?? [])
      .map((x) => x.record)
      .filter((x): x is MuReleaseEntry => Boolean(x));
  }

  const cleanStatus = (s.status || s.status_in_country_of_origin || '')
    .replace(/\*\*/g, '')
    .replace(/\\~/g, '~')
    .replace(/\s+/g, ' ')
    .trim();

  const authorsOnly = (s.authors ?? [])
    .filter((a) => !a.type || a.type.toLowerCase() === 'author')
    .map((a) => a.name ?? '')
    .filter(Boolean);
  const artistsOnly = (s.authors ?? [])
    .filter((a) => a.type && a.type.toLowerCase() === 'artist')
    .map((a) => a.name ?? '')
    .filter(Boolean);

  const originalPublishers = (s.publishers ?? [])
    .filter((p) => !p.type || p.type.toLowerCase() === 'original')
    .map((p) => (p.notes ? `${p.publisher_name} (${p.notes})` : p.publisher_name ?? ''))
    .filter(Boolean);
  const englishPublishers = (s.publishers ?? [])
    .filter((p) => p.type && p.type.toLowerCase() === 'english')
    .map((p) => (p.notes ? `${p.publisher_name} (${p.notes})` : p.publisher_name ?? ''))
    .filter(Boolean);

  const categoryDetails: SeriesCategoryVote[] = (s.categories ?? [])
    .map((c) => {
      if (typeof c === 'string') return { name: c, votes: 1 };
      if (!c.category) return null;
      return {
        name: c.category,
        votes: c.votes ?? 1,
        votesPlus: c.votes_plus,
        votesMinus: c.votes_minus,
      };
    })
    .filter((c): c is SeriesCategoryVote => Boolean(c));

  const mapRecs = (list?: MuRecommendation[]): SeriesRecommendation[] =>
    (list ?? [])
      .filter((r) => Boolean(r.series_id && r.series_name))
      .map((r) => ({
        id: r.series_id as number,
        title: r.series_name as string,
        coverUrl: extractMuDirectCoverUrl(r.series_image),
        weight: r.weight ?? null,
      }));

  const latestReleases: SeriesLatestRelease[] = rawReleases.slice(0, 12).map((rel) => ({
    id: rel.id,
    chapter: rel.chapter ? String(rel.chapter) : rel.volume ? `Vol. ${rel.volume}` : null,
    volume: rel.volume ?? null,
    date: rel.time_added?.as_string || rel.release_date || '',
    group: (rel.groups ?? []).map((g) => g.name).filter(Boolean).join(', ') || 'Sin grupo',
  }));

  const pos = s.rank?.position;
  const oldPos = s.rank?.old_position;
  const lists = s.rank?.lists;

  const detail: SeriesDetail = {
    seriesId: s.series_id,
    title: s.title ?? 'Sin título',
    url: s.url ?? `https://www.mangaupdates.com/series.html?id=${s.series_id}`,
    coverUrl: extractMuDirectCoverUrl(s.image),
    origin: getOriginFlag({
      type: s.type ?? null,
      publisher: s.original_publisher ?? originalPublishers[0] ?? s.publishers?.[0]?.publisher_name,
      originalPublishers,
      publishers: (s.publishers ?? []).map((p) => p.publisher_name ?? ''),
      publications: (s.publications ?? []).map((p) => p.publisher_name ?? ''),
      title: s.title ?? null,
      alternativeTitles: (s.associated ?? []).map((a) => a.title ?? '').filter(Boolean),
      genres: (s.genres ?? [])
        .map((g) => (typeof g === 'string' ? g : g.genre))
        .filter((g): g is string => Boolean(g)),
    }),
    description: s.description ?? null,
    type: s.type ?? null,
    year: s.year ?? null,
    status: cleanStatus || (s.completed ? 'Completado' : 'En curso'),
    completed: Boolean(s.completed),
    licensed: Boolean(s.licensed),
    bayesianRating: typeof s.bayesian_rating === 'number' && s.bayesian_rating > 0 ? s.bayesian_rating : null,
    ratingVotes: s.rating_votes ?? null,
    rank: pos?.year ?? pos?.week ?? s.rank?.year ?? s.rank?.week ?? null,
    latestChapter: s.latest_chapter != null ? String(s.latest_chapter) : null,
    readingUsers: lists?.reading ?? null,
    anime:
      s.anime?.start || s.anime?.end ? `${s.anime.start || '?'} → ${s.anime.end || '?'}` : null,
    lastUpdated: s.last_updated?.as_string ?? null,
    forum: s.forum_id
      ? {
          id: forumJson?.forum_id ?? s.forum_id,
          name: forumJson?.name ?? null,
          url: forumJson?.url ?? null,
        }
      : null,
    genres: (s.genres ?? [])
      .map((g) => (typeof g === 'string' ? g : g.genre))
      .filter((g): g is string => Boolean(g)),
    tags: categoryDetails.map((c) => c.name),
    categoryDetails,
    authors: (s.authors ?? []).map((a) => (a.type ? `${a.name} (${a.type})` : a.name ?? '')).filter(Boolean),
    authorsOnly: Array.from(new Set(authorsOnly)),
    artistsOnly: Array.from(new Set(artistsOnly)),
    publishers: (s.publishers ?? [])
      .map((p) => (p.type ? `${p.publisher_name} (${p.type})` : p.publisher_name ?? ''))
      .filter(Boolean),
    originalPublishers: Array.from(new Set(originalPublishers)),
    englishPublishers: Array.from(new Set(englishPublishers)),
    publications: (s.publications ?? [])
      .map((p) => (p.publisher_name ? `${p.publication_name} (${p.publisher_name})` : p.publication_name))
      .filter((p): p is string => Boolean(p)),
    alternativeTitles: Array.from(
      new Set((s.associated ?? []).map((a) => a.title?.trim()).filter((t): t is string => Boolean(t))),
    ),
    related: (s.related_series ?? [])
      .filter((r) => Boolean(r.related_series_id && r.related_series_name))
      .map((r) => ({
        id: r.related_series_id as number,
        title: r.related_series_name as string,
        relation: r.relation_type ?? '',
      })),
    groups: Array.from(
      new Set((grpJson?.group_list ?? []).map((g) => g.name?.trim()).filter((n): n is string => Boolean(n))),
    ),
    latestReleases,
    recommendations: mapRecs(s.recommendations),
    categoryRecommendations: mapRecs(s.category_recommendations),
    activityStats: pos
      ? {
          week: pos.week ?? null,
          weekOld: oldPos?.week ?? null,
          month: pos.month ?? null,
          monthOld: oldPos?.month ?? null,
          threeMonths: pos.three_months ?? null,
          threeMonthsOld: oldPos?.three_months ?? null,
          sixMonths: pos.six_months ?? null,
          sixMonthsOld: oldPos?.six_months ?? null,
          year: pos.year ?? null,
          yearOld: oldPos?.year ?? null,
        }
      : null,
    listStats: lists
      ? {
          reading: lists.reading ?? null,
          wish: lists.wish ?? null,
          complete: lists.complete ?? null,
          unfinished: lists.unfinished ?? null,
          custom: lists.custom ?? null,
        }
      : null,
    comments: (cmtJson?.results ?? [])
      .filter((c) => Boolean(c.record))
      .map((c) => ({
        subject: c.record?.subject ?? '',
        author: c.record?.author?.name ?? 'Anónimo',
        date: c.record?.time_added?.as_string ?? '',
        content: c.record?.content ?? '',
        rating: c.metadata?.author_series_rating ?? null,
        useful: c.record?.useful ?? null,
      })),
  };

  saveOfflinePayload(`bakalist_cache_detail_${detail.seriesId}`, detail);
  return detail;
}

export async function muResolveTitlesDirect(query: string): Promise<{
  query: string;
  mainTitle: string;
  alternativeTitles: string[];
}> {
  const clean = query.trim();
  if (!clean) return { query: '', mainTitle: '', alternativeTitles: [] };
  const search = await muSearchSeriesDirect(clean, 1, 5);
  const key = normTitle(clean);
  const match =
    search.results.find((r) => normTitle(r.title) === key) ??
    search.results.find((r) => (r.alternativeTitles ?? []).some((a) => normTitle(a) === key)) ??
    search.results[0];

  if (!match) return { query: clean, mainTitle: clean, alternativeTitles: [] };
  let alts = match.alternativeTitles ?? [];
  if (alts.length === 0) {
    try {
      const det = await muFetchSeriesDetailDirect(match.seriesId);
      alts = det.alternativeTitles;
    } catch {
      // Keep empty
    }
  }
  const seen = new Set<string>([key]);
  const out: string[] = [];
  for (const t of [match.title, ...alts]) {
    const c = t.trim();
    const k = normTitle(c);
    if (c && k && !seen.has(k)) {
      seen.add(k);
      out.push(c);
    }
    if (out.length >= 4) break;
  }
  return { query: clean, mainTitle: match.title, alternativeTitles: out };
}

export async function muSyncMyListDirect(token: string): Promise<MyListItem[]> {
  const lists = await requestJson<Array<{ list_id: number; type?: string }>>(`${MU_API_BASE}/lists`, {
    headers: { Authorization: `Bearer ${token}` },
    timeoutMs: 12000,
  });

  const mapStatus = (t?: string): ListStatus => {
    const v = (t ?? '').toLowerCase();
    if (v === 'read' || v === 'reading') return 'READING';
    if (v === 'complete' || v === 'completed') return 'COMPLETED';
    if (v === 'hold' || v === 'on_hold') return 'ON_HOLD';
    if (v === 'unfinished' || v === 'dropped') return 'DROPPED';
    if (v === 'wish' || v === 'wishlist') return 'PLANNED';
    return 'TO_READ';
  };

  const items: MyListItem[] = [];
  for (const l of lists) {
    const searchData = await requestJson<{
      results?: Array<{
        metadata?: {
          series?: {
            series_id: number;
            title?: string;
            image?: unknown;
            type?: string;
            genres?: Array<{ genre?: string }>;
            categories?: Array<{ category?: string } | string>;
            latest_chapter?: string | number;
            bayesian_rating?: number;
            original_publisher?: string;
          };
        };
        record?: {
          series?: { id?: number; title?: string };
          status?: { chapter?: string | number; volume?: string | number };
        };
        user_rating?: number;
      }>;
    }>(`${MU_API_BASE}/lists/${l.list_id}/search`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${token}` },
      body: { page: 1, perpage: 100 },
      timeoutMs: 12000,
    }).catch(() => null);

    if (!searchData) continue;

    for (const entry of searchData.results ?? []) {
      const s = entry.metadata?.series;
      const sid = s?.series_id ?? entry.record?.series?.id;
      if (!sid) continue;
      const myGenres = (s?.genres ?? []).map((g) => g.genre).filter((g): g is string => Boolean(g));
      const myCategories = (s?.categories ?? [])
        .map((c) => (typeof c === 'string' ? c : c.category))
        .filter((c): c is string => Boolean(c));
      const myType = s?.type ?? 'Manga';
      const myTitle = s?.title ?? entry.record?.series?.title ?? 'Sin título';
      items.push({
        id: `${l.list_id}-${sid}`,
        listId: l.list_id,
        seriesId: sid,
        title: myTitle,
        coverUrl: extractMuDirectCoverUrl(s?.image) ?? extractMuDirectCoverUrl(s) ?? extractMuDirectCoverUrl(entry),
        origin: getOriginFlag({
          type: s?.type ?? null,
          publisher: s?.original_publisher ?? null,
          title: myTitle,
          genres: myGenres,
        }),
        type: myType,
        genres: myGenres,
        categories: myCategories,
        ratingMangaUpdates: s?.bayesian_rating ?? null,
        myRating: entry.user_rating ?? null,
        statusInMyList: mapStatus(l.type),
        readChapters: Number(entry.record?.status?.chapter ?? 0) || 0,
        totalChapters: s?.latest_chapter ? Number(s.latest_chapter) || null : null,
        readVolumes: Number(entry.record?.status?.volume ?? 0) || 0,
        updatedAt: Date.now(),
      });
    }
  }

  ensureDirectMetaLoaded();
  const missingCoverIds = items
    .filter((it) => it.seriesId > 0 && !it.coverUrl)
    .map((it) => it.seriesId);
  if (missingCoverIds.length > 0) {
    await enrichMuSeriesMetaBatch(missingCoverIds, 100);
  }

  return items.map((item) => {
    if (item.seriesId <= 0) return item;
    const meta = directMetaCache.get(item.seriesId);
    if (!meta) return item;
    const nextCover = item.coverUrl ?? meta.coverUrl;
    const nextGenres = item.genres.length > 0 ? item.genres : meta.genres;
    const nextCategories =
      item.categories && item.categories.length > 0 ? item.categories : meta.categories;
    const nextType = item.type && item.type !== 'Manga' ? item.type : meta.type || item.type;
    return {
      ...item,
      coverUrl: nextCover,
      type: nextType,
      genres: nextGenres,
      categories: nextCategories,
      ratingMangaUpdates: item.ratingMangaUpdates ?? meta.rating,
      origin: getOriginFlag({
        type: nextType,
        publisher: meta.publisher,
        title: item.title,
        genres: nextGenres,
        origin: meta.origin !== 'UNKNOWN' ? meta.origin : item.origin,
      }),
    };
  });
}

export async function muUpdateEntryDirect(
  token: string,
  payload: Array<{ series_id: number; list_id: number; chapter: string; status?: ListStatus }>,
): Promise<void> {
  await requestJson(`${MU_API_BASE}/lists/series/update`, {
    method: 'POST',
    headers: { Authorization: `Bearer ${token}` },
    body: payload,
    timeoutMs: 10000,
  });
}
