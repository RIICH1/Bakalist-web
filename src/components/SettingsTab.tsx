import { useEffect, useState } from 'react';
import {
  ArrowLeft,
  BookOpen,
  CalendarDays,
  CheckCircle2,
  Clapperboard,
  Download,
  ExternalLink,
  HardDrive,
  KeyRound,
  LogOut,
  Pause,
  PlugZap,
  Save,
  Settings,
  Trash2,
  Tv,
} from 'lucide-react';
import { isNativeRuntime } from '../nativeHttp';
import { useBackButtonLayer } from '../hooks/useBackButton';
import { useSettings } from '../hooks/useSettings';
import { getViewerProfile } from '../services/anilist-token';
import { ANN_LOGIN_HONEST_NOTE, getAnnMyAnimeUrl } from '../services/ann-auth';
import {
  getMalAuthStatus,
  isMalReadOnlyFlagged,
  logoutMal,
  MAL_REDIRECT_URI_NATIVE,
  startMalOAuthPopup,
  startNativeMalOAuth,
  subscribeMalAuthChange,
  type MalAuthStatus,
} from '../services/mal-auth';
import { seasonIndexStore, type SeasonIndexState } from '../services/season-index';
import { PWAInstallButton } from './PWAInstallButton';

const REGION_OPTIONS = [
  { code: 'AR', label: 'Argentina (AR)' },
  { code: 'MX', label: 'México (MX)' },
  { code: 'CL', label: 'Chile (CL)' },
  { code: 'ES', label: 'España (ES)' },
  { code: 'US', label: 'Estados Unidos (US)' },
];

export function SettingsTab({
  onBack,
  active = true,
}: {
  onBack?: () => void;
  active?: boolean;
}) {
  useBackButtonLayer('settings', active && Boolean(onBack), () => onBack?.(), 'global');
  const { settings, update, save, saveImmediate, loading, pending, savedNotice, error } =
    useSettings();
  const annProfileUrl = getAnnMyAnimeUrl(settings.annUsername || '');
  const [testingAnilist, setTestingAnilist] = useState(false);
  const [anilistStatus, setAnilistStatus] = useState<{ ok: boolean; msg: string } | null>(null);
  const nativeMode = isNativeRuntime();
  const [malAuth, setMalAuth] = useState<MalAuthStatus>({
    configured: false,
    connected: false,
    username: null,
    mode: nativeMode ? 'native' : 'web',
  });
  const [connectingMal, setConnectingMal] = useState(false);
  const [malNotice, setMalNotice] = useState<{ ok: boolean; msg: string } | null>(null);
  const [malReadOnly, setMalReadOnly] = useState<boolean>(() => isMalReadOnlyFlagged());
  const [indexState, setIndexState] = useState<SeasonIndexState>(() =>
    seasonIndexStore.getState(),
  );

  useEffect(() => {
    void seasonIndexStore.refreshCounts();
    void getMalAuthStatus().then(setMalAuth);
    const unsubIndex = seasonIndexStore.subscribe(() => {
      setIndexState(seasonIndexStore.getState());
    });
    const unsubMal = subscribeMalAuthChange((evt) => {
      void getMalAuthStatus().then(setMalAuth);
      setMalReadOnly(isMalReadOnlyFlagged());
      setConnectingMal(false);
      if (evt.ok && evt.username !== undefined) {
        setMalNotice({
          ok: true,
          msg: evt.username
            ? `Conectado con MyAnimeList como ${evt.username}.`
            : 'Sesión de MyAnimeList actualizada.',
        });
      } else if (!evt.ok && evt.error) {
        setMalNotice({ ok: false, msg: evt.error });
      }
    });
    return () => {
      unsubIndex();
      unsubMal();
    };
  }, []);

  async function handleConnectMal() {
    setConnectingMal(true);
    setMalNotice(null);

    if (nativeMode) {
      const cleanId = settings.malClientId?.trim() || '';
      if (cleanId) {
        saveImmediate({ malClientId: cleanId });
      }
      const res = startNativeMalOAuth(cleanId);
      if (!res.ok) {
        setConnectingMal(false);
        setMalNotice({ ok: false, msg: res.error || 'No se pudo abrir MyAnimeList.' });
      } else {
        setMalNotice({
          ok: true,
          msg: 'Autoriza en el navegador. Volverás automáticamente a Bakalist.',
        });
      }
      return;
    }

    try {
      const result = await startMalOAuthPopup();
      if (result.ok) {
        const status = await getMalAuthStatus();
        setMalAuth(status);
        setMalNotice({
          ok: true,
          msg: status.username
            ? `Conectado con MyAnimeList como ${status.username}.`
            : 'Conectado con MyAnimeList.',
        });
      } else {
        setMalNotice({
          ok: false,
          msg: result.error || 'No se pudo conectar con MyAnimeList.',
        });
      }
    } finally {
      setConnectingMal(false);
    }
  }

  async function handleDisconnectMal() {
    await logoutMal();
    const status = await getMalAuthStatus();
    setMalAuth(status);
    setMalNotice({ ok: true, msg: 'Sesión de MyAnimeList cerrada.' });
  }

  async function handleTestAnilistToken() {
    const cleanToken = settings.anilistToken?.trim() || '';
    if (!cleanToken) return;
    setTestingAnilist(true);
    setAnilistStatus(null);
    try {
      const profile = await getViewerProfile(cleanToken);
      saveImmediate(
        { anilistToken: cleanToken },
        `Conectado con AniList como ${profile.name} (guardado solo en este dispositivo).`,
      );
      setAnilistStatus({
        ok: true,
        msg: `Conectado como ${profile.name} (${profile.statistics.anime.count} animes)`,
      });
    } catch (err) {
      setAnilistStatus({
        ok: false,
        msg: err instanceof Error ? err.message : 'Token inválido o expirado.',
      });
    } finally {
      setTestingAnilist(false);
    }
  }

  function handleDisconnectAnilist() {
    setAnilistStatus(null);
    saveImmediate({ anilistToken: undefined }, 'Token de AniList eliminado de este dispositivo.');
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
            <Tv className="h-4 w-4 text-[#A78BFA]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
              AniList (Access Token personal)
            </h2>
          </div>

          <div className="mb-3">
            <label
              htmlFor="bakalist-anilist-token"
              className="mb-1.5 block text-xs font-semibold text-[#CBD5E1]"
            >
              AniList Access Token
            </label>
            <input
              id="bakalist-anilist-token"
              type="password"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              value={settings.anilistToken || ''}
              onChange={(e) => {
                update({ anilistToken: e.target.value });
                setAnilistStatus(null);
              }}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 font-mono text-xs text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
              placeholder="Pegar token Bearer de AniList"
            />
            <a
              href="https://anilist.co/settings/developer"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#6EA8FF] hover:underline"
            >
              <KeyRound className="h-3 w-3" />
              Abrir AniList Settings / Developer
              <ExternalLink className="h-3 w-3" />
            </a>
            <p className="mt-1.5 text-[11px] leading-relaxed text-[#8A93A6]">
              Sin OAuth, sin Redirect URI y sin 404. Se guarda únicamente en localStorage de este dispositivo y nunca se sube a la nube.
            </p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleTestAnilistToken()}
              disabled={!settings.anilistToken?.trim() || testingAnilist}
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#2D5BFF] py-2.5 text-xs font-bold text-white transition hover:bg-[#254CE0] disabled:opacity-50"
            >
              <PlugZap className="h-4 w-4" />
              {testingAnilist ? 'Probando conexión...' : 'Probar conexión'}
            </button>
            {settings.anilistToken?.trim() && (
              <button
                type="button"
                onClick={handleDisconnectAnilist}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#EF4444]/15 px-3 py-2.5 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25"
              >
                <LogOut className="h-3.5 w-3.5" />
                Quitar
              </button>
            )}
          </div>

          {anilistStatus && (
            <p
              className={`mt-2.5 rounded-lg border px-3 py-2 text-[11px] font-medium ${
                anilistStatus.ok
                  ? 'border-[#00D68F]/30 bg-[#00D68F]/10 text-[#34D399]'
                  : 'border-[#EF4444]/30 bg-[#EF4444]/10 text-[#FCA5A5]'
              }`}
            >
              {anilistStatus.msg}
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="mb-3 flex items-center justify-between gap-2">
            <div className="flex items-center gap-2">
              <Tv className="h-4 w-4 text-[#6EA8FF]" />
              <h2 className="text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
                MyAnimeList (OAuth 2.0)
              </h2>
            </div>
            <span
              className={`rounded px-2 py-0.5 text-[10px] font-bold ${
                malAuth.connected
                  ? 'bg-[#00D68F]/20 text-[#34D399]'
                  : malAuth.configured
                    ? 'bg-[#2D5BFF]/20 text-[#6EA8FF]'
                    : 'bg-amber-500/20 text-amber-300'
              }`}
            >
              {malAuth.connected
                ? malAuth.username
                  ? `@${malAuth.username}`
                  : 'Conectado'
                : malAuth.configured
                  ? 'Listo para conectar'
                  : 'Falta MAL_CLIENT_ID'}
            </span>
          </div>

          <p className="mb-3 text-[11px] leading-relaxed text-[#8A93A6]">
            Conecta tu cuenta de MyAnimeList usando OAuth 2.0 PKCE (sin <code className="font-mono text-[#CBD5E1]">client_secret</code>) para fusionar tu lista con AniList en Added y sincronizar +1 episodio en ambas cuentas. En Android, el token se guarda solo en <code className="font-mono text-[#CBD5E1]">localStorage</code> de este dispositivo.
          </p>

          {nativeMode && (
            <div className="mb-3">
              <label
                htmlFor="bakalist-mal-client-id"
                className="mb-1.5 block text-xs font-semibold text-[#CBD5E1]"
              >
                MAL Client ID (público, sin secret)
              </label>
              <input
                id="bakalist-mal-client-id"
                type="text"
                autoComplete="off"
                autoCapitalize="none"
                autoCorrect="off"
                value={settings.malClientId || ''}
                onChange={(e) => {
                  update({ malClientId: e.target.value });
                  setMalNotice(null);
                }}
                className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 font-mono text-xs text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
                placeholder="Pegar Client ID de tu app en MyAnimeList"
              />
            </div>
          )}

          <div className="mb-3 rounded-xl border border-white/[0.06] bg-[#0B0F1A] px-3 py-2 text-[11px]">
            <p className="mb-0.5 font-semibold text-[#CBD5E1]">Redirect URI para registrar en MAL:</p>
            <p className="break-all font-mono text-[#A78BFA]">
              {nativeMode
                ? MAL_REDIRECT_URI_NATIVE
                : `${typeof window !== 'undefined' ? window.location.origin : ''}/auth/callback`}
            </p>
          </div>

          <div className="flex gap-2">
            <button
              type="button"
              onClick={() => void handleConnectMal()}
              disabled={
                connectingMal ||
                (nativeMode ? !(settings.malClientId?.trim()) : !malAuth.configured)
              }
              className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#2E51A2] py-2.5 text-xs font-bold text-white transition hover:bg-[#3A63C4] disabled:opacity-50"
            >
              <PlugZap className="h-4 w-4" />
              {connectingMal
                ? 'Esperando autorización...'
                : malAuth.connected
                  ? 'Reconectar con MAL'
                  : 'Conectar con MAL'}
            </button>
            {malAuth.connected && (
              <button
                type="button"
                onClick={() => void handleDisconnectMal()}
                className="inline-flex shrink-0 items-center gap-1 rounded-xl bg-[#EF4444]/15 px-3 py-2.5 text-xs font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25"
              >
                <LogOut className="h-3.5 w-3.5" />
                Desconectar
              </button>
            )}
          </div>

          {malReadOnly && malAuth.connected && (
            <p className="mt-2.5 rounded-lg border border-amber-500/40 bg-amber-500/10 px-3 py-2 text-[11px] font-medium text-amber-200">
              ⚠️ Tu token MAL es de solo lectura, reconectá para permitir escritura (y verificá que tu app en MyAnimeList tenga permiso de actualizar listas).
            </p>
          )}

          {malNotice && (
            <p
              className={`mt-2.5 rounded-lg border px-3 py-2 text-[11px] font-medium ${
                malNotice.ok
                  ? 'border-[#00D68F]/30 bg-[#00D68F]/10 text-[#34D399]'
                  : 'border-[#EF4444]/30 bg-[#EF4444]/10 text-[#FCA5A5]'
              }`}
            >
              {malNotice.msg}
            </p>
          )}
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

        <section className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="mb-2 flex items-center gap-2">
            <CalendarDays className="h-4 w-4 text-[#A78BFA]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
              Índice histórico del calendario
            </h2>
          </div>
          <p className="mb-3 text-[11px] leading-relaxed text-[#8A93A6]">
            Descarga una sola vez el mapa ligero de temporadas (1917–hoy, solo fechas de inicio y fin en IndexedDB, sin episodios) para mostrar puntos morados en cualquier mes sin abrirlo. Los títulos de episodio siguen cargándose bajo demanda al tocar el día.
          </p>

          <div className="mb-2 flex items-center justify-between text-[11px] text-[#CBD5E1]">
            <span>
              {indexState.indexedSeasons} / {indexState.total} temporadas indexadas
            </span>
            {indexState.running && indexState.currentCode && (
              <span className="font-mono text-[#A78BFA]">{indexState.currentCode}</span>
            )}
          </div>

          <div className="mb-3 h-2 w-full overflow-hidden rounded-full bg-[#0B0F1A]">
            <div
              className="h-full rounded-full bg-[#8B5CF6] transition-all duration-300"
              style={{
                width: `${
                  indexState.total > 0
                    ? Math.min(100, Math.round((indexState.indexedSeasons / indexState.total) * 100))
                    : 0
                }%`,
              }}
            />
          </div>

          <div className="flex gap-2">
            {indexState.running ? (
              <button
                type="button"
                onClick={() => seasonIndexStore.stopDownload()}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-amber-500/20 py-2.5 text-xs font-bold text-amber-200 transition hover:bg-amber-500/30"
              >
                <Pause className="h-4 w-4" />
                Pausar ({indexState.done}/{indexState.total})
              </button>
            ) : (
              <button
                type="button"
                onClick={() => void seasonIndexStore.startDownload(settings.anilistToken)}
                className="inline-flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] py-2.5 text-xs font-bold text-white transition hover:bg-[#7C3AED]"
              >
                <Download className="h-4 w-4" />
                {indexState.indexedSeasons >= indexState.total
                  ? 'Índice completo (verificar)'
                  : indexState.indexedSeasons > 0
                    ? 'Reanudar índice histórico (1917–hoy)'
                    : 'Descargar índice histórico (1917–hoy)'}
              </button>
            )}
            {!indexState.running && indexState.indexedSeasons > 0 && (
              <button
                type="button"
                onClick={() => void seasonIndexStore.clearIndex()}
                aria-label="Borrar índice histórico"
                className="inline-flex shrink-0 items-center justify-center rounded-xl bg-[#EF4444]/15 px-3 py-2.5 text-xs font-semibold text-[#FCA5A5] transition hover:bg-[#EF4444]/25"
              >
                <Trash2 className="h-4 w-4" />
              </button>
            )}
          </div>

          <p className="mt-2 text-[11px] text-[#8A93A6]">
            Corre en segundo plano (puedes navegar por la app). ~5–8 min la primera vez; usa tu token de AniList si está configurado para mayor límite.
          </p>

          {indexState.error && (
            <p className="mt-2 rounded-lg border border-amber-500/30 bg-amber-500/10 px-3 py-2 text-[11px] text-amber-200">
              {indexState.error}
            </p>
          )}

          {indexState.completedNotice && !indexState.running && (
            <p className="mt-2 rounded-lg border border-[#00D68F]/30 bg-[#00D68F]/10 px-3 py-2 text-[11px] font-medium text-[#34D399]">
              {indexState.completedNotice}
            </p>
          )}
        </section>

        <section className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="mb-3 flex items-center gap-2">
            <BookOpen className="h-4 w-4 text-[#A78BFA]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#A78BFA]">
              Baka-Updates (MangaUpdates)
            </h2>
          </div>

          <div className="mb-3">
            <label
              htmlFor="bakalist-baka-updates-token"
              className="mb-1.5 block text-xs font-semibold text-[#CBD5E1]"
            >
              Token de Baka-Updates (opcional)
            </label>
            <input
              id="bakalist-baka-updates-token"
              type="password"
              autoComplete="off"
              autoCapitalize="none"
              autoCorrect="off"
              value={settings.bakaUpdatesToken || ''}
              onChange={(e) => update({ bakaUpdatesToken: e.target.value })}
              className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2.5 font-mono text-xs text-white placeholder-[#5F6B80] focus:border-[#8B5CF6] focus:outline-none"
              placeholder="Pegar token Bearer de MangaUpdates"
            />
            <a
              href="https://www.mangaupdates.com/profile"
              target="_blank"
              rel="noopener noreferrer"
              className="mt-1.5 inline-flex items-center gap-1 text-[11px] font-medium text-[#6EA8FF] hover:underline"
            >
              <KeyRound className="h-3 w-3" />
              Obtener token en MangaUpdates
              <ExternalLink className="h-3 w-3" />
            </a>
          </div>

          {settings.bakaUpdatesToken?.trim() ? (
            <div className="flex items-center justify-between gap-2 rounded-lg border border-[#00D68F]/30 bg-[#00D68F]/10 px-3 py-2 text-[11px] font-medium text-[#34D399]">
              <span className="inline-flex items-center gap-1.5">
                <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                Conectado a Baka-Updates (sincronización automática al completar capítulo)
              </span>
              <button
                type="button"
                onClick={() =>
                  saveImmediate(
                    { bakaUpdatesToken: undefined },
                    'Token de Baka-Updates eliminado de este dispositivo.',
                  )
                }
                className="shrink-0 rounded-md bg-[#EF4444]/15 px-2 py-1 text-[10px] font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/25"
              >
                Quitar
              </button>
            </div>
          ) : (
            <p className="text-[11px] leading-relaxed text-[#8A93A6]">
              Sin token propio: si ya iniciaste sesión con tu cuenta MangaUpdates en Bakalist, se usa esa sesión; de lo contrario, el lector funciona solo en modo local.
            </p>
          )}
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

        <PWAInstallButton />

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
            Guardado localmente en este dispositivo. Los tokens personales (AniList, Baka-Updates) y la contraseña ANN nunca se sincronizan con la nube.
          </span>
        </div>
      </div>
    </div>
  );
}
