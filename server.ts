import express from 'express';
import cookieParser from 'cookie-parser';
import crypto from 'node:crypto';
import { createServer as createViteServer } from 'vite';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import {
  MAL_SESSION_COOKIE_NAME,
  MAL_STATE_COOKIE_NAME,
  consumeMalOAuthState,
  createMalOAuthState,
  deleteMalSession,
  getMalSession,
  getRedirectUri,
  isAllowedRequestOrigin,
  renderOAuthCallbackHtml,
  saveMalSession,
} from './server/oauthHelpers.ts';
import { getOriginFlag } from './src/origin.ts';
import { extractMuAgeVerification, extractMuAvatarUrl } from './src/sensitive.ts';
import { extractCoverUrl } from './src/services/bakaupdates-covers.ts';
import { hasAddTag } from './src/services/releases.ts';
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
  startFlareSolverrKeepAlive,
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

function resolveCoverUrl(raw?: unknown): string | null {
  const str = extractCoverUrl(raw);
  if (!str) return null;
  if (str.startsWith('/api/image-proxy')) return str;
  if (str.startsWith('/api/cover') || str.startsWith('/api/proxy/cover')) {
    try {
      const parsed = new URL(str, 'http://localhost');
      const inner = parsed.searchParams.get('url');
      if (inner && (inner.startsWith('http://') || inner.startsWith('https://'))) {
        return `/api/image-proxy?url=${encodeURIComponent(inner)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
      }
    } catch {
      // Keep original path
    }
    return str;
  }
  if (str.startsWith('http://') || str.startsWith('https://')) {
    return `/api/image-proxy?url=${encodeURIComponent(str)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`;
  }
  return str;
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

async function startServer() {
  const app = express();
  app.set('trust proxy', 1);

  const allowedOriginRe =
    /^(?:https?:\/\/(?:localhost|127\.0\.0\.1)|(?:capacitor|ionic):\/\/localhost)(?::\d{1,5})?$/;

  app.use('/api', (req, res, next) => {
    const origin = req.headers.origin;
    if (origin && allowedOriginRe.test(origin)) {
      res.setHeader('Access-Control-Allow-Origin', origin);
      res.setHeader('Access-Control-Allow-Credentials', 'true');
      res.setHeader('Access-Control-Allow-Headers', 'Content-Type, Authorization, Accept');
      res.setHeader('Access-Control-Allow-Methods', 'GET, POST, PUT, PATCH, DELETE, OPTIONS');
    }
    if (req.method === 'OPTIONS') {
      res.status(204).end();
      return;
    }
    next();
  });

  app.use(express.json());
  app.use(cookieParser());

  startFlareSolverrKeepAlive();

  app.get('/api/health', (_req, res) => {
    res.json({
      ok: true,
      uptime: Math.round(process.uptime()),
      flaresolverrConfigured: Boolean(process.env.FLARESOLVERR_URL?.trim()),
    });
  });

  const handleImageProxy = async (
    req: express.Request,
    res: express.Response,
    options?: { defaultReferer?: string },
  ) => {
    const url = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!url) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }
    const referer =
      typeof req.query.referer === 'string' && req.query.referer.trim()
        ? req.query.referer
        : options?.defaultReferer;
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
  };

  // Endpoint canónico
  app.get('/api/image-proxy', (req, res) => {
    void handleImageProxy(req, res);
  });

  // @deprecated alias → /api/image-proxy
  app.get('/api/cover', (req, res) => {
    void handleImageProxy(req, res, { defaultReferer: 'https://www.mangaupdates.com/' });
  });
  // @deprecated alias → /api/image-proxy
  app.get('/api/proxy/cover', (req, res) => {
    void handleImageProxy(req, res, { defaultReferer: 'https://www.mangaupdates.com/' });
  });
  // @deprecated alias → /api/image-proxy
  app.get('/api/proxy/image', (req, res) => {
    void handleImageProxy(req, res);
  });

  app.get('/api/ann/xml', async (req, res) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    if (!rawUrl) {
      res.status(400).json({ error: 'Missing url parameter' });
      return;
    }
    let parsed: URL;
    try {
      parsed = new URL(rawUrl);
    } catch {
      res.status(400).json({ error: 'Invalid ANN url' });
      return;
    }
    const allowedHosts = new Set(['cdn.animenewsnetwork.com', 'www.animenewsnetwork.com']);
    const allowedPath =
      parsed.pathname === '/encyclopedia/api.xml' ||
      parsed.pathname === '/encyclopedia/reports.xml';
    if (parsed.protocol !== 'https:' || !allowedHosts.has(parsed.hostname) || !allowedPath) {
      res.status(403).json({ error: 'Disallowed ANN endpoint' });
      return;
    }
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 15000);
    try {
      const upstream = await fetch(parsed.toString(), {
        headers: {
          Accept: 'application/xml, text/xml, */*',
          'User-Agent': 'Bakalist/1.0 (+https://github.com/RIICH1/Bakalist-web)',
        },
        signal: controller.signal,
      });
      const text = await upstream.text();
      res
        .status(upstream.status)
        .setHeader('Content-Type', upstream.headers.get('content-type') || 'application/xml; charset=utf-8')
        .setHeader('Cache-Control', 'public, max-age=3600')
        .send(text);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'ANN request failed',
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // --------------------------------------------------------------------------
  // MyAnimeList OAuth 2.0 (PKCE plain) + list/progress server-side proxy
  // --------------------------------------------------------------------------
  const BASE_COOKIE_OPTIONS = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/',
  };
  const STATE_COOKIE_BASE = {
    httpOnly: true,
    secure: true,
    sameSite: 'none' as const,
    path: '/auth/callback',
  };

  app.get('/api/mal/auth/url', (_req, res) => {
    const clientId = (process.env['MAL_CLIENT_ID'] || '').trim();
    if (!clientId) {
      res.status(503).json({
        error: 'MAL_CLIENT_ID no está configurado en el servidor (Settings > Secrets).',
      });
      return;
    }
    const { state, nonce, codeVerifier } = createMalOAuthState();
    res.cookie(MAL_STATE_COOKIE_NAME, nonce, { ...STATE_COOKIE_BASE, maxAge: 10 * 60 * 1000 });
    const params = new URLSearchParams({
      response_type: 'code',
      client_id: clientId,
      state,
      redirect_uri: getRedirectUri('/auth/callback'),
      code_challenge: codeVerifier,
      code_challenge_method: 'plain',
    });
    res.json({ url: `https://myanimelist.net/v1/oauth2/authorize?${params.toString()}` });
  });

  const handleMalCallback = async (req: express.Request, res: express.Response) => {
    const code = typeof req.query.code === 'string' ? req.query.code : '';
    const state = typeof req.query.state === 'string' ? req.query.state : '';
    const errorParam = typeof req.query.error === 'string' ? req.query.error : '';
    const cookieNonce = req.cookies?.[MAL_STATE_COOKIE_NAME] as string | undefined;
    res.clearCookie(MAL_STATE_COOKIE_NAME, STATE_COOKIE_BASE);

    if (errorParam || !code) {
      res.status(400).type('html').send(renderOAuthCallbackHtml(false, errorParam || 'Missing code'));
      return;
    }

    const check = consumeMalOAuthState(state, cookieNonce);
    if (!check.valid || !check.codeVerifier) {
      res.status(403).type('html').send(renderOAuthCallbackHtml(false, 'Invalid or expired state'));
      return;
    }

    const clientId = (process.env['MAL_CLIENT_ID'] || '').trim();
    if (!clientId) {
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'MAL_CLIENT_ID missing'));
      return;
    }

    try {
      const form = new URLSearchParams({
        client_id: clientId,
        grant_type: 'authorization_code',
        code,
        code_verifier: check.codeVerifier,
        redirect_uri: getRedirectUri('/auth/callback'),
      });
      const tokenRes = await fetch('https://myanimelist.net/v1/oauth2/token', {
        method: 'POST',
        headers: { 'Content-Type': 'application/x-www-form-urlencoded' },
        body: form.toString(),
      });
      if (!tokenRes.ok) {
        const errText = await tokenRes.text().catch(() => '');
        console.warn('[MAL OAuth] Token exchange failed:', tokenRes.status, errText.slice(0, 200));
        res.status(400).type('html').send(renderOAuthCallbackHtml(false, `HTTP ${tokenRes.status}`));
        return;
      }
      const tokenData = (await tokenRes.json()) as {
        access_token?: string;
        refresh_token?: string;
      };
      if (!tokenData.access_token) {
        res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'No access token'));
        return;
      }

      let username: string | undefined;
      try {
        const meRes = await fetch('https://api.myanimelist.net/v2/users/@me', {
          headers: { Authorization: `Bearer ${tokenData.access_token}` },
        });
        if (meRes.ok) {
          const me = (await meRes.json()) as { name?: string };
          username = me.name;
        }
      } catch {
        // Optional profile lookup
      }

      const sessionId = crypto.randomBytes(32).toString('hex');
      saveMalSession(sessionId, {
        accessToken: tokenData.access_token,
        refreshToken: tokenData.refresh_token,
        username,
      });
      res.cookie(MAL_SESSION_COOKIE_NAME, sessionId, {
        ...BASE_COOKIE_OPTIONS,
        maxAge: 30 * 24 * 60 * 60 * 1000,
      });
      res.type('html').send(renderOAuthCallbackHtml(true));
    } catch (err) {
      console.error('[MAL OAuth] Callback error:', err);
      res.status(500).type('html').send(renderOAuthCallbackHtml(false, 'Token exchange error'));
    }
  };

  app.get('/auth/callback', handleMalCallback);
  app.get('/auth/callback/', handleMalCallback);

  app.get('/api/mal/auth/status', (req, res) => {
    const configured = Boolean((process.env['MAL_CLIENT_ID'] || '').trim());
    const sessionId = req.cookies?.[MAL_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMalSession(sessionId);
    res.json({
      configured,
      connected: Boolean(session),
      username: session?.username || null,
    });
  });

  app.post('/api/mal/auth/logout', (req, res) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Invalid origin' });
      return;
    }
    const sessionId = req.cookies?.[MAL_SESSION_COOKIE_NAME] as string | undefined;
    deleteMalSession(sessionId);
    res.clearCookie(MAL_SESSION_COOKIE_NAME, BASE_COOKIE_OPTIONS);
    res.json({ ok: true });
  });

  app.get('/api/mal/list', async (req, res) => {
    const sessionId = req.cookies?.[MAL_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMalSession(sessionId);
    if (!session) {
      res.status(401).json({ error: 'MAL no conectado' });
      return;
    }
    try {
      const url =
        'https://api.myanimelist.net/v2/users/@me/animelist?fields=list_status,num_episodes,media_type,mean,start_date,end_date&limit=500&nsfw=true';
      const upstream = await fetch(url, {
        headers: { Authorization: `Bearer ${session.accessToken}` },
      });
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        res.status(upstream.status).json({ error: text.slice(0, 200) || `MAL HTTP ${upstream.status}` });
        return;
      }
      const data = await upstream.json();
      res.json({ username: session.username || null, data });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Error al consultar MAL',
      });
    }
  });

  const handleMalProgressUpdate = async (req: express.Request, res: express.Response) => {
    if (!isAllowedRequestOrigin(req.headers.origin)) {
      res.status(403).json({ error: 'Invalid origin' });
      return;
    }
    const sessionId = req.cookies?.[MAL_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMalSession(sessionId);
    if (!session) {
      res.status(401).json({ error: 'MAL no conectado' });
      return;
    }
    const body = (req.body ?? {}) as { malId?: number; progress?: number; status?: string };
    const malId = Number(body.malId);
    const hasProgress = body.progress !== undefined && body.progress !== null;
    const progress = hasProgress ? Number(body.progress) : undefined;
    if (!Number.isInteger(malId) || malId <= 0) {
      res.status(400).json({ error: 'Invalid malId' });
      return;
    }
    if (progress !== undefined && (!Number.isInteger(progress) || progress < 0)) {
      res.status(400).json({ error: 'Invalid progress' });
      return;
    }
    const allowedStatuses = new Set([
      'watching',
      'completed',
      'on_hold',
      'dropped',
      'plan_to_watch',
    ]);
    const safeStatus =
      typeof body.status === 'string' && allowedStatuses.has(body.status)
        ? body.status
        : undefined;
    try {
      const form = new URLSearchParams();
      if (safeStatus) form.set('status', safeStatus);
      if (progress !== undefined) form.set('num_watched_episodes', String(progress));
      const upstream = await fetch(
        `https://api.myanimelist.net/v2/anime/${encodeURIComponent(String(malId))}/my_list_status`,
        {
          method: 'PUT',
          headers: {
            Authorization: `Bearer ${session.accessToken}`,
            'Content-Type': 'application/x-www-form-urlencoded',
          },
          body: form.toString(),
        },
      );
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        console.error('[MAL] write status', upstream.status, malId, text.slice(0, 200));
        res.status(upstream.status).json({ error: text.slice(0, 200) || `MAL HTTP ${upstream.status}` });
        return;
      }
      const data = await upstream.json();
      res.json({ ok: true, data });
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Error al actualizar MAL',
      });
    }
  };

  app.patch('/api/mal/progress', handleMalProgressUpdate);
  app.put('/api/mal/progress', handleMalProgressUpdate);

  app.get('/api/mal/search', async (req, res) => {
    const sessionId = req.cookies?.[MAL_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMalSession(sessionId);
    if (!session) {
      res.status(401).json({ error: 'MAL no conectado' });
      return;
    }
    const q = typeof req.query.q === 'string' ? req.query.q.trim() : '';
    if (!q) {
      res.status(400).json({ error: 'Missing query' });
      return;
    }
    try {
      const upstream = await fetch(
        `https://api.myanimelist.net/v2/anime?q=${encodeURIComponent(q)}&limit=1&fields=id,title`,
        {
          headers: { Authorization: `Bearer ${session.accessToken}` },
        },
      );
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        console.error('[MAL] search status', upstream.status, q, text.slice(0, 200));
        res.status(upstream.status).json({ error: text.slice(0, 200) || `MAL HTTP ${upstream.status}` });
        return;
      }
      const data = await upstream.json();
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Error al buscar en MAL',
      });
    }
  });

  app.get('/api/mal/anime/:malId', async (req, res) => {
    const malId = Number(req.params.malId);
    if (!Number.isInteger(malId) || malId <= 0) {
      res.status(400).json({ error: 'malId inválido' });
      return;
    }
    const sessionId = req.cookies?.[MAL_SESSION_COOKIE_NAME] as string | undefined;
    const session = getMalSession(sessionId);
    if (!session) {
      res.status(401).json({ error: 'MAL no conectado' });
      return;
    }
    try {
      const fields = [
        'id',
        'rank',
        'popularity',
        'mean',
        'num_scoring_users',
        'num_list_users',
        'average_episode_duration',
        'rating',
        'source',
        'updated_at',
        'broadcast',
        'studios',
        'statistics',
      ].join(',');
      const upstream = await fetch(
        `https://api.myanimelist.net/v2/anime/${encodeURIComponent(String(malId))}?fields=${fields}`,
        {
          headers: { Authorization: `Bearer ${session.accessToken}` },
          signal: AbortSignal.timeout(10000),
        },
      );
      if (!upstream.ok) {
        const text = await upstream.text().catch(() => '');
        console.error('[MAL] anime details status', upstream.status, malId, text.slice(0, 200));
        res.status(upstream.status).json({ error: text.slice(0, 200) || `MAL HTTP ${upstream.status}` });
        return;
      }
      const data = await upstream.json();
      res.json(data);
    } catch (err) {
      res.status(502).json({
        error: err instanceof Error ? err.message : 'Error al consultar detalles en MAL',
      });
    }
  });

  // --------------------------------------------------------------------------
  // Optional AniDB HTTP API proxy (strictly on-demand, 2.2s rate limit, cached 30 days)
  // --------------------------------------------------------------------------
  const anidbCache = new Map<string, { ts: number; episodes: Array<{ number: number; title: string; airdate: string }> }>();
  const ANIDB_TTL_MS = 30 * 24 * 60 * 60 * 1000;
  const ANIDB_MIN_INTERVAL_MS = 2200;
  let anidbWarnedMissingEnv = false;
  let anidbLastRequestAt = 0;
  let anidbQueue: Promise<void> = Promise.resolve();

  const FRIBB_LIST_URL = 'https://raw.githubusercontent.com/Fribb/anime-lists/master/anime-list-mini.json';
  const FRIBB_TTL_MS = 24 * 60 * 60 * 1000;
  let fribbLoadedAt = 0;
  let fribbLoading: Promise<void> | null = null;
  let anidbByAnilist = new Map<number, number>();
  let anidbByMal = new Map<number, number>();
  let malByAnilist = new Map<number, number>();

  const ensureFribbAniDbMap = async (): Promise<void> => {
    if (anidbByAnilist.size > 0 && Date.now() - fribbLoadedAt < FRIBB_TTL_MS) {
      return;
    }
    if (fribbLoading) {
      await fribbLoading;
      return;
    }
    fribbLoading = (async () => {
      try {
        const resp = await fetch(FRIBB_LIST_URL, { signal: AbortSignal.timeout(15000) });
        if (!resp.ok) {
          console.warn(`[AniDB] Failed to load Fribb anime-lists: HTTP ${resp.status}`);
          return;
        }
        const rows = (await resp.json()) as Array<{
          anidb_id?: number;
          anilist_id?: number;
          mal_id?: number;
        }>;
        const nextAnilist = new Map<number, number>();
        const nextMal = new Map<number, number>();
        const nextMalByAnilist = new Map<number, number>();
        for (const row of rows) {
          const aid = Number(row?.anidb_id);
          const alId = Number(row?.anilist_id);
          const mId = Number(row?.mal_id);
          if (Number.isInteger(alId) && alId > 0 && Number.isInteger(mId) && mId > 0) {
            nextMalByAnilist.set(alId, mId);
          }
          if (!Number.isInteger(aid) || aid <= 0) continue;
          if (Number.isInteger(alId) && alId > 0) nextAnilist.set(alId, aid);
          if (Number.isInteger(mId) && mId > 0) nextMal.set(mId, aid);
        }
        if (nextAnilist.size > 0) {
          anidbByAnilist = nextAnilist;
          anidbByMal = nextMal;
          malByAnilist = nextMalByAnilist;
          fribbLoadedAt = Date.now();
          console.log(`[AniDB] Loaded Fribb mapping (${nextAnilist.size} AniList IDs)`);
        }
      } catch (err) {
        console.warn('[AniDB] Could not load Fribb mapping:', err);
      } finally {
        fribbLoading = null;
      }
    })();
    await fribbLoading;
  };

  const runAniDbRateLimited = async <T>(fn: () => Promise<T>): Promise<T> => {
    let release!: () => void;
    const prev = anidbQueue;
    anidbQueue = new Promise<void>((resolve) => {
      release = resolve;
    });
    await prev;
    try {
      const waitMs = ANIDB_MIN_INTERVAL_MS - (Date.now() - anidbLastRequestAt);
      if (waitMs > 0) {
        await new Promise((r) => setTimeout(r, waitMs));
      }
      anidbLastRequestAt = Date.now();
      return await fn();
    } finally {
      release();
    }
  };

  // Resolves AniDB/MAL IDs from AniList or MAL IDs using Fribb's anime-lists mapping
  app.get('/api/anidb/resolve', async (req, res) => {
    const rawAnilistId = typeof req.query.anilistId === 'string' ? req.query.anilistId.trim() : '';
    const rawMalId = typeof req.query.malId === 'string' ? req.query.malId.trim() : '';
    if (!/^\d+$/.test(rawAnilistId) && !/^\d+$/.test(rawMalId)) {
      res.status(400).json({ error: 'Invalid anilistId/malId' });
      return;
    }
    await ensureFribbAniDbMap();
    const anilistId = /^\d+$/.test(rawAnilistId) ? Number(rawAnilistId) : null;
    let malId = /^\d+$/.test(rawMalId) ? Number(rawMalId) : null;
    let anidbId: number | null = null;
    if (anilistId) {
      anidbId = anidbByAnilist.get(anilistId) ?? null;
      if (!malId) malId = malByAnilist.get(anilistId) ?? null;
    }
    if (!anidbId && malId) {
      anidbId = anidbByMal.get(malId) ?? null;
    }
    res.json({ anilistId, malId, anidbId });
  });

  app.get('/api/anidb/episodes', async (req, res) => {
    const rawAid = typeof req.query.id === 'string' ? req.query.id.trim() : '';
    const rawAnilistId = typeof req.query.anilistId === 'string' ? req.query.anilistId.trim() : '';
    const rawMalId = typeof req.query.malId === 'string' ? req.query.malId.trim() : '';

    if (
      !/^\d+$/.test(rawAid) &&
      !/^\d+$/.test(rawAnilistId) &&
      !/^\d+$/.test(rawMalId)
    ) {
      res.status(400).json({ error: 'Invalid AniDB/AniList/MAL id' });
      return;
    }

    const client = (process.env['ANIDB_CLIENT'] || '').trim();
    const clientver = (
      process.env['ANIDB_CLIENT_VERSION'] ||
      process.env['ANIDB_CLIENT_VER'] ||
      '1'
    ).trim();
    if (!client || !clientver) {
      if (!anidbWarnedMissingEnv) {
        anidbWarnedMissingEnv = true;
        console.warn('[AniDB] ANIDB_CLIENT / ANIDB_CLIENT_VERSION missing — AniDB fallback disabled');
      }
      res.json({ configured: false, aid: null, episodes: [] });
      return;
    }

    let aid = /^\d+$/.test(rawAid) ? rawAid : '';
    if (!aid) {
      await ensureFribbAniDbMap();
      if (/^\d+$/.test(rawAnilistId)) {
        const mapped = anidbByAnilist.get(Number(rawAnilistId));
        if (mapped) aid = String(mapped);
      }
      if (!aid && /^\d+$/.test(rawMalId)) {
        const mapped = anidbByMal.get(Number(rawMalId));
        if (mapped) aid = String(mapped);
      }
    }

    if (!aid) {
      res.json({ configured: true, aid: null, episodes: [] });
      return;
    }

    const hit = anidbCache.get(aid);
    if (hit && Date.now() - hit.ts < ANIDB_TTL_MS) {
      res.json({ configured: true, aid: Number(aid), cached: true, episodes: hit.episodes });
      return;
    }

    try {
      const episodes = await runAniDbRateLimited(async () => {
        const url = `http://api.anidb.net:9001/httpapi?request=anime&client=${encodeURIComponent(client)}&clientver=${encodeURIComponent(clientver)}&protover=1&aid=${encodeURIComponent(aid)}`;
        const upstream = await fetch(url, { signal: AbortSignal.timeout(10000) });
        if (!upstream.ok) {
          console.warn(`[AniDB] HTTP ${upstream.status} for aid=${aid}`);
          return null;
        }
        const xml = await upstream.text();
        if (/<error\b/i.test(xml)) {
          console.warn(`[AniDB] Error XML for aid=${aid}: ${xml.slice(0, 140).replace(/\s+/g, ' ')}`);
          return null;
        }
        const parsed: Array<{ number: number; title: string; airdate: string }> = [];
        const epRegex = /<episode\b[^>]*>([\s\S]*?)<\/episode>/gi;
        let match: RegExpExecArray | null;
        while ((match = epRegex.exec(xml)) !== null) {
          const block = match[1];
          const numMatch = block.match(/<epno[^>]*type="1"[^>]*>(\d+)<\/epno>/i);
          const dateMatch = block.match(/<airdate>(\d{4}-\d{2}-\d{2})<\/airdate>/i);
          const titleMatch = block.match(/<title[^>]*xml:lang="en"[^>]*>([^<]+)<\/title>/i);
          if (numMatch && dateMatch) {
            parsed.push({
              number: Number(numMatch[1]),
              airdate: dateMatch[1],
              title: titleMatch ? titleMatch[1].trim() : '',
            });
          }
        }
        return parsed;
      });

      if (episodes === null) {
        res.json({ configured: true, aid: Number(aid), episodes: [] });
        return;
      }

      anidbCache.set(aid, { ts: Date.now(), episodes });
      res.json({ configured: true, aid: Number(aid), cached: false, episodes });
    } catch (err) {
      console.warn(`[AniDB] Fetch failed for aid=${aid}:`, err);
      res.json({ configured: true, aid: Number(aid), episodes: [] });
    }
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
      timeoutMs?: number;
    };
    const result = await searchSourceCatalog({
      sourceId: body.sourceId || 'eternalmangas',
      sourceName: body.sourceName,
      lang: body.lang,
      baseUrl: body.baseUrl,
      query: body.query || '',
      alternativeTitles: Array.isArray(body.alternativeTitles) ? body.alternativeTitles : undefined,
      customHeaders: body.customHeaders,
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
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
      timeoutMs?: number;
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
      timeoutMs: typeof body.timeoutMs === 'number' ? body.timeoutMs : undefined,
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
      forceRefresh?: boolean;
    };
    const result = await fetchSourceChaptersFromSite({
      sourceId: body.sourceId || 'eternalmangas',
      baseUrl: body.baseUrl,
      seriesTitle: body.seriesTitle || '',
      alternativeTitles: body.alternativeTitles,
      mangaUrl: body.mangaUrl,
      customHeaders: body.customHeaders,
      forceRefresh: Boolean(body.forceRefresh),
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
      forceRefresh?: boolean;
    };
    const result = await fetchReaderPagesFromSite({
      sourceId: body.sourceId || 'eternalmangas',
      chapterUrl: body.chapterUrl,
      seriesId: body.seriesId,
      chapter: body.chapter,
      baseUrl: body.baseUrl,
      customHeaders: body.customHeaders,
      forceRefresh: Boolean(body.forceRefresh),
    });
    res.json(result);
  });

  app.all('/api/extensions/:sourceId/chapters', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const mangaUrl =
      typeof req.query.mangaUrl === 'string'
        ? req.query.mangaUrl
        : typeof body.mangaUrl === 'string'
          ? body.mangaUrl
          : undefined;
    const seriesTitle =
      typeof req.query.q === 'string'
        ? req.query.q
        : typeof body.seriesTitle === 'string'
          ? body.seriesTitle
          : '';
    const baseUrl =
      typeof req.query.baseUrl === 'string'
        ? req.query.baseUrl
        : typeof body.baseUrl === 'string'
          ? body.baseUrl
          : undefined;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true' || Boolean(body.forceRefresh);
    const result = await fetchSourceChaptersFromSite({
      sourceId: req.params.sourceId,
      baseUrl,
      seriesTitle,
      alternativeTitles: Array.isArray(body.alternativeTitles) ? (body.alternativeTitles as string[]) : undefined,
      mangaUrl,
      customHeaders: body.customHeaders as SourceCustomHeaders | undefined,
      forceRefresh,
    });
    res.json(result);
  });

  app.all('/api/extensions/:sourceId/pages', async (req, res) => {
    const body = (req.body ?? {}) as Record<string, unknown>;
    const chapterUrl =
      typeof req.query.chapterUrl === 'string'
        ? req.query.chapterUrl
        : typeof body.chapterUrl === 'string'
          ? body.chapterUrl
          : undefined;
    const baseUrl =
      typeof req.query.baseUrl === 'string'
        ? req.query.baseUrl
        : typeof body.baseUrl === 'string'
          ? body.baseUrl
          : undefined;
    const forceRefresh = req.query.refresh === '1' || req.query.refresh === 'true' || Boolean(body.forceRefresh);
    const result = await fetchReaderPagesFromSite({
      sourceId: req.params.sourceId,
      chapterUrl,
      baseUrl,
      customHeaders: body.customHeaders as SourceCustomHeaders | undefined,
      forceRefresh,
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

  async function fetchMuAuthenticatedProfileServer(authHeader: string, knownUserId?: number): Promise<{
    unauthorized?: boolean;
    id: number;
    username?: string;
    avatarUrl: string | null;
    birthDate: string | null;
    muAge: number | null;
    ageVerifiedFromMu: boolean;
  } | null> {
    const profRes = await fetchMuDirect('/account/profile', {
      headers: { Authorization: authHeader },
    }, 10000);

    if (profRes.status === 401) {
      return {
        unauthorized: true,
        id: 0,
        avatarUrl: null,
        birthDate: null,
        muAge: null,
        ageVerifiedFromMu: false,
      };
    }

    if (!profRes.ok) return null;

    const prof = (await profRes.json()) as Record<string, unknown>;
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
        const memberRes = await fetchMuDirect(`/members/${resolvedId}`, {
          headers: { Authorization: authHeader },
        }, 8000);
        if (memberRes.ok) {
          const memberProf = (await memberRes.json()) as Record<string, unknown>;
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
        }
      } catch {
        // Optional fallback failed; keep /account/profile fields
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

  app.post('/api/auth/login', async (req, res) => {
    const username = String(req.body?.username ?? '').trim();
    const password = String(req.body?.password ?? '');
    if (!username || !password) {
      res.status(400).json({ error: 'Usuario y contraseña requeridos.' });
      return;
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
      let birthDate: string | null = null;
      let muAge: number | null = null;
      let ageVerifiedFromMu = false;

      try {
        const profile = await fetchMuAuthenticatedProfileServer(`Bearer ${token}`, resolvedId);
        if (profile && !profile.unauthorized) {
          if (profile.username) resolvedUsername = profile.username;
          if (profile.id > 0) resolvedId = profile.id;
          avatarUrl = profile.avatarUrl;
          birthDate = profile.birthDate;
          muAge = profile.muAge;
          ageVerifiedFromMu = profile.ageVerifiedFromMu;
        }
      } catch {
        // Fail-closed: if profile could not be verified, age remains unverified
      }

      res.json({
        sessionToken: token,
        user: {
          user_id: resolvedId,
          username: resolvedUsername,
          avatar: avatarUrl ? { url: avatarUrl } : null,
          avatarUrl,
          birth_date: birthDate,
          mu_age: muAge,
          age_verified_from_mu: ageVerifiedFromMu,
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
    const rawUid = Number(req.query.uid);
    const knownUid = Number.isFinite(rawUid) && rawUid > 0 ? Math.trunc(rawUid) : undefined;
    try {
      const profile = await fetchMuAuthenticatedProfileServer(auth, knownUid);
      if (profile?.unauthorized) {
        res.status(401).json({ valid: false, error: 'Sesión expirada' });
        return;
      }
      if (profile) {
        res.json({
          valid: true,
          user: {
            id: profile.id > 0 ? profile.id : undefined,
            username: profile.username,
            avatarUrl: profile.avatarUrl,
            birthDate: profile.birthDate,
            muAge: profile.muAge,
            ageVerifiedFromMu: profile.ageVerifiedFromMu,
          },
        });
        return;
      }
    } catch {
      // Keep local active session if offline
    }
    res.json({ valid: true, offline: true });
  });

  interface CachedSeriesMeta {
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
    for (let i = 0; i < batchTargets.length; i += 6) {
      const slice = batchTargets.slice(i, i + 6);
      await Promise.all(
        slice.map(async (sid) => {
          for (let attempt = 0; attempt < 2; attempt += 1) {
            try {
              const res = await fetchMuDirect(`/series/${sid}`, undefined, 9000);
              if (!res.ok) {
                if (attempt === 0 && (res.status === 429 || res.status >= 500)) {
                  await new Promise((r) => setTimeout(r, res.status === 429 ? 400 : 150));
                  continue;
                }
                return;
              }
              const s = (await res.json()) as {
                image?: unknown;
                type?: string;
                genres?: Array<{ genre?: string } | string>;
                categories?: Array<{ category?: string } | string>;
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
              const resolvedGenres = (s.genres ?? [])
                .map((g) => (typeof g === 'string' ? g : g.genre))
                .filter((g): g is string => Boolean(g));
              const resolvedCategories = (s.categories ?? [])
                .map((c) => (typeof c === 'string' ? c : c.category))
                .filter((c): c is string => Boolean(c));
              const resolvedType = s.type?.trim() || 'Manga';
              const meta: CachedSeriesMeta = {
                coverUrl: resolveCoverUrl(s.image) ?? resolveCoverUrl(s),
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
              };
              if (seriesMetaCache.size > 1200) seriesMetaCache.clear();
              seriesMetaCache.set(sid, meta);
              return;
            } catch {
              if (attempt === 0) {
                await new Promise((r) => setTimeout(r, 150));
                continue;
              }
              return;
            }
          }
        }),
      );
      if (i + 6 < batchTargets.length) {
        await new Promise((r) => setTimeout(r, 80));
      }
    }

    // Unregistered releases (seriesId <= 0 or [Add]) stay marked unregistered so they navigate straight to Sources.
    return items.map((item) => {
      let updated = item;
      if (updated.seriesId > 0) {
        const meta = seriesMetaCache.get(updated.seriesId);
        if (meta && now - meta.cachedAt < META_CACHE_TTL_MS) {
          const finalType = meta.type || updated.type;
          const finalPublisher = updated.publisher ?? meta.publisher;
          const finalGenres = updated.genres.length > 0 ? updated.genres : meta.genres;
          const finalCategories =
            updated.categories && updated.categories.length > 0 ? updated.categories : meta.categories;
          updated = {
            ...updated,
            coverUrl: updated.coverUrl ?? meta.coverUrl,
            type: finalType,
            genres: finalGenres,
            categories: finalCategories,
            rating: updated.rating ?? meta.rating,
            publisher: finalPublisher,
            origin: getOriginFlag({
              type: finalType,
              publisher: finalPublisher,
              title: updated.seriesTitle,
              genres: finalGenres,
              origin: meta.origin !== 'UNKNOWN' ? meta.origin : updated.origin,
            }),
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
        const rawType = (det.type ?? metaSeries.type)?.trim() || null;
        const genres = Array.isArray(det.genres)
          ? det.genres
          : Array.isArray(metaSeries.genres)
            ? metaSeries.genres
            : [];
        const seriesTitle = metaSeries.title ?? rec.title ?? 'Sin título';
        const origin = getOriginFlag({
          type: rawType,
          publisher,
          publishers: (det.serialized_in ?? []).map((x) => x.publisher_name ?? ''),
          title: seriesTitle,
          genres,
        });
        const resolvedSid =
          parseSeriesIdentifier(det.series_id) ??
          parseSeriesIdentifier(metaSeries.series_id) ??
          parseSeriesIdentifier(metaSeries.url) ??
          0;
        const rawSeriesUrl = typeof metaSeries.url === 'string' && metaSeries.url.trim() ? metaSeries.url.trim() : null;
        const unregisteredByTag = hasAddTag(seriesTitle) || hasAddTag(rec.title);
        const hasSeriesPage = resolvedSid > 0 && !unregisteredByTag;

        return {
          id: rec.id ?? 10000 + idx + upstreamPage * 1000,
          seriesId: hasSeriesPage ? resolvedSid : 0,
          title: rec.title ?? metaSeries.title ?? 'Sin título',
          seriesTitle,
          chapter: rec.chapter ?? null,
          volume: rec.volume ?? null,
          publishedAt,
          origin,
          type: rawType ?? 'Manga',
          groupName: rec.groups?.[0]?.name ?? null,
          publisher,
          completed: Boolean(det.completed),
          rating: typeof det.bayesian_rating === 'number' && det.bayesian_rating > 0 ? det.bayesian_rating : null,
          coverUrl: hasSeriesPage
            ? (resolveCoverUrl(entry.cover) ??
              resolveCoverUrl(metaSeries) ??
              resolveCoverUrl(det) ??
              resolveCoverUrl(entry))
            : null,
          genres,
          inMyList: Boolean(entry.metadata?.user_list?.list_type),
          seriesUrl: hasSeriesPage ? rawSeriesUrl : null,
          hasSeriesPage,
          isRegistered: hasSeriesPage,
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
          results: [],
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
          const publisher = r.original_publisher ?? r.serialized_in?.[0]?.publisher_name ?? null;
          const type = r.type ?? 'Manga';
          const title = r.title ?? 'Sin título';
          return {
            seriesId: r.series_id,
            title,
            coverUrl: resolveCoverUrl(img),
            type,
            origin: getOriginFlag({
              type: r.type ?? null,
              publisher,
              publishers: (r.serialized_in ?? []).map((x) => x.publisher_name ?? ''),
              title,
              alternativeTitles,
              genres,
            }),
            year: r.year ?? null,
            publisher,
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
        res.json({
          results: [],
          totalHits: 0,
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
          origin: getOriginFlag({
            type: r.type ?? null,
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
      res.json({ results });
    } catch {
      res.json({ results: [] });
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
      // Ignore upstream errors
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
          categories: detail.tags,
          rating: detail.bayesianRating,
          publisher: detail.originalPublishers?.[0] ?? detail.publishers[0] ?? null,
          origin: detail.origin,
          completed: detail.completed,
          cachedAt: Date.now(),
        });
      }

      res.json(detail);
    } catch (err) {
      res.status(502).json({
        error: `No se pudo obtener el detalle de la serie #${id} desde MangaUpdates (${err instanceof Error ? err.message : 'error de red'}).`,
      });
    }
  };

  app.get('/api/web/series/:id', handleSeriesDetailRoute);
  app.get('/api/series/:id', handleSeriesDetailRoute);

  app.get('/api/web/mylist', async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth) {
      res.status(401).json({ error: 'Sin token de sesión' });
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
            metadata?: { series?: { series_id: number; title?: string; image?: string | { url?: { original?: string; thumb?: string } }; type?: string; genres?: Array<{ genre?: string }>; categories?: Array<{ category?: string } | string>; latest_chapter?: string; bayesian_rating?: number; original_publisher?: string } };
            record?: { series?: { id?: number; title?: string }; status?: { chapter?: string | number; volume?: string | number } };
            user_rating?: number;
          }>;
        };
        for (const entry of searchData.results ?? []) {
          const s = entry.metadata?.series;
          const sid = s?.series_id ?? entry.record?.series?.id;
          if (!sid) continue;
          const myGenres = (s?.genres ?? []).map((g) => g.genre).filter((g): g is string => Boolean(g));
          const myCategories = (s?.categories ?? [])
            .map((c) => (typeof c === 'string' ? c : c.category))
            .filter((c): c is string => Boolean(c));
          const myTitle = s?.title ?? entry.record?.series?.title ?? 'Sin título';
          items.push({
            id: `${l.list_id}-${sid}`,
            listId: l.list_id,
            seriesId: sid,
            title: myTitle,
            coverUrl:
              resolveCoverUrl(s?.image) ??
              resolveCoverUrl(s) ??
              resolveCoverUrl(entry),
            origin: getOriginFlag({
              type: s?.type ?? null,
              publisher: s?.original_publisher ?? null,
              title: myTitle,
              genres: myGenres,
            }),
            type: s?.type ?? 'Manga',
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

      const needEnrich = Array.from(
        new Set(items.filter((it) => it.seriesId > 0 && !it.coverUrl).map((it) => it.seriesId)),
      );
      const now = Date.now();
      const missingMetaIds = needEnrich.filter((sid) => {
        const cached = seriesMetaCache.get(sid);
        return !cached || now - cached.cachedAt >= META_CACHE_TTL_MS || !cached.coverUrl;
      }).slice(0, 100);

      for (let i = 0; i < missingMetaIds.length; i += 16) {
        const slice = missingMetaIds.slice(i, i + 16);
        await Promise.all(
          slice.map(async (sid) => {
            try {
              const sRes = await fetchMuDirect(`/series/${sid}`, undefined, 7000);
              if (!sRes.ok) return;
              const s = (await sRes.json()) as {
                image?: unknown;
                type?: string;
                genres?: Array<{ genre?: string } | string>;
                categories?: Array<{ category?: string } | string>;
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
              const resolvedGenres = (s.genres ?? [])
                .map((g) => (typeof g === 'string' ? g : g.genre))
                .filter((g): g is string => Boolean(g));
              const resolvedCategories = (s.categories ?? [])
                .map((c) => (typeof c === 'string' ? c : c.category))
                .filter((c): c is string => Boolean(c));
              const resolvedType = s.type?.trim() || 'Manga';
              seriesMetaCache.set(sid, {
                coverUrl: resolveCoverUrl(s.image) ?? resolveCoverUrl(s),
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
              // Skip failed enrichment
            }
          }),
        );
      }

      const enrichedItems = items.map((item) => {
        if (item.seriesId <= 0) return item;
        const meta = seriesMetaCache.get(item.seriesId);
        if (!meta) return item;
        const finalType = item.type && item.type !== 'Manga' ? item.type : meta.type || item.type;
        const finalGenres = item.genres.length > 0 ? item.genres : meta.genres;
        const finalCategories =
          item.categories && item.categories.length > 0 ? item.categories : meta.categories;
        return {
          ...item,
          coverUrl: item.coverUrl ?? meta.coverUrl,
          type: finalType,
          genres: finalGenres,
          categories: finalCategories,
          ratingMangaUpdates: item.ratingMangaUpdates ?? meta.rating,
          origin: getOriginFlag({
            type: finalType,
            publisher: meta.publisher,
            title: item.title,
            genres: finalGenres,
            origin: meta.origin !== 'UNKNOWN' ? meta.origin : item.origin,
          }),
        };
      });

      return { expired: false as const, items: enrichedItems };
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
    if (!auth) {
      console.warn('[MU-proxy] POST /api/lists/series/update sin Authorization');
      res.status(401).json({ error: 'Sin token de sesión' });
      return;
    }
    console.log('[MU-proxy] POST /api/lists/series/update', req.body);
    try {
      const upstream = await fetchUpstream('/api/lists/series/update', {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
      });
      const upText = await upstream.text().catch(() => '');
      console.log('[MU-proxy] Upstream status:', upstream.status, 'body:', upText);
      if (upstream.ok) {
        res.status(upstream.status).send(upText || JSON.stringify({ ok: true }));
        return;
      }
      if (upstream.status === 401 || upstream.status === 403 || upstream.status === 400) {
        res.status(upstream.status).send(upText || JSON.stringify({ ok: false }));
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
        const muText = await muRes.text().catch(() => '');
        console.log('[MU-proxy] Direct MU status:', muRes.status, 'body:', muText);
        res.status(muRes.status).send(muText || JSON.stringify({ ok: muRes.ok }));
      } catch (err) {
        console.error('[MU-proxy] Falló conexión con MangaUpdates:', err);
        res.status(502).json({ ok: false, error: 'No se pudo conectar con MangaUpdates' });
      }
    }
  });

  app.post('/api/lists/series', async (req, res) => {
    const auth = req.headers.authorization;
    if (!auth) {
      console.warn('[MU-proxy] POST /api/lists/series sin Authorization');
      res.status(401).json({ error: 'Sin token de sesión' });
      return;
    }
    console.log('[MU-proxy] POST /api/lists/series', req.body);
    try {
      const muRes = await fetchMuDirect('/lists/series', {
        method: 'POST',
        headers: { Authorization: auth, 'Content-Type': 'application/json' },
        body: JSON.stringify(req.body),
      });
      const muText = await muRes.text().catch(() => '');
      console.log('[MU-proxy] Direct MU /lists/series status:', muRes.status, 'body:', muText);
      res.status(muRes.status).send(muText || JSON.stringify({ ok: muRes.ok }));
    } catch (err) {
      console.error('[MU-proxy] Falló /lists/series:', err);
      res.status(502).json({ ok: false, error: 'No se pudo conectar con MangaUpdates' });
    }
  });

  if (process.env.NODE_ENV !== 'production') {
    const vite = await createViteServer({
      server: { middlewareMode: true, hmr: false },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else {
    const distDir = path.join(__dirname, 'dist');
    app.use(express.static(distDir));
    app.get('/*splat', (_req, res) => {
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
