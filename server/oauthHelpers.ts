import crypto from 'node:crypto';

const STATE_TTL_MS = 10 * 60 * 1000;
const MAX_PENDING_STATES = 1000;
const SESSION_TTL_MS = 30 * 24 * 60 * 60 * 1000;
const MAX_SESSIONS = 2000;

interface PendingStateEntry {
  nonceHash: string;
  codeVerifier: string;
  expiresAt: number;
}

export interface MalSessionEntry {
  accessToken: string;
  refreshToken?: string;
  username?: string;
  expiresAt: number;
}

const globalStore = globalThis as typeof globalThis & {
  __malPendingStates?: Map<string, PendingStateEntry>;
  __malSessions?: Map<string, MalSessionEntry>;
};

const pendingStates = (globalStore.__malPendingStates ??= new Map());
const sessions = (globalStore.__malSessions ??= new Map());

export const MAL_STATE_COOKIE_NAME = 'mal_oauth_state_nonce';
export const MAL_SESSION_COOKIE_NAME = 'mal_oauth_session';

export function getAppUrl(): string {
  const raw = process.env['APP_URL'] || 'http://localhost:3000';
  return raw.replace(/\/+$/, '');
}

export function getExpectedOrigin(): string {
  return new URL(getAppUrl()).origin;
}

export function isAllowedRequestOrigin(originHeader: string | undefined): boolean {
  if (!originHeader) return false;
  try {
    return originHeader === getExpectedOrigin();
  } catch {
    return false;
  }
}

export function getRedirectUri(callbackPath = '/auth/callback'): string {
  return `${getAppUrl()}${callbackPath}`;
}

function sha256Hex(value: string): string {
  return crypto.createHash('sha256').update(value, 'utf8').digest('hex');
}

export function createMalOAuthState(): {
  state: string;
  nonce: string;
  codeVerifier: string;
} {
  const now = Date.now();
  for (const [key, entry] of pendingStates.entries()) {
    if (entry.expiresAt <= now) pendingStates.delete(key);
  }
  while (pendingStates.size >= MAX_PENDING_STATES) {
    const oldestKey = pendingStates.keys().next().value;
    if (!oldestKey) break;
    pendingStates.delete(oldestKey);
  }
  const state = crypto.randomBytes(32).toString('hex');
  const nonce = crypto.randomBytes(32).toString('hex');
  // MAL OAuth 2.0 PKCE uses plain challenge (43–128 chars URL-safe)
  const codeVerifier = crypto.randomBytes(48).toString('base64url').slice(0, 96);
  pendingStates.set(state, {
    nonceHash: sha256Hex(nonce),
    codeVerifier,
    expiresAt: now + STATE_TTL_MS,
  });
  return { state, nonce, codeVerifier };
}

export function consumeMalOAuthState(
  incomingState: string | undefined,
  cookieNonce: string | undefined,
): { valid: boolean; codeVerifier?: string } {
  if (!incomingState || !cookieNonce) return { valid: false };
  const entry = pendingStates.get(incomingState);
  if (!entry) return { valid: false };
  pendingStates.delete(incomingState); // Single-use
  if (entry.expiresAt <= Date.now()) return { valid: false };

  const expectedBuf = Buffer.from(entry.nonceHash, 'utf8');
  const actualBuf = Buffer.from(sha256Hex(cookieNonce), 'utf8');
  const match =
    expectedBuf.length === actualBuf.length &&
    crypto.timingSafeEqual(expectedBuf, actualBuf);
  if (!match) return { valid: false };
  return { valid: true, codeVerifier: entry.codeVerifier };
}

export function saveMalSession(sessionId: string, data: Omit<MalSessionEntry, 'expiresAt'>): void {
  const now = Date.now();
  for (const [key, entry] of sessions.entries()) {
    if (entry.expiresAt <= now) sessions.delete(key);
  }
  while (sessions.size >= MAX_SESSIONS) {
    const oldestKey = sessions.keys().next().value;
    if (!oldestKey) break;
    sessions.delete(oldestKey);
  }
  sessions.set(sessionId, { ...data, expiresAt: now + SESSION_TTL_MS });
}

export function getMalSession(sessionId: string | undefined): MalSessionEntry | null {
  if (!sessionId) return null;
  const entry = sessions.get(sessionId);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    sessions.delete(sessionId);
    return null;
  }
  return entry;
}

export function deleteMalSession(sessionId: string | undefined): void {
  if (sessionId) sessions.delete(sessionId);
}

export function renderOAuthCallbackHtml(success: boolean, errorMessage?: string): string {
  const payload = success
    ? { type: 'OAUTH_AUTH_SUCCESS', provider: 'mal' }
    : { type: 'OAUTH_AUTH_ERROR', provider: 'mal', error: errorMessage || 'Authentication failed' };
  const safeJson = JSON.stringify(payload).replace(/</g, '\\u003c');
  const statusText = success
    ? 'Autenticación con MyAnimeList completada. Esta ventana se cerrará automáticamente.'
    : 'No se pudo completar la autenticación con MyAnimeList. Puedes cerrar esta ventana.';

  return `<!doctype html>
<html>
  <head><meta charset="utf-8" /><title>MyAnimeList OAuth</title></head>
  <body style="background:#0B0F1A;color:#E2E8F0;font-family:system-ui,sans-serif;display:flex;align-items:center;justify-content:center;height:100vh;margin:0;text-align:center;padding:24px;">
    <script>
      (function () {
        var msg = ${safeJson};
        if (window.opener) {
          window.opener.postMessage(msg, window.location.origin);
          window.close();
        } else {
          window.location.href = '/';
        }
      })();
    </script>
    <p>${statusText}</p>
  </body>
</html>`;
}
