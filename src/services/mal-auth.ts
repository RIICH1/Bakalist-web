import { App } from '@capacitor/app';
import { isNativeRuntime, requestJson } from '../nativeHttp';
import { readStoredUserSettings } from './user-settings-storage';

export const MAL_REDIRECT_URI_NATIVE = 'bakalist://callback';
export const MAL_TOKEN_STORAGE_KEY = 'bakalist-mal-token';
const MAL_VERIFIER_STORAGE_KEY = 'bakalist-mal-verifier';
const MAL_STATE_STORAGE_KEY = 'bakalist-mal-state';
const MAL_READONLY_STORAGE_KEY = 'bakalist-mal-readonly';

export function isMalReadOnlyFlagged(): boolean {
  try {
    if (typeof localStorage === 'undefined') return false;
    return localStorage.getItem(MAL_READONLY_STORAGE_KEY) === '1';
  } catch {
    return false;
  }
}

export function setMalReadOnlyFlag(readOnly: boolean): void {
  try {
    if (typeof localStorage === 'undefined') return;
    if (readOnly) {
      localStorage.setItem(MAL_READONLY_STORAGE_KEY, '1');
    } else {
      localStorage.removeItem(MAL_READONLY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage errors
  }
}

export interface StoredMalToken {
  access_token: string;
  refresh_token?: string;
  token_type?: string;
  expires_in?: number;
  obtained_at: number;
  username?: string | null;
}

export interface MalAuthStatus {
  configured: boolean;
  connected: boolean;
  username: string | null;
  mode: 'native' | 'web';
}

export interface MalAuthEvent {
  ok: boolean;
  username?: string | null;
  error?: string;
}

type MalAuthListener = (event: MalAuthEvent) => void;
const listeners = new Set<MalAuthListener>();
let deepLinkInitialized = false;

export function subscribeMalAuthChange(listener: MalAuthListener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function notifyMalAuth(event: MalAuthEvent): void {
  listeners.forEach((fn) => {
    try {
      fn(event);
    } catch {
      // Ignore subscriber errors
    }
  });
}

function generatePkceVerifier(length = 64): string {
  const chars = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789-._~';
  const bytes = new Uint8Array(length);
  if (typeof crypto !== 'undefined' && crypto.getRandomValues) {
    crypto.getRandomValues(bytes);
  } else {
    for (let i = 0; i < length; i++) bytes[i] = Math.floor(Math.random() * 256);
  }
  let out = '';
  for (let i = 0; i < length; i++) {
    out += chars[bytes[i] % chars.length];
  }
  return out;
}

export function getStoredMalToken(): StoredMalToken | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(MAL_TOKEN_STORAGE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredMalToken>;
    if (!parsed || typeof parsed.access_token !== 'string' || !parsed.access_token.trim()) {
      return null;
    }
    return {
      access_token: parsed.access_token,
      refresh_token: typeof parsed.refresh_token === 'string' ? parsed.refresh_token : undefined,
      token_type: typeof parsed.token_type === 'string' ? parsed.token_type : 'Bearer',
      expires_in: typeof parsed.expires_in === 'number' ? parsed.expires_in : undefined,
      obtained_at: typeof parsed.obtained_at === 'number' ? parsed.obtained_at : Date.now(),
      username: typeof parsed.username === 'string' ? parsed.username : null,
    };
  } catch {
    return null;
  }
}

export function getEffectiveMalClientId(): string {
  const stored = readStoredUserSettings().malClientId?.trim();
  if (stored) return stored;
  const envId = (import.meta.env?.VITE_MAL_CLIENT_ID as string | undefined)?.trim();
  return envId || '';
}

/**
 * Exchanges a MAL OAuth authorization code using PKCE (no client_secret).
 * Saves the resulting token exclusively in localStorage on this device.
 */
export async function exchangeMalCode(
  code: string,
  clientId: string,
  verifier: string,
  redirectUri: string = MAL_REDIRECT_URI_NATIVE,
): Promise<StoredMalToken> {
  const cleanCode = code.trim();
  const cleanClientId = clientId.trim();
  const cleanVerifier = verifier.trim();
  if (!cleanCode || !cleanClientId || !cleanVerifier) {
    throw new Error('Faltan parámetros PKCE para completar el login con MyAnimeList.');
  }

  const form = new URLSearchParams({
    client_id: cleanClientId,
    code: cleanCode,
    code_verifier: cleanVerifier,
    grant_type: 'authorization_code',
    redirect_uri: redirectUri,
  });

  const tokenData = await requestJson<{
    access_token?: string;
    refresh_token?: string;
    token_type?: string;
    expires_in?: number;
    error?: string;
    message?: string;
  }>('https://myanimelist.net/v1/oauth2/token', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/x-www-form-urlencoded',
      Accept: 'application/json',
    },
    body: form.toString(),
    timeoutMs: 15000,
  });

  if (!tokenData?.access_token) {
    throw new Error(tokenData?.message || tokenData?.error || 'MyAnimeList no devolvió un access_token.');
  }

  let username: string | null = null;
  try {
    const me = await requestJson<{ name?: string }>('https://api.myanimelist.net/v2/users/@me', {
      method: 'GET',
      headers: {
        Authorization: `Bearer ${tokenData.access_token}`,
        Accept: 'application/json',
      },
      timeoutMs: 10000,
    });
    if (typeof me?.name === 'string' && me.name.trim()) {
      username = me.name.trim();
    }
  } catch {
    // Optional profile lookup
  }

  const stored: StoredMalToken = {
    access_token: tokenData.access_token,
    refresh_token: tokenData.refresh_token,
    token_type: tokenData.token_type || 'Bearer',
    expires_in: tokenData.expires_in,
    obtained_at: Date.now(),
    username,
  };

  localStorage.setItem(MAL_TOKEN_STORAGE_KEY, JSON.stringify(stored));
  setMalReadOnlyFlag(false);
  return stored;
}

/**
 * Starts native Android MAL OAuth 2.0 PKCE flow using the bakalist://callback deep link.
 */
export function startNativeMalOAuth(clientId?: string): { ok: boolean; error?: string } {
  const effectiveId = (clientId ?? getEffectiveMalClientId()).trim();
  if (!effectiveId) {
    return {
      ok: false,
      error: 'Ingresa tu MAL Client ID antes de conectar.',
    };
  }

  const verifier = generatePkceVerifier(64);
  const state = generatePkceVerifier(32);

  try {
    localStorage.setItem(MAL_VERIFIER_STORAGE_KEY, verifier);
    localStorage.setItem(MAL_STATE_STORAGE_KEY, state);
  } catch {
    return { ok: false, error: 'No se pudo guardar el verificador PKCE en localStorage.' };
  }

  const params = new URLSearchParams({
    response_type: 'code',
    client_id: effectiveId,
    state,
    redirect_uri: MAL_REDIRECT_URI_NATIVE,
    code_challenge: verifier,
    code_challenge_method: 'plain',
  });
  const authUrl = `https://myanimelist.net/v1/oauth2/authorize?${params.toString()}`;

  try {
    const opened = window.open(authUrl, '_system');
    if (!opened) {
      window.location.href = authUrl;
    }
  } catch {
    window.location.href = authUrl;
  }

  return { ok: true };
}

/**
 * Registers Capacitor deep link listener for bakalist://callback (idempotent, Android/iOS only).
 */
export function initMalDeepLinkListener(): void {
  if (deepLinkInitialized || !isNativeRuntime()) return;
  deepLinkInitialized = true;

  void App.addListener('appUrlOpen', ({ url }) => {
    if (!url || !url.toLowerCase().startsWith('bakalist://callback')) return;

    let parsed: URL;
    try {
      parsed = new URL(url);
    } catch {
      notifyMalAuth({ ok: false, error: 'URL de callback inválida.' });
      return;
    }

    const errorParam = parsed.searchParams.get('error');
    if (errorParam) {
      localStorage.removeItem(MAL_VERIFIER_STORAGE_KEY);
      localStorage.removeItem(MAL_STATE_STORAGE_KEY);
      notifyMalAuth({ ok: false, error: `MyAnimeList canceló o rechazó el acceso (${errorParam}).` });
      return;
    }

    const code = parsed.searchParams.get('code');
    const returnedState = parsed.searchParams.get('state');
    const expectedState = localStorage.getItem(MAL_STATE_STORAGE_KEY) || '';
    const verifier = localStorage.getItem(MAL_VERIFIER_STORAGE_KEY) || '';

    localStorage.removeItem(MAL_VERIFIER_STORAGE_KEY);
    localStorage.removeItem(MAL_STATE_STORAGE_KEY);

    if (!code) {
      notifyMalAuth({ ok: false, error: 'MyAnimeList no devolvió un código de autorización.' });
      return;
    }

    if (expectedState && returnedState && returnedState !== expectedState) {
      notifyMalAuth({ ok: false, error: 'Estado OAuth inválido. Intenta conectar de nuevo.' });
      return;
    }

    const clientId = getEffectiveMalClientId();
    if (!clientId || !verifier) {
      notifyMalAuth({ ok: false, error: 'Falta Client ID o verificador PKCE. Intenta conectar de nuevo.' });
      return;
    }

    void exchangeMalCode(code, clientId, verifier, MAL_REDIRECT_URI_NATIVE)
      .then((token) => {
        notifyMalAuth({ ok: true, username: token.username ?? null });
      })
      .catch((err) => {
        notifyMalAuth({
          ok: false,
          error: err instanceof Error ? err.message : 'Error al intercambiar el código de MAL.',
        });
      });
  }).catch(() => {
    deepLinkInitialized = false;
  });
}

export async function getMalAuthStatus(): Promise<MalAuthStatus> {
  const localToken = getStoredMalToken();
  if (localToken) {
    return {
      configured: true,
      connected: true,
      username: localToken.username ?? null,
      mode: 'native',
    };
  }

  if (isNativeRuntime()) {
    return {
      configured: Boolean(getEffectiveMalClientId()),
      connected: false,
      username: null,
      mode: 'native',
    };
  }

  try {
    const res = await fetch('/api/mal/auth/status', {
      credentials: 'include',
    });
    if (!res.ok) {
      return { configured: false, connected: false, username: null, mode: 'web' };
    }
    const data = (await res.json()) as Partial<MalAuthStatus>;
    return {
      configured: Boolean(data.configured),
      connected: Boolean(data.connected),
      username: typeof data.username === 'string' ? data.username : null,
      mode: 'web',
    };
  } catch {
    return { configured: false, connected: false, username: null, mode: 'web' };
  }
}

/**
 * Starts MAL OAuth 2.0 PKCE login in a popup opened directly to the provider URL (web mode).
 * Must be invoked directly from a user click handler.
 */
export async function startMalOAuthPopup(): Promise<{ ok: boolean; error?: string }> {
  const urlRes = await fetch('/api/mal/auth/url', { credentials: 'include' });
  const payload = (await urlRes.json().catch(() => ({}))) as { url?: string; error?: string };
  if (!urlRes.ok || !payload.url) {
    return { ok: false, error: payload.error || 'No se pudo iniciar OAuth de MyAnimeList.' };
  }

  const popup = window.open(payload.url, 'mal_oauth_popup', 'width=600,height=700');
  if (!popup) {
    return {
      ok: false,
      error: 'El navegador bloqueó la ventana emergente. Permite popups e intenta de nuevo.',
    };
  }

  return new Promise((resolve) => {
    let settled = false;
    let closedTimer: number | null = null;

    const cleanup = () => {
      window.removeEventListener('message', onMessage);
      if (closedTimer !== null) {
        window.clearInterval(closedTimer);
        closedTimer = null;
      }
    };

    const finish = (result: { ok: boolean; error?: string }) => {
      if (settled) return;
      settled = true;
      cleanup();
      if (result.ok) {
        notifyMalAuth({ ok: true });
      }
      resolve(result);
    };

    const onMessage = (event: MessageEvent) => {
      if (event.origin !== window.location.origin) return;
      if (event.source !== popup) return;
      const msg = event.data as { type?: string; provider?: string; error?: string } | null;
      if (!msg || msg.provider !== 'mal') return;
      if (msg.type === 'OAUTH_AUTH_SUCCESS') {
        try {
          popup.close();
        } catch {
          // Ignore close errors
        }
        finish({ ok: true });
      } else if (msg.type === 'OAUTH_AUTH_ERROR') {
        finish({ ok: false, error: msg.error || 'Error de autenticación con MyAnimeList.' });
      }
    };

    window.addEventListener('message', onMessage);
    closedTimer = window.setInterval(() => {
      if (popup.closed) {
        finish({ ok: false, error: 'Ventana cerrada antes de completar el acceso.' });
      }
    }, 500);
  });
}

export async function logoutMal(): Promise<boolean> {
  try {
    localStorage.removeItem(MAL_TOKEN_STORAGE_KEY);
    localStorage.removeItem(MAL_VERIFIER_STORAGE_KEY);
    localStorage.removeItem(MAL_STATE_STORAGE_KEY);
    setMalReadOnlyFlag(false);
  } catch {
    // Ignore storage errors
  }

  if (isNativeRuntime()) {
    notifyMalAuth({ ok: true, username: null });
    return true;
  }

  try {
    const res = await fetch('/api/mal/auth/logout', {
      method: 'POST',
      credentials: 'include',
    });
    notifyMalAuth({ ok: true, username: null });
    return res.ok;
  } catch {
    return false;
  }
}
