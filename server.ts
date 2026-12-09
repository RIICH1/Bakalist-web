import express from 'express';
import { createServer as createViteServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  SEED_MY_LIST,
  SEED_RANKING,
  SEED_RELEASES,
  SEED_SERIES,
  getSeedSeriesDetail,
} from './src/mockData.ts';
import type {
  CatalogSourceItem,
  MangaOrigin,
  MyListItem,
  RankingItem,
  ReleaseItem,
  SeriesCategoryVote,
  SeriesDetail,
  SeriesItem,
  SeriesLatestRelease,
  SeriesRecommendation,
  SourceCustomHeaders,
} from './src/types.ts';
import {
  fetchReaderPagesFromSite,
  fetchSourceChaptersFromSite,
  getKeiyoushiCatalog,
  globalSearchInstalledSources,
  proxyRemoteImage,
  searchSourceCatalog,
} from './src/sourcesBackend.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);

function sanitizeBaseUrl(raw?: string): string {
  const fallback = 'https://bakalist.onrender.com';
  if (!raw) return fallback;
  const mdMatch = raw.match(/\((https?:\/\/[^)\s]+)\)/i) ?? raw.match(/(https?:\/\/[^\s)\]]+)/i);
  const candidate = (mdMatch?.[1] ?? raw).trim().replace(/\/+$/, '');
  try {
    const parsed = new URL(candidate);
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString().replace(/\/+$/, '');
    }
  } catch {
    // Fallback
  }
  return fallback;
}

const UPSTREAM_BASE = sanitizeBaseUrl(process.env.API_BASE_URL);
const PORT = 3000;

const KR_PUBLISHERS = ['naver', 'lezhin', 'daum', 'toomics', 'mootoon', 'mrblue', "toyou's dream", 'bomtoon', 'kakao', 'line webtoon'];
const JP_PUBLISHERS = ['shueisha', 'kodansha', 'shogakukan', 'takeshobo', 'akita shoten', 'leed', 'ohzora', 'wani magazine', 'square enix', 'futabasha'];
const CN_PUBLISHERS = ['tencent', 'kuaikan', 'bilibili', 'yunchuang', 'xiaoxiang'];

function inferOrigin(publisher?: string | null, extra: string[] = []): MangaOrigin {
  const joined = [publisher ?? '', ...extra].join(' ').toLowerCase();
  if (KR_PUBLISHERS.some((p) => joined.includes(p))) return 'KR';
  if (JP_PUBLISHERS.some((p) => joined.includes(p))) return 'JP';
  if (CN_PUBLISHERS.some((p) => joined.includes(p))) return 'CN';
  return 'UNKNOWN';
}

function extractImageString(raw: unknown): string | null {
  if (!raw) return null;
  if (typeof raw === 'string') return raw;
  if (typeof raw === 'object') {
    const obj = raw as {
      url?: string | { original?: string; thumb?: string };
      original?: string;
      thumb?: string;
    };
    if (typeof obj.url === 'string') return obj.url;
    if (obj.url && typeof obj.url === 'object') {
      return obj.url.original ?? obj.url.thumb ?? null;
    }
    return obj.original ?? obj.thumb ?? null;
  }
  return null;
}

function resolveCoverUrl(raw?: unknown): string | null {
  const str = extractImageString(raw);
  if (!str || !str.trim()) return null;
  const trimmed = str.trim();
  if (trimmed.startsWith('/api/demo-cover/')) return trimmed;
  if (trimmed.startsWith('/api/image-proxy')) return trimmed;
  if (trimmed.startsWith('/api/cover')) {
    try {
      const parsed = new URL(trimmed, 'http://localhost');
      const inner = parsed.searchParams.get('url');
      if (inner && (inner.startsWith('http://') || inner.startsWith('https://'))) {
        return `/api/image-proxy?url=${encodeURIComponent(inner)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
      }
    } catch {
      // Keep original path
    }
    return trimmed;
  }
  const abs = trimmed.startsWith('//') ? `https:${trimmed}` : trimmed;
  if (abs.startsWith('http://') || abs.startsWith('https://')) {
    return `/api/image-proxy?url=${encodeURIComponent(abs)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
  }
  if (abs.startsWith('/image/') || abs.startsWith('image/')) {
    const muUrl = `https://cdn.mangaupdates.com${abs.startsWith('/') ? '' : '/'}${abs}`;
    return `/api/image-proxy?url=${encodeURIComponent(muUrl)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
  }
  return `${abs.startsWith('/') ? '' : '/'}${abs}`;
}

async function fetchUpstream(pathname: string, init?: RequestInit, timeoutMs = 8000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${UPSTREAM_BASE}${pathname}`, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function renderDemoCoverSvg(id: string, title: string, accent: string): string {
  const safeTitle = title.replace(/[<>&"']/g, '').slice(0, 26);
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="300" height="420" viewBox="0 0 300 420">
  <defs>
    <linearGradient id="g" x1="0" y1="0" x2="1" y2="1">
      <stop offset="0%" stop-color="#1A2233"/>
      <stop offset="100%" stop-color="#0B0F1A"/>
    </linearGradient>
  </defs>
  <rect width="300" height="420" fill="url(#g)"/>
  <circle cx="240" cy="70" r="90" fill="${accent}" fill-opacity="0.18"/>
  <circle cx="50" cy="340" r="110" fill="#2D5BFF" fill-opacity="0.14"/>
  <rect x="20" y="20" width="260" height="380" rx="14" fill="none" stroke="rgba(255,255,255,0.12)" stroke-width="2"/>
  <text x="32" y="64" fill="#6EA8FF" font-family="system-ui,sans-serif" font-size="14" font-weight="700">BAKALIST · #${id}</text>
  <text x="32" y="220" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="22" font-weight="800">${safeTitle}</text>
  <rect x="32" y="346" width="92" height="28" rx="8" fill="${accent}" fill-opacity="0.9"/>
  <text x="48" y="365" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="12" font-weight="700">MANGA</text>
</svg>`;
}

function renderDemoPageSvg(seriesId: string, chapter: string, page: string): string {
  return `<?xml version="1.0" encoding="UTF-8"?>
<svg xmlns="http://www.w3.org/2000/svg" width="800" height="1180" viewBox="0 0 800 1180">
  <rect width="800" height="1180" fill="#111827"/>
  <rect x="30" y="30" width="740" height="340" rx="10" fill="#1A2233" stroke="#2D5BFF" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="30" y="395" width="355" height="360" rx="10" fill="#1A2233" stroke="#8B5CF6" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="415" y="395" width="355" height="360" rx="10" fill="#1A2233" stroke="#6EA8FF" stroke-opacity="0.45" stroke-width="2"/>
  <rect x="30" y="780" width="740" height="360" rx="10" fill="#1A2233" stroke="rgba(255,255,255,0.15)" stroke-width="2"/>
  <text x="400" y="210" text-anchor="middle" fill="#FFFFFF" font-family="system-ui,sans-serif" font-size="32" font-weight="700">Serie #${seriesId} · Capítulo ${chapter}</text>
  <text x="400" y="585" text-anchor="middle" fill="#8A93A6" font-family="system-ui,sans-serif" font-size="24">Página ${page} de 8</text>
  <text x="400" y="965" text-anchor="middle" fill="#6EA8FF" font-family="system-ui,sans-serif" font-size="20">Modo Lector BakaList</text>
</svg>`;
}

async function startServer() {
  const app = express();
  app.use(express.json());

  app.get('/api/demo-cover/:id', (req, res) => {
    const id = req.params.id;
    const found = SEED_SERIES.find((s) => String(s.seriesId) === id);
    const title = found?.title ?? `Serie ${id}`;
    const accent = found?.origin === 'KR' ? '#8B5CF6' : found?.origin === 'CN' ? '#EF4444' : '#2D5BFF';
    res.setHeader('Content-Type', 'image/svg+xml');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(renderDemoCoverSvg(id, title, accent));
  });

  app.get('/api/demo-page/:seriesId/:chapter/:page', (req, res) => {
    res.setHeader('Content-Type', 'image/svg+xml');
    res.send(renderDemoPageSvg(req.params.seriesId, req.params.chapter, req.params.page));
  });

  app.get('/api/cover', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url : '';
    if (!rawUrl || !rawUrl.startsWith('http')) {
      res.status(400).json({ error: 'URL de portada inválida' });
      return;
    }
    const result = await proxyRemoteImage({
      url: rawUrl,
      referer: 'https://www.mangaupdates.com/',
    });
    if (!result.ok || !result.buffer) {
      res.status(result.status || 502).end();
      return;
    }
    res.setHeader('Content-Type', result.contentType || 'image/jpeg');
    res.setHeader('Cache-Control', 'public, max-age=86400');
    res.send(result.buffer);
  });

  app.get('/api/image-proxy', async (req, res) => {
    const url = typeof req.query.url === 'string' ? req.query.url : '';
    const referer = typeof req.query.referer === 'string' ? req.query.referer : undefined;
    const hkey = typeof req.query.hkey === 'string' ? req.query.hkey : undefined;
    const result = await proxyRemoteImage({ url, referer, hkey });
    if (!result.ok || !result.buffer) {
      res.status(result.status || 502).json({
        error: result.error || 'No se pudo cargar la imagen',
        requiresHeaders: Boolean(result.requiresHeaders),
      });
      return;
    }
    res.setHeader('Content-Type', result.contentType || 'image/jpeg');
    res.setHeader('Cache-Control', hkey ? 'private, max-age=1800' : 'public, max-age=86400');
    res.send(result.buffer);
  });

  app.get('/api/sources/catalog', async (req, res) => {
    const repoUrl = typeof req.query.repo === 'string' ? req.query.repo : undefined;
    const lang = typeof req.query.lang === 'string' ? req.query.lang : 'Todos';
    const query = typeof req.query.q === 'string' ? req.query.q : '';
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true';
    const enabled = req.query.enabled !== '0' && req.query.enabled !== 'false';
    const catalog = await getKeiyoushiCatalog({ repoUrl, lang, query, forceRefresh, enabled });
    res.json(catalog);
  });

  app.post('/api/sources/search', async (req, res) => {
    const body = (req.body ?? {}) as {
      sourceId?: string;
      sourceName?: string;
      lang?: string;
      baseUrl?: string;
      query?: string;
      alternativeTitles?: string[];
      customHeaders?: SourceCustomHeaders;
    };
    const result = await searchSourceCatalog({
      sourceId: body.sourceId || 'eternalmangas',
      sourceName: body.sourceName,
      lang: body.lang,
      baseUrl: body.baseUrl,
      query: body.query || '',
      alternativeTitles: Array.isArray(body.alternativeTitles) ? body.alternativeTitles : undefined,
      customHeaders: body.customHeaders,
    });
    res.json(result);
  });

  app.post('/api/sources/global-search', async (req, res) => {
    const body = (req.body ?? {}) as {
      query?: string;
      alternativeTitles?: string[];
      sources?: CatalogSourceItem[];
      sourceHeaders?: Record<string, SourceCustomHeaders>;
      concurrency?: number;
    };
    const query = typeof body.query === 'string' ? body.query.trim() : '';
    const sources = Array.isArray(body.sources) ? body.sources.filter((s) => Boolean(s?.id && s?.baseUrl)) : [];
    if (!query || sources.length === 0) {
      res.json({ query, groups: [], totalResults: 0 });
      return;
    }
    const result = await globalSearchInstalledSources({
      query,
      alternativeTitles: Array.isArray(body.alternativeTitles) ? body.alternativeTitles : undefined,
      sources: sources.slice(0, 40),
      sourceHeaders: body.sourceHeaders,
      concurrency: body.concurrency,
    });
    res.json(result);
  });

  app.post('/api/sources/chapters', async (req, res) => {
    const body = (req.body ?? {}) as {
      sourceId?: string;
      baseUrl?: string;
      seriesTitle?: string;
      alternativeTitles?: string[];
      mangaUrl?: string;
      customHeaders?: SourceCustomHeaders;
    };
    const result = await fetchSourceChaptersFromSite({
      sourceId: body.sourceId || 'eternalmangas',
      baseUrl: body.baseUrl,
      seriesTitle: body.seriesTitle || '',
      alternativeTitles: body.alternativeTitles,
      mangaUrl: body.mangaUrl,
      customHeaders: body.customHeaders,
    });
    res.json(result);
  });

  app.post('/api/sources/pages', async (req, res) => {
    const body = (req.body ?? {}) as {
      sourceId?: string;
      chapterUrl?: string;
      seriesId?: number;
      chapter?: number;
      baseUrl?: string;
      customHeaders?: SourceCustomHeaders;
    };
    const result = await fetchReaderPagesFromSite({
      sourceId: body.sourceId || 'eternalmangas',
      chapterUrl: body.chapterUrl,
      seriesId: body.seriesId,
      chapter: body.chapter,
      baseUrl: body.baseUrl,
      customHeaders: body.customHeaders,
    });
    res.json(result);
  });

const MU_API_BASE = 'https://api.mangaupdates.com/v1';

async function fetchMuDirect(pathname: string, init?: RequestInit, timeoutMs = 12000): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(`${MU_API_BASE}${pathname}`, {
      ...init,
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

  app.post('/api/auth/login', async (req, res) => {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!username || !password) {
      res.status(400).json({ error: 'Usuario y contraseña requeridos.' });
      return;
    }

    try {
      const upstream = await fetchUpstream(
        '/api/auth/login',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        },
        15000,
      );
      const text = await upstream.text();
      if (upstream.status < 500) {
        res.status(upstream.status).type('application/json').send(text);
        return;
      }
    } catch {
      // Fallback to direct MangaUpdates v1 API login
    }

    try {
      const muRes = await fetchMuDirect(
        '/account/login',
        {
          method: 'PUT',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ username, password }),
        },
        15000,
      );
      const muData = (await muRes.json()) as {
        context?: { session_token?: string; uid?: number };
        reason?: string;
      };
      if (!muRes.ok || !muData.context?.session_token) {
        res.status(muRes.status === 200 ? 401 : muRes.status).json({
          error: muData.reason || 'Credenciales inválidas en MangaUpdates.',
        });
        return;
      }

      const token = muData.context.session_token;
      let resolvedUsername = username;
      let resolvedId = muData.context.uid ?? 0;
      let avatarUrl: string | null = null;
      try {
        const profRes = await fetchMuDirect('/account/profile', {
          headers: { Authorization: `Bearer ${token}` },
        });
        if (profRes.ok) {
          const prof = (await profRes.json()) as {
            user_id?: number;
            username?: string;
            avatar?: { url?: string | null };
          };
          if (prof.username) resolvedUsername = prof.username;
          if (prof.user_id) resolvedId = prof.user_id;
          avatarUrl = prof.avatar?.url ?? null;
        }
      } catch {
        // Ignore optional profile enrichment failure
      }

      res.json({
        sessionToken: token,
        user: {
          user_id: resolvedId,
          username: resolvedUsername,
          avatar: avatarUrl ? { url: avatarUrl } : null,
        },
      });
    } catch (err) {
      res.status(502).json({
        error: `No se pudo conectar con MangaUpdates (${err instanceof Error ? err.message : 'red'}).`,
      });
    }
  });

  app.get('/api/auth/session', async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth) {
      res.status(401).json({ valid: false, error: 'Sin token de sesión' });
      return;
    }
    if (auth === 'Bearer demo-token') {
      res.json({ valid: true, isDemo: true });
      return;
    }
    try {
      const profRes = await fetchMuDirect('/account/profile', {
        headers: { Authorization: auth },
      }, 10000);
      if (profRes.status === 401) {
        res.status(401).json({ valid: false, error: 'Sesión expirada' });
        return;
      }
      if (profRes.ok) {
        const prof = (await profRes.json()) as {
          user_id?: number;
          username?: string;
          avatar?: { url?: string | null };
        };
        res.json({
          valid: true,
          isDemo: false,
          user: {
            id: prof.user_id,
            username: prof.username,
            avatarUrl: prof.avatar?.url ?? null,
          },
        });
        return;
      }
    } catch {
      // Keep local active session if offline
    }
    res.json({ valid: true, isDemo: false, offline: true });
  });

  interface CachedSeriesMeta {
    coverUrl: string | null;
    type: string;
    genres: string[];
    rating: number | null;
    publisher: string | null;
    origin: MangaOrigin;
    completed: boolean;
    cachedAt: number;
  }

  const seriesMetaCache = new Map<number, CachedSeriesMeta>();
  const titleToSeriesCache = new Map<string, { seriesId: number; title: string; coverUrl: string | null; cachedAt: number }>();
  const releasesPageCache = new Map<number, { payload: unknown; cachedAt: number }>();
  const META_CACHE_TTL_MS = 30 * 60 * 1000;
  const RELEASES_CACHE_TTL_MS = 2 * 60 * 1000;

  function parseSeriesIdentifier(raw: unknown): number | null {
    if (typeof raw === 'number') {
      return Number.isFinite(raw) && raw > 0 ? Math.trunc(raw) : null;
    }
    if (typeof raw !== 'string') return null;
    let s = raw.trim();
    if (!s || s === '0') return null;
    const urlMatch = s.match(/\/series\/([0-9a-zA-Z]+)(?:\/|$|\?)/);
    if (urlMatch?.[1]) {
      s = urlMatch[1];
    }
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

  function normMatchTitle(v: string): string {
    return v
      .toLowerCase()
      .normalize('NFD')
      .replace(/[\u0300-\u036f]/g, '')
      .replace(/[^\p{L}\p{N}\s]/gu, ' ')
      .replace(/\s+/g, ' ')
      .trim();
  }

  async function resolveSeriesByTitleOrUrl(
    title?: string,
    url?: string,
  ): Promise<{ seriesId: number; title: string; coverUrl: string | null } | null> {
    const fromUrl = parseSeriesIdentifier(url);
    if (fromUrl) {
      return { seriesId: fromUrl, title: title || '', coverUrl: null };
    }
    const clean = (title || '').trim();
    if (!clean) return null;
    const key = normMatchTitle(clean);
    if (!key) return null;

    const cached = titleToSeriesCache.get(key);
    if (cached && Date.now() - cached.cachedAt < META_CACHE_TTL_MS) {
      return cached.seriesId > 0 ? cached : null;
    }

    try {
      const searchRes = await fetchMuDirect(
        '/series/search',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ search: clean, perpage: 6 }),
        },
        9000,
      );
      if (!searchRes.ok) return null;
      const json = (await searchRes.json()) as {
        results?: Array<{
          record?: {
            series_id?: number;
            title?: string;
            image?: unknown;
            associated?: Array<{ title?: string }>;
          };
        }>;
      };
      const records = (json.results ?? []).map((r) => r.record).filter((r): r is NonNullable<typeof r> => Boolean(r?.series_id));
      const exact =
        records.find((r) => normMatchTitle(r.title || '') === key) ??
        records.find((r) => (r.associated ?? []).some((a) => normMatchTitle(a.title || '') === key)) ??
        records[0];

      if (!exact?.series_id) {
        titleToSeriesCache.set(key, { seriesId: 0, title: clean, coverUrl: null, cachedAt: Date.now() });
        return null;
      }

      const resolved = {
        seriesId: exact.series_id,
        title: exact.title || clean,
        coverUrl: resolveCoverUrl(exact.image),
        cachedAt: Date.now(),
      };
      if (titleToSeriesCache.size > 500) titleToSeriesCache.clear();
      titleToSeriesCache.set(key, resolved);
      return resolved;
    } catch {
      return null;
    }
  }

  async function enrichReleasesItems(items: ReleaseItem[]): Promise<ReleaseItem[]> {
    const now = Date.now();
    const needMetaIds: number[] = [];
    const seenMeta = new Set<number>();

    for (const item of items) {
      if (item.seriesId > 0 && !seenMeta.has(item.seriesId)) {
        const cached = seriesMetaCache.get(item.seriesId);
        const validCache = cached && now - cached.cachedAt < META_CACHE_TTL_MS;
        if (!validCache && (!item.coverUrl || item.genres.length === 0)) {
          seenMeta.add(item.seriesId);
          needMetaIds.push(item.seriesId);
        }
      }
    }

    const batchTargets = needMetaIds.slice(0, 120);
    for (let i = 0; i < batchTargets.length; i += 16) {
      const slice = batchTargets.slice(i, i + 16);
      await Promise.all(
        slice.map(async (sid) => {
          try {
            const res = await fetchMuDirect(`/series/${sid}`, undefined, 7000);
            if (!res.ok) return;
            const s = (await res.json()) as {
              image?: unknown;
              type?: string;
              genres?: Array<{ genre?: string } | string>;
              bayesian_rating?: number;
              completed?: boolean;
              publishers?: Array<{ publisher_name?: string; type?: string }>;
              publications?: Array<{ publisher_name?: string }>;
              original_publisher?: string;
            };
            const publisher =
              s.original_publisher ??
              s.publishers?.find((p) => p.type === 'Original')?.publisher_name ??
              s.publishers?.[0]?.publisher_name ??
              null;
            const meta: CachedSeriesMeta = {
              coverUrl: resolveCoverUrl(s.image),
              type: s.type ?? 'Manga',
              genres: (s.genres ?? [])
                .map((g) => (typeof g === 'string' ? g : g.genre))
                .filter((g): g is string => Boolean(g)),
              rating: typeof s.bayesian_rating === 'number' && s.bayesian_rating > 0 ? s.bayesian_rating : null,
              publisher,
              origin: inferOrigin(
                publisher,
                (s.publications ?? []).map((p) => p.publisher_name ?? ''),
              ),
              completed: Boolean(s.completed),
              cachedAt: Date.now(),
            };
            if (seriesMetaCache.size > 1200) seriesMetaCache.clear();
            seriesMetaCache.set(sid, meta);
          } catch {
            // Skip failed single series enrichment
          }
        }),
      );
    }

    // Resolve up to 8 unlinked (seriesId === 0) items by title
    const unlinkedTitles = Array.from(
      new Set(
        items
          .filter((x) => x.seriesId <= 0 && x.seriesTitle && x.seriesTitle !== 'Sin título')
          .map((x) => x.seriesTitle),
      ),
    ).slice(0, 8);
    if (unlinkedTitles.length > 0) {
      await Promise.all(unlinkedTitles.map((t) => resolveSeriesByTitleOrUrl(t)));
    }

    return items.map((item) => {
      let updated = item;
      if (updated.seriesId <= 0 && updated.seriesTitle) {
        const hit = titleToSeriesCache.get(normMatchTitle(updated.seriesTitle));
        if (hit && hit.seriesId > 0) {
          updated = {
            ...updated,
            seriesId: hit.seriesId,
            coverUrl: updated.coverUrl ?? hit.coverUrl,
          };
        }
      }
      if (updated.seriesId > 0) {
        const meta = seriesMetaCache.get(updated.seriesId);
        if (meta && now - meta.cachedAt < META_CACHE_TTL_MS) {
          updated = {
            ...updated,
            coverUrl: updated.coverUrl ?? meta.coverUrl,
            type: updated.type === 'Manga' && meta.type ? meta.type : updated.type,
            genres: updated.genres.length > 0 ? updated.genres : meta.genres,
            rating: updated.rating ?? meta.rating,
            publisher: updated.publisher ?? meta.publisher,
            origin: updated.origin === 'UNKNOWN' ? meta.origin : updated.origin,
            completed: updated.completed || meta.completed,
          };
        }
      }
      return updated;
    });
  }

  app.get('/api/web/releases', async (req, res) => {
    const reqPage = Number(req.query.page ?? 0) || 0;
    const upstreamPage = reqPage <= 0 ? 1 : reqPage;
    const forceRefresh = req.query.refresh === '1';

    const cachedPage = releasesPageCache.get(upstreamPage);
    if (!forceRefresh && cachedPage && Date.now() - cachedPage.cachedAt < RELEASES_CACHE_TTL_MS) {
      res.json(cachedPage.payload);
      return;
    }

    type UpstreamReleaseJson = {
      page?: number;
      total_pages?: number;
      total_hits?: number;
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
        series_details?: {
          series_id?: number;
          type?: string;
          original_publisher?: string;
          serialized_in?: Array<{ publisher_name?: string }>;
          bayesian_rating?: number;
          completed?: boolean;
          genres?: string[];
        };
        cover?: { original?: string; thumb?: string };
      }>;
    };

    const mapReleases = (json: UpstreamReleaseJson): ReleaseItem[] =>
      (json.results ?? []).map((entry, idx) => {
        const rec = entry.record ?? {};
        const det = entry.series_details ?? {};
        const metaSeries = entry.metadata?.series ?? {};
        const ts = rec.time_added?.timestamp;
        const publishedAt = ts
          ? new Date(ts > 1_000_000_000_000 ? ts : ts * 1000).toISOString()
          : rec.release_date || new Date().toISOString();
        const publisher = det.original_publisher ?? metaSeries.original_publisher ?? null;
        const origin = inferOrigin(
          publisher,
          (det.serialized_in ?? []).map((x) => x.publisher_name ?? ''),
        );
        const genres = Array.isArray(det.genres)
          ? det.genres
          : Array.isArray(metaSeries.genres)
            ? metaSeries.genres
            : [];
        const resolvedSid =
          parseSeriesIdentifier(det.series_id) ??
          parseSeriesIdentifier(metaSeries.series_id) ??
          parseSeriesIdentifier(metaSeries.url) ??
          0;

        return {
          id: rec.id ?? 10000 + idx + upstreamPage * 1000,
          seriesId: resolvedSid,
          title: rec.title ?? metaSeries.title ?? 'Sin título',
          seriesTitle: metaSeries.title ?? rec.title ?? 'Sin título',
          chapter: rec.chapter ?? null,
          volume: rec.volume ?? null,
          publishedAt,
          origin,
          type: det.type ?? metaSeries.type ?? 'Manga',
          groupName: rec.groups?.[0]?.name ?? null,
          publisher,
          completed: Boolean(det.completed),
          rating: typeof det.bayesian_rating === 'number' && det.bayesian_rating > 0 ? det.bayesian_rating : null,
          coverUrl: resolveCoverUrl(entry.cover?.original ?? entry.cover?.thumb),
          genres,
          inMyList: Boolean(entry.metadata?.user_list?.list_type),
        };
      });

    try {
      const upstream = await fetchUpstream(`/api/releases?page=${upstreamPage}`, undefined, 18000);
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      const json = (await upstream.json()) as UpstreamReleaseJson;
      const mapped = mapReleases(json);
      const results = await enrichReleasesItems(mapped);
      const totalPages = json.total_pages ?? 100;
      const payload = {
        results,
        page: json.page ?? upstreamPage,
        totalPages,
        hasMore: (json.page ?? upstreamPage) < totalPages && results.length > 0,
      };
      if (releasesPageCache.size > 20) releasesPageCache.clear();
      releasesPageCache.set(upstreamPage, { payload, cachedAt: Date.now() });
      res.json(payload);
      return;
    } catch {
      try {
        const muRes = await fetchMuDirect(
          `/releases/days?page=${upstreamPage}&perpage=100&include_metadata=true`,
          undefined,
          14000,
        );
        if (!muRes.ok) throw new Error(`MU HTTP ${muRes.status}`);
        const json = (await muRes.json()) as UpstreamReleaseJson;
        const mapped = mapReleases(json);
        const results = await enrichReleasesItems(mapped);
        const totalPages = json.total_pages ?? 100;
        const payload = {
          results,
          page: json.page ?? upstreamPage,
          totalPages,
          hasMore: (json.page ?? upstreamPage) < totalPages && results.length > 0,
        };
        if (releasesPageCache.size > 20) releasesPageCache.clear();
        releasesPageCache.set(upstreamPage, { payload, cachedAt: Date.now() });
        res.json(payload);
        return;
      } catch {
        res.json({
          results: SEED_RELEASES,
          page: 1,
          totalPages: 1,
          hasMore: false,
          isOfflineFallback: true,
        });
      }
    }
  });

  app.post('/api/web/series/search', async (req, res) => {
    const reqBody = (req.body ?? {}) as { search?: string; page?: number; perpage?: number; orderby?: string };
    const cleanSearch = typeof reqBody.search === 'string' ? reqBody.search.trim() : '';
    const page = Number(reqBody.page ?? 1) || 1;
    const perpage = Number(reqBody.perpage ?? 50) || 50;
    const payload: Record<string, unknown> = { page, perpage };
    if (cleanSearch) payload.search = cleanSearch;
    if (reqBody.orderby) payload.orderby = reqBody.orderby;

    type SearchRecord = {
      series_id: number;
      title?: string;
      description?: string;
      image?: string | { url?: { original?: string; thumb?: string } };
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
    type SearchJson = {
      total_hits?: number;
      page?: number;
      per_page?: number;
      results?: Array<{ record?: SearchRecord }>;
    };

    const mapSearch = (json: SearchJson): SeriesItem[] =>
      (json.results ?? [])
        .map((r) => r.record)
        .filter((r): r is SearchRecord => Boolean(r && r.series_id))
        .map((r) => {
          const img = typeof r.image === 'string' ? r.image : r.image?.url?.original ?? r.image?.url?.thumb ?? null;
          const genres = (r.genres ?? [])
            .map((g) => (typeof g === 'string' ? g : g.genre))
            .filter((g): g is string => Boolean(g));
          const categories = (r.categories ?? [])
            .map((c) => (typeof c === 'string' ? c : c.category))
            .filter((c): c is string => Boolean(c));
          const alternativeTitles = (r.associated ?? [])
            .map((a) => a.title)
            .filter((t): t is string => Boolean(t));
          return {
            seriesId: r.series_id,
            title: r.title ?? 'Sin título',
            coverUrl: resolveCoverUrl(img),
            type: r.type ?? 'Manga',
            origin: inferOrigin(
              r.original_publisher,
              (r.serialized_in ?? []).map((x) => x.publisher_name ?? ''),
            ),
            year: r.year ?? null,
            publisher: r.original_publisher ?? r.serialized_in?.[0]?.publisher_name ?? null,
            genres,
            categories,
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

    try {
      const upstream = await fetchUpstream(
        '/api/series/search',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify(payload),
        },
        12000,
      );
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      const json = (await upstream.json()) as SearchJson;
      const results = mapSearch(json);
      res.json({
        results,
        totalHits: json.total_hits ?? results.length,
        page: json.page ?? page,
        hasMore: results.length >= Math.min(perpage, 25) && (json.total_hits ?? 0) > page * results.length,
      });
      return;
    } catch {
      try {
        const muRes = await fetchMuDirect(
          '/series/search',
          {
            method: 'POST',
            headers: { 'Content-Type': 'application/json' },
            body: JSON.stringify(payload),
          },
          12000,
        );
        if (!muRes.ok) throw new Error(`MU HTTP ${muRes.status}`);
        const json = (await muRes.json()) as SearchJson;
        const results = mapSearch(json);
        res.json({
          results,
          totalHits: json.total_hits ?? results.length,
          page: json.page ?? page,
          hasMore: results.length >= Math.min(perpage, 25),
        });
        return;
      } catch {
        const norm = (v: string) =>
          v.toLowerCase().normalize('NFD').replace(/[\u0300-\u036f]/g, '');
        const q = norm(cleanSearch);
        const filtered = q
          ? SEED_SERIES.filter(
              (s) =>
                norm(s.title).includes(q) ||
                s.genres.some((g) => norm(g).includes(q)) ||
                (s.alternativeTitles ?? []).some((a) => norm(a).includes(q)),
            )
          : SEED_SERIES;
        res.json({
          results: filtered,
          totalHits: filtered.length,
          page: 1,
          hasMore: false,
          isOfflineFallback: true,
        });
      }
    }
  });

  app.get('/api/web/ranking', async (req, res) => {
    const mode = String(req.query.mode ?? 'weekly');
    try {
      const upstream = await fetchUpstream(`/api/ranking?mode=${encodeURIComponent(mode)}`);
      if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
      const json = (await upstream.json()) as {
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
      };
      const results: RankingItem[] = (json.results ?? [])
        .filter((r) => Boolean(r.series_id))
        .map((r, idx) => ({
          seriesId: r.series_id as number,
          rank: r.rank ?? idx + 1,
          previousRank: r.previous_rank ?? null,
          title: r.title ?? 'Sin título',
          coverUrl: resolveCoverUrl(r.cover?.original ?? r.cover?.thumb),
          origin: inferOrigin(r.publishers?.[0]),
          isNovel: r.type === 'Novel',
          genres: r.genres ?? [],
          type: r.type ?? 'Manga',
          publishers: r.publishers ?? [],
          magazines: r.magazines ?? [],
          rating: r.bayesian_average ?? null,
          votes: r.total_votes ?? null,
          readingCount: r.reading_count ?? null,
        }));
      res.json({ results });
    } catch {
      res.json({ results: SEED_RANKING });
    }
  });

  const resolveTitlesCache = new Map<string, { mainTitle: string; alternativeTitles: string[]; cachedAt: number }>();

  app.get('/api/web/series/resolve-titles', async (req, res) => {
    const q = (
      typeof req.query.q === 'string'
        ? req.query.q
        : typeof req.query.title === 'string'
          ? req.query.title
          : ''
    ).trim();
    if (!q) {
      res.json({ query: '', mainTitle: '', alternativeTitles: [] });
      return;
    }

    const cacheKey = normMatchTitle(q) || q.toLowerCase();
    const cached = resolveTitlesCache.get(cacheKey);
    if (cached && Date.now() - cached.cachedAt < META_CACHE_TTL_MS) {
      res.json({ query: q, mainTitle: cached.mainTitle, alternativeTitles: cached.alternativeTitles });
      return;
    }

    const collectCleanAlternatives = (
      mainTitle: string | undefined,
      rawAlts: Array<string | undefined | null>,
    ): string[] => {
      const seen = new Set<string>([normMatchTitle(q) || q.toLowerCase()]);
      const candidates: string[] = [];
      const push = (t?: string | null) => {
        const clean = (t ?? '').replace(/\s+/g, ' ').trim();
        if (!clean || clean.length < 2) return;
        const key = normMatchTitle(clean) || clean.toLowerCase();
        if (!key || seen.has(key)) return;
        seen.add(key);
        candidates.push(clean);
      };
      if (mainTitle) push(mainTitle);
      for (const a of rawAlts) push(a);

      // Score candidates to surface Original (CJK), Romaji, English, and Spanish first
      const hasCjk = (s: string) => /[\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]/.test(s);
      const hasOtherNonLatin = (s: string) =>
        /[^\u0000-\u024f\u1e00-\u1eff\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af\u2000-\u206f\s]/.test(s);
      const hasNonEsLatinDiacritics = (s: string) =>
        /[ăâêôơưđğışçİąćęłńśźżășț]|[\u1ea0-\u1ef9]/i.test(s);
      const looksRomaji = (s: string) =>
        /\b(no|wa|ga|ni|wo|de|to|na|ka|kara|dake|desu|shika|mono|monogatari|tensei|mahou|isekai|level up|ken|san|kun|chan)\b/i.test(
          s,
        );
      const looksSpanish = (s: string) =>
        /[áéíóúñ¡¿]|(\b(el|la|los|las|de|del|y|en|mi|una|un|solo|nivel|nivelación|para|con)\b)/i.test(
          s,
        );

      const picks: string[] = [];
      const takeFirst = (pred: (s: string) => boolean) => {
        const hit = candidates.find((c) => !picks.includes(c) && pred(c));
        if (hit) picks.push(hit);
      };

      // 1. Main title if Latin/clean
      if (mainTitle) takeFirst((c) => c === mainTitle.trim() && !hasNonEsLatinDiacritics(c));
      // 2. Original Japanese/Korean/Chinese title
      takeFirst((c) => hasCjk(c));
      // 3. Romaji title
      takeFirst((c) => !hasCjk(c) && !hasOtherNonLatin(c) && !hasNonEsLatinDiacritics(c) && looksRomaji(c));
      // 4. Spanish / clean English title
      takeFirst((c) => !hasCjk(c) && !hasOtherNonLatin(c) && !hasNonEsLatinDiacritics(c) && looksSpanish(c));
      // Fill remaining slots up to 4 with cleanest Latin titles first, then others
      const sortedRest = [...candidates]
        .filter((c) => !picks.includes(c))
        .sort((a, b) => {
          const score = (s: string) => {
            if (hasOtherNonLatin(s)) return 0;
            if (hasCjk(s)) return 3;
            if (hasNonEsLatinDiacritics(s)) return 1;
            return 4;
          };
          return score(b) - score(a);
        });
      for (const item of sortedRest) {
        if (picks.length >= 4) break;
        picks.push(item);
      }
      return picks.slice(0, 4);
    };

    try {
      const searchRes = await fetchMuDirect(
        '/series/search',
        {
          method: 'POST',
          headers: { 'Content-Type': 'application/json' },
          body: JSON.stringify({ search: q, perpage: 6 }),
        },
        7000,
      );
      if (searchRes.ok) {
        const json = (await searchRes.json()) as {
          results?: Array<{
            record?: {
              series_id?: number;
              title?: string;
              associated?: Array<{ title?: string }>;
            };
          }>;
        };
        const records = (json.results ?? [])
          .map((r) => r.record)
          .filter((r): r is NonNullable<typeof r> => Boolean(r?.series_id));
        const match =
          records.find((r) => normMatchTitle(r.title || '') === cacheKey) ??
          records.find((r) => (r.associated ?? []).some((a) => normMatchTitle(a.title || '') === cacheKey)) ??
          records[0];

        if (match?.series_id) {
          let mainTitle = match.title || q;
          let assocTitles = (match.associated ?? []).map((a) => a.title);

          if (assocTitles.length === 0) {
            try {
              const detRes = await fetchMuDirect(`/series/${match.series_id}`, undefined, 5500);
              if (detRes.ok) {
                const detJson = (await detRes.json()) as {
                  title?: string;
                  associated?: Array<{ title?: string }>;
                };
                if (detJson.title) mainTitle = detJson.title;
                if (Array.isArray(detJson.associated)) {
                  assocTitles = detJson.associated.map((a) => a.title);
                }
              }
            } catch {
              // Keep search record title
            }
          }

          const alternativeTitles = collectCleanAlternatives(mainTitle, assocTitles);
          if (resolveTitlesCache.size > 400) resolveTitlesCache.clear();
          resolveTitlesCache.set(cacheKey, { mainTitle, alternativeTitles, cachedAt: Date.now() });
          res.json({ query: q, mainTitle, alternativeTitles });
          return;
        }
      }
    } catch {
      // Fallback to SEED_SERIES
    }

    const seedHit = SEED_SERIES.find(
      (s) =>
        normMatchTitle(s.title).includes(cacheKey) ||
        cacheKey.includes(normMatchTitle(s.title)) ||
        (s.alternativeTitles ?? []).some((a) => normMatchTitle(a).includes(cacheKey)),
    );
    if (seedHit) {
      const alternativeTitles = collectCleanAlternatives(seedHit.title, seedHit.alternativeTitles ?? []);
      res.json({ query: q, mainTitle: seedHit.title, alternativeTitles });
      return;
    }

    res.json({ query: q, mainTitle: q, alternativeTitles: [] });
  });

  app.get('/api/web/series/resolve', async (req, res) => {
    const q = typeof req.query.q === 'string' ? req.query.q : typeof req.query.title === 'string' ? req.query.title : '';
    const url = typeof req.query.url === 'string' ? req.query.url : typeof req.query.slug === 'string' ? req.query.slug : '';
    const resolved = await resolveSeriesByTitleOrUrl(q, url);
    if (!resolved || !resolved.seriesId) {
      res.status(404).json({ error: 'No se encontró ninguna serie coincidente en MangaUpdates.' });
      return;
    }
    res.json(resolved);
  });

  const handleSeriesDetailRoute = async (req: express.Request, res: express.Response) => {
    const titleHint = typeof req.query.title === 'string' ? req.query.title : undefined;
    const urlHint = typeof req.query.url === 'string' ? req.query.url : undefined;
    let id = parseSeriesIdentifier(req.params.id);

    if (!id && (titleHint || urlHint)) {
      const resolved = await resolveSeriesByTitleOrUrl(titleHint, urlHint);
      if (resolved?.seriesId) {
        id = resolved.seriesId;
      }
    }

    if (!id || id <= 0) {
      res.status(400).json({
        error: titleHint
          ? `No se encontró ninguna ficha en MangaUpdates para "${titleHint}".`
          : 'ID de serie inválido o publicación sin ficha vinculada en MangaUpdates.',
      });
      return;
    }

    type MuReleaseItem = {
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
      series_url?: string;
      series_image?: unknown;
      weight?: number;
    };

    type MuSeriesPayload = {
      series_id: number;
      title?: string;
      url?: string;
      image?: string | { url?: { original?: string; thumb?: string } };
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
      last_updated?: { as_string?: string; as_rfc3339?: string };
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
      metadata?: {
        author_series_rating?: number | null;
      };
    };

    try {
      let data: {
        series?: MuSeriesPayload;
        groups?: { group_list?: Array<{ name?: string }>; release_list?: MuReleaseItem[] };
        comments?: MuCommentEntry[];
      };

      try {
        const upstream = await fetchUpstream(`/api/series/${id}`, undefined, 14000);
        if (!upstream.ok) throw new Error(`HTTP ${upstream.status}`);
        const rawJson = (await upstream.json()) as typeof data & MuSeriesPayload;
        data = rawJson.series ? rawJson : { series: rawJson };
      } catch {
        const muSeriesRes = await fetchMuDirect(`/series/${id}`, undefined, 12000);
        if (!muSeriesRes.ok) throw new Error(`MU HTTP ${muSeriesRes.status}`);
        const seriesObj = (await muSeriesRes.json()) as MuSeriesPayload;
        let groupList: Array<{ name?: string }> = [];
        let releaseList: MuReleaseItem[] = [];
        let commentsList: MuCommentEntry[] = [];

        const [grpRes, cmtRes] = await Promise.all([
          fetchMuDirect(`/series/${id}/groups`, undefined, 8000).catch(() => null),
          fetchMuDirect(
            `/series/${id}/comments/search`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ page: 1, perpage: 10 }),
            },
            8000,
          ).catch(() => null),
        ]);

        if (grpRes?.ok) {
          const grpJson = (await grpRes.json()) as {
            group_list?: Array<{ name?: string }>;
            release_list?: MuReleaseItem[];
          };
          groupList = grpJson.group_list ?? [];
          releaseList = grpJson.release_list ?? [];
        }
        if (cmtRes?.ok) {
          const cmtJson = (await cmtRes.json()) as { results?: MuCommentEntry[] };
          commentsList = cmtJson.results ?? [];
        }

        data = {
          series: seriesObj,
          groups: { group_list: groupList, release_list: releaseList },
          comments: commentsList,
        };
      }

      const s = data.series;
      if (!s || !s.series_id) throw new Error('Serie no encontrada en MangaUpdates');

      // Optional extra fetches in parallel: comments (if upstream omitted), releases fallback, forum metadata
      const extraPromises: Array<Promise<void>> = [];

      if (!data.comments || data.comments.length === 0) {
        extraPromises.push(
          fetchMuDirect(
            `/series/${id}/comments/search`,
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ page: 1, perpage: 10 }),
            },
            6000,
          )
            .then(async (r) => {
              if (!r.ok) return;
              const j = (await r.json()) as { results?: MuCommentEntry[] };
              if (Array.isArray(j.results)) data.comments = j.results;
            })
            .catch(() => undefined),
        );
      }

      let rawReleases = data.groups?.release_list ?? [];
      if (rawReleases.length === 0) {
        extraPromises.push(
          fetchMuDirect(
            '/releases/search',
            {
              method: 'POST',
              headers: { 'Content-Type': 'application/json' },
              body: JSON.stringify({ search: String(id), search_type: 'series', page: 1, perpage: 10 }),
            },
            6000,
          )
            .then(async (r) => {
              if (!r.ok) return;
              const j = (await r.json()) as { results?: Array<{ record?: MuReleaseItem }> };
              rawReleases = (j.results ?? []).map((x) => x.record).filter((x): x is MuReleaseItem => Boolean(x));
            })
            .catch(() => undefined),
        );
      }

      let forumInfo: { id: number; name?: string | null; url?: string | null } | null = s.forum_id
        ? { id: s.forum_id, name: null, url: null }
        : null;
      if (s.forum_id) {
        extraPromises.push(
          fetchMuDirect(`/forums/${s.forum_id}`, undefined, 5000)
            .then(async (r) => {
              if (!r.ok) return;
              const j = (await r.json()) as { forum_id?: number; name?: string; url?: string };
              forumInfo = {
                id: j.forum_id ?? (s.forum_id as number),
                name: j.name ?? null,
                url: j.url ?? null,
              };
            })
            .catch(() => undefined),
        );
      }

      if (extraPromises.length > 0) {
        await Promise.all(extraPromises);
      }

      const cleanStatus = (s.status || s.status_in_country_of_origin || '')
        .replace(/\*\*/g, '')
        .replace(/\\~/g, '~')
        .replace(/\s+/g, ' ')
        .trim();
      const animeStr =
        s.anime?.start || s.anime?.end
          ? `${s.anime.start || '?'} → ${s.anime.end || '?'}`
          : null;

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
            coverUrl: resolveCoverUrl(r.series_image),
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
        coverUrl: resolveCoverUrl(s.image),
        origin: inferOrigin(
          s.original_publisher ?? originalPublishers[0] ?? s.publishers?.[0]?.publisher_name,
          (s.publications ?? []).map((p) => p.publisher_name ?? ''),
        ),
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
        anime: animeStr,
        lastUpdated: s.last_updated?.as_string ?? null,
        forum: forumInfo,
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
          .map((r) => ({ id: r.related_series_id as number, title: r.related_series_name as string, relation: r.relation_type ?? '' })),
        groups: Array.from(
          new Set((data.groups?.group_list ?? []).map((g) => g.name?.trim()).filter((n): n is string => Boolean(n))),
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
        comments: (data.comments ?? [])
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

      // Cache cover & basic meta for future Releases pages
      if (detail.seriesId > 0) {
        seriesMetaCache.set(detail.seriesId, {
          coverUrl: detail.coverUrl,
          type: detail.type ?? 'Manga',
          genres: detail.genres,
          rating: detail.bayesianRating,
          publisher: detail.originalPublishers?.[0] ?? detail.publishers[0] ?? null,
          origin: detail.origin,
          completed: detail.completed,
          cachedAt: Date.now(),
        });
      }

      res.json(detail);
    } catch (err) {
      const seedMatch = getSeedSeriesDetail(id);
      if (seedMatch) {
        res.json(seedMatch);
        return;
      }
      res.status(502).json({
        error: `No se pudo obtener el detalle de la serie #${id} desde MangaUpdates (${err instanceof Error ? err.message : 'error de red'}).`,
      });
    }
  };

  app.get('/api/web/series/:id', handleSeriesDetailRoute);
  app.get('/api/series/:id', handleSeriesDetailRoute);

  app.get('/api/web/mylist', async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth || auth === 'Bearer demo-token') {
      res.json({ items: SEED_MY_LIST });
      return;
    }

    const fetchListsFrom = async (useMuDirect: boolean) => {
      const listsRes = useMuDirect
        ? await fetchMuDirect('/lists', { headers: { Authorization: auth } }, 12000)
        : await fetchUpstream('/api/lists', { headers: { Authorization: auth } }, 12000);
      if (listsRes.status === 401) return { expired: true as const, items: [] as MyListItem[] };
      if (!listsRes.ok) throw new Error(`HTTP ${listsRes.status}`);
      const lists = (await listsRes.json()) as Array<{ list_id: number; type?: string }>;
      const items: MyListItem[] = [];
      const mapStatus = (t?: string) => {
        const v = (t ?? '').toLowerCase();
        if (v === 'read' || v === 'reading') return 'READING';
        if (v === 'complete' || v === 'completed') return 'COMPLETED';
        if (v === 'hold' || v === 'on_hold') return 'ON_HOLD';
        if (v === 'unfinished' || v === 'dropped') return 'DROPPED';
        if (v === 'wish' || v === 'wishlist') return 'PLANNED';
        return 'TO_READ';
      };

      for (const l of lists) {
        const searchRes = useMuDirect
          ? await fetchMuDirect(`/lists/${l.list_id}/search`, {
              method: 'POST',
              headers: { Authorization: auth, 'Content-Type': 'application/json' },
              body: JSON.stringify({ page: 1, perpage: 100 }),
            }, 12000)
          : await fetchUpstream(`/api/lists/${l.list_id}/search`, {
              method: 'POST',
              headers: { Authorization: auth, 'Content-Type': 'application/json' },
              body: JSON.stringify({ page: 1, perpage: 100 }),
            }, 12000);
        if (!searchRes.ok) continue;
        const searchData = (await searchRes.json()) as {
          results?: Array<{
            metadata?: { series?: { series_id: number; title?: string; image?: string | { url?: { original?: string; thumb?: string } }; type?: string; genres?: Array<{ genre?: string }>; latest_chapter?: string; bayesian_rating?: number; original_publisher?: string } };
            record?: { series?: { id?: number; title?: string }; status?: { chapter?: string | number; volume?: string | number } };
            user_rating?: number;
          }>;
        };
        for (const entry of searchData.results ?? []) {
          const s = entry.metadata?.series;
          const sid = s?.series_id ?? entry.record?.series?.id;
          if (!sid) continue;
          const imgRaw = typeof s?.image === 'string' ? s.image : s?.image?.url?.original ?? s?.image?.url?.thumb ?? null;
          items.push({
            id: `${l.list_id}-${sid}`,
            listId: l.list_id,
            seriesId: sid,
            title: s?.title ?? entry.record?.series?.title ?? 'Sin título',
            coverUrl: resolveCoverUrl(imgRaw),
            origin: inferOrigin(s?.original_publisher),
            type: s?.type ?? 'Manga',
            genres: (s?.genres ?? []).map((g) => g.genre).filter((g): g is string => Boolean(g)),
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
      return { expired: false as const, items };
    };

    try {
      const primary = await fetchListsFrom(false);
      if (primary.expired) {
        res.status(401).json({ error: 'Session expired' });
        return;
      }
      res.json({ items: primary.items });
    } catch {
      try {
        const direct = await fetchListsFrom(true);
        if (direct.expired) {
          res.status(401).json({ error: 'Session expired' });
          return;
        }
        res.json({ items: direct.items });
      } catch {
        res.status(502).json({ error: 'No se pudo sincronizar la lista con MangaUpdates' });
      }
    }
  });

  app.post('/api/lists/series/update', async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth || auth === 'Bearer demo-token') {
      res.json({ ok: true });
      return;
    }
    try {
      const upstream = await fetchUpstream('/api/lists/series/update', {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
      });
      if (upstream.ok) {
        res.status(upstream.status).json({ ok: true });
        return;
      }
      throw new Error(`HTTP ${upstream.status}`);
    } catch {
      try {
        const muRes = await fetchMuDirect('/lists/series/update', {
          method: 'POST',
          headers: { Authorization: auth, 'Content-Type': 'application/json' },
          body: JSON.stringify(req.body),
        });
        res.status(muRes.status).json({ ok: muRes.ok });
      } catch {
        res.json({ ok: true, offline: true });
      }
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(`BakaList web server running at http://0.0.0.0:${PORT}`);
  });
}

startServer().catch((err) => {
  console.error('Failed to start server:', err);
  process.exit(1);
});
