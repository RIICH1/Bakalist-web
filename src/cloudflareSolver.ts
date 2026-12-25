import { Capacitor, registerPlugin } from '@capacitor/core';

export interface CloudflareSolveResult {
  solved: boolean;
  url: string;
  html: string;
  cookie: string;
  userAgent: string;
  hasClearance?: boolean;
  interactiveRequired?: boolean;
  cancelled?: boolean;
  error?: string;
}

interface CloudflareSolverPluginInterface {
  solveChallenge(options: {
    url: string;
    timeoutMs?: number;
    interactive?: boolean;
    userAgent?: string;
    waitForSelector?: string;
    waitForTimeoutMs?: number;
  }): Promise<CloudflareSolveResult>;
  scrapePage(options: {
    url: string;
    timeoutMs?: number;
    userAgent?: string;
    waitForSelector?: string;
    waitForTimeoutMs?: number;
  }): Promise<CloudflareSolveResult>;
  getCookies(options: { url: string }): Promise<{ cookie: string }>;
  clearCookies(): Promise<void>;
}

const CloudflareSolver = registerPlugin<CloudflareSolverPluginInterface>('CloudflareSolver');

const CF_SESSIONS_STORAGE_KEY = 'bakalist_cf_sessions_v1';
const CF_SESSION_TTL_MS = 30 * 60 * 1000;
const SILENT_CF_COOLDOWN_MS = 2 * 60 * 1000;

export interface CachedCfSession {
  cookie: string;
  userAgent: string;
  expiresAt: number;
}

const memorySessions = new Map<string, CachedCfSession>();
const silentFailedOrigins = new Map<string, number>();
const inflightSolves = new Map<string, Promise<CloudflareSolveResult>>();
let silentWebViewQueue: Promise<void> = Promise.resolve();

export function shouldAttemptSilentCfSolve(rawUrl: string): boolean {
  const origin = getOriginKey(rawUrl);
  if (!origin) return false;
  const failedAt = silentFailedOrigins.get(origin);
  if (!failedAt) return true;
  if (Date.now() - failedAt >= SILENT_CF_COOLDOWN_MS) {
    silentFailedOrigins.delete(origin);
    return true;
  }
  return false;
}

export function markSilentCfFailed(rawUrl: string): void {
  const origin = getOriginKey(rawUrl);
  if (!origin) return;
  silentFailedOrigins.set(origin, Date.now());
}

export function clearSilentCfCooldown(rawUrl: string): void {
  const origin = getOriginKey(rawUrl);
  if (!origin) return;
  silentFailedOrigins.delete(origin);
}

async function withSilentWebViewLock<T>(
  task: () => Promise<T>,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const previous = silentWebViewQueue;
  let release!: () => void;
  silentWebViewQueue = new Promise<void>((resolve) => {
    release = resolve;
  });
  let released = false;
  const safeRelease = () => {
    if (released) return;
    released = true;
    release();
  };

  if (signal) {
    let onAbort: (() => void) | undefined;
    try {
      await Promise.race([
        previous,
        new Promise<never>((_, reject) => {
          onAbort = () => reject(new DOMException('Aborted', 'AbortError'));
          signal.addEventListener('abort', onAbort, { once: true });
        }),
      ]);
    } catch (err) {
      // Wait for previous holder to settle before passing baton so lock remains serialized
      void previous.then(safeRelease, safeRelease);
      throw err;
    } finally {
      if (onAbort) signal.removeEventListener('abort', onAbort);
    }
  } else {
    await previous;
  }

  if (signal?.aborted) {
    safeRelease();
    throw new DOMException('Aborted', 'AbortError');
  }
  try {
    return await task();
  } finally {
    safeRelease();
  }
}

function getOriginKey(rawUrl: string): string | null {
  try {
    const parsed = new URL(rawUrl.trim());
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return null;
    return parsed.origin.toLowerCase();
  } catch {
    return null;
  }
}

function readStoredSessions(): Record<string, CachedCfSession> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const raw = localStorage.getItem(CF_SESSIONS_STORAGE_KEY);
    if (!raw) return {};
    const parsed = JSON.parse(raw) as Record<string, CachedCfSession>;
    return parsed && typeof parsed === 'object' ? parsed : {};
  } catch {
    return {};
  }
}

function writeStoredSessions(map: Record<string, CachedCfSession>) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(CF_SESSIONS_STORAGE_KEY, JSON.stringify(map));
  } catch {
    // Ignore storage quota errors
  }
}

export function isNativeCfSolverAvailable(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    return Capacitor.isNativePlatform() && Capacitor.getPlatform() === 'android';
  } catch {
    return false;
  }
}

export function getCachedCfSession(rawUrl: string): { cookie: string; userAgent: string } | null {
  const origin = getOriginKey(rawUrl);
  if (!origin) return null;
  const now = Date.now();

  const mem = memorySessions.get(origin);
  if (mem) {
    if (mem.expiresAt > now && mem.cookie) {
      return { cookie: mem.cookie, userAgent: mem.userAgent };
    }
    memorySessions.delete(origin);
  }

  const stored = readStoredSessions();
  const entry = stored[origin];
  if (entry && entry.expiresAt > now && entry.cookie) {
    memorySessions.set(origin, entry);
    return { cookie: entry.cookie, userAgent: entry.userAgent };
  }
  if (entry) {
    delete stored[origin];
    writeStoredSessions(stored);
  }
  return null;
}

export function saveCfSession(rawUrl: string, cookie: string, userAgent: string): void {
  const origin = getOriginKey(rawUrl);
  const cleanCookie = cookie.replace(/[\r\n\0]+/g, ' ').trim();
  const cleanUa = userAgent.replace(/[\r\n\0]+/g, ' ').trim();
  if (!origin || !cleanCookie) return;

  const entry: CachedCfSession = {
    cookie: cleanCookie,
    userAgent: cleanUa,
    expiresAt: Date.now() + CF_SESSION_TTL_MS,
  };
  memorySessions.set(origin, entry);

  const stored = readStoredSessions();
  const now = Date.now();
  for (const [k, v] of Object.entries(stored)) {
    if (!v || v.expiresAt <= now) delete stored[k];
  }
  stored[origin] = entry;
  writeStoredSessions(stored);
}

export function clearCfSession(rawUrl: string): void {
  const origin = getOriginKey(rawUrl);
  if (!origin) return;
  memorySessions.delete(origin);
  const stored = readStoredSessions();
  if (stored[origin]) {
    delete stored[origin];
    writeStoredSessions(stored);
  }
}

export async function solveCloudflareOnDevice(
  url: string,
  options: {
    interactive?: boolean;
    timeoutMs?: number;
    userAgent?: string;
    waitForSelector?: string;
    waitForTimeoutMs?: number;
    signal?: AbortSignal;
    onProgress?: (elapsedSec: number, totalSec: number) => void;
  } = {},
): Promise<CloudflareSolveResult> {
  if (!isNativeCfSolverAvailable()) {
    return {
      solved: false,
      url,
      html: '',
      cookie: '',
      userAgent: '',
      error: 'El resolvedor WebView nativo solo está disponible en la app Android.',
    };
  }

  const origin = getOriginKey(url);
  if (!origin) {
    return {
      solved: false,
      url,
      html: '',
      cookie: '',
      userAgent: '',
      error: 'URL inválida para resolver Cloudflare.',
    };
  }

  const interactive = Boolean(options.interactive);
  const timeoutMs = options.timeoutMs ?? (interactive ? 60000 : 25000);
  const totalSec = Math.max(1, Math.round(timeoutMs / 1000));
  const inflightKey = interactive
    ? `${origin}|interactive`
    : options.waitForSelector
      ? `${url}|silent|${options.waitForSelector}`
      : `${origin}|silent`;

  let timer: ReturnType<typeof setInterval> | undefined;
  if (options.onProgress) {
    const startedAt = Date.now();
    options.onProgress(0, totalSec);
    timer = setInterval(() => {
      const elapsedSec = Math.min(totalSec, Math.max(1, Math.floor((Date.now() - startedAt) / 1000)));
      options.onProgress?.(elapsedSec, totalSec);
    }, 1000);
  }

  const existing = inflightSolves.get(inflightKey);
  if (existing) {
    try {
      return await existing;
    } finally {
      if (timer) clearInterval(timer);
    }
  }

  const promise = (async (): Promise<CloudflareSolveResult> => {
    try {
      const invoke = async (): Promise<CloudflareSolveResult> => {
        if (!interactive && !options.waitForSelector) {
          const cached = getCachedCfSession(url);
          if (cached?.cookie?.includes('cf_clearance=')) {
            return {
              solved: true,
              url,
              html: '',
              cookie: cached.cookie,
              userAgent: cached.userAgent,
              hasClearance: true,
            };
          }
          if (!shouldAttemptSilentCfSolve(origin)) {
            return {
              solved: false,
              url,
              html: '',
              cookie: '',
              userAgent: '',
              hasClearance: false,
              interactiveRequired: true,
              error: 'Cloudflare requiere verificación manual. Pulsa "Resolver Cloudflare".',
            };
          }
        }
        return CloudflareSolver.solveChallenge({
          url,
          interactive,
          timeoutMs,
          userAgent: options.userAgent,
          waitForSelector: options.waitForSelector,
          waitForTimeoutMs: options.waitForTimeoutMs,
        });
      };
      const res = interactive ? await invoke() : await withSilentWebViewLock(invoke, options.signal);
      if (res?.solved) {
        silentFailedOrigins.delete(origin);
        const cookieStr = res.cookie || '';
        const hasClearance = Boolean(res.hasClearance || cookieStr.includes('cf_clearance='));
        if (cookieStr) {
          saveCfSession(res.url || url, cookieStr, res.userAgent || '');
          saveCfSession(url, cookieStr, res.userAgent || '');
        }
        return {
          solved: true,
          url: res.url || url,
          html: res.html || '',
          cookie: cookieStr,
          userAgent: res.userAgent || '',
          hasClearance,
        };
      }
      if (!interactive && !options.waitForSelector) {
        markSilentCfFailed(origin);
      }
      const cookieStr = res?.cookie || '';
      return {
        solved: false,
        url: res?.url || url,
        html: res?.html || '',
        cookie: cookieStr,
        userAgent: res?.userAgent || '',
        hasClearance: Boolean(res?.hasClearance || cookieStr.includes('cf_clearance=')),
        interactiveRequired: Boolean(res?.interactiveRequired),
        cancelled: res?.cancelled,
        error: res?.error || 'No se pudo completar el desafío de Cloudflare.',
      };
    } catch (err) {
      return {
        solved: false,
        url,
        html: '',
        cookie: '',
        userAgent: '',
        error: err instanceof Error ? err.message : 'Error en WebView Cloudflare.',
      };
    } finally {
      inflightSolves.delete(inflightKey);
    }
  })();

  inflightSolves.set(inflightKey, promise);
  try {
    return await promise;
  } finally {
    if (timer) clearInterval(timer);
  }
}

export async function scrapePageOnDevice(
  url: string,
  options: {
    timeoutMs?: number;
    userAgent?: string;
    waitForSelector?: string;
    waitForTimeoutMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<CloudflareSolveResult> {
  if (!isNativeCfSolverAvailable()) {
    return {
      solved: false,
      url,
      html: '',
      cookie: '',
      userAgent: '',
      error: 'WebView local solo está disponible en la app Android.',
    };
  }

  const origin = getOriginKey(url);
  if (!origin) {
    return {
      solved: false,
      url,
      html: '',
      cookie: '',
      userAgent: '',
      error: 'URL inválida para WebView local.',
    };
  }

  const inflightKey = `scrape|${url}|${options.waitForSelector || ''}`;
  const existing = inflightSolves.get(inflightKey);
  if (existing) return existing;

  const task = (async (): Promise<CloudflareSolveResult> => {
    try {
      const res = await withSilentWebViewLock(
        () =>
          CloudflareSolver.scrapePage({
            url,
            timeoutMs: options.timeoutMs ?? 20000,
            userAgent: options.userAgent,
            waitForSelector: options.waitForSelector,
            waitForTimeoutMs: options.waitForTimeoutMs ?? 4500,
          }),
        options.signal,
      );
      if (res?.solved) {
        if (res.cookie) {
          saveCfSession(res.url || url, res.cookie, res.userAgent || '');
          saveCfSession(url, res.cookie, res.userAgent || '');
        }
        return {
          solved: true,
          url: res.url || url,
          html: res.html || '',
          cookie: res.cookie || '',
          userAgent: res.userAgent || '',
        };
      }
      return {
        solved: false,
        url: res?.url || url,
        html: res?.html || '',
        cookie: res?.cookie || '',
        userAgent: res?.userAgent || '',
        error: res?.error || 'No se pudo cargar la página en WebView local.',
      };
    } catch (err) {
      return {
        solved: false,
        url,
        html: '',
        cookie: '',
        userAgent: '',
        error: err instanceof Error ? err.message : 'Error en WebView local.',
      };
    } finally {
      inflightSolves.delete(inflightKey);
    }
  })();

  inflightSolves.set(inflightKey, task);
  return task;
}

export async function clearNativeCookies(url?: string): Promise<void> {
  if (url) {
    clearCfSession(url);
  } else {
    memorySessions.clear();
    try {
      if (typeof localStorage !== 'undefined') localStorage.removeItem(CF_SESSIONS_STORAGE_KEY);
    } catch {
      // Ignore storage error
    }
  }
  if (!isNativeCfSolverAvailable()) return;
  try {
    await CloudflareSolver.clearCookies();
  } catch {
    // Ignore plugin error on older shells
  }
}
