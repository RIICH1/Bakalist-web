import React, { useEffect, useRef, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CheckCircle2,
  Clapperboard,
  Copy,
  ExternalLink,
  HardDrive,
  KeyRound,
  LogOut,
  Save,
  Settings,
  Tv,
} from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { ANN_LOGIN_HONEST_NOTE, getAnnMyAnimeUrl } from '../services/ann-auth';

const REGION_OPTIONS = [
  { code: 'AR', label: 'Argentina (AR)' },
  { code: 'MX', label: 'México (MX)' },
  { code: 'CL', label: 'Chile (CL)' },
  { code: 'ES', label: 'España (ES)' },
  { code: 'US', label: 'Estados Unidos (US)' },
];

export function SettingsTab({ onBack }: { onBack?: () => void }) {
  const { settings, update, save, saveImmediate, loading, pending, savedNotice, error } =
    useSettings();
  const annProfileUrl = getAnnMyAnimeUrl(settings.annUsername || '');
  const [connectingAnilist, setConnectingAnilist] = useState(false);
  const [anilistNotice, setAnilistNotice] = useState<string | null>(null);
  const [anilistError, setAnilistError] = useState<string | null>(null);
  const [showManualToken, setShowManualToken] = useState(false);
  const [manualToken, setManualToken] = useState('');
  const [copiedUri, setCopiedUri] = useState(false);

  const popupRef = useRef<Window | null>(null);
  const pollRef = useRef<number | null>(null);

  const callbackUri =
    typeof window !== 'undefined' ? `${window.location.origin}/auth-callback.html` : '';

  useEffect(() => {
    const handleMessage = (event: MessageEvent) => {
      if (typeof window === 'undefined') return;
      if (event.origin !== window.location.origin) return;
      if (popupRef.current && event.source !== popupRef.current) return;

      const data = event.data as { type?: string; token?: string; error?: string } | null;
      if (!data?.type) return;

      if (data.type === 'ANILIST_AUTH_SUCCESS' && typeof data.token === 'string' && data.token.trim()) {
        if (pollRef.current !== null) {
          window.clearInterval(pollRef.current);
          pollRef.current = null;
        }
        popupRef.current = null;
        setConnectingAnilist(false);
        setAnilistError(null);
        setAnilistNotice('Cuenta de AniList conectada y guardada localmente.');
        saveImmediate(
          { anilistToken: data.token.trim() },
          'Conectado con AniList (token guardado solo en este dispositivo).',
        );
      } else if (data.type === 'ANILIST_AUTH_ERROR') {
        if (pollRef.current !== null) {
          window.clearInterval(pollRef.current);
          pollRef.current = null;
        }
        popupRef.current = null;
        setConnectingAnilist(false);
        setAnilistError(data.error || 'No se pudo completar la autorización en AniList.');
      }
    };

    window.addEventListener('message', handleMessage);
    return () => {
      window.removeEventListener('message', handleMessage);
      if (pollRef.current !== null) {
        window.clearInterval(pollRef.current);
        pollRef.current = null;
      }
    };
  }, [saveImmediate]);

  function handleAnilistLogin() {
    const clientId = settings.anilistClientId?.trim();
    if (!clientId) {
      setAnilistError('Primero ingresa tu AniList Client ID.');
      return;
    }

    setAnilistError(null);
    setAnilistNotice(null);
    const authUrl = `https://anilist.co/api/v2/oauth/authorize?client_id=${encodeURIComponent(
      clientId,
    )}&response_type=token`;

    const popup = window.open(authUrl, 'anilist_oauth', 'width=600,height=720');
    if (!popup) {
      setAnilistError(
        'El navegador bloqueó la ventana emergente. Permite popups o usa la opción de pegar token manualmente.',
      );
      setShowManualToken(true);
      return;
    }

    popupRef.current = popup;
    setConnectingAnilist(true);

    if (pollRef.current !== null) {
      window.clearInterval(pollRef.current);
    }
    pollRef.current = window.setInterval(() => {
      if (popup.closed) {
        if (pollRef.current !== null) {
          window.clearInterval(pollRef.current);
          pollRef.current = null;
        }
        popupRef.current = null;
        setConnectingAnilist(false);
      }
    }, 500);
  }

  function handleSaveManualToken() {
    const clean = manualToken.trim();
    if (!clean) {
      setAnilistError('Pega un access token válido de AniList.');
      return;
    }
    setManualToken('');
    setShowManualToken(false);
    setAnilistError(null);
    setAnilistNotice('Token de AniList guardado localmente.');
    saveImmediate(
      { anilistToken: clean },
      'Conectado con AniList (token guardado solo en este dispositivo).',
    );
  }

  function handleDisconnectAnilist() {
    setAnilistNotice(null);
    setAnilistError(null);
    saveImmediate({ anilistToken: undefined }, 'Sesión de AniList desconectada.');
  }

  async function handleCopyCallbackUri() {
    if (!callbackUri) return;
    try {
      await navigator.clipboard.writeText(callbackUri);
      setCopiedUri(true);
      window.setTimeout(() => setCopiedUri(false), 2000);
    } catch {
      setAnilistError('No se pudo copiar la URL automáticamente.');
    }
  }

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <div className="sticky top-0 z-20 flex items-center gap-3 border-b border-white/[0.06] bg-[#0B0F1A]/95 px-4 py-3 backdrop-blur">
        {onBack && (
          <button
            type="button"
            onClick={onBack}
            className="inline-flex items-center gap-1 rounded-xl bg-[#1A2233] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#253047]"
          >
            <ArrowLeft className="h-4 w-4" />
            Volver
          </button>
        )}
        <div className="flex min-w-0 items-center gap-2">
          <Settings className="h-4 w-4 shrink-0 text-[#A78BFA]" />
          <div className="min-w-0">
            <h1 className="truncate text-sm font-bold text-white sm:text-base">Settings</h1>
            <p className="truncate text-[11px] text-[#8A93A6]">
              Credenciales personales por dispositivo (no incluidas en el build)
            </p>
          </div>
        </div>
      </div>

      <div className="space-y-4 px-4 pt-4">
        <section className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="mb-3 flex items-center gap-2">
            <Tv className="h-4 w-4 text-[#6EA8FF]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
              AniList (Lista personal · OAuth)
            </h2>
          </div>

          <div className="mb-3">
            <label
              htmlFor="bakalist-anilist-client-id"
              className="mb-1.5 block text-xs font-semibold text-[#CBD5E1]"
            >
              AniList Client ID
            </label>
            <input
              id="bakalist-anilist-client-id"
              type="text"
              autoComplete="off"
              value={settings.anilistClientId || ''}
              onChange={(e) => update({ anilistClientId: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 font-mono text-xs text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
              placeholder="Client ID de anilist.co/settings/developer"
            />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <a
                href="https://anilist.co/settings/developer"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6EA8FF] hover:underline"
              >
                <KeyRound className="h-3 w-3" />
                Crear app en AniList Developer
                <ExternalLink className="h-3 w-3" />
              </a>
            </div>
          </div>

          {callbackUri && (
            <div className="mb-3 rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-2.5">
              <p className="mb-1 text-[10px] font-semibold uppercase tracking-wide text-[#8A93A6]">
                Redirect URI para registrar en AniList
              </p>
              <div className="flex items-center gap-2">
                <code className="min-w-0 flex-1 truncate text-[11px] text-[#CBD5E1]">
                  {callbackUri}
                </code>
                <button
                  type="button"
                  onClick={() => void handleCopyCallbackUri()}
                  className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#1A2233] px-2 py-1 text-[10px] font-semibold text-[#6EA8FF] hover:text-white"
                >
                  <Copy className="h-3 w-3" />
                  {copiedUri ? 'Copiada' : 'Copiar'}
                </button>
              </div>
            </div>
          )}

          {settings.anilistToken ? (
            <div className="flex items-center justify-between gap-3 rounded-xl border border-[#00D68F]/30 bg-[#00D68F]/10 p-3">
              <div className="min-w-0">
                <p className="inline-flex items-center gap-1.5 text-xs font-bold text-[#34D399]">
                  <CheckCircle2 className="h-4 w-4 shrink-0" />
                  Conectado con AniList
                </p>
                <p className="mt-0.5 text-[11px] text-[#A3AFC4]">
                  Token guardado solo en localStorage (nunca se sube a la nube).
                </p>
              </div>
              <button
                type="button"
                onClick={handleDisconnectAnilist}
                className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#EF4444]/15 px-3 py-1.5 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25"
              >
                <LogOut className="h-3.5 w-3.5" />
                Desconectar
              </button>
            </div>
          ) : (
            <div className="space-y-2">
              <button
                type="button"
                onClick={handleAnilistLogin}
                disabled={!settings.anilistClientId?.trim() || connectingAnilist}
                className="w-full rounded-xl bg-[#2D5BFF] py-2.5 text-xs font-bold text-white transition hover:bg-[#254CE0] disabled:opacity-50"
              >
                {connectingAnilist ? 'Esperando autorización...' : 'Conectar con AniList'}
              </button>

              <button
                type="button"
                onClick={() => setShowManualToken((v) => !v)}
                className="w-full rounded-lg py-1.5 text-[11px] font-medium text-[#8A93A6] hover:text-white"
              >
                {showManualToken ? 'Ocultar pegado manual' : '¿Estás en APK Android? Pegar token manualmente'}
              </button>

              {showManualToken && (
                <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-3">
                  <textarea
                    value={manualToken}
                    onChange={(e) => setManualToken(e.target.value)}
                    placeholder="Pega aquí el access_token devuelto por AniList..."
                    className="h-20 w-full resize-none rounded-lg border border-white/10 bg-[#1A2233] p-2 font-mono text-[11px] text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
                  />
                  <button
                    type="button"
                    onClick={handleSaveManualToken}
                    className="w-full rounded-lg bg-[#8B5CF6] py-2 text-xs font-bold text-white hover:bg-[#7C3AED]"
                  >
                    Guardar token local
                  </button>
                </div>
              )}
            </div>
          )}

          {anilistError && (
            <p className="mt-2.5 rounded-lg border border-[#EF4444]/30 bg-[#EF4444]/10 px-3 py-2 text-[11px] text-[#FCA5A5]">
              {anilistError}
            </p>
          )}
          {anilistNotice && (
            <p className="mt-2.5 rounded-lg border border-[#00D68F]/30 bg-[#00D68F]/10 px-3 py-2 text-[11px] text-[#34D399]">
              {anilistNotice}
            </p>
          )}
          <p className="mt-2 text-[11px] leading-relaxed text-[#8A93A6]">
            El calendario global funciona sin login. Conectar AniList solo se usa para tu lista personal y progreso en Added.
          </p>
        </section>

        <section className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="mb-3 flex items-center gap-2">
            <Clapperboard className="h-4 w-4 text-[#A78BFA]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
              Modo Anime (TMDB y ANN)
            </h2>
          </div>

          <div className="mb-4">
            <label
              htmlFor="bakalist-tmdb-key"
              className="mb-1.5 block text-xs font-semibold text-[#CBD5E1]"
            >
              TMDB API Key (para panel STREAMS)
            </label>
            <input
              id="bakalist-tmdb-key"
              type="password"
              autoComplete="off"
              value={settings.tmdbKey || ''}
              onChange={(e) => update({ tmdbKey: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 font-mono text-xs text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
              placeholder="Pegar API Key (v3 auth) de themoviedb.org"
            />
            <div className="mt-1.5 flex flex-wrap items-center justify-between gap-2">
              <a
                href="https://www.themoviedb.org/settings/api"
                target="_blank"
                rel="noopener noreferrer"
                className="inline-flex items-center gap-1 text-[11px] font-medium text-[#6EA8FF] hover:underline"
              >
                <KeyRound className="h-3 w-3" />
                Obtener clave gratis en TMDB
                <ExternalLink className="h-3 w-3" />
              </a>
              {settings.tmdbKey?.trim() && (
                <span className="inline-flex items-center gap-1 text-[11px] font-semibold text-[#00D68F]">
                  <CheckCircle2 className="h-3 w-3" />
                  {pending ? 'Pendiente de guardar' : 'Clave guardada'}
                </span>
              )}
            </div>
          </div>

          <div className="mb-4">
            <label
              htmlFor="bakalist-region"
              className="mb-1.5 block text-xs font-semibold text-[#CBD5E1]"
            >
              Región de streaming
            </label>
            <select
              id="bakalist-region"
              value={settings.region || 'AR'}
              onChange={(e) => update({ region: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 text-xs text-white focus:border-[#8B5CF6] focus:outline-none"
            >
              {REGION_OPTIONS.map((opt) => (
                <option key={opt.code} value={opt.code}>
                  {opt.label}
                </option>
              ))}
            </select>
          </div>

          <div className="space-y-2 border-t border-white/[0.06] pt-4">
            <label
              htmlFor="bakalist-ann-user"
              className="block text-xs font-semibold text-[#CBD5E1]"
            >
              Cuenta Anime News Network (opcional)
            </label>
            <input
              id="bakalist-ann-user"
              type="text"
              autoComplete="off"
              value={settings.annUsername || ''}
              onChange={(e) => update({ annUsername: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 text-xs text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
              placeholder="Usuario ANN"
            />
            <input
              id="bakalist-ann-pass"
              type="password"
              autoComplete="off"
              value={settings.annPassword || ''}
              onChange={(e) => update({ annPassword: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 text-xs text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
              placeholder="Contraseña ANN (solo local en este dispositivo)"
            />
            <p className="text-[11px] leading-relaxed text-[#8A93A6]">{ANN_LOGIN_HONEST_NOTE}</p>
            {annProfileUrl && (
              <a
                href={annProfileUrl}
                target="_blank"
                rel="noopener noreferrer"
                className="mt-1 inline-flex items-center gap-1.5 rounded-lg bg-[#8B5CF6]/20 px-3 py-2 text-xs font-semibold text-[#C4B5FD] hover:bg-[#8B5CF6]/30"
              >
                Abrir mi perfil MyAnime en ANN
                <ExternalLink className="h-3.5 w-3.5" />
              </a>
            )}
          </div>
        </section>

        <section className="rounded-2xl border border-white/[0.06] bg-[#1A2233]/70 p-4">
          <div className="mb-1.5 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#6EA8FF]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
              Modo Manga
            </h2>
          </div>
          <p className="text-xs text-[#8A93A6]">
            El modo Manga utiliza las fuentes nativas y scrapers instalados en tu dispositivo. No requiere claves externas.
          </p>
        </section>

        {error && (
          <div className="rounded-xl border border-[#EF4444]/30 bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]">
            {error}
          </div>
        )}

        {savedNotice && (
          <div className="flex items-center gap-2 rounded-xl border border-[#00D68F]/30 bg-[#00D68F]/10 px-4 py-3 text-xs font-semibold text-[#34D399]">
            <CheckCircle2 className="h-4 w-4 shrink-0" />
            <span>{savedNotice}</span>
          </div>
        )}

        <button
          type="button"
          onClick={() => void save()}
          disabled={loading}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#2D5BFF] py-3 text-sm font-bold text-white transition hover:bg-[#254CE0] disabled:opacity-50"
        >
          <Save className="h-4 w-4" />
          {loading ? 'Guardando...' : 'Guardar settings'}
        </button>

        <div className="flex items-center justify-center gap-1.5 text-center text-[11px] text-[#8A93A6]">
          <HardDrive className="h-3.5 w-3.5 shrink-0" />
          <span>
            Guardado localmente. La contraseña ANN y el token de AniList nunca se sincronizan con la nube.
          </span>
        </div>
      </div>
    </div>
  );
}
