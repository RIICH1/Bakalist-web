import crypto from 'node:crypto';
import dns from 'node:dns/promises';
import net from 'node:net';
import vm from 'node:vm';
import zlib from 'node:zlib';
import type {
  CatalogSourceItem,
  ChapterInfo,
  GlobalSourceSearchGroup,
  GlobalSourceSearchResponse,
  GlobalSourceSearchStatus,
  ReaderPagesResult,
  SourceCustomHeaders,
  SourceMangaResult,
} from './types.ts';
import {
  BUILTIN_SOURCES,
  createSpaDomainCache,
  DEAD_ZONATMO_HOSTS,
  DEFAULT_SPA_WAIT_SELECTOR,
  detectMadaraAjaxCandidates,
  extractChaptersFromHtml,
  extractCssBackgroundImage,
  extractReaderImagesFromHtml,
  extractSpaSiteConfig,
  extractSubmanhwaCards,
  extractZonaTmoCards,
  isLikelyHtmlDocumentUrl,
  isSpaEmptyShell,
  matchDedicatedSource,
  normalizeTitleForMatch,
  scoreTitleMatch,
  ZONATMO_DOMAINS,
} from './cmsExtractors.ts';
import {
  enqueueDomainRequest,
  isTimeoutErrorLike,
  logSourceError,
  runWithBackoffRetry,
  sleepMs,
} from './domainRequestQueue.ts';

export { BUILTIN_SOURCES };

export const DEFAULT_KEIYOUSHI_REPO = 'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb';

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';
const ALT_UA =
  'Mozilla/5.0 (X11; Linux x86_64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/130.0.0.0 Safari/537.36';

interface BackendCfSession {
  cookie: string;
  userAgent: string;
  expiresAt: number;
}

const cfSessionCache = new Map<string, BackendCfSession>();
const CF_SESSION_TTL_MS = 30 * 60 * 1000;
const inflightFlareSolverr = new Map<string, Promise<{ html: string; cookie: string; userAgent: string; url: string; status: number } | null>>();

function getOriginSafe(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl);
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

export function getBackendCfSession(rawUrl: string): { cookie: string; userAgent: string } | undefined {
  const origin = getOriginSafe(rawUrl);
  if (!origin) return undefined;
  const entry = cfSessionCache.get(origin);
  if (!entry) return undefined;
  if (entry.expiresAt <= Date.now()) {
    cfSessionCache.delete(origin);
    return undefined;
  }
  return { cookie: entry.cookie, userAgent: entry.userAgent };
}

function saveBackendCfSession(rawUrl: string, cookie: string, userAgent: string): void {
  const origin = getOriginSafe(rawUrl);
  const cleanCookie = sanitizeHeaderValue(cookie);
  const cleanUa = sanitizeHeaderValue(userAgent);
  if (!origin || !cleanCookie) return;
  if (cfSessionCache.size >= 200) {
    const firstKey = cfSessionCache.keys().next().value;
    if (firstKey) cfSessionCache.delete(firstKey);
  }
  cfSessionCache.set(origin, {
    cookie: cleanCookie,
    userAgent: cleanUa || DEFAULT_UA,
    expiresAt: Date.now() + CF_SESSION_TTL_MS,
  });
}

let flareSolverrLastAwakeAt = 0;

function resolveFlareSolverrEndpoint(): string | null {
  const raw = process.env.FLARESOLVERR_URL?.trim();
  if (!raw) return null;
  try {
    const u = new URL(raw);
    if (u.protocol !== 'http:' && u.protocol !== 'https:') return null;
    if (!u.pathname || u.pathname === '/') {
      u.pathname = '/v1';
    }
    return u.toString();
  } catch {
    return null;
  }
}

function resolveFlareSolverrHealthEndpoint(v1Endpoint: string): string | null {
  try {
    const u = new URL(v1Endpoint);
    u.pathname = u.pathname.replace(/\/v1\/?$/, '') + '/health';
    u.search = '';
    return u.toString();
  } catch {
    return null;
  }
}

async function wakeFlareSolverrIfCold(v1Endpoint: string): Promise<{ ready: boolean; coldStartDetected: boolean }> {
  if (Date.now() - flareSolverrLastAwakeAt < 8 * 60 * 1000) {
    return { ready: true, coldStartDetected: false };
  }
  const healthUrl = resolveFlareSolverrHealthEndpoint(v1Endpoint);
  if (!healthUrl) {
    return { ready: true, coldStartDetected: false };
  }

  let coldStartDetected = false;
  for (let attempt = 0; attempt < 2; attempt += 1) {
    const started = Date.now();
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 55000);
    try {
      const res = await fetch(healthUrl, { method: 'GET', signal: controller.signal });
      const elapsed = Date.now() - started;
      if (elapsed > 5000) {
        coldStartDetected = true;
      }
      if (res.ok) {
        await res.body?.cancel().catch(() => undefined);
        flareSolverrLastAwakeAt = Date.now();
        return { ready: true, coldStartDetected };
      }
      await res.body?.cancel().catch(() => undefined);
      if (res.status === 502 || res.status === 503 || res.status === 504) {
        coldStartDetected = true;
        if (attempt === 0) {
          await sleepMs(2500);
          continue;
        }
      }
      // Some FlareSolverr builds expose /v1 without /health; 404 means server is already awake
      if (res.status === 404) {
        flareSolverrLastAwakeAt = Date.now();
        return { ready: true, coldStartDetected };
      }
    } catch {
      coldStartDetected = true;
      if (attempt === 0) {
        await sleepMs(2000);
        continue;
      }
    } finally {
      clearTimeout(timer);
    }
  }

  return { ready: false, coldStartDetected };
}

interface FlareSolverrOptions {
  maxTimeout?: number;
  waitForSelector?: string;
  waitForTimeout?: number;
  spaRetries?: number;
}

async function postFlareSolverrRequest(
  endpoint: string,
  targetUrl: string,
  maxTimeout: number,
  extra?: { waitForSelector?: string; waitForTimeout?: number },
): Promise<{
  ok: boolean;
  httpStatus: number;
  payload?: {
    status?: string;
    message?: string;
    solution?: {
      url?: string;
      status?: number;
      response?: string;
      userAgent?: string;
      cookies?: Array<{ name?: string; value?: string }>;
    };
  };
}> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), Math.max(95000, maxTimeout + 5000));
  try {
    const bodyObj: Record<string, unknown> = {
      cmd: 'request.get',
      url: targetUrl,
      maxTimeout,
    };
    if (extra?.waitForSelector) bodyObj.waitForSelector = extra.waitForSelector;
    if (extra?.waitForTimeout && extra.waitForTimeout > 0) bodyObj.waitForTimeout = extra.waitForTimeout;

    const res = await fetch(endpoint, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(bodyObj),
      signal: controller.signal,
    });
    if (!res.ok) {
      await res.body?.cancel().catch(() => undefined);
      return { ok: false, httpStatus: res.status };
    }
    const payload = (await res.json()) as {
      status?: string;
      message?: string;
      solution?: {
        url?: string;
        status?: number;
        response?: string;
        userAgent?: string;
        cookies?: Array<{ name?: string; value?: string }>;
      };
    };
    return { ok: true, httpStatus: res.status, payload };
  } finally {
    clearTimeout(timer);
  }
}

async function solveWithFlareSolverr(
  targetUrl: string,
  options: FlareSolverrOptions = {},
): Promise<{ html: string; cookie: string; userAgent: string; url: string; status: number; coldStarting?: boolean } | null> {
  const endpoint = resolveFlareSolverrEndpoint();
  if (!endpoint) return null;

  await assertSafePublicUrl(targetUrl);
  const origin = getOriginSafe(targetUrl) || targetUrl;
  const inflightKey = `${origin}|${targetUrl}|${options.waitForSelector ? 'spa' : 'std'}`;
  const existing = inflightFlareSolverr.get(inflightKey);
  if (existing) return existing;

  const task = (async () => {
    const wakeup = await wakeFlareSolverrIfCold(endpoint);
    if (!wakeup.ready) {
      return {
        html: '',
        cookie: '',
        userAgent: DEFAULT_UA,
        url: targetUrl,
        status: 503,
        coldStarting: true,
      };
    }

    const maxTimeout = options.maxTimeout ?? 90000;
    const hasWaitOpts = Boolean(options.waitForSelector || (options.waitForTimeout && options.waitForTimeout > 0));
    const maxSpaRetries = hasWaitOpts ? (options.spaRetries ?? 2) : 0;

    try {
      let attemptRes = await postFlareSolverrRequest(
        endpoint,
        targetUrl,
        maxTimeout,
        hasWaitOpts
          ? { waitForSelector: options.waitForSelector, waitForTimeout: options.waitForTimeout }
          : undefined,
      );

      // Compatibility fallback if FlareSolverr rejects waitForSelector/waitForTimeout keys
      if (hasWaitOpts && (!attemptRes.ok || attemptRes.payload?.status !== 'ok')) {
        attemptRes = await postFlareSolverrRequest(endpoint, targetUrl, maxTimeout);
      }

      if (!attemptRes.ok) {
        return {
          html: '',
          cookie: '',
          userAgent: DEFAULT_UA,
          url: targetUrl,
          status: attemptRes.httpStatus,
          coldStarting:
            attemptRes.httpStatus === 502 ||
            attemptRes.httpStatus === 503 ||
            attemptRes.httpStatus === 504 ||
            wakeup.coldStartDetected,
        };
      }

      flareSolverrLastAwakeAt = Date.now();
      let payload = attemptRes.payload;
      let sol = payload?.solution;
      if (!sol || payload?.status !== 'ok') return null;

      // Retry with backoff delay when SPA shell is returned empty (without window.siteConfig API)
      for (let retryIdx = 0; retryIdx < maxSpaRetries; retryIdx += 1) {
        const currentHtml = sol.response || '';
        const hasSpaApi = Boolean(extractSpaSiteConfig(currentHtml)?.apiUrl);
        if (!isSpaEmptyShell(currentHtml) || hasSpaApi || looksLikeChallenge(sol.status ?? 200, currentHtml)) {
          break;
        }
        await sleepMs(2500 * (retryIdx + 1));
        const retryAttempt = await postFlareSolverrRequest(endpoint, targetUrl, maxTimeout);
        if (retryAttempt.ok && retryAttempt.payload?.status === 'ok' && retryAttempt.payload.solution) {
          payload = retryAttempt.payload;
          sol = retryAttempt.payload.solution;
        }
      }

      const cookieStr = (sol.cookies ?? [])
        .filter((c) => c?.name && c.value !== undefined)
        .map((c) => `${String(c.name).trim()}=${String(c.value).trim()}`)
        .join('; ');
      const ua = sanitizeHeaderValue(sol.userAgent) || DEFAULT_UA;
      const finalUrl = sol.url || targetUrl;
      if (cookieStr) {
        saveBackendCfSession(finalUrl, cookieStr, ua);
        saveBackendCfSession(targetUrl, cookieStr, ua);
      }
      return {
        html: sol.response || '',
        cookie: cookieStr,
        userAgent: ua,
        url: finalUrl,
        status: sol.status ?? 200,
      };
    } catch (err) {
      if (wakeup.coldStartDetected || isTimeoutErrorLike(err)) {
        return {
          html: '',
          cookie: '',
          userAgent: DEFAULT_UA,
          url: targetUrl,
          status: 504,
          coldStarting: true,
        };
      }
      return null;
    } finally {
      inflightFlareSolverr.delete(inflightKey);
    }
  })();

  inflightFlareSolverr.set(inflightKey, task);
  return task;
}

let flareSolverrKeepAliveTimer: ReturnType<typeof setInterval> | null = null;

export function startFlareSolverrKeepAlive(): void {
  const endpoint = resolveFlareSolverrEndpoint();
  if (!endpoint || flareSolverrKeepAliveTimer) return;
  const healthUrl = resolveFlareSolverrHealthEndpoint(endpoint) || endpoint;

  const ping = async () => {
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 55000);
    try {
      const res = await fetch(healthUrl, { method: 'GET', signal: controller.signal });
      await res.body?.cancel().catch(() => undefined);
      if (res.ok || res.status === 404) {
        flareSolverrLastAwakeAt = Date.now();
      }
    } catch {
      // Best-effort keep-alive ping
    } finally {
      clearTimeout(timer);
    }
  };

  void ping();
  flareSolverrKeepAliveTimer = setInterval(() => {
    void ping();
  }, 4.5 * 60 * 1000);
  flareSolverrKeepAliveTimer.unref?.();
}

// Ephemeral in-memory header registry (kept out of disk/URLs; cleared automatically after TTL)
interface EphemeralHeaderEntry {
  headers: SourceCustomHeaders;
  expiresAt: number;
}
const ephemeralHeaderMap = new Map<string, EphemeralHeaderEntry>();

export function registerEphemeralHeaders(headers?: SourceCustomHeaders): string | undefined {
  if (!headers) return undefined;
  const hasAny = Boolean(headers.referer?.trim() || headers.userAgent?.trim() || headers.cookie?.trim());
  if (!hasAny) return undefined;
  const now = Date.now();
  for (const [k, v] of ephemeralHeaderMap.entries()) {
    if (v.expiresAt < now) ephemeralHeaderMap.delete(k);
  }
  const key = crypto.randomUUID();
  ephemeralHeaderMap.set(key, { headers, expiresAt: now + 30 * 60 * 1000 });
  return key;
}

export function getEphemeralHeaders(key?: string): SourceCustomHeaders | undefined {
  if (!key) return undefined;
  const entry = ephemeralHeaderMap.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt < Date.now()) {
    ephemeralHeaderMap.delete(key);
    return undefined;
  }
  return entry.headers;
}

export function getEnvSourceHeaders(sourceId?: string): SourceCustomHeaders | undefined {
  const raw = process.env.SOURCE_HEADERS_JSON;
  if (!raw || !sourceId) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, SourceCustomHeaders>;
    return parsed[sourceId];
  } catch {
    return undefined;
  }
}

export function makeProxyImageUrl(
  rawUrl: string,
  referer?: string,
  hkey?: string,
): string {
  const params = new URLSearchParams({ url: rawUrl });
  if (referer) params.set('referer', referer);
  if (hkey) params.set('hkey', hkey);
  return `/api/image-proxy?${params.toString()}`;
}

function sanitizeHeaderValue(val?: string | null): string | undefined {
  if (!val) return undefined;
  const cleaned = val.replace(/[\r\n\0]+/g, ' ').trim();
  return cleaned || undefined;
}

function isDisallowedIp(ipRaw: string): boolean {
  const ip = ipRaw.trim().toLowerCase();
  if (!ip || ip.includes('%')) return true;

  if (ip.startsWith('::ffff:')) {
    const mapped = ip.slice('::ffff:'.length);
    if (net.isIPv4(mapped)) return isDisallowedIp(mapped);
    const hexParts = mapped.split(':');
    if (hexParts.length === 2) {
      const hi = Number.parseInt(hexParts[0], 16);
      const lo = Number.parseInt(hexParts[1], 16);
      if (Number.isFinite(hi) && Number.isFinite(lo)) {
        const ipv4 = `${(hi >> 8) & 0xff}.${hi & 0xff}.${(lo >> 8) & 0xff}.${lo & 0xff}`;
        return isDisallowedIp(ipv4);
      }
    }
    return true;
  }

  if (net.isIPv4(ip)) {
    const parts = ip.split('.').map((n) => Number.parseInt(n, 10));
    if (parts.length !== 4 || parts.some((n) => !Number.isFinite(n) || n < 0 || n > 255)) {
      return true;
    }
    const [a, b, c] = parts;
    if (a === 0 || a === 10 || a === 127 || a >= 224) return true;
    if (a === 100 && b >= 64 && b <= 127) return true;
    if (a === 169 && b === 254) return true;
    if (a === 172 && b >= 16 && b <= 31) return true;
    if (a === 192 && b === 0 && (c === 0 || c === 2)) return true;
    if (a === 192 && b === 168) return true;
    if (a === 198 && (b === 18 || b === 19)) return true;
    if (a === 198 && b === 51 && c === 100) return true;
    if (a === 203 && b === 0 && c === 113) return true;
    return false;
  }

  if (net.isIPv6(ip)) {
    if (ip === '::' || ip === '::1') return true;
    const firstSegment = ip.split(':')[0] || '';
    if (/^f[cd][0-9a-f]{2}$/i.test(firstSegment)) return true; // fc00::/7 ULA
    if (/^fe[89ab][0-9a-f]$/i.test(firstSegment)) return true; // fe80::/10 link-local
    if (/^ff[0-9a-f]{2}$/i.test(firstSegment)) return true; // ff00::/8 multicast
    if (ip.startsWith('2001:db8:')) return true; // documentation
    return false;
  }

  return true;
}

export async function assertSafePublicUrl(rawUrl: string): Promise<URL> {
  let parsed: URL;
  try {
    parsed = new URL(rawUrl.trim());
  } catch {
    throw new Error('URL inválida');
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs http o https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credenciales incrustadas en la URL no permitidas');
  }
  const host = parsed.hostname.toLowerCase().replace(/^\[|\]$/g, '');
  if (
    !host ||
    host === 'localhost' ||
    host.endsWith('.localhost') ||
    host.endsWith('.local') ||
    host.endsWith('.internal') ||
    host === 'metadata.google.internal' ||
    host === 'metadata'
  ) {
    throw new Error('Host interno o local no permitido');
  }
  if (net.isIP(host) !== 0) {
    if (isDisallowedIp(host)) {
      throw new Error('Dirección IP privada o reservada no permitida');
    }
    return parsed;
  }
  const resolved = await dns.lookup(host, { all: true });
  if (!Array.isArray(resolved) || resolved.length === 0) {
    const err = new Error(`ENOTFOUND: ${host}`) as Error & { code?: string };
    err.code = 'ENOTFOUND';
    throw err;
  }
  for (const entry of resolved) {
    if (isDisallowedIp(entry.address)) {
      throw new Error('El destino resuelve a una red privada o restringida');
    }
  }
  return parsed;
}

function buildRequestHeaders(
  baseUrl?: string,
  custom?: SourceCustomHeaders,
  extraAccept?: string,
  useAltUa = false,
  isXhr = false,
): Record<string, string> {
  const cleanUa = sanitizeHeaderValue(custom?.userAgent);
  const headers: Record<string, string> = {
    'User-Agent': cleanUa || (useAltUa ? ALT_UA : DEFAULT_UA),
    Accept:
      extraAccept ||
      (isXhr
        ? 'application/json, text/javascript, */*; q=0.01'
        : 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8'),
    'Accept-Language': 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7',
    'Sec-Fetch-Dest': isXhr ? 'empty' : 'document',
    'Sec-Fetch-Mode': isXhr ? 'cors' : 'navigate',
    'Sec-Fetch-Site': useAltUa ? 'none' : 'same-origin',
  };
  if (!isXhr) {
    headers['Upgrade-Insecure-Requests'] = '1';
  }
  const ref = sanitizeHeaderValue(custom?.referer) || (baseUrl ? `${baseUrl.replace(/\/+$/, '')}/` : undefined);
  if (ref) headers.Referer = ref;
  const cookie = sanitizeHeaderValue(custom?.cookie);
  if (cookie) headers.Cookie = cookie;
  return headers;
}

const MANGADEX_API_UA = 'BakaList/1.0 (+https://github.com/RIICH1/Bakalist-web)';

async function fetchMangaDexApi(
  url: string,
  custom?: SourceCustomHeaders,
  timeoutMs = 30000,
): Promise<Response> {
  const headers: Record<string, string> = {
    'User-Agent': sanitizeHeaderValue(custom?.userAgent) || MANGADEX_API_UA,
    Accept: 'application/json',
  };
  const ref = sanitizeHeaderValue(custom?.referer);
  const cookie = sanitizeHeaderValue(custom?.cookie);
  if (ref) headers.Referer = ref;
  if (cookie) headers.Cookie = cookie;
  return enqueueDomainRequest(url, () =>
    runWithBackoffRetry(() => fetchWithTimeout(url, { headers }, timeoutMs), {
      shouldAbortError: isDnsError,
    }),
  );
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 30000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  const maxRedirects = 5;
  let currentUrl = url;
  let currentInit: RequestInit = { ...init };

  try {
    for (let hop = 0; hop <= maxRedirects; hop += 1) {
      const safeParsed = await assertSafePublicUrl(currentUrl);
      const res = await fetch(safeParsed.toString(), {
        ...currentInit,
        redirect: 'manual',
        signal: controller.signal,
      });

      if (res.status >= 300 && res.status < 400) {
        const location = res.headers.get('location');
        if (!location || hop === maxRedirects) {
          return res;
        }
        await res.body?.cancel().catch(() => undefined);
        const nextUrl = new URL(location, safeParsed);
        if (nextUrl.origin !== safeParsed.origin && currentInit.headers) {
          const nextHeaders = new Headers(currentInit.headers);
          nextHeaders.delete('Cookie');
          nextHeaders.delete('Authorization');
          currentInit = { ...currentInit, headers: nextHeaders };
        }
        currentUrl = nextUrl.toString();
        continue;
      }

      return res;
    }
    throw new Error('Demasiadas redirecciones');
  } finally {
    clearTimeout(timer);
  }
}

function isDnsError(err: unknown): boolean {
  const anyErr = err as { code?: string; message?: string; cause?: { code?: string; message?: string } };
  const code = String(anyErr?.cause?.code || anyErr?.code || '').toUpperCase();
  const msg = String(anyErr?.cause?.message || anyErr?.message || '').toLowerCase();
  return (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNREFUSED' ||
    msg.includes('enotfound') ||
    msg.includes('getaddrinfo') ||
    msg.includes('unable to resolve host')
  );
}

const backendSpaDomainCache = createSpaDomainCache();

async function fetchWithRealisticRetry(
  url: string,
  baseUrl: string,
  custom?: SourceCustomHeaders,
  timeoutMs = 30000,
  extraHeaders?: Record<string, string>,
  method: 'GET' | 'POST' = 'GET',
  body?: string,
  flareOptions?: FlareSolverrOptions,
): Promise<Response> {
  const cachedCf = getBackendCfSession(url) || getBackendCfSession(baseUrl);
  const effectiveCustom: SourceCustomHeaders = {
    userAgent: custom?.userAgent || cachedCf?.userAgent,
    cookie: custom?.cookie || cachedCf?.cookie,
    referer: custom?.referer,
  };
  const isXhr = Boolean(
    extraHeaders?.['X-Requested-With'] || extraHeaders?.Accept?.includes('application/json'),
  );
  const isHtmlCandidate = isLikelyHtmlDocumentUrl(url, undefined, method, isXhr);
  const knownSpa = isHtmlCandidate ? backendSpaDomainCache.get(url) : undefined;
  const effectiveFlareOptions: FlareSolverrOptions | undefined =
    flareOptions ??
    (knownSpa === true
      ? {
          waitForSelector: DEFAULT_SPA_WAIT_SELECTOR,
          waitForTimeout: 5000,
          spaRetries: 2,
        }
      : undefined);

  const res = await enqueueDomainRequest(url, () =>
    runWithBackoffRetry(
      async (attempt) => {
        const useAlt = attempt > 0;
        const headers = {
          ...buildRequestHeaders(baseUrl, effectiveCustom, extraHeaders?.Accept, useAlt, isXhr),
          ...extraHeaders,
        };
        const out = await fetchWithTimeout(url, { method, headers, body }, timeoutMs);
        if ((out.status === 403 || out.status === 503) && attempt === 0) {
          await out.body?.cancel().catch(() => undefined);
          await sleepMs(300);
          const altHeaders = {
            ...buildRequestHeaders(baseUrl, effectiveCustom, extraHeaders?.Accept, true, isXhr),
            ...extraHeaders,
          };
          return fetchWithTimeout(url, { method, headers: altHeaders, body }, timeoutMs);
        }
        return out;
      },
      { shouldAbortError: isDnsError },
    ),
  );

  if ((res.status === 403 || res.status === 503) && method === 'GET') {
    let solved = await solveWithFlareSolverr(url, effectiveFlareOptions);
    if (solved?.coldStarting) {
      await res.body?.cancel().catch(() => undefined);
      throw new Error('FLARESOLVERR_COLD_START');
    }
    if (solved && solved.html && !looksLikeChallenge(solved.status, solved.html)) {
      if (isHtmlCandidate) {
        const hasSpaApi = Boolean(extractSpaSiteConfig(solved.html)?.apiUrl);
        const isEmpty = !hasSpaApi && isSpaEmptyShell(solved.html);
        if (isEmpty && !effectiveFlareOptions?.waitForTimeout) {
          backendSpaDomainCache.set(url, true);
          const spaSolved = await solveWithFlareSolverr(url, {
            waitForSelector: DEFAULT_SPA_WAIT_SELECTOR,
            waitForTimeout: 5000,
            spaRetries: 2,
          });
          if (spaSolved?.coldStarting) {
            await res.body?.cancel().catch(() => undefined);
            throw new Error('FLARESOLVERR_COLD_START');
          }
          if (spaSolved && spaSolved.html && !looksLikeChallenge(spaSolved.status, spaSolved.html)) {
            solved = spaSolved;
          }
        } else {
          backendSpaDomainCache.set(url, isEmpty);
        }
      }
      await res.body?.cancel().catch(() => undefined);
      return new Response(solved.html, {
        status: solved.status >= 200 && solved.status < 400 ? solved.status : 200,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      });
    }
  } else if (
    res.ok &&
    isHtmlCandidate &&
    isLikelyHtmlDocumentUrl(url, res.headers.get('content-type') || '', method, isXhr)
  ) {
    const initialHtml = await res.text();
    const hasSpaApi = Boolean(extractSpaSiteConfig(initialHtml)?.apiUrl);
    const emptySpa = !hasSpaApi && isSpaEmptyShell(initialHtml);
    backendSpaDomainCache.set(url, emptySpa);
    if (emptySpa) {
      const spaRetryOptions: FlareSolverrOptions = effectiveFlareOptions ?? {
        waitForSelector: DEFAULT_SPA_WAIT_SELECTOR,
        waitForTimeout: 5000,
        spaRetries: 2,
      };
      const solved = await solveWithFlareSolverr(url, spaRetryOptions);
      if (solved?.coldStarting) {
        throw new Error('FLARESOLVERR_COLD_START');
      }
      if (solved && solved.html && !looksLikeChallenge(solved.status, solved.html) && !isSpaEmptyShell(solved.html)) {
        return new Response(solved.html, {
          status: solved.status >= 200 && solved.status < 400 ? solved.status : 200,
          headers: { 'content-type': 'text/html; charset=utf-8' },
        });
      }
    }
    return new Response(initialHtml, {
      status: res.status,
      statusText: res.statusText,
      headers: {
        'content-type': res.headers.get('content-type') || 'text/html; charset=utf-8',
      },
    });
  }

  return res;
}

function looksLikeChallenge(status: number, body: string): boolean {
  if (status === 401 || status === 403 || status === 429 || status === 503) return true;
  if (body.length >= 45000) return false;
  const lower = body.slice(0, 8000).toLowerCase();
  return (
    lower.includes('<title>just a moment') ||
    lower.includes('just a moment...</title>') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('attention required! | cloudflare') ||
    (lower.includes('/cdn-cgi/challenge-platform/') && (lower.includes('challenge-form') || lower.includes('_cf_chl_opt')))
  );
}

function classifyNetworkOrParseError(
  err: unknown,
  sourceName: string,
  baseUrl?: string,
): { status: GlobalSourceSearchStatus; error: string } {
  const anyErr = err as { code?: string; message?: string; name?: string; cause?: { code?: string; message?: string } };
  const code = String(anyErr?.cause?.code || anyErr?.code || '').toUpperCase();
  const rawMsg = String(anyErr?.cause?.message || anyErr?.message || err || 'error desconocido');
  const lowerMsg = rawMsg.toLowerCase();
  let host = baseUrl || sourceName;
  try {
    if (baseUrl) host = new URL(baseUrl).hostname;
  } catch {
    // Keep raw
  }

  if (rawMsg.includes('FLARESOLVERR_COLD_START')) {
    const msg = `Servidor iniciando, espera 30s e intenta de nuevo en ${sourceName}.`;
    logSourceError({
      sourceId: sourceName,
      host: baseUrl || sourceName,
      kind: 'cold_start',
      error: msg,
    });
    return {
      status: 'error',
      error: msg,
    };
  }

  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNREFUSED' ||
    code === 'ERR_INVALID_URL' ||
    lowerMsg.includes('enotfound') ||
    lowerMsg.includes('getaddrinfo') ||
    lowerMsg.includes('unable to resolve host')
  ) {
    const msg = `Host no resuelto / error de DNS (${host}). El dominio puede haber cambiado o estar caído.`;
    logSourceError({
      sourceId: sourceName,
      host: baseUrl || sourceName,
      kind: 'dns',
      error: msg,
    });
    return {
      status: 'dns',
      error: msg,
    };
  }

  if (
    err instanceof SyntaxError ||
    lowerMsg.includes('suggestiondto') ||
    lowerMsg.includes('unexpected token') ||
    lowerMsg.includes('json')
  ) {
    return {
      status: 'parse',
      error: `Error de estructura o parseo en ${sourceName}: ${rawMsg.slice(0, 100)}`,
    };
  }

  if (anyErr?.name === 'AbortError' || lowerMsg.includes('abort') || lowerMsg.includes('timeout')) {
    const msg = `Tiempo de espera agotado al conectar con ${sourceName}. Puedes reintentar.`;
    logSourceError({
      sourceId: sourceName,
      host: baseUrl || sourceName,
      kind: 'timeout',
      error: msg,
    });
    return {
      status: 'error',
      error: msg,
    };
  }

  const msg = `Error al conectar con ${sourceName}: ${rawMsg}`;
  logSourceError({
    sourceId: sourceName,
    host: baseUrl || sourceName,
    kind: 'network',
    error: msg,
  });
  return {
    status: 'error',
    error: msg,
  };
}

function buildBlockedHttpOutcome(
  httpStatus: number,
  ctx: { sourceId?: string; name: string; baseUrl: string },
): { status: GlobalSourceSearchStatus; results: SourceMangaResult[]; requiresHeaders: boolean; error: string } {
  if (httpStatus === 429) {
    const msg = `Demasiadas peticiones en ${ctx.name} (HTTP 429). Reintenta en unos segundos.`;
    logSourceError({
      sourceId: ctx.sourceId || ctx.name,
      host: ctx.baseUrl,
      kind: 'rate_limit',
      error: msg,
    });
    return {
      status: 'error',
      results: [],
      requiresHeaders: false,
      error: msg,
    };
  }
  const msg = `Fallo al evitar Cloudflare en ${ctx.name} (HTTP ${httpStatus}).`;
  logSourceError({
    sourceId: ctx.sourceId || ctx.name,
    host: ctx.baseUrl,
    kind: 'cloudflare',
    error: msg,
  });
  return {
    status: 'cloudflare',
    results: [],
    requiresHeaders: true,
    error: msg,
  };
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, ' '));
}

function toAbsoluteUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

function extractImageAttr(tagOrHtml: string): string | undefined {
  const attrs = ['data-src', 'data-lazy-src', 'data-original', 'data-cfsrc', 'srcset', 'src'];
  for (const attr of attrs) {
    const regex = new RegExp(`\\b${attr}\\s*=\\s*(['"])([^'"]+)\\1`, 'i');
    const m = tagOrHtml.match(regex);
    if (!m?.[2]) continue;
    let candidate = m[2].trim();
    if (attr === 'srcset') {
      candidate = candidate.split(',')[0]?.trim().split(/\s+/)[0] || '';
    }
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    if (
      lower.startsWith('data:image/') ||
      lower.includes('loading.gif') ||
      lower.includes('placeholder') ||
      lower.includes('spinner')
    ) {
      continue;
    }
    return candidate;
  }
  return undefined;
}

function decodeObfuscatedImageUrl(raw: string, baseUrl: string): string {
  const trimmed = decodeHtmlEntities(raw.trim());
  if (!trimmed) return '';
  const schemeMatch = trimmed.match(/^https?:\/\/(aHR0[A-Za-z0-9+/=_-]+)$/i);
  if (schemeMatch?.[1]) {
    try {
      const b64 = Buffer.from(schemeMatch[1], 'base64').toString('utf8');
      const uriDecoded = decodeURIComponent(b64);
      if (uriDecoded.startsWith('http://') || uriDecoded.startsWith('https://')) {
        return uriDecoded;
      }
    } catch {
      // Fall through to standard URL normalization
    }
  }
  return toAbsoluteUrl(trimmed, baseUrl);
}

// ---------------- Keiyoushi Protobuf & JSON Catalog Parser ----------------

function readVarint(buf: Buffer, pos: number): [number, number] {
  let res = 0n;
  let shift = 0n;
  let cursor = pos;
  while (cursor < buf.length) {
    const b = BigInt(buf[cursor++]);
    res |= (b & 0x7fn) << shift;
    if ((b & 0x80n) === 0n) break;
    shift += 7n;
  }
  return [Number(res), cursor];
}

function parseProtoMsg(buf: Buffer): Record<number, Array<number | Buffer>> {
  const out: Record<number, Array<number | Buffer>> = {};
  let pos = 0;
  while (pos < buf.length) {
    const [tag, p1] = readVarint(buf, pos);
    pos = p1;
    const field = tag >> 3;
    const wire = tag & 7;
    let val: number | Buffer;
    if (wire === 0) {
      [val, pos] = readVarint(buf, pos);
    } else if (wire === 2) {
      const [len, p2] = readVarint(buf, pos);
      pos = p2;
      val = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wire === 1) {
      val = buf.subarray(pos, pos + 8);
      pos += 8;
    } else if (wire === 5) {
      val = buf.subarray(pos, pos + 4);
      pos += 4;
    } else {
      break;
    }
    if (!out[field]) out[field] = [];
    out[field].push(val);
  }
  return out;
}

function protoStr(msg: Record<number, Array<number | Buffer>>, field: number): string {
  const v = msg[field]?.[0];
  return Buffer.isBuffer(v) ? v.toString('utf8') : '';
}

interface CachedCatalog {
  repoUrl: string;
  fetchedAt: number;
  items: CatalogSourceItem[];
  warning?: string;
}

let catalogCache: CachedCatalog | null = null;
const CATALOG_TTL_MS = 15 * 60 * 1000;

function normalizeRepoUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return DEFAULT_KEIYOUSHI_REPO;
  if (trimmed.endsWith('/index.min.proto')) {
    return trimmed.replace(/\/index\.min\.proto$/, '/index.pb');
  }
  return trimmed;
}

// matchDedicatedSource is imported from ./cmsExtractors.ts

function buildBuiltinCatalogItems(): CatalogSourceItem[] {
  return BUILTIN_SOURCES.map((s) => {
    let fallbackIcon: string | null = null;
    try {
      const host = new URL(s.baseUrl).hostname;
      fallbackIcon = makeProxyImageUrl(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
    } catch {
      fallbackIcon = null;
    }
    return {
      id: s.id,
      name: s.name,
      pkg: `eu.kanade.tachiyomi.extension.${s.lang}.${s.id}`,
      lang: s.lang,
      baseUrl: s.baseUrl,
      iconUrl: fallbackIcon,
      version: 'Web 1.0',
      nsfw: 'SFW',
      repoOrigin: 'Adaptador integrado',
      adapterSupported: true,
      adapterKind: 'dedicated',
      note: s.note,
    };
  });
}

export async function getKeiyoushiCatalog(options: {
  repoUrl?: string;
  lang?: string;
  query?: string;
  forceRefresh?: boolean;
  enabled?: boolean;
}): Promise<{
  items: CatalogSourceItem[];
  total: number;
  fetchedAt: number;
  repoUrl: string;
  offlineFallback?: boolean;
  warning?: string;
}> {
  const effectiveRepo = normalizeRepoUrl(options.repoUrl);
  const builtin = buildBuiltinCatalogItems();

  let allItems: CatalogSourceItem[] = [];
  let fetchedAt = Date.now();
  let offlineFallback = false;
  let warning: string | undefined;

  if (options.enabled === false) {
    allItems = builtin;
  } else {
    const canUseCache =
      !options.forceRefresh &&
      catalogCache &&
      catalogCache.repoUrl === effectiveRepo &&
      Date.now() - catalogCache.fetchedAt < CATALOG_TTL_MS;

    if (canUseCache && catalogCache) {
      allItems = catalogCache.items;
      fetchedAt = catalogCache.fetchedAt;
      warning = catalogCache.warning;
    } else {
      try {
        const res = await fetchWithTimeout(effectiveRepo, {
          headers: { 'User-Agent': DEFAULT_UA },
        }, 15000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const buf = Buffer.from(await res.arrayBuffer());
        const parsedMap = new Map<string, CatalogSourceItem>();

        for (const b of builtin) {
          parsedMap.set(b.id, b);
        }

        const isJson =
          effectiveRepo.endsWith('.json') ||
          buf.subarray(0, 20).toString('utf8').trimStart().startsWith('[') ||
          buf.subarray(0, 20).toString('utf8').trimStart().startsWith('{');

        if (isJson) {
          type BackendJsonSource = {
            name?: string;
            lang?: string;
            language?: string;
            id?: string | number;
            baseUrl?: string;
            homeUrl?: string;
          };
          type BackendJsonExtension = {
            name?: string;
            pkg?: string;
            packageName?: string;
            lang?: string;
            language?: string;
            version?: string;
            versionName?: string;
            nsfw?: number;
            hasNSFW?: boolean;
            contentWarning?: string;
            iconUrl?: string;
            icon?: string;
            resources?: { iconUrl?: string };
            sources?: BackendJsonSource[];
          };
          const parsedJson = JSON.parse(buf.toString('utf8')) as
            | BackendJsonExtension[]
            | {
                extensions?: BackendJsonExtension[];
                extensionList?: BackendJsonExtension[] | { extensions?: BackendJsonExtension[] };
              };
          const jsonData: BackendJsonExtension[] = Array.isArray(parsedJson)
            ? parsedJson
            : Array.isArray(parsedJson?.extensions)
              ? parsedJson.extensions
              : Array.isArray(parsedJson?.extensionList)
                ? parsedJson.extensionList
                : Array.isArray(parsedJson?.extensionList?.extensions)
                  ? parsedJson.extensionList.extensions
                  : [];
          if (jsonData.length > 0 && jsonData.length <= 3 && jsonData.some((e) => (e.name || '').includes('Outdated'))) {
            warning = 'El índice .json heredado está obsoleto; usando index.pb / adaptadores integrados.';
          } else {
            for (const ext of jsonData) {
              const nsfwTag: CatalogSourceItem['nsfw'] =
                ext.contentWarning === 'CONTENT_WARNING_NSFW' || ext.hasNSFW === true || ext.nsfw === 1 || ext.nsfw === 3
                  ? '18+'
                  : ext.contentWarning === 'CONTENT_WARNING_MIXED' || ext.nsfw === 2
                    ? 'MIXED'
                    : 'SFW';
              const pkg = (ext.packageName || ext.pkg || '').trim();
              const version = (ext.versionName || ext.version || '').trim() || undefined;
              const extIcon = (ext.resources?.iconUrl || ext.iconUrl || ext.icon || '').trim() || null;
              for (const src of ext.sources ?? []) {
                const baseUrl = (src.homeUrl || src.baseUrl || '').trim();
                if (!baseUrl) continue;
                const sName = (src.name || ext.name || 'Fuente').trim();
                const lang = (src.language || src.lang || ext.language || ext.lang || 'all').toLowerCase();
                const matched = matchDedicatedSource(baseUrl) || matchDedicatedSource(sName);
                const sid = matched?.id ?? String(src.id || `${pkg || sName}-${lang}`).toLowerCase();
                if (!parsedMap.has(sid)) {
                  let resolvedIcon: string | null = extIcon ? makeProxyImageUrl(extIcon, 'https://cdn.jsdelivr.net/') : null;
                  if (!resolvedIcon) {
                    try {
                      const host = new URL(baseUrl).hostname;
                      resolvedIcon = makeProxyImageUrl(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
                    } catch {
                      resolvedIcon = null;
                    }
                  }
                  parsedMap.set(sid, {
                    id: sid,
                    name: sName,
                    pkg: pkg || sid,
                    lang,
                    baseUrl,
                    iconUrl: resolvedIcon,
                    version,
                    nsfw: nsfwTag,
                    repoOrigin: 'Keiyoushi',
                    adapterSupported: true,
                    adapterKind: matched ? 'dedicated' : 'generic',
                    note: matched?.note,
                  });
                }
              }
            }
          }
        } else {
          let raw = buf;
          if (buf[0] === 0x1f && buf[1] === 0x8b) {
            raw = zlib.gunzipSync(buf);
          }
          const root = parseProtoMsg(raw);
          const container = Buffer.isBuffer(root[101]?.[0]) ? parseProtoMsg(root[101][0]) : root;
          const extBufs = (container[1] ?? []).filter((x): x is Buffer => Buffer.isBuffer(x));
          for (const eb of extBufs) {
            const ext = parseProtoMsg(eb);
            const extName = protoStr(ext, 1);
            const pkg = protoStr(ext, 2);
            const metaBuf = ext[3]?.[0];
            const meta = Buffer.isBuffer(metaBuf) ? parseProtoMsg(metaBuf) : {};
            const iconUrl = protoStr(meta, 2) || null;
            const proxiedIcon = iconUrl ? makeProxyImageUrl(iconUrl, 'https://cdn.jsdelivr.net/') : null;
            const version = protoStr(ext, 6) || undefined;
            const nsfwRaw = typeof ext[7]?.[0] === 'number' ? ext[7][0] : 1;
            const nsfwTag: CatalogSourceItem['nsfw'] =
              nsfwRaw === 3 ? '18+' : nsfwRaw === 2 ? 'MIXED' : 'SFW';
            const sourceBufs = (ext[8] ?? []).filter((x): x is Buffer => Buffer.isBuffer(x));
            for (const sb of sourceBufs) {
              const s = parseProtoMsg(sb);
              const rawId = s[1]?.[0];
              const sName = protoStr(s, 2) || extName;
              const lang = (protoStr(s, 3) || 'all').toLowerCase();
              const baseUrl = protoStr(s, 4);
              if (!baseUrl || !baseUrl.startsWith('http')) continue;
              const matched = matchDedicatedSource(baseUrl) || matchDedicatedSource(sName);
              const sid = matched?.id ?? (typeof rawId === 'number' ? String(rawId) : `${pkg}:${sName}`);
              const existing = parsedMap.get(sid);
              if (existing && matched) {
                parsedMap.set(sid, {
                  ...existing,
                  iconUrl: proxiedIcon || existing.iconUrl,
                  version: version || existing.version,
                  nsfw: nsfwTag,
                  pkg: pkg || existing.pkg,
                  repoOrigin: 'Keiyoushi + Directo',
                });
              } else if (!existing) {
                parsedMap.set(sid, {
                  id: sid,
                  name: sName,
                  pkg,
                  lang,
                  baseUrl,
                  iconUrl: proxiedIcon,
                  version,
                  nsfw: nsfwTag,
                  repoOrigin: 'Keiyoushi',
                  adapterSupported: true,
                  adapterKind: matched ? 'dedicated' : 'generic',
                  note: matched?.note,
                });
              }
            }
          }
        }

        allItems = Array.from(parsedMap.values());
        catalogCache = { repoUrl: effectiveRepo, fetchedAt, items: allItems, warning };
      } catch (err) {
        offlineFallback = true;
        warning = `No se pudo descargar el índice Keiyoushi (${err instanceof Error ? err.message : 'red'}). Usando fuentes locales integradas.`;
        allItems = builtin;
      }
    }
  }

  const langFilter = (options.lang || 'Todos').toLowerCase();
  const q = (options.query || '').trim().toLowerCase();

  const filtered = allItems.filter((item) => {
    if (langFilter === 'español' || langFilter === 'es') {
      if (item.lang !== 'es' && item.lang !== 'all') return false;
    } else if (langFilter === 'english' || langFilter === 'en') {
      if (item.lang !== 'en' && item.lang !== 'all') return false;
    }
    if (q) {
      return (
        item.name.toLowerCase().includes(q) ||
        item.baseUrl.toLowerCase().includes(q) ||
        item.pkg.toLowerCase().includes(q) ||
        (item.version || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.adapterKind !== b.adapterKind) return a.adapterKind === 'dedicated' ? -1 : 1;
    const aPref = (langFilter === 'español' && a.lang === 'es') || (langFilter === 'english' && a.lang === 'en') ? 0 : 1;
    const bPref = (langFilter === 'español' && b.lang === 'es') || (langFilter === 'english' && b.lang === 'en') ? 0 : 1;
    if (aPref !== bPref) return aPref - bPref;
    return a.name.localeCompare(b.name);
  });

  const total = filtered.length;
  return {
    items: filtered.slice(0, 250),
    total,
    fetchedAt,
    repoUrl: effectiveRepo,
    offlineFallback,
    warning,
  };
}

// ---------------- Mangas.in (m440.in) CryptoJS Decryption ----------------

let mangasinKeyCache: { key: string; fetchedAt: number } | null = null;
const MANGASIN_KEY_TTL_MS = 30 * 60 * 1000;

async function fetchMangasInKey(
  baseUrl: string,
  custom?: SourceCustomHeaders,
  forceRefresh = false,
): Promise<string | null> {
  let safeHost = '';
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:') return null;
    safeHost = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  const isOfficialMangasInHost =
    safeHost === 'm440.in' ||
    safeHost.endsWith('.m440.in') ||
    safeHost === 'mangas.in' ||
    safeHost.endsWith('.mangas.in');
  if (!isOfficialMangasInHost) {
    return null;
  }

  if (!forceRefresh && mangasinKeyCache && Date.now() - mangasinKeyCache.fetchedAt < MANGASIN_KEY_TTL_MS) {
    return mangasinKeyCache.key;
  }
  try {
    const res = await fetchWithRealisticRetry(`${baseUrl.replace(/\/+$/, '')}/js/ads2.js`, baseUrl, custom, 10000);
    if (!res.ok) return mangasinKeyCache?.key ?? null;
    const jsCode = await res.text();
    const cjIdx = jsCode.indexOf('var CryptoJSAesJson');
    if (cjIdx === -1) return null;

    const beforeCryptoJson = jsCode.slice(0, cjIdx);
    const firstSelfDef = beforeCryptoJson.search(/var\s+_0x[a-f0-9]+\s*=\s*\(function\(\)\s*\{/);
    const prefix = firstSelfDef > -1 ? beforeCryptoJson.slice(0, firstSelfDef) : beforeCryptoJson;
    const helpers =
      firstSelfDef > -1
        ? (
            beforeCryptoJson
              .slice(firstSelfDef)
              .match(/function\s+_0x[a-f0-9]+\([^)]*\)\s*\{return\s+_0x[a-f0-9]+\([^)]*\);\}/g) || []
          ).join('\n')
        : '';
    const tail = jsCode.slice(cjIdx);
    const sanitizedScript = `${prefix}\n${helpers}\n${tail}`;

    let capturedKey = '';
    const sandbox = Object.assign(Object.create(null) as Record<string, unknown>, {
      UsaPoncho: '{"ct":"AA==","iv":"00000000000000000000000000000000","s":"0000000000000000"}',
      CryptoJS: {
        enc: {
          Hex: { parse: (s: string) => s },
          Base64: { parse: (s: string) => s },
          Utf8: {},
        },
        lib: { CipherParams: { create: (x: unknown) => x } },
        AES: {
          decrypt: (_cipher: unknown, key: unknown) => {
            capturedKey = String(key ?? '');
            return { toString: () => '"[]"' };
          },
        },
      },
      console: { log: () => undefined, warn: () => undefined, error: () => undefined },
    });

    const ctx = vm.createContext(sandbox, {
      codeGeneration: { strings: false, wasm: false },
    });

    vm.runInContext(sanitizedScript, ctx, { timeout: 600 });
    if (capturedKey) {
      mangasinKeyCache = { key: capturedKey, fetchedAt: Date.now() };
      return capturedKey;
    }
    return null;
  } catch {
    return mangasinKeyCache?.key ?? null;
  }
}

function evpBytesToKey(password: Buffer, salt: Buffer): { key: Buffer; iv: Buffer } {
  const blocks: Buffer[] = [];
  let last = Buffer.alloc(0);
  let totalLen = 0;
  while (totalLen < 48) {
    const hash = crypto.createHash('md5');
    if (last.length > 0) hash.update(last);
    hash.update(password);
    hash.update(salt);
    last = hash.digest();
    blocks.push(last);
    totalLen += last.length;
  }
  const derived = Buffer.concat(blocks);
  return { key: derived.subarray(0, 32), iv: derived.subarray(32, 48) };
}

function decryptMangasInPayload(rawUsaPonchoJson: string, passphrase: string): Array<{
  id?: string | number;
  slug?: string;
  name?: string;
  number?: string | number;
  created_at?: string;
}> {
  let outer: unknown = JSON.parse(rawUsaPonchoJson);
  if (typeof outer === 'string') {
    outer = JSON.parse(outer);
  }
  const payload = outer as { ct?: string; iv?: string; s?: string };
  if (!payload?.ct || !payload?.s) {
    throw new Error('UsaPoncho inválido');
  }
  const salt = Buffer.from(payload.s, 'hex');
  const { key, iv } = evpBytesToKey(Buffer.from(passphrase, 'utf8'), salt);
  const decipher = crypto.createDecipheriv('aes-256-cbc', key, iv);
  const plainBuf = Buffer.concat([decipher.update(Buffer.from(payload.ct, 'base64')), decipher.final()]);
  let parsed: unknown = JSON.parse(plainBuf.toString('utf8'));
  if (typeof parsed === 'string') {
    parsed = JSON.parse(parsed);
  }
  return Array.isArray(parsed) ? (parsed as Array<{
    id?: string | number;
    slug?: string;
    name?: string;
    number?: string | number;
    created_at?: string;
  }>) : [];
}

// ---------------- Source Adapters (Search, Chapters, Pages) ----------------

// normalizeTitleForMatch and scoreTitleMatch are imported from ./cmsExtractors.ts

function buildQueryVariants(rawQuery: string): string[] {
  const seen = new Set<string>();
  const variants: string[] = [];
  const push = (v: string) => {
    const clean = v.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    variants.push(clean);
  };

  push(rawQuery);
  const noPunct = rawQuery.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  push(noPunct);
  const norm = normalizeTitleForMatch(rawQuery);
  push(norm);
  const compact = norm.replace(/\s+/g, '');
  if (compact.length >= 3 && compact !== norm) {
    push(compact);
  }
  const words = norm.split(' ').filter((w) => w.length > 2);
  if (words.length >= 2) {
    push(words.slice(0, 3).join(' '));
  }
  return variants.slice(0, 4);
}

function buildTitleBatch(primaryQuery: string, alternativeTitles?: string[]): string[] {
  const seen = new Set<string>();
  const batch: string[] = [];
  const pushTitle = (t?: string | null) => {
    const clean = (t ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = normalizeTitleForMatch(clean) || clean.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    batch.push(clean);
  };

  pushTitle(primaryQuery);
  const alts = Array.isArray(alternativeTitles) ? alternativeTitles : [];
  // Reserve room for both Latin/Romaji and non-Latin/CJK titles so CJK aliases are not truncated
  const latinAlts = alts.filter((t) => /[a-zA-Z]/.test(t));
  const otherAlts = alts.filter((t) => !/[a-zA-Z]/.test(t));
  for (const t of latinAlts.slice(0, 4)) {
    if (batch.length >= 5) break;
    pushTitle(t);
  }
  for (const t of otherAlts.slice(0, 4)) {
    if (batch.length >= 8) break;
    pushTitle(t);
  }
  for (const t of latinAlts.slice(4)) {
    if (batch.length >= 8) break;
    pushTitle(t);
  }
  return batch;
}

function parseChapterNumber(raw: string): number {
  const m = raw.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  return Number.parseFloat(m[1]) || 0;
}

function resolveAdapterContext(
  sourceId: string,
  baseUrl?: string,
  customHeaders?: SourceCustomHeaders,
  sourceNameOverride?: string,
  langOverride?: string,
) {
  const dedicated =
    matchDedicatedSource(sourceId) ||
    (baseUrl ? matchDedicatedSource(baseUrl) : undefined) ||
    (sourceNameOverride?.toLowerCase().includes('mangadex')
      ? BUILTIN_SOURCES.find((s) => s.id === 'mangadex')
      : undefined);
  const adapterId = dedicated?.id ?? sourceId;
  let resolvedBase = (dedicated?.baseUrl || 'https://eternalmangas.org').replace(/\/+$/, '');
  if (baseUrl) {
    try {
      const parsedBase = new URL(baseUrl.trim());
      if ((parsedBase.protocol === 'http:' || parsedBase.protocol === 'https:') && !parsedBase.username && !parsedBase.password) {
        const host = parsedBase.hostname.toLowerCase();
        const isAllowedForDedicated =
          !dedicated ||
          (parsedBase.protocol === 'https:' &&
            dedicated.hosts.some((h) => !/^\d+$/.test(h) && (host === h || host.endsWith(`.${h}`))));
        if (isAllowedForDedicated) {
          resolvedBase = `${parsedBase.origin}${parsedBase.pathname}`.replace(/\/+$/, '');
        }
      }
    } catch {
      // Keep default or dedicated baseUrl when invalid
    }
  }
  if (adapterId === 'zonatmo') {
    try {
      const resolvedHost = new URL(resolvedBase).hostname.toLowerCase();
      if (DEAD_ZONATMO_HOSTS.has(resolvedHost)) {
        resolvedBase = ZONATMO_DOMAINS[0];
      }
    } catch {
      resolvedBase = ZONATMO_DOMAINS[0];
    }
  }
  const resolvedName =
    sourceNameOverride ||
    dedicated?.name ||
    (() => {
      try {
        return new URL(resolvedBase).hostname.replace(/^www\./, '');
      } catch {
        return sourceId;
      }
    })();
  const resolvedLang = langOverride || dedicated?.lang || 'all';
  const mergedHeaders: SourceCustomHeaders = {
    ...getEnvSourceHeaders(adapterId),
    ...getEnvSourceHeaders(sourceId),
    ...customHeaders,
  };
  return {
    sourceId,
    adapterId,
    name: resolvedName,
    lang: resolvedLang,
    baseUrl: resolvedBase,
    dedicated,
    headers: mergedHeaders,
    hkey: registerEphemeralHeaders(mergedHeaders),
  };
}

function parseJsonSearchArray(
  text: string,
  ctx: ReturnType<typeof resolveAdapterContext>,
  relevanceQueries?: string[],
): { results: SourceMangaResult[]; validJson: boolean; parseError?: string } {
  const trimmed = text.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) {
    return { results: [], validJson: false };
  }
  const cleanRelQueries = (relevanceQueries ?? []).map((rq) => rq.trim()).filter(Boolean);
  const getBestScore = (title: string) => {
    if (cleanRelQueries.length === 0) return 100;
    let best = 0;
    for (const rq of cleanRelQueries) {
      const s = scoreTitleMatch(rq, title);
      if (s > best) best = s;
    }
    return best;
  };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const rawList: Array<{
      value?: unknown;
      label?: unknown;
      data?: unknown;
      title?: unknown;
      name?: unknown;
      slug?: unknown;
      url?: unknown;
      id?: unknown;
      cover?: unknown;
      image?: unknown;
    }> = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? Array.isArray((parsed as { suggestions?: unknown }).suggestions)
          ? (parsed as { suggestions: Array<Record<string, unknown>> }).suggestions
          : Array.isArray((parsed as { results?: unknown }).results)
            ? (parsed as { results: Array<Record<string, unknown>> }).results
            : Array.isArray((parsed as { data?: unknown }).data)
              ? (parsed as { data: Array<Record<string, unknown>> }).data
              : []
        : [];

    const scoredOut: Array<{ item: SourceMangaResult; score: number }> = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const labelHtml = typeof item.label === 'string' ? item.label : '';
      const hrefFromLabel = labelHtml.match(/href=['"]([^'"]+)['"]/i)?.[1];
      const imgFromLabel = labelHtml ? extractImageAttr(labelHtml) : undefined;
      const slugOrData = String(item.data ?? item.slug ?? item.id ?? '').trim();
      const rawUrl =
        (typeof item.url === 'string' ? item.url : '') ||
        hrefFromLabel ||
        (slugOrData ? `${ctx.baseUrl}/manga/${slugOrData}` : '');
      const absUrl = rawUrl ? toAbsoluteUrl(rawUrl, ctx.baseUrl) : '';
      if (!absUrl || seen.has(absUrl)) continue;
      seen.add(absUrl);

      const rawTitle =
        (typeof item.value === 'string' ? item.value : '') ||
        (typeof item.title === 'string' ? item.title : '') ||
        (typeof item.name === 'string' ? item.name : '') ||
        (labelHtml ? stripTags(labelHtml) : '') ||
        slugOrData.replace(/-/g, ' ');
      const title = decodeHtmlEntities(String(rawTitle || '').trim());
      if (!title) continue;

      const relScore = getBestScore(title);
      if (cleanRelQueries.length > 0 && relScore < 35) continue;

      const rawCover =
        imgFromLabel ||
        (typeof item.cover === 'string' ? item.cover : undefined) ||
        (typeof item.image === 'string' ? item.image : undefined) ||
        (slugOrData && (ctx.adapterId === 'anzmanga' || ctx.adapterId === 'mangasin')
          ? `${ctx.baseUrl}/uploads/manga/${slugOrData}/cover/cover_250x350.jpg`
          : undefined);

      scoredOut.push({
        score: relScore,
        item: {
          id: slugOrData || absUrl.split('/').filter(Boolean).pop() || absUrl,
          title,
          url: absUrl,
          coverUrl: rawCover
            ? makeProxyImageUrl(toAbsoluteUrl(rawCover, ctx.baseUrl), `${ctx.baseUrl}/`, ctx.hkey)
            : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        },
      });
    }
    if (cleanRelQueries.length > 0) {
      scoredOut.sort((a, b) => b.score - a.score);
    }
    return { results: scoredOut.map((entry) => entry.item), validJson: true };
  } catch (err) {
    return {
      results: [],
      validJson: false,
      parseError: err instanceof Error ? err.message : 'JSON inválido',
    };
  }
}

interface SingleSearchOutcome {
  status: GlobalSourceSearchStatus;
  results: SourceMangaResult[];
  requiresHeaders?: boolean;
  error?: string;
}

async function runSingleTitleSearch(
  ctx: ReturnType<typeof resolveAdapterContext>,
  q: string,
  maxVariants = 3,
  allSearchTitles?: string[],
): Promise<SingleSearchOutcome> {
  const variants = buildQueryVariants(q).slice(0, maxVariants);

  try {
    if (ctx.adapterId === 'mangadex') {
      for (const variant of variants) {
        const apiUrl =
          `https://api.mangadex.org/manga?title=${encodeURIComponent(variant)}` +
          `&limit=18&includes[]=cover_art&order[relevance]=desc` +
          `&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`;
        const res = await fetchMangaDexApi(apiUrl, ctx.headers, 30000);
        const body = await res.text();
        if (looksLikeChallenge(res.status, body)) {
          return buildBlockedHttpOutcome(res.status, ctx);
        }
        if (!res.ok) continue;

        let parsedJson: {
          data?: Array<{
            id: string;
            attributes?: {
              title?: Record<string, string>;
              altTitles?: Array<Record<string, string>>;
            };
            relationships?: Array<{
              type?: string;
              attributes?: { fileName?: string };
            }>;
          }>;
        };
        try {
          parsedJson = JSON.parse(body) as typeof parsedJson;
        } catch (err) {
          return { ...classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl), results: [] };
        }

        const results: SourceMangaResult[] = [];
        for (const item of parsedJson.data ?? []) {
          if (!item?.id) continue;
          const titleMap = item.attributes?.title ?? {};
          const altMaps = item.attributes?.altTitles ?? [];
          const pickFromRecord = (rec: Record<string, string>) =>
            rec.es ||
            rec['es-la'] ||
            rec.en ||
            rec['ja-ro'] ||
            rec.ja ||
            Object.values(rec)[0] ||
            '';
          let title = pickFromRecord(titleMap);
          if (!title) {
            for (const alt of altMaps) {
              title = pickFromRecord(alt);
              if (title) break;
            }
          }
          title = (title || 'MangaDex Series').trim();

          const coverRel = (item.relationships ?? []).find(
            (r) => r.type === 'cover_art' && r.attributes?.fileName,
          );
          const rawCover = coverRel?.attributes?.fileName
            ? `https://uploads.mangadex.org/covers/${item.id}/${coverRel.attributes.fileName}.512.jpg`
            : null;

          results.push({
            id: item.id,
            title,
            url: `https://mangadex.org/title/${item.id}`,
            coverUrl: rawCover ? makeProxyImageUrl(rawCover, undefined, ctx.hkey) : null,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }

        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 18) };
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'eternalmangas') {
      for (const variant of variants) {
        const res = await fetchWithRealisticRetry(
          `${ctx.baseUrl}/series?search=${encodeURIComponent(variant)}`,
          ctx.baseUrl,
          ctx.headers,
          30000,
        );
        const html = await res.text();
        if (looksLikeChallenge(res.status, html)) {
          return buildBlockedHttpOutcome(res.status, ctx);
        }
        const results: SourceMangaResult[] = [];
        const seen = new Set<string>();
        const cardRegex = /<a[^>]+href="(https:\/\/eternalmangas\.org\/series\/[^"/?#]+)"[^>]*class="[^"]*em-series-catalog-card[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
        let match: RegExpExecArray | null;
        while ((match = cardRegex.exec(html)) !== null) {
          const url = match[1];
          if (seen.has(url)) continue;
          seen.add(url);
          const block = match[2];
          const imgMatch = block.match(/<img[^>]+alt="([^"]*)"/i);
          const rawCover = extractImageAttr(block);
          const cleanCover = rawCover && !rawCover.includes('img_404') ? rawCover : null;
          const title = decodeHtmlEntities(imgMatch?.[1] || url.split('/').pop()?.replace(/-/g, ' ') || '');
          results.push({
            id: url.split('/').pop() || url,
            title,
            url,
            coverUrl: cleanCover ? makeProxyImageUrl(cleanCover, `${ctx.baseUrl}/`, ctx.hkey) : null,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
        if (results.length === 0) {
          const linkRegex = /href="(https:\/\/eternalmangas\.org\/series\/([a-z0-9-]+))"/gi;
          while ((match = linkRegex.exec(html)) !== null) {
            const url = match[1];
            const slug = match[2];
            if (seen.has(url)) continue;
            seen.add(url);
            results.push({
              id: slug,
              title: slug.replace(/-/g, ' '),
              url,
              coverUrl: null,
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              lang: ctx.lang,
              baseUrl: ctx.baseUrl,
            });
          }
        }
        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 24) };
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'mangasin') {
      let jsonSearchOk = false;
      let lastParseError: string | undefined;
      for (const variant of variants) {
        if (variant.length < 3) continue;
        const searchRes = await fetchWithRealisticRetry(
          `${ctx.baseUrl}/search?q=${encodeURIComponent(variant)}`,
          ctx.baseUrl,
          ctx.headers,
          30000,
          {
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
          },
        );
        const text = await searchRes.text();
        if (looksLikeChallenge(searchRes.status, text)) {
          return buildBlockedHttpOutcome(searchRes.status, ctx);
        }
        const parsed = parseJsonSearchArray(text, ctx, [variant, q]);
        if (searchRes.ok && parsed.validJson) {
          jsonSearchOk = true;
        }
        if (parsed.parseError) {
          lastParseError = parsed.parseError;
        }
        if (parsed.results.length > 0) {
          return { status: 'ok', results: parsed.results.slice(0, 24) };
        }
      }

      if (jsonSearchOk) {
        return { status: 'empty', results: [] };
      }

      // Fallback to filterList HTML on Mangas.in only for short queries (< 3 chars) or non-JSON responses
      const flRes = await fetchWithRealisticRetry(
        `${ctx.baseUrl}/filterList?page=1&sortBy=name&asc=true&alpha=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        30000,
      );
      const flHtml = await flRes.text();
      if (looksLikeChallenge(flRes.status, flHtml)) {
        if (lastParseError && flRes.status !== 429) {
          return {
            status: 'parse',
            results: [],
            error: `Error de esquema JSON en ${ctx.name}: ${lastParseError}`,
          };
        }
        return buildBlockedHttpOutcome(flRes.status, ctx);
      }
      const flResults: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const cardRegex = /<a[^>]+href="(https?:\/\/[^"]+\/manga\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = cardRegex.exec(flHtml)) !== null) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const img = extractImageAttr(m[3]);
        const title = stripTags(m[3]) || m[2].replace(/-/g, ' ');
        if (scoreTitleMatch(q, title) < 35) continue;
        flResults.push({
          id: m[2],
          title,
          url: m[1],
          coverUrl: img ? makeProxyImageUrl(decodeObfuscatedImageUrl(img, ctx.baseUrl), `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      flResults.sort((a, b) => scoreTitleMatch(q, b.title) - scoreTitleMatch(q, a.title));
      if (flResults.length > 0) {
        return { status: 'ok', results: flResults.slice(0, 24) };
      }
      if (lastParseError) {
        return {
          status: 'parse',
          results: [],
          error: `Error de estructura JSON en ${ctx.name}: ${lastParseError}`,
        };
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'anzmanga') {
      const res = await fetchWithRealisticRetry(
        `${ctx.baseUrl}/search?query=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        30000,
        { Accept: 'application/json, */*' },
      );
      const text = await res.text();
      if (looksLikeChallenge(res.status, text)) {
        return buildBlockedHttpOutcome(res.status, ctx);
      }
      const parsed = parseJsonSearchArray(text, ctx, [q]);
      if (parsed.results.length > 0) {
        return { status: 'ok', results: parsed.results.slice(0, 24) };
      }
      const flRes = await fetchWithRealisticRetry(
        `${ctx.baseUrl}/filterList?page=1&sortBy=name&asc=true&alpha=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        30000,
      );
      const flHtml = await flRes.text();
      if (looksLikeChallenge(flRes.status, flHtml)) {
        return buildBlockedHttpOutcome(flRes.status, ctx);
      }
      const results: SourceMangaResult[] = [];
      const cardRegex = /<a[^>]+href="(https?:\/\/[^"]+\/manga\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      const seen = new Set<string>();
      let m: RegExpExecArray | null;
      while ((m = cardRegex.exec(flHtml)) !== null) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const img = extractImageAttr(m[3]);
        const title = stripTags(m[3]) || m[2].replace(/-/g, ' ');
        if (scoreTitleMatch(q, title) < 35) continue;
        results.push({
          id: m[2],
          title,
          url: m[1],
          coverUrl: img ? makeProxyImageUrl(toAbsoluteUrl(img, ctx.baseUrl), `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      results.sort((a, b) => scoreTitleMatch(q, b.title) - scoreTitleMatch(q, a.title));
      return {
        status: results.length > 0 ? 'ok' : 'empty',
        results: results.slice(0, 24),
      };
    }

    if (ctx.adapterId === 'visormanga') {
      const res = await fetchWithRealisticRetry(
        `${ctx.baseUrl}/biblioteca?search=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        30000,
      );
      const html = await res.text();
      if (looksLikeChallenge(res.status, html)) {
        return buildBlockedHttpOutcome(res.status, ctx);
      }
      const results: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const regex = /<a[^>]+href="(https:\/\/visormanga\.com\/manga\/([^"/?#]+))"[^>]*title="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(html)) !== null) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const img = extractImageAttr(m[4]);
        const title = decodeHtmlEntities(m[3] || m[2].replace(/-/g, ' '));
        if (scoreTitleMatch(q, title) < 30) continue;
        results.push({
          id: m[2],
          title,
          url: m[1],
          coverUrl: img ? makeProxyImageUrl(img, `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      results.sort((a, b) => scoreTitleMatch(q, b.title) - scoreTitleMatch(q, a.title));
      return {
        status: results.length > 0 ? 'ok' : 'empty',
        results: results.slice(0, 24),
      };
    }

    if (ctx.adapterId === 'zonatmo') {
      const candidateDomains: string[] = [];
      const addDomain = (rawDomain: string) => {
        const clean = rawDomain.replace(/\/+$/, '');
        if (!clean) return;
        try {
          const host = new URL(clean).hostname.toLowerCase();
          if (DEAD_ZONATMO_HOSTS.has(host)) return;
        } catch {
          return;
        }
        if (!candidateDomains.includes(clean)) candidateDomains.push(clean);
      };
      addDomain(ctx.baseUrl);
      for (const domain of ZONATMO_DOMAINS) addDomain(domain);

      const zonaTmoFlareOptions: FlareSolverrOptions = {
        waitForSelector: '.element, .media-list, .media, .manga-item, a[href*="/library/manga/"], a[href*="/manga/"]',
        waitForTimeout: 5000,
        spaRetries: 2,
      };
      const allQueriesForScore = [q, ...(allSearchTitles ?? [])];

      let blockedOutcome: SingleSearchOutcome | null = null;
      let firstNetworkErr: unknown = null;
      let domainRespondedValid = false;

      for (const domain of candidateDomains) {
        let domainFailedTransport = false;
        let domainGotValidPage = false;

        for (const variant of variants) {
          const candidateUrls = [
            `${domain}/library?_pg=1&title=${encodeURIComponent(variant)}`,
            `${domain}/library?title=${encodeURIComponent(variant)}`,
          ];
          for (const targetUrl of candidateUrls) {
            try {
              const res = await fetchWithRealisticRetry(
                targetUrl,
                domain,
                ctx.headers,
                30000,
                undefined,
                'GET',
                undefined,
                zonaTmoFlareOptions,
              );
              const html = await res.text();
              if (looksLikeChallenge(res.status, html)) {
                if (!blockedOutcome) {
                  blockedOutcome = buildBlockedHttpOutcome(res.status, { ...ctx, baseUrl: domain });
                }
                domainFailedTransport = true;
                break;
              }
              if (!res.ok) continue;

              const spaCfg = extractSpaSiteConfig(html);
              if (spaCfg?.apiUrl) {
                try {
                  const apiSearchUrl = `${spaCfg.apiUrl}/listing/manga?search=${encodeURIComponent(variant)}&page=1&postsPerPage=24`;
                  const apiRes = await fetchWithRealisticRetry(
                    apiSearchUrl,
                    domain,
                    ctx.headers,
                    20000,
                    { 'X-App': 'manga', Accept: 'application/json', Referer: `${domain}/` },
                  );
                  if (apiRes.ok) {
                    const apiJson = (await apiRes.json()) as {
                      data?: {
                        items?: Array<{
                          _id?: string | number;
                          id?: string | number;
                          title?: string;
                          slug?: string;
                          cover?: string;
                          alt_titles?: string[];
                        }>;
                      };
                    };
                    domainGotValidPage = true;
                    domainRespondedValid = true;
                    const mangaPath = (spaCfg.mangaPrefix || '/manga/').replace(/\/+$/, '');
                    const imgBase = (spaCfg.imageUrl || `${domain}/wp-content/uploads`).replace(/\/+$/, '');
                    const spaResults: Array<{ item: SourceMangaResult; score: number }> = [];
                    for (const entry of apiJson.data?.items ?? []) {
                      const entryTitle = String(entry.title || '').trim();
                      const slug = String(entry.slug || '').trim();
                      if (!entryTitle || !slug) continue;
                      const candidates = [entryTitle, ...(Array.isArray(entry.alt_titles) ? entry.alt_titles : [])];
                      let bestSc = 0;
                      for (const qt of [variant, ...allQueriesForScore]) {
                        for (const ct of candidates) {
                          bestSc = Math.max(bestSc, scoreTitleMatch(qt, ct));
                        }
                      }
                      if (bestSc < 35) continue;
                      const rawCov = entry.cover
                        ? entry.cover.startsWith('http')
                          ? entry.cover
                          : `${imgBase}${entry.cover.startsWith('/') ? '' : '/'}${entry.cover}`
                        : null;
                      spaResults.push({
                        score: bestSc,
                        item: {
                          id: String(entry._id ?? entry.id ?? slug),
                          title: entryTitle,
                          url: `${domain}${mangaPath.startsWith('/') ? '' : '/'}${mangaPath}/${slug}`,
                          coverUrl: rawCov ? makeProxyImageUrl(rawCov, `${domain}/`, ctx.hkey) : null,
                          sourceId: ctx.sourceId,
                          sourceName: ctx.name,
                          lang: ctx.lang,
                          baseUrl: domain,
                        },
                      });
                    }
                    if (spaResults.length > 0) {
                      spaResults.sort((a, b) => b.score - a.score);
                      return {
                        status: 'ok',
                        results: spaResults.slice(0, 24).map((x) => x.item),
                      };
                    }
                  }
                } catch {
                  // Continue to HTML extraction fallback
                }
              }

              const emptySpa = isSpaEmptyShell(html);
              if (
                !emptySpa &&
                html.length > 2000 &&
                (html.includes('/library') ||
                  html.includes('TuMangaOnline') ||
                  html.includes('zonatmo'))
              ) {
                domainGotValidPage = true;
                domainRespondedValid = true;
              }

              const extracted = extractZonaTmoCards(html, domain, [
                variant,
                ...allQueriesForScore,
              ]);
              if (extracted.length > 0) {
                return {
                  status: 'ok',
                  results: extracted.slice(0, 24).map((item) => ({
                    id: item.id,
                    title: item.title,
                    url: item.url,
                    coverUrl: item.rawCover ? makeProxyImageUrl(item.rawCover, `${domain}/`, ctx.hkey) : null,
                    sourceId: ctx.sourceId,
                    sourceName: ctx.name,
                    lang: ctx.lang,
                    baseUrl: domain,
                  })),
                };
              }
            } catch (err) {
              if (!firstNetworkErr) firstNetworkErr = err;
              domainFailedTransport = true;
              break;
            }
          }
          if (domainFailedTransport) break;
        }

        if (domainGotValidPage) {
          break;
        }
      }

      if (blockedOutcome && !domainRespondedValid) {
        return blockedOutcome;
      }
      if (firstNetworkErr && !domainRespondedValid) {
        return {
          ...classifyNetworkOrParseError(firstNetworkErr, ctx.name, ctx.baseUrl),
          results: [],
        };
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'submanhwa') {
      for (const variant of variants) {
        const candidateUrls = [
          `${ctx.baseUrl}/search?keyword=${encodeURIComponent(variant)}`,
          `${ctx.baseUrl}/?s=${encodeURIComponent(variant)}`,
        ];
        for (const targetUrl of candidateUrls) {
          const res = await fetchWithRealisticRetry(
            targetUrl,
            ctx.baseUrl,
            ctx.headers,
            30000,
          );
          const html = await res.text();
          if (looksLikeChallenge(res.status, html)) {
            return buildBlockedHttpOutcome(res.status, ctx);
          }
          if (!res.ok) continue;
          const extracted = extractSubmanhwaCards(html, ctx.baseUrl, [variant, q]);
          if (extracted.length > 0) {
            return {
              status: 'ok',
              results: extracted.slice(0, 24).map((item) => ({
                id: item.id,
                title: item.title,
                url: item.url,
                coverUrl: item.rawCover ? makeProxyImageUrl(item.rawCover, `${ctx.baseUrl}/`, ctx.hkey) : null,
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                lang: ctx.lang,
                baseUrl: ctx.baseUrl,
              })),
            };
          }
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'mangapill') {
      for (const variant of variants) {
        const res = await fetchWithRealisticRetry(
          `${ctx.baseUrl}/search?q=${encodeURIComponent(variant)}`,
          ctx.baseUrl,
          ctx.headers,
          30000,
        );
        const html = await res.text();
        if (looksLikeChallenge(res.status, html)) {
          return buildBlockedHttpOutcome(res.status, ctx);
        }
        const results: SourceMangaResult[] = [];
        const cardRegex = /<a[^>]+href="(\/manga\/(\d+\/[^"]+))"[^>]*>([\s\S]*?)<\/a>/gi;
        const seen = new Set<string>();
        let m: RegExpExecArray | null;
        while ((m = cardRegex.exec(html)) !== null) {
          const pathUrl = m[1];
          const fullUrl = toAbsoluteUrl(pathUrl, ctx.baseUrl);
          if (seen.has(fullUrl)) continue;
          const inner = m[3];
          const img = extractImageAttr(inner);
          const alt = inner.match(/alt="([^"]+)"/i)?.[1];
          const slugTitle = pathUrl.split('/').pop()?.replace(/-/g, ' ') || 'Manga';
          const title = decodeHtmlEntities(alt || stripTags(inner) || slugTitle);
          if (!img && !alt && title.length < 2) continue;
          if (Math.max(scoreTitleMatch(variant, title), scoreTitleMatch(q, title)) < 25) continue;
          seen.add(fullUrl);
          results.push({
            id: m[2],
            title,
            url: fullUrl,
            coverUrl: img ? makeProxyImageUrl(img, `${ctx.baseUrl}/`, ctx.hkey) : null,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 24) };
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'weebcentral') {
      for (const variant of variants) {
        const searchUrl = `${ctx.baseUrl}/search/data?text=${encodeURIComponent(variant)}&sort=Best+Match&order=Descending&display_mode=Full+Display`;
        const res = await fetchWithRealisticRetry(searchUrl, ctx.baseUrl, ctx.headers, 30000);
        const html = await res.text();
        if (looksLikeChallenge(res.status, html)) {
          return buildBlockedHttpOutcome(res.status, ctx);
        }
        const results: SourceMangaResult[] = [];
        const seen = new Set<string>();
        const artRegex = /<article[^>]*>([\s\S]*?)<\/article>/gi;
        let m: RegExpExecArray | null;
        while ((m = artRegex.exec(html)) !== null) {
          const block = m[1];
          const href = block.match(/href="(https:\/\/weebcentral\.com\/series\/([^"/?#]+)\/[^"]+)"/i)?.[1];
          if (!href || seen.has(href)) continue;
          seen.add(href);
          const img = extractImageAttr(block);
          const alt = block.match(/alt="([^"]+)"/i)?.[1]?.replace(/\s+cover$/i, '');
          const slugTitle = href.split('/').pop()?.replace(/-/g, ' ') || '';
          const title = decodeHtmlEntities(alt || slugTitle);
          if (Math.max(scoreTitleMatch(variant, title), scoreTitleMatch(q, title)) < 25) continue;
          results.push({
            id: href.split('/')[4] || href,
            title,
            url: href,
            coverUrl: img ? makeProxyImageUrl(img, `${ctx.baseUrl}/`, ctx.hkey) : null,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 24) };
        }
      }
      return { status: 'empty', results: [] };
    }

    // Generic CMS / Keiyoushi baseUrl scraper (JSON autocomplete, myMangaReaderCMS, WP-Madara, MangaThemesia, LectorTMO clones)
    const primaryQ = variants[0] || q;
    const candidateSearchUrls = [
      `${ctx.baseUrl}/?s=${encodeURIComponent(primaryQ)}&post_type=wp-manga`,
      `${ctx.baseUrl}/search?keyword=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/library?title=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/search?q=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/search?query=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/manga/?title=${encodeURIComponent(primaryQ)}`,
    ].slice(0, maxVariants >= 2 ? 6 : 4);

    let blockedStatus: number | null = null;
    let firstNetworkErr: unknown = null;
    let lastParseErr: string | undefined;

    for (const candidateUrl of candidateSearchUrls) {
      let res: Response;
      try {
        res = await fetchWithRealisticRetry(candidateUrl, ctx.baseUrl, ctx.headers, 30000);
      } catch (err) {
        if (!firstNetworkErr) firstNetworkErr = err;
        if (isDnsError(err) || (err instanceof Error && err.message === 'FLARESOLVERR_COLD_START')) break;
        continue;
      }
      const body = await res.text();
      if (looksLikeChallenge(res.status, body)) {
        blockedStatus = res.status;
        if (res.status === 429) break;
        continue;
      }
      if (!res.ok) continue;

      const jsonParsed = parseJsonSearchArray(body, ctx, [primaryQ, q]);
      if (jsonParsed.parseError) lastParseErr = jsonParsed.parseError;
      if (jsonParsed.results.length > 0) {
        return { status: 'ok', results: jsonParsed.results.slice(0, 20) };
      }

      if (/\/library\/|class=["'][^"']*\b(?:element|manga-item)\b/i.test(body)) {
        const tmoCards = extractZonaTmoCards(body, ctx.baseUrl, [primaryQ, q]);
        if (tmoCards.length > 0) {
          return {
            status: 'ok',
            results: tmoCards.slice(0, 20).map((item) => ({
              id: item.id,
              title: item.title,
              url: item.url,
              coverUrl: item.rawCover ? makeProxyImageUrl(item.rawCover, `${ctx.baseUrl}/`, ctx.hkey) : null,
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              lang: ctx.lang,
              baseUrl: ctx.baseUrl,
            })),
          };
        }
      }

      const byUrl = new Map<string, { title: string; coverUrl: string | null }>();
      const linkRegex =
        /<a[^>]+href="([^"]*\/(?:manga|series|comic|comics|manhwa|obra|title|leer|library|ver)\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = linkRegex.exec(body)) !== null) {
        const abs = toAbsoluteUrl(m[1], ctx.baseUrl).replace(/\/+$/, '');
        if (
          !abs ||
          abs.includes('/chapter') ||
          abs.includes('/capitulo') ||
          abs.includes('/genre') ||
          abs.includes('/genero') ||
          abs.includes('/tag/')
        ) {
          continue;
        }
        const inner = m[2];
        const attrTitle = m[0].match(/\btitle="([^"]+)"/i)?.[1];
        const imgAlt = inner.match(/\balt="([^"]+)"/i)?.[1];
        const textTitle = stripTags(inner);
        const candidateTitle = decodeHtmlEntities(attrTitle || textTitle || imgAlt || '');
        const img = extractImageAttr(inner) || extractCssBackgroundImage(inner);
        const cleanCover = img
          ? makeProxyImageUrl(decodeObfuscatedImageUrl(img, ctx.baseUrl), `${ctx.baseUrl}/`, ctx.hkey)
          : null;

        const existing = byUrl.get(abs);
        if (!existing) {
          byUrl.set(abs, { title: candidateTitle, coverUrl: cleanCover });
        } else {
          if (!existing.coverUrl && cleanCover) existing.coverUrl = cleanCover;
          if (
            candidateTitle.length > existing.title.length ||
            scoreTitleMatch(primaryQ, candidateTitle) > scoreTitleMatch(primaryQ, existing.title)
          ) {
            existing.title = candidateTitle;
          }
        }
      }

      const results: SourceMangaResult[] = [];
      for (const [abs, info] of byUrl.entries()) {
        const fallbackSlug = abs.split('/').filter(Boolean).pop()?.replace(/-/g, ' ') || '';
        const title = info.title.length >= 2 ? info.title : decodeHtmlEntities(fallbackSlug);
        if (title.length < 2) continue;
        if (Math.max(scoreTitleMatch(primaryQ, title), scoreTitleMatch(q, title)) < 35) continue;
        results.push({
          id: abs.split('/').filter(Boolean).pop() || abs,
          title,
          url: abs,
          coverUrl: info.coverUrl,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      if (results.length > 0) {
        results.sort((a, b) => scoreTitleMatch(primaryQ, b.title) - scoreTitleMatch(primaryQ, a.title));
        return { status: 'ok', results: results.slice(0, 20) };
      }
    }

    if (blockedStatus != null) {
      return buildBlockedHttpOutcome(blockedStatus, ctx);
    }

    if (lastParseErr) {
      return {
        status: 'parse',
        results: [],
        error: `Error de estructura JSON en ${ctx.name}: ${lastParseErr}`,
      };
    }

    if (firstNetworkErr) {
      return {
        ...classifyNetworkOrParseError(firstNetworkErr, ctx.name, ctx.baseUrl),
        results: [],
      };
    }

    return { status: 'empty', results: [] };
  } catch (err) {
    return {
      ...classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl),
      results: [],
    };
  }
}

export async function searchSourceCatalog(params: {
  sourceId: string;
  sourceName?: string;
  lang?: string;
  baseUrl?: string;
  query: string;
  alternativeTitles?: string[];
  customHeaders?: SourceCustomHeaders;
  timeoutMs?: number;
}): Promise<{
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
  status: GlobalSourceSearchStatus;
  results: SourceMangaResult[];
  matchedQuery?: string;
  testedQueries?: string[];
  requiresHeaders?: boolean;
  error?: string;
}> {
  const ctx = resolveAdapterContext(
    params.sourceId,
    params.baseUrl,
    params.customHeaders,
    params.sourceName,
    params.lang,
  );
  const q = params.query.trim();
  const titleBatch = buildTitleBatch(q, params.alternativeTitles);
  if (titleBatch.length === 0) {
    return {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      lang: ctx.lang,
      baseUrl: ctx.baseUrl,
      status: 'empty',
      results: [],
      testedQueries: [],
    };
  }

  const langLower = ctx.lang.toLowerCase();
  const isLatinSite = langLower.startsWith('es') || langLower.startsWith('en');
  const orderedBatch = isLatinSite
    ? [
        ...titleBatch.filter((t) => /[a-zA-Z]/.test(t)),
        ...titleBatch.filter((t) => !/[a-zA-Z]/.test(t)),
      ]
    : titleBatch;

  type SearchCatalogOut = {
    sourceId: string;
    sourceName: string;
    lang: string;
    baseUrl: string;
    status: GlobalSourceSearchStatus;
    results: SourceMangaResult[];
    matchedQuery?: string;
    testedQueries: string[];
    requiresHeaders?: boolean;
    error?: string;
  };

  const runSearchLoop = async (): Promise<SearchCatalogOut> => {
    const testedQueries: string[] = [];
    let bestFailure: SingleSearchOutcome | null = null;
    let cloudflareHits = 0;

    for (let i = 0; i < orderedBatch.length; i += 1) {
      const candidateQ = orderedBatch[i];
      testedQueries.push(candidateQ);
      const maxVars =
        i === 0 ? (ctx.adapterId === 'mangasin' ? 2 : 4) : ctx.adapterId === 'zonatmo' ? 2 : 1;
      const outcome = await runSingleTitleSearch(ctx, candidateQ, maxVars, orderedBatch);
      if (outcome.status === 'ok' && outcome.results.length > 0) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          status: 'ok',
          results: outcome.results,
          matchedQuery: candidateQ,
          testedQueries,
        };
      }
      if (!bestFailure || bestFailure.status === 'empty') {
        bestFailure = outcome;
      }
      if (outcome.status === 'dns') {
        bestFailure = outcome;
        break;
      }
      if (outcome.status === 'cloudflare') {
        cloudflareHits += 1;
        bestFailure = outcome;
        if (cloudflareHits >= 1) break;
      }
    }

    return {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      lang: ctx.lang,
      baseUrl: ctx.baseUrl,
      status: bestFailure?.status ?? 'empty',
      results: [],
      testedQueries,
      requiresHeaders: bestFailure?.requiresHeaders,
      error: bestFailure?.error,
    };
  };

  const hardTimeoutMs =
    typeof params.timeoutMs === 'number' && params.timeoutMs >= 1000
      ? params.timeoutMs
      : resolveFlareSolverrEndpoint()
        ? 45000
        : 15000;
  return withHardTimeout<SearchCatalogOut>(runSearchLoop(), hardTimeoutMs, () => {
    const errMsg = `Tiempo de espera agotado (${Math.round(hardTimeoutMs / 1000)}s) al consultar ${ctx.name}. Puedes reintentar.`;
    logSourceError({
      sourceId: ctx.sourceId,
      host: ctx.baseUrl,
      kind: 'timeout',
      error: errMsg,
    });
    return {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      lang: ctx.lang,
      baseUrl: ctx.baseUrl,
      status: 'error',
      results: [],
      testedQueries: orderedBatch,
      error: errMsg,
    };
  });
}

async function withHardTimeout<T>(promise: Promise<T>, ms: number, onTimeout: () => T): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(onTimeout()), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}

export async function globalSearchInstalledSources(params: {
  query: string;
  alternativeTitles?: string[];
  sources: CatalogSourceItem[];
  sourceHeaders?: Record<string, SourceCustomHeaders>;
  concurrency?: number;
  timeoutMs?: number;
}): Promise<GlobalSourceSearchResponse> {
  const cleanQuery = params.query.trim();
  const titleBatch = buildTitleBatch(cleanQuery, params.alternativeTitles);
  if (titleBatch.length === 0 || !Array.isArray(params.sources) || params.sources.length === 0) {
    return { query: cleanQuery, testedQueries: titleBatch, groups: [], totalResults: 0 };
  }

  const ordered = [...params.sources].sort((a, b) => Number(Boolean(b.pinned)) - Number(Boolean(a.pinned)));
  const chunkSize = Math.min(6, Math.max(1, params.concurrency ?? 6));
  const perSourceTimeoutMs =
    typeof params.timeoutMs === 'number' && params.timeoutMs >= 1000
      ? params.timeoutMs
      : resolveFlareSolverrEndpoint()
        ? 45000
        : 25000;
  const groups: GlobalSourceSearchGroup[] = [];

  for (let i = 0; i < ordered.length; i += chunkSize) {
    const chunk = ordered.slice(i, i + chunkSize);
    const chunkGroups = await Promise.all(
      chunk.map(async (src) => {
        const started = Date.now();
        const customHeaders = params.sourceHeaders?.[src.id];

        const searchOut = await withHardTimeout(
          searchSourceCatalog({
            sourceId: src.id,
            sourceName: src.name,
            lang: src.lang,
            baseUrl: src.baseUrl,
            query: cleanQuery,
            alternativeTitles: params.alternativeTitles,
            customHeaders,
            timeoutMs: perSourceTimeoutMs,
          }),
          perSourceTimeoutMs,
          () => {
            const errMsg = `Tiempo de espera agotado (${Math.round(perSourceTimeoutMs / 1000)}s) al consultar ${src.name}. Puedes reintentar.`;
            logSourceError({
              sourceId: src.id,
              host: src.baseUrl,
              kind: 'timeout',
              error: errMsg,
            });
            return {
              sourceId: src.id,
              sourceName: src.name,
              lang: src.lang,
              baseUrl: src.baseUrl,
              status: 'error' as GlobalSourceSearchStatus,
              results: [] as SourceMangaResult[],
              testedQueries: titleBatch,
              error: errMsg,
            };
          },
        );

        return {
          sourceId: src.id,
          sourceName: src.name || searchOut.sourceName,
          lang: src.lang || searchOut.lang,
          baseUrl: src.baseUrl || searchOut.baseUrl,
          iconUrl: src.iconUrl ?? null,
          status: searchOut.status,
          results: searchOut.results.map((r) => ({ ...r, sourceId: src.id, sourceName: src.name })),
          matchedQuery: searchOut.matchedQuery,
          testedQueries: searchOut.testedQueries,
          requiresHeaders: searchOut.requiresHeaders,
          error: searchOut.error,
          durationMs: Date.now() - started,
        } satisfies GlobalSourceSearchGroup;
      }),
    );
    groups.push(...chunkGroups);
  }

  const validGroups = groups.filter(Boolean);
  const totalResults = validGroups.reduce((acc, g) => acc + g.results.length, 0);

  return {
    query: cleanQuery,
    testedQueries: titleBatch,
    groups: validGroups,
    totalResults,
  };
}

const CHAPTERS_TTL_MS = 60 * 60 * 1000;
const PAGES_TTL_MS = 30 * 60 * 1000;

interface CachedChaptersResult {
  expiresAt: number;
  data: {
    sourceId: string;
    sourceName: string;
    baseUrl: string;
    matchedManga: SourceMangaResult | null;
    chapters: ChapterInfo[];
    requiresHeaders?: boolean;
    error?: string;
  };
}

interface CachedPagesResult {
  expiresAt: number;
  data: ReaderPagesResult;
}

const backendChaptersCache = new Map<string, CachedChaptersResult>();
const backendPagesCache = new Map<string, CachedPagesResult>();

export function clearBackendSourceCaches(): void {
  backendChaptersCache.clear();
  backendPagesCache.clear();
  cfSessionCache.clear();
}

export async function fetchSourceChaptersFromSite(params: {
  sourceId: string;
  baseUrl?: string;
  seriesTitle: string;
  alternativeTitles?: string[];
  mangaUrl?: string;
  customHeaders?: SourceCustomHeaders;
  forceRefresh?: boolean;
}): Promise<{
  sourceId: string;
  sourceName: string;
  baseUrl: string;
  matchedManga: SourceMangaResult | null;
  chapters: ChapterInfo[];
  requiresHeaders?: boolean;
  error?: string;
}> {
  const ctx = resolveAdapterContext(params.sourceId, params.baseUrl, params.customHeaders);
  const cacheKey = `${ctx.sourceId}|${ctx.baseUrl}|${(params.mangaUrl || params.seriesTitle).toLowerCase().trim()}`;
  const canCache = !params.customHeaders?.cookie?.trim();

  if (canCache && !params.forceRefresh) {
    const cached = backendChaptersCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    if (cached) backendChaptersCache.delete(cacheKey);
  }

  const returnChapters = (out: CachedChaptersResult['data']): CachedChaptersResult['data'] => {
    if (canCache && out.chapters.length > 0 && !out.requiresHeaders) {
      if (backendChaptersCache.size >= 300) {
        const oldest = backendChaptersCache.keys().next().value;
        if (oldest) backendChaptersCache.delete(oldest);
      }
      backendChaptersCache.set(cacheKey, {
        expiresAt: Date.now() + CHAPTERS_TTL_MS,
        data: out,
      });
    }
    return out;
  };

  try {
    const normalizeZonaTmoTarget = (rawUrl: string): string => {
      if (ctx.adapterId !== 'zonatmo') return rawUrl;
      try {
        const parsed = new URL(rawUrl);
        if (DEAD_ZONATMO_HOSTS.has(parsed.hostname.toLowerCase())) {
          const liveBase = new URL(ctx.baseUrl.startsWith('http') ? ctx.baseUrl : ZONATMO_DOMAINS[0]);
          parsed.protocol = liveBase.protocol;
          parsed.hostname = liveBase.hostname;
          parsed.port = liveBase.port;
          return parsed.toString();
        }
      } catch {
        // Keep rawUrl
      }
      return rawUrl;
    };

    let targetMangaUrl = params.mangaUrl ? normalizeZonaTmoTarget(params.mangaUrl) : undefined;
    let matchedManga: SourceMangaResult | null = null;

    if (!targetMangaUrl) {
      const searchRes = await searchSourceCatalog({
        sourceId: ctx.sourceId,
        baseUrl: ctx.baseUrl,
        query: params.seriesTitle,
        alternativeTitles: params.alternativeTitles,
        customHeaders: ctx.headers,
      });
      if (
        searchRes.results.length === 0 &&
        searchRes.error &&
        (searchRes.requiresHeaders ||
          searchRes.status === 'dns' ||
          searchRes.status === 'error')
      ) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga: null,
          chapters: [],
          requiresHeaders: Boolean(searchRes.requiresHeaders),
          error: searchRes.error,
        };
      }
      const allQueries = buildTitleBatch(params.seriesTitle, params.alternativeTitles);
      let best: { item: SourceMangaResult; score: number } | null = null;
      for (const item of searchRes.results) {
        let sc = scoreTitleMatch(params.seriesTitle, item.title);
        for (const q of allQueries) {
          sc = Math.max(sc, scoreTitleMatch(q, item.title));
        }
        if (!best || sc > best.score) {
          best = { item, score: sc };
        }
      }

      if (!best || best.score < 20) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga: null,
          chapters: [],
          error: `No se encontró "${params.seriesTitle}" automáticamente en ${ctx.name}. Usa el buscador manual de fuente.`,
        };
      }
      matchedManga = best.item;
      targetMangaUrl = normalizeZonaTmoTarget(best.item.url);
    }

    if (ctx.adapterId === 'mangadex') {
      const uuidMatch = targetMangaUrl.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      const mangaUuid = uuidMatch?.[1] || matchedManga?.id;
      if (!mangaUuid) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga,
          chapters: [],
          error: 'No se pudo resolver el UUID de MangaDex.',
        };
      }
      const feedUrl =
        `https://api.mangadex.org/manga/${encodeURIComponent(mangaUuid)}/feed` +
        `?limit=500&order[chapter]=desc&includes[]=scanlation_group&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`;
      const res = await fetchMangaDexApi(feedUrl, ctx.headers, 30000);
      const text = await res.text();
      if (looksLikeChallenge(res.status, text)) {
        const blocked = buildBlockedHttpOutcome(res.status, ctx);
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga,
          chapters: [],
          requiresHeaders: blocked.requiresHeaders,
          error: blocked.error,
        };
      }
      type MdFeedEntry = {
        id: string;
        attributes?: {
          chapter?: string | null;
          volume?: string | null;
          title?: string | null;
          translatedLanguage?: string | null;
          publishAt?: string | null;
          readableAt?: string | null;
          pages?: number;
        };
        relationships?: Array<{ type?: string; attributes?: { name?: string } }>;
      };
      const json = JSON.parse(text) as {
        total?: number;
        data?: MdFeedEntry[];
      };

      const feedMap = new Map<string, MdFeedEntry>();
      for (const item of json.data ?? []) {
        if (item?.id) feedMap.set(item.id, item);
      }

      if ((json.total ?? 0) > 500) {
        try {
          const esRes = await fetchMangaDexApi(
            `https://api.mangadex.org/manga/${encodeURIComponent(mangaUuid)}/feed` +
              `?limit=500&translatedLanguage[]=es&translatedLanguage[]=es-la&order[chapter]=desc&includes[]=scanlation_group` +
              `&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`,
            ctx.headers,
            20000,
          );
          if (esRes.ok) {
            const esJson = (await esRes.json()) as { data?: MdFeedEntry[] };
            for (const item of esJson.data ?? []) {
              if (item?.id) feedMap.set(item.id, item);
            }
          }
        } catch {
          // Optional extra Spanish page fetch
        }
      }

      const chapters: ChapterInfo[] = Array.from(feedMap.values())
        .filter((ch) => Boolean(ch?.id) && (ch.attributes?.pages ?? 1) > 0)
        .map((ch) => {
          const attr = ch.attributes ?? {};
          const chNumStr = attr.chapter || '0';
          const num = parseChapterNumber(chNumStr);
          const groupName =
            ch.relationships?.find((r) => r.type === 'scanlation_group')?.attributes?.name || 'MangaDex';
          const chLang = (attr.translatedLanguage || 'en').toLowerCase();
          const titleSuffix = attr.title ? ` · ${attr.title}` : '';
          return {
            id: ch.id,
            number: num,
            title: `Cap. ${chNumStr}${titleSuffix} [${chLang.toUpperCase()}]`,
            url: `https://mangadex.org/chapter/${ch.id}`,
            date: (attr.readableAt || attr.publishAt || '').slice(0, 10) || 'Disponible',
            group: groupName,
            lang: chLang,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: ctx.baseUrl,
          };
        });
      chapters.sort((a, b) => {
        if (b.number !== a.number) return b.number - a.number;
        const aEs = a.lang?.startsWith('es') ? 1 : 0;
        const bEs = b.lang?.startsWith('es') ? 1 : 0;
        return bEs - aEs;
      });
      return returnChapters({
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        matchedManga,
        chapters,
        error: chapters.length === 0 ? 'MangaDex no devolvió capítulos alojados directamente para esta serie.' : undefined,
      });
    }

    if (ctx.adapterId === 'weebcentral') {
      const idMatch = targetMangaUrl.match(/\/series\/([^/?#]+)/);
      const seriesSlugId = idMatch?.[1];
      const listUrl = seriesSlugId
        ? `${ctx.baseUrl}/series/${seriesSlugId}/full-chapter-list`
        : targetMangaUrl;
      const res = await fetchWithRealisticRetry(listUrl, ctx.baseUrl, ctx.headers, 30000);
      const html = await res.text();
      if (looksLikeChallenge(res.status, html)) {
        const blocked = buildBlockedHttpOutcome(res.status, ctx);
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga,
          chapters: [],
          requiresHeaders: blocked.requiresHeaders,
          error: blocked.error,
        };
      }
      const chapters: ChapterInfo[] = [];
      const seen = new Set<string>();
      const chRegex = /<a[^>]+href="((?:https:\/\/weebcentral\.com)?\/chapters\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = toAbsoluteUrl(m[1], ctx.baseUrl);
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const text = stripTags(m[3]);
        const titleClean = text.replace(/\b\d{4}-\d{2}-\d{2}T[\d:.Z]+/g, '').trim() || `Chapter ${chapters.length + 1}`;
        const num = parseChapterNumber(titleClean);
        const dateMatch = text.match(/(\d{4}-\d{2}-\d{2})/);
        chapters.push({
          id: m[2],
          number: num,
          title: titleClean,
          url: chUrl,
          date: dateMatch?.[1] || 'Reciente',
          group: 'WeebCentral',
          lang: 'en',
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      return returnChapters({ sourceId: ctx.sourceId, sourceName: ctx.name, baseUrl: ctx.baseUrl, matchedManga, chapters });
    }

    const chapterFlareOptions: FlareSolverrOptions | undefined =
      ctx.adapterId === 'zonatmo'
        ? {
            waitForSelector:
              '.upload-link, .chapter-list, .chapter-item, [class*="chapter"], a[href*="view_uploads"], a[href*="/leer/"]',
            waitForTimeout: 5000,
            spaRetries: 2,
          }
        : undefined;
    const res = await fetchWithRealisticRetry(
      targetMangaUrl,
      ctx.baseUrl,
      ctx.headers,
      30000,
      undefined,
      'GET',
      undefined,
      chapterFlareOptions,
    );
    const html = await res.text();
    if (looksLikeChallenge(res.status, html)) {
      const blocked = buildBlockedHttpOutcome(res.status, ctx);
      return {
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        matchedManga,
        chapters: [],
        requiresHeaders: blocked.requiresHeaders,
        error: blocked.error,
      };
    }

    const chapters: ChapterInfo[] = [];
    const seen = new Set<string>();

    if (ctx.adapterId === 'mangasin') {
      const usaMatch = html.match(/(?:const|var|let)\s+UsaPoncho\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*;/);
      if (usaMatch?.[1]) {
        const rawLiteral = usaMatch[1];
        let encryptedStr = rawLiteral;
        try {
          encryptedStr = JSON.parse(
            rawLiteral.startsWith("'") ? `"${rawLiteral.slice(1, -1).replace(/"/g, '\\"')}"` : rawLiteral,
          );
        } catch {
          encryptedStr = rawLiteral.slice(1, -1);
        }

        let key = await fetchMangasInKey(ctx.baseUrl, ctx.headers, false);
        let decodedItems: ReturnType<typeof decryptMangasInPayload> = [];
        if (key) {
          try {
            decodedItems = decryptMangasInPayload(encryptedStr, key);
          } catch {
            key = await fetchMangasInKey(ctx.baseUrl, ctx.headers, true);
            if (key) {
              try {
                decodedItems = decryptMangasInPayload(encryptedStr, key);
              } catch {
                decodedItems = [];
              }
            }
          }
        }

        const cleanBaseSeries = targetMangaUrl.replace(/\/+$/, '');
        for (const item of decodedItems) {
          const slug = String(item.slug ?? item.number ?? item.id ?? '').trim();
          if (!slug) continue;
          const chUrl = `${cleanBaseSeries}/${slug}`;
          if (seen.has(chUrl)) continue;
          seen.add(chUrl);
          const rawNum = item.number != null ? String(item.number) : slug;
          const num = parseChapterNumber(rawNum);
          const subName = typeof item.name === 'string' ? item.name.trim() : '';
          const title = subName ? `Cap. ${rawNum} · ${subName}` : `Capítulo ${rawNum}`;
          chapters.push({
            id: String(item.id ?? slug),
            number: num,
            title,
            url: chUrl,
            date: item.created_at ? String(item.created_at).slice(0, 10) : 'Disponible',
            group: 'Mangas.in',
            lang: 'es',
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: ctx.baseUrl,
          });
        }
      }

      if (chapters.length === 0) {
        const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
        const escapedPath = seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const chRegex = new RegExp(`href="(https?:\\/\\/[^"]*${escapedPath}\\/([^"?#]+))"`, 'gi');
        let m: RegExpExecArray | null;
        while ((m = chRegex.exec(html)) !== null) {
          const chUrl = m[1];
          const seg = m[2];
          if (seen.has(chUrl) || seg.includes('cover')) continue;
          seen.add(chUrl);
          const num = parseChapterNumber(seg);
          chapters.push({
            id: seg,
            number: num,
            title: `Capítulo ${num || seg}`,
            url: chUrl,
            date: 'Disponible',
            group: 'Mangas.in',
            lang: 'es',
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: ctx.baseUrl,
          });
        }
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'eternalmangas') {
      const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
      const chRegex = new RegExp(`href="(https:\\/\\/eternalmangas\\.org${seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/([^"?#]+))"`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = m[1];
        const seg = m[2];
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const num = parseChapterNumber(decodeURIComponent(seg));
        chapters.push({
          id: seg,
          number: num,
          title: `Capítulo ${num || decodeURIComponent(seg)}`,
          url: chUrl,
          date: 'Disponible',
          group: 'EternalMangas',
          lang: 'es',
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'anzmanga') {
      const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
      const chRegex = new RegExp(`href="(https?:\\/\\/[^"]*${seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/([^"?#]+))"`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = m[1];
        const seg = m[2];
        if (seen.has(chUrl) || seg.includes('cover')) continue;
        seen.add(chUrl);
        const num = parseChapterNumber(seg);
        chapters.push({
          id: seg,
          number: num,
          title: `Capítulo ${num || seg}`,
          url: chUrl,
          date: 'Disponible',
          group: 'AnzManga',
          lang: 'es',
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'visormanga') {
      const chRegex = /href="(https:\/\/visormanga\.com\/leer\/([^"?#]+))"/gi;
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = m[1];
        const seg = m[2];
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const numMatch = seg.match(/-(\d+(?:\.\d+)?)$/);
        const num = numMatch ? Number.parseFloat(numMatch[1]) : parseChapterNumber(seg);
        chapters.push({
          id: seg,
          number: num,
          title: `Capítulo ${num || seg}`,
          url: chUrl,
          date: 'Disponible',
          group: 'VisorManga',
          lang: 'es',
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'mangapill') {
      const chRegex = /<a[^>]+href="(\/chapters\/([^"?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = toAbsoluteUrl(m[1], ctx.baseUrl);
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const label = stripTags(m[3]) || m[2];
        const num = parseChapterNumber(label);
        chapters.push({
          id: m[2],
          number: num,
          title: label,
          url: chUrl,
          date: 'Disponible',
          group: 'MangaPill',
          lang: 'en',
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
    } else {
      const spaCfg = ctx.adapterId === 'zonatmo' ? extractSpaSiteConfig(html) : null;
      if (spaCfg?.apiUrl) {
        try {
          const slug = new URL(targetMangaUrl).pathname.split('/').filter(Boolean).pop() || '';
          if (slug) {
            const originDomain = new URL(targetMangaUrl).origin;
            const chApiUrl = `${spaCfg.apiUrl}/single/manga/${encodeURIComponent(slug)}/chapters?page=1&postsPerPage=300&order=desc`;
            const chRes = await fetchWithRealisticRetry(
              chApiUrl,
              originDomain,
              ctx.headers,
              20000,
              { 'X-App': 'manga', Accept: 'application/json', Referer: targetMangaUrl },
            );
            if (chRes.ok) {
              const chJson = (await chRes.json()) as {
                data?: {
                  items?: Array<{
                    _id?: string | number;
                    id?: string | number;
                    slug?: string;
                    number?: string | number;
                    chapter_number?: string | number;
                    title?: string;
                    name?: string;
                    created_at?: string;
                    url?: string;
                  }>;
                };
              };
              for (const item of chJson.data?.items ?? []) {
                const chSlug = String(item.slug || item._id || item.id || '').trim();
                const rawUrl = item.url || (chSlug ? `${originDomain}/leer/${slug}/${chSlug}` : '');
                if (!rawUrl || seen.has(rawUrl)) continue;
                seen.add(rawUrl);
                const rawNum = String(item.number ?? item.chapter_number ?? chSlug);
                const num = parseChapterNumber(rawNum);
                const label =
                  (item.title || item.name || '').trim() ||
                  (num > 0 ? `Capítulo ${num}` : `Capítulo ${rawNum}`);
                chapters.push({
                  id: String(item._id ?? item.id ?? rawUrl),
                  number: num,
                  title: label,
                  url: rawUrl.startsWith('http') ? rawUrl : toAbsoluteUrl(rawUrl, originDomain),
                  date: item.created_at ? String(item.created_at).slice(0, 10) : 'Disponible',
                  group: ctx.name,
                  lang: ctx.lang,
                  sourceId: ctx.sourceId,
                  sourceName: ctx.name,
                  baseUrl: ctx.baseUrl,
                });
              }
            }
          }
        } catch {
          // Fall back to HTML chapter extraction
        }
      }

      if (chapters.length === 0) {
        const extracted = extractChaptersFromHtml(html, targetMangaUrl, {
          sourceId: ctx.sourceId,
          name: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
        chapters.push(...extracted);
      }

      if (chapters.length === 0) {
        const madara = detectMadaraAjaxCandidates(html, targetMangaUrl, ctx.baseUrl);
        try {
          const ajaxRes = await fetchWithRealisticRetry(
            madara.ajaxChaptersUrl,
            ctx.baseUrl,
            ctx.headers,
            30000,
            { 'X-Requested-With': 'XMLHttpRequest', Referer: targetMangaUrl },
            'POST',
          );
          const ajaxText = await ajaxRes.text();
          if (ajaxRes.ok && ajaxText && !looksLikeChallenge(ajaxRes.status, ajaxText)) {
            chapters.push(
              ...extractChaptersFromHtml(ajaxText, targetMangaUrl, {
                sourceId: ctx.sourceId,
                name: ctx.name,
                lang: ctx.lang,
                baseUrl: ctx.baseUrl,
              }),
            );
          }
        } catch {
          // Optional WP-Madara /ajax/chapters/ fallback
        }

        if (chapters.length === 0 && madara.mangaPostId) {
          try {
            const adminRes = await fetchWithRealisticRetry(
              madara.adminAjaxUrl,
              ctx.baseUrl,
              ctx.headers,
              30000,
              {
                'X-Requested-With': 'XMLHttpRequest',
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                Referer: targetMangaUrl,
              },
              'POST',
              `action=manga_get_chapters&manga=${encodeURIComponent(madara.mangaPostId)}`,
            );
            const adminText = await adminRes.text();
            if (adminRes.ok && adminText && !looksLikeChallenge(adminRes.status, adminText)) {
              chapters.push(
                ...extractChaptersFromHtml(adminText, targetMangaUrl, {
                  sourceId: ctx.sourceId,
                  name: ctx.name,
                  lang: ctx.lang,
                  baseUrl: ctx.baseUrl,
                }),
              );
            }
          } catch {
            // Optional WP-Madara admin-ajax.php fallback
          }
        }
      }
    }

    return returnChapters({
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      matchedManga,
      chapters,
      error: chapters.length === 0 ? `La serie se encontró en ${ctx.name}, pero no se detectaron capítulos públicos.` : undefined,
    });
  } catch (err) {
    const classified = classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl);
    return {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      matchedManga: null,
      chapters: [],
      error: classified.error,
    };
  }
}

export async function fetchReaderPagesFromSite(params: {
  sourceId: string;
  chapterUrl?: string;
  seriesId?: number;
  chapter?: number;
  baseUrl?: string;
  customHeaders?: SourceCustomHeaders;
  forceRefresh?: boolean;
}): Promise<ReaderPagesResult> {
  const ctx = resolveAdapterContext(params.sourceId, params.baseUrl, params.customHeaders);

  if (!params.chapterUrl || !params.chapterUrl.startsWith('http')) {
    return {
      pages: [],
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      error: 'Este capítulo no tiene URL de fuente real. Selecciona una fuente en Fuentes.',
    };
  }

  const pageCacheKey = `${ctx.sourceId}|${params.chapterUrl}`;
  const canCachePages = !params.customHeaders?.cookie?.trim();
  if (canCachePages && !params.forceRefresh) {
    const cached = backendPagesCache.get(pageCacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    if (cached) backendPagesCache.delete(pageCacheKey);
  }

  const storePages = (result: ReaderPagesResult): ReaderPagesResult => {
    if (canCachePages && result.pages.length > 0 && !result.requiresHeaders) {
      if (backendPagesCache.size >= 400) {
        const oldest = backendPagesCache.keys().next().value;
        if (oldest) backendPagesCache.delete(oldest);
      }
      backendPagesCache.set(pageCacheKey, {
        expiresAt: Date.now() + PAGES_TTL_MS,
        data: result,
      });
    }
    return result;
  };

  try {
    if (ctx.adapterId === 'mangadex') {
      const uuidMatch = params.chapterUrl.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      const chapterUuid = uuidMatch?.[1];
      if (!chapterUuid) {
        return {
          pages: [],
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          error: 'UUID de capítulo de MangaDex inválido.',
        };
      }
      const atHomeRes = await fetchMangaDexApi(
        `https://api.mangadex.org/at-home/server/${encodeURIComponent(chapterUuid)}`,
        ctx.headers,
        30000,
      );
      const bodyText = await atHomeRes.text();
      if (!atHomeRes.ok || looksLikeChallenge(atHomeRes.status, bodyText)) {
        const blocked = buildBlockedHttpOutcome(atHomeRes.status, ctx);
        return {
          pages: [],
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          requiresHeaders: atHomeRes.status === 429 ? false : atHomeRes.status === 403 || atHomeRes.status === 503,
          error: blocked.error,
        };
      }
      const json = JSON.parse(bodyText) as {
        baseUrl?: string;
        chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
      };
      const baseHost = (json.baseUrl || '').replace(/\/+$/, '');
      const hash = json.chapter?.hash || '';
      const files =
        json.chapter?.data && json.chapter.data.length > 0
          ? json.chapter.data.map((f) => `${baseHost}/data/${hash}/${f}`)
          : (json.chapter?.dataSaver ?? []).map((f) => `${baseHost}/data-saver/${hash}/${f}`);
      if (!baseHost || !hash || files.length === 0) {
        return {
          pages: [],
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          error: 'El capítulo de MangaDex no tiene páginas disponibles o es un enlace externo.',
        };
      }
      return storePages({
        pages: files.map((u) => makeProxyImageUrl(u, undefined, ctx.hkey)),
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        isFallback: false,
      });
    }

    let targetUrl = params.chapterUrl;
    if (ctx.adapterId === 'zonatmo') {
      try {
        const parsed = new URL(targetUrl);
        if (DEAD_ZONATMO_HOSTS.has(parsed.hostname.toLowerCase())) {
          const liveBase = new URL(ctx.baseUrl.startsWith('http') ? ctx.baseUrl : ZONATMO_DOMAINS[0]);
          parsed.protocol = liveBase.protocol;
          parsed.hostname = liveBase.hostname;
          parsed.port = liveBase.port;
          targetUrl = parsed.toString();
        }
      } catch {
        // Keep targetUrl
      }
    }

    if (ctx.adapterId === 'weebcentral' && !targetUrl.includes('/images')) {
      targetUrl = `${targetUrl.replace(/\/+$/, '')}/images?is_prev=False&current_page=1&reading_style=long_strip`;
    }

    const readerFlareOptions: FlareSolverrOptions | undefined =
      ctx.adapterId === 'zonatmo'
        ? {
            waitForSelector: 'img.viewer-image, #main-container img, .reading-content img',
            waitForTimeout: 4000,
            spaRetries: 1,
          }
        : undefined;
    const res = await fetchWithRealisticRetry(
      targetUrl,
      ctx.baseUrl,
      ctx.headers,
      30000,
      undefined,
      'GET',
      undefined,
      readerFlareOptions,
    );
    const html = await res.text();
    if (looksLikeChallenge(res.status, html)) {
      const blocked = buildBlockedHttpOutcome(res.status, ctx);
      return {
        pages: [],
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        requiresHeaders: blocked.requiresHeaders,
        error: blocked.error,
      };
    }

    const rawImages = extractReaderImagesFromHtml(html, {
      adapterId: ctx.adapterId,
      baseUrl: ctx.baseUrl,
    });

    if (rawImages.length === 0) {
      return {
        pages: [],
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        error: `No se encontraron imágenes de páginas en ${ctx.name} (puede usar visor protegido o requerir otra fuente).`,
      };
    }

    const refererForProxy = ctx.headers.referer?.trim() || (ctx.adapterId === 'mangasin' ? targetUrl : `${ctx.baseUrl}/`);
    const pages = rawImages.map((imgUrl) => makeProxyImageUrl(imgUrl, refererForProxy, ctx.hkey));

    return storePages({
      pages,
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      isFallback: false,
    });
  } catch (err) {
    const classified = classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl);
    return {
      pages: [],
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      error: classified.error,
    };
  }
}

interface CachedImageEntry {
  contentType: string;
  buffer: Buffer;
  expiresAt: number;
}
const imageProxyCache = new Map<string, CachedImageEntry>();
const IMAGE_CACHE_MAX = 360;
const IMAGE_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export async function proxyRemoteImage(params: {
  url: string;
  referer?: string;
  hkey?: string;
}): Promise<{
  ok: boolean;
  status: number;
  contentType?: string;
  buffer?: Buffer;
  requiresHeaders?: boolean;
  error?: string;
}> {
  if (!params.url || (!params.url.startsWith('http://') && !params.url.startsWith('https://'))) {
    return { ok: false, status: 400, error: 'URL de imagen inválida' };
  }

  try {
    await assertSafePublicUrl(params.url);
  } catch (err) {
    return {
      ok: false,
      status: 400,
      error: err instanceof Error ? err.message : 'URL de imagen no permitida',
    };
  }

  const rawRefererParam = sanitizeHeaderValue(params.referer);
  const cleanRefererParam = (() => {
    if (!rawRefererParam) return '';
    try {
      const parsed = new URL(rawRefererParam);
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return parsed.toString();
      }
    } catch {
      // Ignore malformed referer
    }
    return '';
  })();
  const custom = getEphemeralHeaders(params.hkey);
  const cacheKey = !custom ? `${params.url}|${cleanRefererParam || ''}` : null;
  if (cacheKey) {
    const cached = imageProxyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ok: true, status: 200, contentType: cached.contentType, buffer: cached.buffer };
    }
    if (cached) imageProxyCache.delete(cacheKey);
  }

  const isMangaDexImg = (() => {
    try {
      const host = new URL(params.url).hostname.toLowerCase();
      return host.includes('mangadex.org') || host.includes('mangadex.network');
    } catch {
      return false;
    }
  })();

  const targetOrigin = (() => {
    try {
      const u = new URL(params.url);
      if (u.hostname.includes('mangaupdates.com') || u.hostname.includes('s3.amazonaws.com')) {
        return 'https://www.mangaupdates.com/';
      }
      if (isMangaDexImg) return undefined;
      return `${u.origin}/`;
    } catch {
      return undefined;
    }
  })();

  const cfSession =
    getBackendCfSession(params.url) ||
    (cleanRefererParam ? getBackendCfSession(cleanRefererParam) : undefined);

  const headers: Record<string, string> = {
    'User-Agent':
      sanitizeHeaderValue(custom?.userAgent) ||
      (isMangaDexImg ? MANGADEX_API_UA : cfSession?.userAgent || DEFAULT_UA),
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    'Accept-Language': 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7',
    Referer: sanitizeHeaderValue(custom?.referer) || cleanRefererParam || targetOrigin || '',
  };
  if (!headers.Referer) delete headers.Referer;
  const cleanCookie = sanitizeHeaderValue(custom?.cookie) || cfSession?.cookie;
  if (cleanCookie) headers.Cookie = cleanCookie;

  const candidateUrls: string[] = [];
  const pushCandidate = (u: string) => {
    if (u && !candidateUrls.includes(u)) candidateUrls.push(u);
  };
  if (/^http:\/\/[^/]*mangaupdates\.com\//i.test(params.url)) {
    pushCandidate(params.url.replace(/^http:\/\//i, 'https://'));
  }
  pushCandidate(params.url);

  if (/^https:\/\/uploads\.mangadex\.org\/covers\/[^/]+\/[^/]+$/i.test(params.url)) {
    if (/\.(?:256|512)\.jpg$/i.test(params.url)) {
      const baseCover = params.url.replace(/\.(?:256|512)\.jpg$/i, '');
      if (params.url.toLowerCase().endsWith('.256.jpg')) {
        pushCandidate(`${baseCover}.512.jpg`);
        pushCandidate(baseCover);
      } else {
        pushCandidate(`${baseCover}.256.jpg`);
        pushCandidate(baseCover);
      }
    } else if (/\.(?:jpe?g|png|webp|gif)$/i.test(params.url)) {
      pushCandidate(`${params.url}.512.jpg`);
      pushCandidate(`${params.url}.256.jpg`);
    }
  } else if (/^https?:\/\/(?:cdn2?|www)\.mangaupdates\.com\//i.test(params.url)) {
    try {
      const parsed = new URL(params.url.replace(/^http:\/\//i, 'https://'));
      const host = parsed.hostname.toLowerCase();
      if (host === 'cdn.mangaupdates.com') {
        const alt = new URL(parsed.toString());
        alt.hostname = 'cdn2.mangaupdates.com';
        pushCandidate(alt.toString());
      } else if (host === 'cdn2.mangaupdates.com') {
        const alt = new URL(parsed.toString());
        alt.hostname = 'cdn.mangaupdates.com';
        pushCandidate(alt.toString());
      } else if (host === 'www.mangaupdates.com' && parsed.pathname.startsWith('/image/')) {
        const cdn1 = new URL(parsed.toString());
        cdn1.hostname = 'cdn.mangaupdates.com';
        pushCandidate(cdn1.toString());
        const cdn2 = new URL(parsed.toString());
        cdn2.hostname = 'cdn2.mangaupdates.com';
        pushCandidate(cdn2.toString());
      }
      if ((host === 'cdn.mangaupdates.com' || host === 'cdn2.mangaupdates.com') && parsed.pathname.startsWith('/image/')) {
        const www = new URL(parsed.toString());
        www.hostname = 'www.mangaupdates.com';
        pushCandidate(www.toString());
      }
    } catch {
      // Ignore invalid URL
    }
  }

  let lastStatus = 502;
  let lastRequiresHeaders = false;
  let lastError = 'No se pudo cargar la imagen';

  for (let i = 0; i < candidateUrls.length; i += 1) {
    const targetUrl = candidateUrls[i];
    if (i > 0) {
      try {
        await assertSafePublicUrl(targetUrl);
      } catch {
        continue;
      }
    }
    try {
      const res = await fetchWithTimeout(targetUrl, { headers }, 20000);
      const ct = (res.headers.get('content-type') || '').trim();
      const ctLower = ct.toLowerCase();
      if (!res.ok) {
        await res.body?.cancel().catch(() => undefined);
        lastStatus = res.status;
        lastRequiresHeaders = res.status === 401 || res.status === 403 || res.status === 503;
        lastError = `El servidor de imágenes devolvió HTTP ${res.status}`;
        continue;
      }
      const buffer = Buffer.from(await res.arrayBuffer());
      if (buffer.byteLength === 0) {
        lastStatus = 502;
        lastError = 'El servidor devolvió una imagen vacía';
        continue;
      }
      const looksLikeImageBytes =
        (buffer[0] === 0xff && buffer[1] === 0xd8 && buffer[2] === 0xff) ||
        (buffer[0] === 0x89 && buffer[1] === 0x50 && buffer[2] === 0x4e && buffer[3] === 0x47) ||
        (buffer[0] === 0x47 && buffer[1] === 0x49 && buffer[2] === 0x46) ||
        (buffer[0] === 0x52 && buffer[1] === 0x49 && buffer[2] === 0x46 && buffer[3] === 0x46);
      if (
        ctLower &&
        !ctLower.startsWith('image/') &&
        !ctLower.includes('octet-stream') &&
        !looksLikeImageBytes
      ) {
        lastStatus = 403;
        lastRequiresHeaders = true;
        lastError = `La fuente devolvió "${ct}" en lugar de una imagen (bloqueo hotlink o Cloudflare).`;
        continue;
      }
      const contentType = ctLower.startsWith('image/')
        ? ct
        : buffer[0] === 0x89 && buffer[1] === 0x50
          ? 'image/png'
          : buffer[0] === 0x47 && buffer[1] === 0x49
            ? 'image/gif'
            : buffer[0] === 0x52 && buffer[1] === 0x49
              ? 'image/webp'
              : 'image/jpeg';
      if (cacheKey && buffer.byteLength > 0 && buffer.byteLength < 4 * 1024 * 1024) {
        if (imageProxyCache.size >= IMAGE_CACHE_MAX) {
          const oldestKey = imageProxyCache.keys().next().value;
          if (oldestKey) imageProxyCache.delete(oldestKey);
        }
        imageProxyCache.set(cacheKey, {
          contentType,
          buffer,
          expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
        });
      }
      return {
        ok: true,
        status: 200,
        contentType,
        buffer,
      };
    } catch (err) {
      lastStatus = 502;
      lastError = `Error al descargar imagen: ${err instanceof Error ? err.message : 'timeout'}`;
    }
  }

  return {
    ok: false,
    status: lastStatus,
    requiresHeaders: lastRequiresHeaders,
    error: lastError,
  };
}
