export interface MalAuthStatus {
  configured: boolean;
  connected: boolean;
  username: string | null;
}

export async function getMalAuthStatus(): Promise<MalAuthStatus> {
  try {
    const res = await fetch('/api/mal/auth/status', {
      credentials: 'include',
    });
    if (!res.ok) {
      return { configured: false, connected: false, username: null };
    }
    const data = (await res.json()) as Partial<MalAuthStatus>;
    return {
      configured: Boolean(data.configured),
      connected: Boolean(data.connected),
      username: typeof data.username === 'string' ? data.username : null,
    };
  } catch {
    return { configured: false, connected: false, username: null };
  }
}

/**
 * Starts MAL OAuth 2.0 PKCE login in a popup opened directly to the provider URL.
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
    return { ok: false, error: 'El navegador bloqueó la ventana emergente. Permite popups e intenta de nuevo.' };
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
    const res = await fetch('/api/mal/auth/logout', {
      method: 'POST',
      credentials: 'include',
    });
    return res.ok;
  } catch {
    return false;
  }
}
