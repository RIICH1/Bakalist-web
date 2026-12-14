import { Capacitor, registerPlugin } from '@capacitor/core';
import { App } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { LocalNotifications } from '@capacitor/local-notifications';
import { FileOpener } from '@capacitor-community/file-opener';
import { isNativeRuntime, requestJson } from './nativeHttp';
import { safeSetItem } from './utils/safeStorage';

interface AutoUpdaterNativePlugin {
  checkInstallPermission(): Promise<{ granted: boolean; sdkInt?: number }>;
  openInstallSettings(): Promise<{ opened: boolean }>;
  getInstalledSigningInfo(): Promise<{
    packageName: string;
    versionName: string;
    versionCode: number;
    certSha256: string;
  }>;
  inspectApk(options: { path: string }): Promise<{
    installedPackageName: string;
    archivePackageName: string;
    packageMatches: boolean;
    installedVersionCode: number;
    archiveVersionCode: number;
    archiveVersionName: string;
    isDowngrade: boolean;
    signatureKnown: boolean;
    signatureMatches: boolean;
    installedCertSha256: string;
    archiveCertSha256: string;
  }>;
  installApk(options: { path: string }): Promise<{
    started: boolean;
    needsPermission: boolean;
  }>;
}

const AutoUpdater = registerPlugin<AutoUpdaterNativePlugin>('AutoUpdater');

export function isNativeAutoUpdaterAvailable(): boolean {
  return isNativeRuntime() && Capacitor.isPluginAvailable('AutoUpdater');
}

const ENV_META = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const LAST_DOWNLOAD_META_KEY = 'bakalist_apk_download_meta';
const NOTIFIED_TAG_KEY = 'bakalist_last_notified_release';
const UPDATES_SUBDIR = 'updates';
const UPDATE_CHANNEL_ID = 'bakalist_updates';
const UPDATE_NOTIFICATION_ID = 1001;

export const GITHUB_REPO = 'RIICH1/Bakalist-web';

export interface InstalledAppMeta {
  version: string;
  build: string;
  buildDate: string | null;
  packageId: string;
  isNative: boolean;
}

export interface ReleaseCheckResult {
  repo: string;
  installedVersion: string;
  latestVersion: string;
  tagName: string;
  releaseName: string;
  publishedAt: string | null;
  releaseNotes: string;
  downloadUrl: string | null;
  assetName: string | null;
  assetSizeBytes: number | null;
  hasUpdate: boolean;
}

export interface ResidualFilesInfo {
  count: number;
  totalBytes: number;
  files: string[];
}

interface GithubReleaseApi {
  tag_name?: string;
  name?: string;
  published_at?: string;
  body?: string;
  draft?: boolean;
  prerelease?: boolean;
  assets?: Array<{
    name?: string;
    size?: number;
    browser_download_url?: string;
    content_type?: string;
  }>;
}

export function normalizeVersionTuple(raw: string): number[] {
  const match = raw.match(/\d+(?:\.\d+)*/);
  if (!match) return [0];
  return match[0]
    .split('.')
    .map((n) => Number.parseInt(n, 10))
    .map((n) => (Number.isFinite(n) ? n : 0));
}

export function formatVersionDisplay(raw: string): string {
  const clean = raw.trim().replace(/^BakaList-web\s+/i, '');
  if (!clean) return 'v1.0.0';
  return clean.startsWith('v') || clean.startsWith('V') ? clean : `v${clean}`;
}

export function formatBuildDateDisplay(isoDate: string | null | undefined): string | null {
  if (!isoDate) return null;
  const parsed = new Date(isoDate);
  if (Number.isNaN(parsed.getTime())) return null;
  return parsed.toLocaleDateString('es-ES', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

export function compareVersions(installed: string, candidate: string): number {
  const a = normalizeVersionTuple(installed);
  const b = normalizeVersionTuple(candidate);
  const len = Math.max(a.length, b.length);
  for (let i = 0; i < len; i++) {
    const va = a[i] ?? 0;
    const vb = b[i] ?? 0;
    if (va < vb) return -1;
    if (va > vb) return 1;
  }
  return 0;
}

export async function getInstalledAppMeta(): Promise<InstalledAppMeta> {
  const fallbackVersion = (ENV_META.VITE_APP_VERSION || '1.0.0').replace(/^v/i, '').trim();
  const fallbackBuild = (ENV_META.VITE_APP_BUILD || '1').trim();
  const buildDate = (ENV_META.VITE_APP_BUILD_DATE || '').trim() || null;
  const isNative = isNativeRuntime();

  if (isNative) {
    try {
      const info = await App.getInfo();
      return {
        version: (info.version || fallbackVersion).replace(/^v/i, '').trim(),
        build: info.build || fallbackBuild,
        buildDate,
        packageId: info.id || 'com.riichi.bakalist.web',
        isNative: true,
      };
    } catch {
      // Fallback to injected build metadata
    }
  }

  return {
    version: fallbackVersion,
    build: fallbackBuild,
    buildDate,
    packageId: 'com.riichi.bakalist.web',
    isNative,
  };
}

function pickBestRelease(list: GithubReleaseApi[]): GithubReleaseApi | null {
  const published = list.filter((item) => !item.draft && Boolean(item.tag_name || item.name));
  if (published.length === 0) return null;
  const withApk = published.find((item) =>
    (item.assets ?? []).some((a) => /\.apk$/i.test(a.name || '')),
  );
  return withApk ?? published[0];
}

const TRUSTED_DOWNLOAD_HOSTS = new Set([
  'github.com',
  'objects.githubusercontent.com',
  'release-assets.githubusercontent.com',
  'github-releases.githubusercontent.com',
]);

export function isTrustedGithubDownloadUrl(raw?: string | null): boolean {
  if (!raw) return false;
  try {
    const parsed = new URL(raw.trim());
    if (parsed.protocol !== 'https:') return false;
    const host = parsed.hostname.toLowerCase();
    if (!TRUSTED_DOWNLOAD_HOSTS.has(host)) return false;
    if (host === 'github.com') {
      return parsed.pathname.toLowerCase().startsWith(`/${GITHUB_REPO.toLowerCase()}/`);
    }
    return true;
  } catch {
    return false;
  }
}

export async function checkGithubLatestRelease(): Promise<ReleaseCheckResult> {
  const installed = await getInstalledAppMeta();
  const headers = {
    Accept: 'application/vnd.github+json',
  };

  let release: GithubReleaseApi | null = null;

  try {
    release = await requestJson<GithubReleaseApi>(
      `https://api.github.com/repos/${GITHUB_REPO}/releases/latest`,
      { headers, timeoutMs: 12000 },
    );
  } catch {
    // Fallback to /releases when no release is explicitly marked as latest
    const list = await requestJson<GithubReleaseApi[]>(
      `https://api.github.com/repos/${GITHUB_REPO}/releases?per_page=10`,
      { headers, timeoutMs: 12000 },
    );
    release = Array.isArray(list) ? pickBestRelease(list) : null;
  }

  if (!release) {
    throw new Error('No se encontraron releases publicados en RIICH1/Bakalist-web.');
  }

  const tagName = (release.tag_name || release.name || '').trim();
  if (!tagName) {
    throw new Error('GitHub Releases no devolvió un tag de versión válido.');
  }

  const apkAsset =
    (release.assets ?? []).find((a) => /BakaList.*\.apk$/i.test(a.name || '')) ??
    (release.assets ?? []).find((a) => /\.apk$/i.test(a.name || ''));

  const rawDownloadUrl = apkAsset?.browser_download_url ?? null;
  const downloadUrl = isTrustedGithubDownloadUrl(rawDownloadUrl) ? rawDownloadUrl : null;

  const latestClean = tagName.replace(/^v/i, '').trim();
  const hasUpdate = compareVersions(installed.version, latestClean) < 0;

  return {
    repo: GITHUB_REPO,
    installedVersion: installed.version,
    latestVersion: latestClean,
    tagName,
    releaseName: release.name || tagName,
    publishedAt: release.published_at ?? null,
    releaseNotes: release.body ?? '',
    downloadUrl,
    assetName: apkAsset?.name ?? null,
    assetSizeBytes: typeof apkAsset?.size === 'number' ? apkAsset.size : null,
    hasUpdate,
  };
}

export async function notifyUpdateAvailableLocal(release: ReleaseCheckResult): Promise<void> {
  if (!isNativeRuntime() || !release.hasUpdate) return;
  try {
    if (localStorage.getItem(NOTIFIED_TAG_KEY) === release.tagName) return;

    let perm = await LocalNotifications.checkPermissions();
    if (perm.display === 'prompt' || perm.display === 'prompt-with-rationale') {
      perm = await LocalNotifications.requestPermissions();
    }
    if (perm.display !== 'granted') return;

    await LocalNotifications.createChannel({
      id: UPDATE_CHANNEL_ID,
      name: 'Actualizaciones de BakaList-web',
      description: 'Avisos cuando hay una nueva versión disponible en GitHub Releases',
      importance: 4,
      visibility: 1,
    }).catch(() => undefined);

    await LocalNotifications.schedule({
      notifications: [
        {
          id: UPDATE_NOTIFICATION_ID,
          title: `Nueva actualización disponible (${formatVersionDisplay(release.latestVersion)})`,
          body: 'Toca para abrir Acerca de y descargar el nuevo APK.',
          channelId: UPDATE_CHANNEL_ID,
          extra: { action: 'update', tagName: release.tagName },
        },
      ],
    });

    localStorage.setItem(NOTIFIED_TAG_KEY, release.tagName);
  } catch {
    // Non-fatal if device disables notifications
  }
}

export async function subscribeUpdateNotificationTap(onTap: () => void): Promise<() => void> {
  if (!isNativeRuntime()) return () => undefined;
  try {
    const handle = await LocalNotifications.addListener(
      'localNotificationActionPerformed',
      (event) => {
        if (event.notification?.id === UPDATE_NOTIFICATION_ID) {
          onTap();
        }
      },
    );
    return () => {
      handle.remove().catch(() => undefined);
    };
  } catch {
    return () => undefined;
  }
}

export async function cleanupResidualApks(): Promise<ResidualFilesInfo> {
  if (!isNativeRuntime()) {
    localStorage.removeItem(LAST_DOWNLOAD_META_KEY);
    return { count: 0, totalBytes: 0, files: [] };
  }

  const deleted: string[] = [];
  let freedBytes = 0;

  for (const dir of [Directory.Cache, Directory.ExternalCache]) {
    try {
      const res = await Filesystem.readdir({ directory: dir, path: UPDATES_SUBDIR });
      for (const entry of res.files) {
        if (entry.type === 'file' && entry.name.toLowerCase().endsWith('.apk')) {
          const relPath = `${UPDATES_SUBDIR}/${entry.name}`;
          await Filesystem.deleteFile({ directory: dir, path: relPath }).catch(() => undefined);
          deleted.push(relPath);
          freedBytes += entry.size || 0;
        }
      }
    } catch {
      // Directory doesn't exist
    }
  }

  localStorage.removeItem(LAST_DOWNLOAD_META_KEY);
  return { count: deleted.length, totalBytes: freedBytes, files: deleted };
}

export async function autoCleanupResidualApksOnStartup(): Promise<number> {
  if (!isNativeRuntime()) return 0;
  try {
    const rawMeta = localStorage.getItem(LAST_DOWNLOAD_META_KEY);
    if (!rawMeta) {
      const now = Date.now();
      let removed = 0;
      for (const dir of [Directory.Cache, Directory.ExternalCache]) {
        try {
          const listing = await Filesystem.readdir({ directory: dir, path: UPDATES_SUBDIR });
          for (const entry of listing.files) {
            if (entry.type === 'file' && entry.name.toLowerCase().endsWith('.apk')) {
              const ageMs = now - (entry.mtime || 0);
              if (!entry.mtime || ageMs > 2 * 3600_000) {
                await Filesystem.deleteFile({
                  directory: dir,
                  path: `${UPDATES_SUBDIR}/${entry.name}`,
                }).catch(() => undefined);
                removed++;
              }
            }
          }
        } catch {
          // Ignore missing dir
        }
      }
      return removed;
    }

    const parsed = JSON.parse(rawMeta) as { version?: string; downloadedAt?: number };
    const installed = await getInstalledAppMeta();
    const expired = parsed.downloadedAt ? Date.now() - parsed.downloadedAt > 6 * 3600_000 : true;
    const alreadyApplied = parsed.version
      ? compareVersions(installed.version, parsed.version) >= 0
      : false;

    if (alreadyApplied || expired) {
      const res = await cleanupResidualApks();
      return res.count;
    }
  } catch {
    // Non-fatal startup cleanup
  }
  return 0;
}

function formatUpdaterError(err: unknown, phase: 'download' | 'install'): string {
  const rawMsg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Error inesperado durante la actualización.';
  const lower = rawMsg.toLowerCase();

  if (phase === 'install') {
    if (
      lower.includes('unknown') ||
      lower.includes('permission') ||
      lower.includes('request_install_packages') ||
      lower.includes('install_packages') ||
      lower.includes('securityexception') ||
      lower.includes('denied') ||
      lower.includes('desconocid')
    ) {
      return 'Falta el permiso "Instalar aplicaciones desconocidas". Actívalo para BakaList-web en Ajustes de Android y vuelve a pulsar Descargar actualización.';
    }
    if (
      lower.includes('conflict') ||
      lower.includes('incompatible') ||
      lower.includes('signature') ||
      lower.includes('downgrade')
    ) {
      return 'Conflicto de paquete al instalar: la compilación previa tiene una firma o versionCode incompatible.';
    }
    if (lower.includes('activity') || lower.includes('no application') || lower.includes('not found')) {
      return 'No se pudo abrir el instalador nativo de Android para el archivo APK.';
    }
    return `No se pudo iniciar el instalador de Android (${rawMsg}). Verifica el permiso "Instalar aplicaciones desconocidas".`;
  }

  if (lower.includes('timeout') || lower.includes('timed out') || lower.includes('abort')) {
    return 'Tiempo de espera agotado al descargar el APK desde GitHub. Revisa tu conexión e inténtalo de nuevo.';
  }
  if (lower.includes('unable to resolve host') || lower.includes('failed to connect') || lower.includes('network')) {
    return 'Sin conexión de red al descargar el APK desde GitHub Releases.';
  }
  return `No se pudo descargar el APK (${rawMsg}).`;
}

export type ApkConflictReason = 'signature_mismatch' | 'package_mismatch' | 'downgrade';

export interface ApkInspectionResult {
  installedPackageName: string;
  archivePackageName: string;
  packageMatches: boolean;
  installedVersionCode: number;
  archiveVersionCode: number;
  archiveVersionName: string;
  isDowngrade: boolean;
  signatureKnown: boolean;
  signatureMatches: boolean;
  installedCertSha256: string;
  archiveCertSha256: string;
  conflictReason: ApkConflictReason | null;
}

export interface ApkInstallLaunchResult {
  status: 'launched' | 'needs_permission' | 'conflict';
  filePath: string;
  inspection?: ApkInspectionResult | null;
}

export async function checkInstallUnknownAppsPermission(): Promise<{
  granted: boolean;
  supported: boolean;
}> {
  if (!isNativeAutoUpdaterAvailable()) {
    return { granted: true, supported: false };
  }
  try {
    const res = await AutoUpdater.checkInstallPermission();
    return { granted: Boolean(res.granted), supported: true };
  } catch {
    return { granted: true, supported: false };
  }
}

export async function openUnknownAppsInstallSettings(): Promise<boolean> {
  if (!isNativeAutoUpdaterAvailable()) return false;
  try {
    const res = await AutoUpdater.openInstallSettings();
    return Boolean(res.opened);
  } catch {
    return false;
  }
}

export async function getInstalledSigningFingerprint(): Promise<string | null> {
  if (!isNativeAutoUpdaterAvailable()) return null;
  try {
    const info = await AutoUpdater.getInstalledSigningInfo();
    return info.certSha256 || null;
  } catch {
    return null;
  }
}

export async function inspectApkBeforeInstall(filePath: string): Promise<ApkInspectionResult | null> {
  if (!isNativeAutoUpdaterAvailable() || !filePath) return null;
  try {
    const raw = await AutoUpdater.inspectApk({ path: filePath });
    let conflictReason: ApkConflictReason | null = null;
    if (!raw.packageMatches) {
      conflictReason = 'package_mismatch';
    } else if (raw.signatureKnown && !raw.signatureMatches) {
      conflictReason = 'signature_mismatch';
    } else if (raw.isDowngrade) {
      conflictReason = 'downgrade';
    }
    return {
      ...raw,
      conflictReason,
    };
  } catch {
    return null;
  }
}

export async function installCachedApk(params: {
  filePath: string;
  allowConflictInstall?: boolean;
}): Promise<ApkInstallLaunchResult> {
  const { filePath, allowConflictInstall = false } = params;

  if (!isNativeRuntime()) {
    throw new Error(
      'La instalación directa de APK solo está disponible dentro de la app Android (APK).',
    );
  }

  const inspection = await inspectApkBeforeInstall(filePath);
  if (inspection?.conflictReason && !allowConflictInstall) {
    return {
      status: 'conflict',
      filePath,
      inspection,
    };
  }

  if (isNativeAutoUpdaterAvailable()) {
    try {
      const res = await AutoUpdater.installApk({ path: filePath });
      if (res.needsPermission) {
        return {
          status: 'needs_permission',
          filePath,
          inspection,
        };
      }
      if (res.started) {
        return {
          status: 'launched',
          filePath,
          inspection,
        };
      }
    } catch {
      // Fall back to FileOpener below
    }
  }

  try {
    await FileOpener.open({
      filePath,
      contentType: 'application/vnd.android.package-archive',
      openWithDefault: true,
    });
    return {
      status: 'launched',
      filePath,
      inspection,
    };
  } catch (err) {
    throw new Error(formatUpdaterError(err, 'install'));
  }
}

export async function downloadAndLaunchApkInstaller(params: {
  downloadUrl: string;
  assetName?: string | null;
  targetVersion: string;
  allowConflictInstall?: boolean;
  onProgress?: (percent: number, stage: string) => void;
}): Promise<ApkInstallLaunchResult> {
  const { downloadUrl, assetName, targetVersion, allowConflictInstall = false, onProgress } = params;

  if (!isNativeRuntime()) {
    throw new Error(
      'La descarga e instalación directa de APK solo está disponible dentro de la app Android (APK).',
    );
  }

  if (!isTrustedGithubDownloadUrl(downloadUrl)) {
    throw new Error('La URL de descarga del APK no pertenece al repositorio oficial.');
  }

  onProgress?.(0, 'Preparando descarga...');
  await cleanupResidualApks();

  const safeName = (assetName || `BakaList-web-${targetVersion}.apk`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const relPath = `${UPDATES_SUBDIR}/${safeName}`;

  await Filesystem.mkdir({
    directory: Directory.Cache,
    path: UPDATES_SUBDIR,
    recursive: true,
  }).catch(() => undefined);

  onProgress?.(2, 'Descargando APK...');

  const handle = await Filesystem.addListener('progress', (ev) => {
    if (ev.url === downloadUrl || !ev.url) {
      if (ev.contentLength > 0) {
        const pct = Math.min(99, Math.max(1, Math.round((ev.bytes / ev.contentLength) * 100)));
        onProgress?.(pct, `Descargando (${pct}%)...`);
      } else if (ev.bytes > 0) {
        const mb = (ev.bytes / (1024 * 1024)).toFixed(1);
        onProgress?.(50, `Descargando (${mb} MB)...`);
      }
    }
  });

  try {
    await Filesystem.downloadFile({
      url: downloadUrl,
      path: relPath,
      directory: Directory.Cache,
      progress: true,
      recursive: true,
      headers: {
        Accept: 'application/vnd.android.package-archive, application/octet-stream, */*',
      },
      connectTimeout: 20000,
      readTimeout: 120000,
    });
  } catch (err) {
    void cleanupResidualApks();
    throw new Error(formatUpdaterError(err, 'download'));
  } finally {
    await handle.remove().catch(() => undefined);
  }

  const stat = await Filesystem.stat({ directory: Directory.Cache, path: relPath }).catch(() => null);
  if (!stat || stat.size < 100_000) {
    void cleanupResidualApks();
    throw new Error('El archivo descargado no parece un APK válido o quedó incompleto.');
  }

  const uriRes = await Filesystem.getUri({
    directory: Directory.Cache,
    path: relPath,
  });

  safeSetItem(
    LAST_DOWNLOAD_META_KEY,
    JSON.stringify({ version: targetVersion, downloadedAt: Date.now(), path: relPath }),
  );

  onProgress?.(100, 'Verificando firma y permisos de Android...');

  return installCachedApk({
    filePath: uriRes.uri,
    allowConflictInstall,
  });
}
