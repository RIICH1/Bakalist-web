import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  CalendarDays,
  Check,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Download,
  EyeOff,
  FileText,
  LogOut,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Smartphone,
  Star,
} from 'lucide-react';
import { safeExternalUrl } from '../api';
import { ALL_GENRES } from '../rpg';
import {
  checkGithubLatestRelease,
  downloadAndLaunchApkInstaller,
  formatBuildDateDisplay,
  formatVersionDisplay,
  getInstalledAppMeta,
  type InstalledAppMeta,
  type ReleaseCheckResult,
} from '../updater';
import type {
  AccountSettings,
  CatalogSourceItem,
  GenrePref,
  SensitiveLevel,
  UserProfile,
} from '../types';
import { AppHeader, ExtensionIcon } from './Common';
import { SourcesWorkspace } from './SourcesWorkspace';

export function AccountScreen({
  user,
  settings,
  installedSources,
  syncing,
  section = 'main',
  initialReleaseCheck = null,
  onReleaseChecked,
  onSectionChange,
  onSync,
  onLogout,
  onUpdateSettings,
  onOpenSourcesManager,
  onTogglePin,
  onOpenReader,
}: {
  user: UserProfile;
  settings: AccountSettings;
  installedSources: CatalogSourceItem[];
  syncing: boolean;
  section?: 'main' | 'fuentes';
  initialReleaseCheck?: ReleaseCheckResult | null;
  onReleaseChecked?: (result: ReleaseCheckResult | null) => void;
  onSectionChange?: (section: 'main' | 'fuentes') => void;
  onSync: () => void;
  onLogout: () => void;
  onUpdateSettings: (next: AccountSettings) => void;
  onOpenSourcesManager: (tab?: 'installed' | 'catalog') => void;
  onTogglePin: (sourceId: string) => void;
  onOpenReader: (payload: {
    seriesId: number;
    title: string;
    chapter: number;
    sourceId: string;
    sourceName?: string;
    chapterUrl?: string;
    baseUrl?: string;
  }) => void;
}) {
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showBirthModal, setShowBirthModal] = useState(false);
  const [birthInput, setBirthInput] = useState(settings.birthDate);

  const [appMeta, setAppMeta] = useState<InstalledAppMeta | null>(null);
  const [releaseCheck, setReleaseCheck] = useState<ReleaseCheckResult | null>(initialReleaseCheck);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showChangelog, setShowChangelog] = useState(false);
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStage, setDownloadStage] = useState<string | null>(null);

  useEffect(() => {
    if (initialReleaseCheck) {
      setReleaseCheck(initialReleaseCheck);
    }
  }, [initialReleaseCheck]);

  useEffect(() => {
    let active = true;
    getInstalledAppMeta().then((meta) => {
      if (active) setAppMeta(meta);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleCheckRelease(): Promise<ReleaseCheckResult | null> {
    setCheckingUpdate(true);
    setUpdateError(null);
    setDownloadStage(null);
    try {
      const result = await checkGithubLatestRelease();
      setReleaseCheck(result);
      onReleaseChecked?.(result);
      return result;
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : 'No se pudo comprobar actualizaciones en GitHub.',
      );
      return null;
    } finally {
      setCheckingUpdate(false);
    }
  }

  async function handleToggleChangelog() {
    const nextOpen = !showChangelog;
    setShowChangelog(nextOpen);
    if (nextOpen && !releaseCheck && !checkingUpdate) {
      await handleCheckRelease();
    }
  }

  async function handleDownloadUpdate() {
    if (!releaseCheck?.downloadUrl) return;
    setDownloadingApk(true);
    setDownloadProgress(0);
    setUpdateError(null);
    try {
      await downloadAndLaunchApkInstaller({
        downloadUrl: releaseCheck.downloadUrl,
        assetName: releaseCheck.assetName,
        targetVersion: releaseCheck.latestVersion,
        onProgress: (pct, stage) => {
          setDownloadProgress(pct);
          setDownloadStage(stage);
        },
      });
      setDownloadStage(
        'Instalador de Android abierto. Pulsa Instalar / Actualizar para completar.',
      );
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : 'No se pudo descargar o abrir el APK.',
      );
    } finally {
      setDownloadingApk(false);
    }
  }

  function cycleGenrePref(genre: string) {
    const current = settings.genrePrefs[genre] ?? 'NEUTRAL';
    const next: GenrePref =
      current === 'NEUTRAL' ? 'FAVORITE' : current === 'FAVORITE' ? 'HIDDEN' : 'NEUTRAL';
    onUpdateSettings({
      ...settings,
      genrePrefs: { ...settings.genrePrefs, [genre]: next },
    });
  }

  const activeDefaultSource =
    installedSources.find((c) => c.id === settings.preferredSourceId) || installedSources[0] || null;

  if (section === 'fuentes') {
    return (
      <div className="mx-auto max-w-4xl pb-24">
        <div className="sticky top-0 z-20 flex items-center justify-between gap-3 border-b border-white/[0.06] bg-[#0B0F1A]/95 px-4 py-3 backdrop-blur">
          <div className="flex min-w-0 items-center gap-2.5">
            <button
              type="button"
              onClick={() => onSectionChange?.('main')}
              className="inline-flex items-center gap-1 rounded-xl bg-[#1A2233] px-2.5 py-1.5 text-xs font-semibold text-white hover:bg-[#253047]"
            >
              <ArrowLeft className="h-4 w-4" />
              Cuenta
            </button>
            <div className="min-w-0">
              <h1 className="truncate text-sm font-bold text-white sm:text-base">
                Fuentes y Capítulos
              </h1>
              <p className="truncate text-[11px] text-[#8A93A6]">
                Busca portadas y lee capítulos directamente sin salir de esta pantalla
              </p>
            </div>
          </div>
          <button
            type="button"
            onClick={() => onOpenSourcesManager(installedSources.length === 0 ? 'catalog' : 'installed')}
            className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#1A2233] px-3 py-1.5 text-xs font-semibold text-[#6EA8FF] hover:text-white"
          >
            <Puzzle className="h-3.5 w-3.5" />
            Instaladas ({installedSources.length})
          </button>
        </div>

        <div className="px-4 pt-3">
          <SourcesWorkspace
            installedSources={installedSources}
            settings={settings}
            onTogglePin={onTogglePin}
            onOpenSourcesManager={onOpenSourcesManager}
            onOpenReader={onOpenReader}
          />
        </div>
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="Cuenta y Preferencias"
        subtitle="Sincronización con MangaUpdates, fuentes, filtros y apariencia"
        username={user.username}
      />

      <div className="space-y-4 px-4 pt-2">
        <div className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-[#6EA8FF] bg-[#0B0F1A] text-2xl font-bold text-white">
              {user.username.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-lg font-bold text-white">@{user.username}</p>
                <span className="rounded-md bg-[#00D68F]/15 px-2 py-0.5 text-[10px] font-bold text-[#00D68F]">
                  MangaUpdates · Sesión activa
                </span>
              </div>
              <p className="text-xs text-[#8A93A6]">ID {user.id}</p>
              <p className="text-xs text-[#8A93A6]">
                Última sincronización: {new Date(user.updatedAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onSync}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2D5BFF] py-2 text-xs font-semibold text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sincronizar
            </button>
            <button
              type="button"
              onClick={() => setShowLogoutConfirm(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0B0F1A] py-2 text-xs font-semibold text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Cerrar sesión
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-bold text-white">Acerca de</h2>
          <div className="overflow-hidden rounded-xl border border-white/[0.06] bg-[#1A2233]">
            <div className="flex items-center justify-between gap-3 px-4 py-3.5">
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#6EA8FF]">
                  <Smartphone className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <div className="flex items-center gap-2">
                    <p className="text-sm font-bold text-white">Versión</p>
                    <span
                      title={
                        releaseCheck
                          ? releaseCheck.hasUpdate
                            ? 'Nueva versión disponible'
                            : 'Estás en la última versión'
                          : 'Sin comprobar'
                      }
                      className={`h-2.5 w-2.5 shrink-0 rounded-full ${
                        releaseCheck
                          ? releaseCheck.hasUpdate
                            ? 'bg-[#EF4444] shadow-[0_0_8px_rgba(239,68,68,0.85)]'
                            : 'bg-[#00D68F] shadow-[0_0_8px_rgba(0,214,143,0.7)]'
                          : 'bg-[#5F6B80]'
                      }`}
                    />
                  </div>
                  <p className="truncate text-xs text-[#8A93A6]">
                    {formatVersionDisplay(appMeta?.version || '1.0.0')}
                    {formatBuildDateDisplay(appMeta?.buildDate)
                      ? ` · ${formatBuildDateDisplay(appMeta?.buildDate)}`
                      : appMeta?.build
                        ? ` · Build #${appMeta.build}`
                        : ''}
                  </p>
                </div>
              </div>
              <span
                className={`shrink-0 text-[11px] font-semibold ${
                  releaseCheck
                    ? releaseCheck.hasUpdate
                      ? 'text-[#FCA5A5]'
                      : 'text-[#00D68F]'
                    : 'text-[#8A93A6]'
                }`}
              >
                {releaseCheck
                  ? releaseCheck.hasUpdate
                    ? `Disponible ${formatVersionDisplay(releaseCheck.latestVersion)}`
                    : 'Al día'
                  : 'RIICH1/Bakalist-web'}
              </span>
            </div>

            <button
              type="button"
              disabled={checkingUpdate || downloadingApk}
              onClick={handleCheckRelease}
              className="flex w-full items-center justify-between gap-3 border-t border-white/[0.06] px-4 py-3 text-left transition hover:bg-white/[0.03] disabled:opacity-50"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#6EA8FF]">
                  <RefreshCw className={`h-4 w-4 ${checkingUpdate ? 'animate-spin' : ''}`} />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">
                    {checkingUpdate ? 'Buscando actualizaciones...' : 'Buscar actualizaciones'}
                  </p>
                  <p className="truncate text-xs text-[#8A93A6]">
                    Consultar última versión en RIICH1/Bakalist-web
                  </p>
                </div>
              </div>
              <ChevronRight className="h-4 w-4 shrink-0 text-[#8A93A6]" />
            </button>

            <button
              type="button"
              onClick={handleToggleChangelog}
              className="flex w-full items-center justify-between gap-3 border-t border-white/[0.06] px-4 py-3 text-left transition hover:bg-white/[0.03]"
            >
              <div className="flex min-w-0 items-center gap-3">
                <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#6EA8FF]">
                  <FileText className="h-4 w-4" />
                </div>
                <div className="min-w-0">
                  <p className="text-sm font-semibold text-white">Novedades</p>
                  <p className="truncate text-xs text-[#8A93A6]">
                    {releaseCheck
                      ? `${releaseCheck.releaseName}${
                          formatBuildDateDisplay(releaseCheck.publishedAt)
                            ? ` · ${formatBuildDateDisplay(releaseCheck.publishedAt)}`
                            : ''
                        }`
                      : 'Ver notas de la última versión'}
                  </p>
                </div>
              </div>
              {showChangelog ? (
                <ChevronUp className="h-4 w-4 shrink-0 text-[#8A93A6]" />
              ) : (
                <ChevronDown className="h-4 w-4 shrink-0 text-[#8A93A6]" />
              )}
            </button>

            {showChangelog && (
              <div className="border-t border-white/[0.06] bg-[#0B0F1A]/70 px-4 py-3 text-xs text-[#C7D0E0]">
                {checkingUpdate && !releaseCheck ? (
                  <p className="text-[#8A93A6]">Cargando notas del release...</p>
                ) : releaseCheck ? (
                  <div className="space-y-1.5">
                    <p className="font-bold text-white">
                      {releaseCheck.releaseName} ({releaseCheck.tagName})
                    </p>
                    <p className="whitespace-pre-wrap leading-relaxed text-[#A3AFC4]">
                      {releaseCheck.releaseNotes.trim() ||
                        'Sin notas detalladas registradas en este lanzamiento.'}
                    </p>
                  </div>
                ) : (
                  <p className="text-[#8A93A6]">
                    Toca Buscar actualizaciones para consultar las novedades de GitHub Releases.
                  </p>
                )}
              </div>
            )}

            {updateError && (
              <div className="flex items-start gap-2 border-t border-white/[0.06] bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                <span>{updateError}</span>
              </div>
            )}

            {releaseCheck?.hasUpdate && (
              <div className="space-y-2.5 border-t border-[#EF4444]/30 bg-[#0B0F1A] px-4 py-3.5">
                <div className="flex items-center justify-between gap-2">
                  <div className="min-w-0">
                    <p className="truncate text-xs font-bold text-white">
                      Actualización disponible: {formatVersionDisplay(releaseCheck.latestVersion)}
                    </p>
                    <p className="text-[11px] text-[#8A93A6]">
                      {releaseCheck.assetName || 'BakaList-web.apk'}
                      {releaseCheck.assetSizeBytes
                        ? ` · ${(releaseCheck.assetSizeBytes / (1024 * 1024)).toFixed(1)} MB`
                        : ''}
                    </p>
                  </div>
                </div>

                {downloadingApk && (
                  <div className="space-y-1">
                    <div className="h-2 w-full overflow-hidden rounded-full bg-[#1A2233]">
                      <div
                        className="h-full rounded-full bg-[#2D5BFF] transition-all"
                        style={{ width: `${Math.max(4, downloadProgress)}%` }}
                      />
                    </div>
                    <p className="text-[11px] text-[#6EA8FF]">{downloadStage}</p>
                  </div>
                )}

                {!downloadingApk && downloadStage && (
                  <p className="text-[11px] text-[#00D68F]">{downloadStage}</p>
                )}

                {safeExternalUrl(releaseCheck.downloadUrl) ? (
                  appMeta?.isNative ? (
                    <button
                      type="button"
                      disabled={downloadingApk}
                      onClick={handleDownloadUpdate}
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#2D5BFF] py-2.5 text-xs font-bold text-white hover:bg-[#254CE0] disabled:opacity-50"
                    >
                      <Download className="h-4 w-4" />
                      {downloadingApk
                        ? `Descargando (${downloadProgress}%)...`
                        : 'Descargar actualización'}
                    </button>
                  ) : (
                    <a
                      href={safeExternalUrl(releaseCheck.downloadUrl)}
                      target="_blank"
                      rel="noopener noreferrer"
                      className="flex w-full items-center justify-center gap-1.5 rounded-xl bg-[#2D5BFF] py-2.5 text-xs font-bold text-white hover:bg-[#254CE0]"
                    >
                      <Download className="h-4 w-4" />
                      Descargar actualización
                    </a>
                  )
                ) : (
                  <p className="text-[11px] text-[#FFB800]">
                    Este release aún no incluye un archivo .apk adjunto.
                  </p>
                )}
              </div>
            )}
          </div>
        </div>

        <div>
          <h2 className="text-sm font-bold text-white">Fuentes y Extensiones (Sources)</h2>
          <p className="text-xs text-[#8A93A6]">
            Aislado solo para lectura de capítulos · {installedSources.length} instaladas en caché ({settings.extensionLang})
          </p>
          <div className="mt-2 space-y-2">
            <button
              type="button"
              onClick={() => onOpenSourcesManager(installedSources.length === 0 ? 'catalog' : 'installed')}
              className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3 text-left hover:border-[#2D5BFF]/60"
            >
              {activeDefaultSource ? (
                <ExtensionIcon
                  iconUrl={activeDefaultSource.iconUrl}
                  name={activeDefaultSource.name}
                  sourceId={activeDefaultSource.id}
                  size="md"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B0F1A] text-white">
                  <Puzzle className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white">Configuración de Fuentes</p>
                <p className="truncate text-xs text-[#8A93A6]">
                  {installedSources.length > 0
                    ? `${installedSources.length} instaladas · Principal: ${activeDefaultSource?.name}`
                    : 'Ninguna instalada aún · Abre el catálogo Keiyoushi'}
                </p>
              </div>
              <Settings className="h-4 w-4 text-[#8A93A6]" />
            </button>
            <button
              type="button"
              onClick={() => onSectionChange?.('fuentes')}
              className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3 text-left hover:border-[#2D5BFF]/60"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#6EA8FF]">
                <Search className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white">Explorar y Leer en Fuentes</p>
                <p className="text-xs text-[#8A93A6]">
                  {installedSources.length > 0
                    ? `Buscar series, portadas y capítulos en ${installedSources.length} extensiones instaladas`
                    : 'Instala extensiones para buscar series y capítulos'}
                </p>
              </div>
              <ChevronRight className="h-4 w-4 text-[#8A93A6]" />
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-bold text-white">Seguridad y Contenido</h2>
          <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#6EA8FF]" />
              <span className="text-sm font-bold text-white">Fecha de nacimiento</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs">
              <Check className={`h-4 w-4 ${settings.isAdult ? 'text-[#00D68F]' : 'text-[#FF4D4D]'}`} />
              <span className={settings.isAdult ? 'text-[#00D68F]' : 'text-[#FF4D4D]'}>
                {settings.isAdult
                  ? 'Mayor de 18 · Verificado en este dispositivo'
                  : 'Menor de 18 · Filtro sensible forzado'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowBirthModal(true)}
              className="mt-3 rounded-lg bg-[#0B0F1A] px-3 py-1.5 text-xs font-medium text-white"
            >
              Cambiar fecha
            </button>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#6EA8FF]" />
                <span className="text-sm font-bold text-white">Contenido sensible</span>
              </div>
              <input
                type="checkbox"
                checked={settings.sensitiveEnabled}
                onChange={(e) => onUpdateSettings({ ...settings, sensitiveEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#2D5BFF]"
              />
            </div>
            {settings.sensitiveEnabled && (
              <div className="mt-3 space-y-1.5">
                {(
                  [
                    ['SHOW_ALL', 'Mostrar todo'],
                    ['HIDE_EXPLICIT', 'Ocultar solo lo explícito (recomendado)'],
                    ['HIDE_ALL', 'Ocultar todo lo sensible'],
                  ] as Array<[SensitiveLevel, string]>
                ).map(([lvl, label]) => (
                  <button
                    key={lvl}
                    type="button"
                    disabled={!settings.isAdult && lvl === 'SHOW_ALL'}
                    onClick={() => onUpdateSettings({ ...settings, sensitiveLevel: lvl })}
                    className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs ${
                      settings.sensitiveLevel === lvl ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                    } disabled:opacity-40`}
                  >
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-bold text-white">Preferencias de la App</h2>
          <div className="space-y-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
            <div>
              <p className="mb-1.5 text-xs text-[#8A93A6]">Vista por defecto</p>
              <div className="grid grid-cols-2 gap-2">
                {(['LIST', 'GRID'] as const).map((vm) => (
                  <button
                    key={vm}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, viewMode: vm })}
                    className={`rounded-lg py-2 text-xs font-semibold ${
                      settings.viewMode === vm ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                    }`}
                  >
                    {vm === 'LIST' ? 'Lista' : 'Portadas'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs text-[#8A93A6]">Idioma</p>
              <div className="grid grid-cols-2 gap-2">
                {(['ES', 'EN'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, language: lang })}
                    className={`rounded-lg py-2 text-xs font-semibold ${
                      settings.language === lang ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                    }`}
                  >
                    {lang === 'ES' ? 'Español' : 'English'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-white">Preferencias de Géneros</h2>
              <p className="text-xs text-[#8A93A6]">Toca un género: Normal → Favorito (★) → Ocultar (⊘)</p>
            </div>
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, genrePrefs: {} })}
              className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs text-[#8A93A6] hover:text-white"
            >
              Restablecer
            </button>
          </div>
          <div className="mt-2 max-h-72 space-y-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-[#1A2233] p-2">
            {ALL_GENRES.map((g) => {
              const pref = settings.genrePrefs[g] ?? 'NEUTRAL';
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => cycleGenrePref(g)}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[#0B0F1A]"
                >
                  <span className="font-medium text-white">{g}</span>
                  <div className="flex items-center gap-2">
                    <Star
                      className={`h-4 w-4 ${pref === 'FAVORITE' ? 'fill-[#FFB800] text-[#FFB800]' : 'text-[#5F6B80]'}`}
                    />
                    <EyeOff className={`h-4 w-4 ${pref === 'HIDDEN' ? 'text-[#FF4D4D]' : 'text-[#5F6B80]'}`} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {showLogoutConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1A2233] p-5">
            <h3 className="text-base font-bold text-white">¿Cerrar sesión?</h3>
            <p className="mt-2 text-xs text-[#8A93A6]">
              Tu lista local se mantiene en este dispositivo. Solo se borra el token de MangaUpdates.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowLogoutConfirm(false);
                  onLogout();
                }}
                className="flex-1 rounded-xl bg-[#FF4D4D] py-2 text-xs font-semibold text-white"
              >
                Cerrar sesión
              </button>
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 rounded-xl bg-[#0B0F1A] py-2 text-xs font-semibold text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {showBirthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1A2233] p-5">
            <h3 className="text-base font-bold text-white">Fecha de nacimiento</h3>
            <input
              type="date"
              value={birthInput}
              onChange={(e) => setBirthInput(e.target.value)}
              className="mt-3 w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2 text-sm text-white"
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const dt = new Date(birthInput);
                  const cutoff = new Date();
                  cutoff.setFullYear(cutoff.getFullYear() - 18);
                  const isAdult = !Number.isNaN(dt.getTime()) && dt <= cutoff;
                  onUpdateSettings({
                    ...settings,
                    birthDate: birthInput,
                    isAdult,
                    sensitiveLevel: isAdult ? settings.sensitiveLevel : 'HIDE_ALL',
                  });
                  setShowBirthModal(false);
                }}
                className="flex-1 rounded-xl bg-[#2D5BFF] py-2 text-xs font-semibold text-white"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => setShowBirthModal(false)}
                className="flex-1 rounded-xl bg-[#0B0F1A] py-2 text-xs font-semibold text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

    </div>
  );
}
