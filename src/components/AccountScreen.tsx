import React, { useEffect, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  Ban,
  BookOpen,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  ChevronUp,
  Clapperboard,
  Download,
  EyeOff,
  FileText,
  HardDriveDownload,
  LogOut,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  ShieldAlert,
  Smartphone,
  Star,
  Upload,
} from 'lucide-react';
import { normalizeCoverUrl, safeExternalUrl } from '../api';
import { useMode } from '../hooks/useMode';
import {
  deleteDeviceBackup,
  exportAppBackup,
  readDeviceBackupIfPresent,
  restoreAppBackupFromJson,
  type AppBackupPayload,
} from '../backup';
import { ALL_GENRES } from '../rpg';
import { classifySensitiveLabel, resolveEffectiveSensitivePolicy } from '../sensitive';
import {
  checkGithubLatestRelease,
  downloadAndLaunchApkInstaller,
  formatBuildDateDisplay,
  formatVersionDisplay,
  getInstalledAppMeta,
  installCachedApk,
  openUnknownAppsInstallSettings,
  type ApkInspectionResult,
  type InstalledAppMeta,
  type ReleaseCheckResult,
} from '../updater';
import type {
  AccountSettings,
  CatalogSourceItem,
  GenrePref,
  UserProfile,
} from '../types';
import { AppHeader } from './Common';
import { DownloadManager } from './DownloadManager';
import { SettingsTab } from './SettingsTab';
import { SourcesWorkspace } from './SourcesWorkspace';

export function AccountScreen({
  user,
  settings,
  installedSources,
  syncing,
  section = 'main',
  initialReleaseCheck = null,
  pendingExtUpdatesCount = 0,
  onReleaseChecked,
  onSectionChange,
  onSync,
  onLogout,
  onUpdateSettings,
  onOpenSourcesManager,
  onTogglePin,
  onOpenReader,
  onBackupRestored,
  onNotify,
}: {
  user: UserProfile;
  settings: AccountSettings;
  installedSources: CatalogSourceItem[];
  syncing: boolean;
  section?: 'main' | 'fuentes' | 'settings';
  initialReleaseCheck?: ReleaseCheckResult | null;
  pendingExtUpdatesCount?: number;
  onReleaseChecked?: (result: ReleaseCheckResult | null) => void;
  onSectionChange?: (section: 'main' | 'fuentes' | 'settings') => void;
  onSync: () => void;
  onLogout: () => void;
  onUpdateSettings: (next: AccountSettings) => void;
  onOpenSourcesManager: (tab?: 'installed' | 'catalog') => void;
  onTogglePin: (sourceId: string) => void;
  onOpenReader: (payload: {
    seriesId: number;
    mangaKey?: string;
    chapterId?: string;
    title: string;
    chapter: number;
    sourceId: string;
    sourceName?: string;
    chapterUrl?: string;
    baseUrl?: string;
  }) => void;
  onBackupRestored?: () => void;
  onNotify?: (message: string) => void;
}) {
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const { mode, setMode } = useMode();

  const sensitivePolicy = resolveEffectiveSensitivePolicy(user, settings);

  const [appMeta, setAppMeta] = useState<InstalledAppMeta | null>(null);
  const [releaseCheck, setReleaseCheck] = useState<ReleaseCheckResult | null>(initialReleaseCheck);
  const [checkingUpdate, setCheckingUpdate] = useState(false);
  const [updateError, setUpdateError] = useState<string | null>(null);
  const [showChangelog, setShowChangelog] = useState(false);
  const [downloadingApk, setDownloadingApk] = useState(false);
  const [downloadProgress, setDownloadProgress] = useState(0);
  const [downloadStage, setDownloadStage] = useState<string | null>(null);
  const [pendingApkPath, setPendingApkPath] = useState<string | null>(null);
  const [needsInstallPerm, setNeedsInstallPerm] = useState(false);
  const [apkConflict, setApkConflict] = useState<ApkInspectionResult | null>(null);
  const [backupNotice, setBackupNotice] = useState<string | null>(null);
  const [backupError, setBackupError] = useState<string | null>(null);
  const [deviceBackup, setDeviceBackup] = useState<{
    rawJson: string;
    payload: AppBackupPayload;
    sourceLabel: string;
  } | null>(null);

  const directAvatarSrc = user.avatarUrl || null;
  const proxyAvatarSrc = normalizeCoverUrl(user.avatarUrl) || directAvatarSrc;
  const [avatarStep, setAvatarStep] = useState<'direct' | 'proxy' | 'fallback'>(
    directAvatarSrc ? 'direct' : 'fallback',
  );

  useEffect(() => {
    setAvatarStep(directAvatarSrc ? 'direct' : 'fallback');
  }, [directAvatarSrc, proxyAvatarSrc]);

  const activeAvatarSrc =
    avatarStep === 'direct'
      ? directAvatarSrc
      : avatarStep === 'proxy'
        ? proxyAvatarSrc
        : null;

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
    readDeviceBackupIfPresent().then((found) => {
      if (active) setDeviceBackup(found);
    });
    return () => {
      active = false;
    };
  }, []);

  async function handleCheckRelease(): Promise<ReleaseCheckResult | null> {
    setCheckingUpdate(true);
    setUpdateError(null);
    setDownloadStage(null);
    setNeedsInstallPerm(false);
    setApkConflict(null);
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

  function applyInstallLaunchOutcome(outcome: Awaited<ReturnType<typeof downloadAndLaunchApkInstaller>>) {
    setPendingApkPath(outcome.filePath);
    if (outcome.status === 'needs_permission') {
      setNeedsInstallPerm(true);
      setApkConflict(null);
      setDownloadStage(null);
      setUpdateError(
        'Falta el permiso "Instalar aplicaciones desconocidas" para BakaList-web. Actívalo y pulsa Reintentar instalación.',
      );
      return;
    }
    if (outcome.status === 'conflict') {
      setNeedsInstallPerm(false);
      setApkConflict(outcome.inspection ?? null);
      setDownloadStage(null);
      return;
    }
    setNeedsInstallPerm(false);
    setApkConflict(null);
    setDownloadStage(
      'Instalador de Android abierto. Pulsa Instalar / Actualizar para completar.',
    );
  }

  async function handleDownloadUpdate() {
    if (!releaseCheck?.downloadUrl) return;
    setDownloadingApk(true);
    setDownloadProgress(0);
    setUpdateError(null);
    setNeedsInstallPerm(false);
    setApkConflict(null);
    try {
      const outcome = await downloadAndLaunchApkInstaller({
        downloadUrl: releaseCheck.downloadUrl,
        assetName: releaseCheck.assetName,
        targetVersion: releaseCheck.latestVersion,
        onProgress: (pct, stage) => {
          setDownloadProgress(pct);
          setDownloadStage(stage);
        },
      });
      applyInstallLaunchOutcome(outcome);
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : 'No se pudo descargar o abrir el APK.',
      );
    } finally {
      setDownloadingApk(false);
    }
  }

  async function handleRetryCachedInstall(allowConflictInstall = false) {
    if (!pendingApkPath) return;
    setUpdateError(null);
    try {
      const outcome = await installCachedApk({
        filePath: pendingApkPath,
        allowConflictInstall,
      });
      applyInstallLaunchOutcome(outcome);
    } catch (err) {
      setUpdateError(
        err instanceof Error ? err.message : 'No se pudo iniciar el instalador de Android.',
      );
    }
  }

  async function handleOpenInstallPermissionSettings() {
    await openUnknownAppsInstallSettings();
  }

  async function handleExportBackup() {
    setBackupError(null);
    setBackupNotice(null);
    try {
      const res = await exportAppBackup();
      setBackupNotice(
        `Copia guardada en ${res.locationLabel} (${res.payload.sources.length} fuentes, ${res.payload.mangaList.length} series).`,
      );
      const refreshed = await readDeviceBackupIfPresent();
      if (refreshed) setDeviceBackup(refreshed);
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'No se pudo exportar la copia de seguridad.',
      );
    }
  }

  async function handleRestoreFromDeviceBackup() {
    if (!deviceBackup) return;
    setBackupError(null);
    setBackupNotice(null);
    try {
      const summary = restoreAppBackupFromJson(deviceBackup.rawJson);
      onBackupRestored?.();
      setBackupNotice(
        `Copia restaurada: ${summary.sourcesCount} fuentes y ${summary.mangaCount} series cargadas.`,
      );
      await deleteDeviceBackup();
      setDeviceBackup(null);
    } catch (err) {
      setBackupError(
        err instanceof Error ? err.message : 'No se pudo restaurar la copia del dispositivo.',
      );
    }
  }

  function handleImportBackupFile(ev: React.ChangeEvent<HTMLInputElement>) {
    const file = ev.target.files?.[0];
    ev.target.value = '';
    if (!file) return;
    setBackupError(null);
    setBackupNotice(null);
    const reader = new FileReader();
    reader.onload = () => {
      try {
        const text = typeof reader.result === 'string' ? reader.result : '';
        const summary = restoreAppBackupFromJson(text);
        onBackupRestored?.();
        setBackupNotice(
          `Copia importada: ${summary.sourcesCount} fuentes y ${summary.mangaCount} series restauradas.`,
        );
      } catch (err) {
        setBackupError(
          err instanceof Error ? err.message : 'Archivo de respaldo inválido.',
        );
      }
    };
    reader.onerror = () => {
      setBackupError('No se pudo leer el archivo seleccionado.');
    };
    reader.readAsText(file);
  }

  function isGenreLockedSensitive(genre: string): boolean {
    return sensitivePolicy.mustBlockAllSensitive && classifySensitiveLabel(genre) !== null;
  }

  function cycleGenrePref(genre: string) {
    if (isGenreLockedSensitive(genre)) return;
    const current = settings.genrePrefs[genre] ?? 'NEUTRAL';
    const next: GenrePref =
      current === 'NEUTRAL' ? 'FAVORITE' : current === 'FAVORITE' ? 'HIDDEN' : 'NEUTRAL';
    onUpdateSettings({
      ...settings,
      genrePrefs: { ...settings.genrePrefs, [genre]: next },
    });
  }

  function handleResetGenres() {
    if (!sensitivePolicy.mustBlockAllSensitive) {
      onUpdateSettings({ ...settings, genrePrefs: {} });
      return;
    }
    const lockedPrefs: Record<string, GenrePref> = {};
    for (const g of ALL_GENRES) {
      if (classifySensitiveLabel(g) !== null) {
        lockedPrefs[g] = 'HIDDEN';
      }
    }
    onUpdateSettings({ ...settings, genrePrefs: lockedPrefs });
  }

  if (section === 'settings') {
    return <SettingsTab onBack={() => onSectionChange?.('main')} />;
  }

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
            className="inline-flex shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#1A2233] px-3 py-1.5 text-xs font-semibold text-[#6EA8FF] hover:text-white"
          >
            <Puzzle className="h-3.5 w-3.5" />
            Extensiones ({installedSources.length})
            {pendingExtUpdatesCount > 0 && (
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#EF4444] px-1.5 text-[10px] font-bold tabular-nums text-white">
                {pendingExtUpdatesCount}
              </span>
            )}
          </button>
        </div>

        <div className="px-4 pt-3">
          <SourcesWorkspace
            installedSources={installedSources}
            settings={settings}
            pendingExtUpdatesCount={pendingExtUpdatesCount}
            onUpdateSettings={onUpdateSettings}
            onTogglePin={onTogglePin}
            onOpenSourcesManager={onOpenSourcesManager}
            onOpenReader={onOpenReader}
            onNotify={onNotify}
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
          <h2 className="mb-3 text-[11px] font-bold uppercase tracking-wide text-[#8A93A6]">
            Modo de app
          </h2>
          <div className="grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={() => {
                if (mode !== 'manga') setMode('manga');
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold transition ${
                mode === 'manga'
                  ? 'bg-[#2D5BFF] text-white'
                  : 'bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
              }`}
            >
              <BookOpen className="h-4 w-4" />
              Manga
            </button>
            <button
              type="button"
              onClick={() => {
                if (mode !== 'anime') setMode('anime');
              }}
              className={`inline-flex items-center justify-center gap-2 rounded-xl py-3 text-sm font-bold transition ${
                mode === 'anime'
                  ? 'bg-[#8B5CF6] text-white'
                  : 'bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
              }`}
            >
              <Clapperboard className="h-4 w-4" />
              Anime
            </button>
          </div>
          <p className="mt-2.5 text-[11px] text-[#8A93A6]">
            {mode === 'manga'
              ? 'Modo completo: RPG, releases, database, mylist, ranking, calendar y cuenta.'
              : 'Tracker anime: Added, Discover, Calendar, Upcoming y Recent.'}
          </p>
        </div>

        <button
          type="button"
          onClick={() => onSectionChange?.('settings')}
          className="flex w-full items-center justify-between gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] px-4 py-3.5 text-left transition hover:border-[#8B5CF6]/40 hover:bg-[#20293d]"
        >
          <div className="flex min-w-0 items-center gap-3">
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#A78BFA]">
              <Settings className="h-4 w-4" />
            </div>
            <div className="min-w-0">
              <p className="text-sm font-bold text-white">Settings</p>
              <p className="truncate text-xs text-[#8A93A6]">
                TMDB API Key, región de streaming y cuenta ANN
              </p>
            </div>
          </div>
          <ChevronRight className="h-4 w-4 shrink-0 text-[#8A93A6]" />
        </button>

        <div className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center overflow-hidden rounded-full border-2 border-[#6EA8FF] bg-[#0B0F1A] text-2xl font-bold text-white">
              {activeAvatarSrc ? (
                <img
                  src={activeAvatarSrc}
                  alt={user.username}
                  referrerPolicy="no-referrer"
                  onError={() => {
                    if (
                      avatarStep === 'direct' &&
                      proxyAvatarSrc &&
                      proxyAvatarSrc !== directAvatarSrc
                    ) {
                      setAvatarStep('proxy');
                    } else {
                      setAvatarStep('fallback');
                    }
                  }}
                  className="h-full w-full object-cover"
                />
              ) : (
                user.username.slice(0, 1).toUpperCase()
              )}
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
              <div className="space-y-2 border-t border-white/[0.06] bg-[#EF4444]/10 px-4 py-3 text-xs text-[#FCA5A5]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                  <span>{updateError}</span>
                </div>
                {needsInstallPerm && pendingApkPath && (
                  <div className="flex flex-wrap gap-2 pt-1">
                    <button
                      type="button"
                      onClick={handleOpenInstallPermissionSettings}
                      className="rounded-lg bg-[#FFB800] px-3 py-1.5 text-[11px] font-bold text-[#0B0F1A]"
                    >
                      Permitir apps desconocidas
                    </button>
                    <button
                      type="button"
                      onClick={() => handleRetryCachedInstall(false)}
                      className="rounded-lg bg-[#1A2233] px-3 py-1.5 text-[11px] font-semibold text-white"
                    >
                      Reintentar instalación
                    </button>
                  </div>
                )}
              </div>
            )}

            {apkConflict && pendingApkPath && (
              <div className="space-y-2.5 border-t border-[#FFB800]/30 bg-[#FFB800]/10 px-4 py-3.5 text-xs">
                <div className="flex items-start gap-2">
                  <ShieldAlert className="mt-0.5 h-4 w-4 shrink-0 text-[#FFB800]" />
                  <div className="space-y-1">
                    <p className="font-bold text-[#FFE39A]">
                      {apkConflict.conflictReason === 'signature_mismatch'
                        ? 'La firma del nuevo APK no coincide con la versión instalada'
                        : apkConflict.conflictReason === 'downgrade'
                          ? 'El APK descargado tiene un versionCode menor al instalado'
                          : 'El identificador de paquete del APK no coincide con el instalado'}
                    </p>
                    <p className="text-[11px] leading-relaxed text-[#E5D3A3]">
                      {apkConflict.conflictReason === 'signature_mismatch'
                        ? 'Android bloqueará la actualización directa con "conflicto con un paquete". Guarda una copia de seguridad local antes de desinstalar la versión actual para conservar tus fuentes, preferencias y lista.'
                        : 'Android no permite instalar este paquete encima del actual sin desinstalar primero. Exporta una copia de seguridad para no perder tus datos.'}
                    </p>
                    {apkConflict.installedCertSha256 && apkConflict.archiveCertSha256 && (
                      <p className="font-mono text-[10px] text-[#C7B37F]">
                        Instalada: {apkConflict.installedCertSha256.slice(0, 17)}… · Nueva: {apkConflict.archiveCertSha256.slice(0, 17)}…
                      </p>
                    )}
                  </div>
                </div>
                <div className="flex flex-wrap gap-2">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-[#2D5BFF] px-3 py-2 text-[11px] font-bold text-white hover:bg-[#254CE0]"
                  >
                    <HardDriveDownload className="h-3.5 w-3.5" />
                    Exportar copia de seguridad
                  </button>
                  <button
                    type="button"
                    onClick={() => handleRetryCachedInstall(true)}
                    className="rounded-lg bg-[#0B0F1A] px-3 py-2 text-[11px] font-semibold text-[#E5D3A3] hover:text-white"
                  >
                    Instalar de todos modos
                  </button>
                </div>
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
                      download={releaseCheck.assetName || 'BakaList-web.apk'}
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

            <div className="space-y-2 border-t border-white/[0.06] px-4 py-3">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="min-w-0">
                  <p className="text-xs font-semibold text-white">Copia de seguridad local</p>
                  <p className="text-[11px] text-[#8A93A6]">
                    Resguarda tus fuentes, preferencias y lista antes de reinstalar
                  </p>
                </div>
                <div className="flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={handleExportBackup}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[11px] font-semibold text-[#6EA8FF] hover:text-white"
                  >
                    <HardDriveDownload className="h-3.5 w-3.5" />
                    Exportar
                  </button>
                  <label className="inline-flex cursor-pointer items-center gap-1 rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[11px] font-semibold text-[#A3AFC4] hover:text-white">
                    <Upload className="h-3.5 w-3.5" />
                    Importar
                    <input
                      type="file"
                      accept="application/json,.json"
                      onChange={handleImportBackupFile}
                      className="sr-only"
                    />
                  </label>
                </div>
              </div>

              {deviceBackup && (
                <div className="flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#2D5BFF]/30 bg-[#2D5BFF]/10 px-3 py-2">
                  <p className="text-[11px] text-[#C7D8FF]">
                    Copia detectada ({deviceBackup.sourceLabel}) · {deviceBackup.payload.sources.length} fuentes
                  </p>
                  <button
                    type="button"
                    onClick={handleRestoreFromDeviceBackup}
                    className="rounded-lg bg-[#2D5BFF] px-2.5 py-1 text-[11px] font-bold text-white hover:bg-[#254CE0]"
                  >
                    Restaurar ahora
                  </button>
                </div>
              )}

              {backupNotice && (
                <p className="flex items-center gap-1.5 text-[11px] text-[#00D68F]">
                  <CheckCircle2 className="h-3.5 w-3.5 shrink-0" />
                  <span>{backupNotice}</span>
                </p>
              )}

              {backupError && (
                <p className="flex items-center gap-1.5 text-[11px] text-[#FCA5A5]">
                  <AlertTriangle className="h-3.5 w-3.5 shrink-0 text-[#EF4444]" />
                  <span>{backupError}</span>
                </p>
              )}
            </div>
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
              <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#6EA8FF]">
                <Puzzle className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <div className="flex flex-wrap items-center gap-2">
                  <p className="text-sm font-bold text-white">Configuración de Fuentes</p>
                  {pendingExtUpdatesCount > 0 && (
                    <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#EF4444] px-1.5 text-[10px] font-bold tabular-nums text-white">
                      {pendingExtUpdatesCount}
                    </span>
                  )}
                </div>
                <p className="truncate text-xs text-[#8A93A6]">
                  {pendingExtUpdatesCount > 0
                    ? `${pendingExtUpdatesCount} ${pendingExtUpdatesCount === 1 ? 'actualización pendiente' : 'actualizaciones pendientes'} · ${installedSources.length} instaladas`
                    : installedSources.length > 0
                      ? `${installedSources.length} instaladas · Fuente favorita editable por manga`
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

        <DownloadManager
          settings={settings}
          onUpdateSettings={onUpdateSettings}
          onOpenReader={onOpenReader}
        />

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

            <div>
              <p className="mb-1.5 text-xs text-[#8A93A6]">Lector de capítulos</p>
              <div className="grid grid-cols-2 gap-2">
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, preferNativeReader: false })}
                  className={`rounded-lg py-2 text-xs font-semibold ${
                    !settings.preferNativeReader ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                  }`}
                >
                  Web (React)
                </button>
                <button
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, preferNativeReader: true })}
                  className={`rounded-lg py-2 text-xs font-semibold ${
                    settings.preferNativeReader ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                  }`}
                >
                  Nativo (Android)
                </button>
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
              onClick={handleResetGenres}
              className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs text-[#8A93A6] hover:text-white"
            >
              Restablecer
            </button>
          </div>
          <div className="mt-2 max-h-72 space-y-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-[#1A2233] p-2">
            {ALL_GENRES.map((g) => {
              const locked = isGenreLockedSensitive(g);
              const pref: GenrePref = locked ? 'HIDDEN' : (settings.genrePrefs[g] ?? 'NEUTRAL');
              return (
                <button
                  key={g}
                  type="button"
                  disabled={locked}
                  aria-disabled={locked}
                  onClick={() => cycleGenrePref(g)}
                  className={`flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs ${
                    locked ? 'cursor-not-allowed opacity-70' : 'hover:bg-[#0B0F1A]'
                  }`}
                >
                  <span className={`font-medium ${locked ? 'text-[#8A93A6]' : 'text-white'}`}>{g}</span>
                  <div className="flex items-center gap-2">
                    {locked ? (
                      <Ban className="h-4 w-4 text-[#FF4D4D]" />
                    ) : (
                      <>
                        <Star
                          className={`h-4 w-4 ${pref === 'FAVORITE' ? 'fill-[#FFB800] text-[#FFB800]' : 'text-[#5F6B80]'}`}
                        />
                        <EyeOff className={`h-4 w-4 ${pref === 'HIDDEN' ? 'text-[#FF4D4D]' : 'text-[#5F6B80]'}`} />
                      </>
                    )}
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

    </div>
  );
}
