import { Capacitor, registerPlugin } from '@capacitor/core';

export interface CloudflareSolveResult {
  solved: boolean;
  url: string;
  html: string;
  cookie: string;
  userAgent: string;
  cancelled?: boolean;
  error?: string;
}

interface CloudflareSolverPluginInterface {
  solveChallenge(options: {
    url: string;
    timeoutMs?: number;
    interactive?: boolean;
    userAgent?: string;
  }): Promise<CloudflareSolveResult>;
  getCookies(options: { url: string }): Promise<{ cookie: string }>;
}

const CloudflareSolver = registerPlugin<CloudflareSolverPluginInterface>('CloudflareSolver');

const CF_SESSIONS_STORAGE_KEY = 'bakalist_cf_sessions_v1';
const CF_SESSION_TTL_MS = 30 * 60 * 1000;

export interface CachedCfSession {
  cookie: string;
  userAgent: string;
  expiresAt: number;
}

const memorySessions = new Map<string, CachedCfSession>();
const inflightSolves = new Map<string, Promise<CloudflareSolveResult>>();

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
  options: { interactive?: boolean; timeoutMs?: number; userAgent?: string } = {},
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
  const inflightKey = `${origin}|${interactive ? 'interactive' : 'silent'}`;
  const existing = inflightSolves.get(inflightKey);
  if (existing) {
    return existing;
  }

  const promise = (async (): Promise<CloudflareSolveResult> => {
    try {
      const res = await CloudflareSolver.solveChallenge({
        url,
        interactive,
        timeoutMs: options.timeoutMs ?? (interactive ? 45000 : 14000),
        userAgent: options.userAgent,
      });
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
  return promise;
}
