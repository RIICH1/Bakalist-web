import { Capacitor, registerPlugin } from '@capacitor/core';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { FileOpener } from '@capacitor-community/file-opener';
import {
  invalidateNativeExtensionCache,
  updateCachedNativeExtensionVersion,
} from '../extensionDetector';
import { isNativeRuntime } from '../nativeHttp';
import type { CatalogSourceItem, ExtensionUpdate } from '../types';
import { isTrustedExtensionApkUrl } from './extension-version-checker';

interface AutoUpdaterExtensionInstallerPlugin {
  checkInstallPermission(): Promise<{ granted: boolean }>;
  installApk(options: { path: string }): Promise<{ started: boolean; needsPermission: boolean }>;
}

const AutoUpdater = registerPlugin<AutoUpdaterExtensionInstallerPlugin>('AutoUpdater');

const EXT_UPDATES_DIR = 'ext_updates';
const INSTALLED_SOURCES_KEY = 'bakalist_installed_sources';

export interface ExtensionInstallResult {
  ok: boolean;
  launchedInstaller: boolean;
  needsPermission?: boolean;
  error?: string;
}

function buildSafeApkFilename(update: ExtensionUpdate): string {
  const safePkg = update.packageName.replace(/[^a-zA-Z0-9._-]/g, '_');
  const safeVer = update.latestVersion.replace(/[^a-zA-Z0-9._-]/g, '_');
  return `${safePkg}-v${safeVer}.apk`;
}

function persistUpdatedSourceVersion(update: ExtensionUpdate): void {
  updateCachedNativeExtensionVersion(
    update.packageName,
    update.latestVersion,
    update.latestVersionCode,
  );

  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(INSTALLED_SOURCES_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return;

    const pkgLower = update.packageName.toLowerCase();
    let changed = false;
    const next = (parsed as CatalogSourceItem[]).map((item) => {
      if (item?.pkg?.toLowerCase() !== pkgLower) return item;
      changed = true;
      return {
        ...item,
        version: update.latestVersion,
        versionCode: update.latestVersionCode ?? item.versionCode,
        apkUrl: update.apkUrl,
      };
    });

    if (changed) {
      localStorage.setItem(INSTALLED_SOURCES_KEY, JSON.stringify(next));
    }
  } catch {
    // Ignore storage quota errors
  }
}

export async function cleanupOldExtensionApks(maxAgeMs = 3600_000): Promise<void> {
  if (!isNativeRuntime()) return;
  try {
    const listing = await Filesystem.readdir({
      directory: Directory.Cache,
      path: EXT_UPDATES_DIR,
    });
    const now = Date.now();
    for (const entry of listing.files) {
      if (entry.type !== 'file' || !entry.name.toLowerCase().endsWith('.apk')) continue;
      if (!entry.mtime || now - entry.mtime > maxAgeMs) {
        await Filesystem.deleteFile({
          directory: Directory.Cache,
          path: `${EXT_UPDATES_DIR}/${entry.name}`,
        }).catch(() => undefined);
      }
    }
  } catch {
    // Directory may not exist yet
  }
}

function formatInstallerError(err: unknown): string {
  const msg =
    err instanceof Error
      ? err.message
      : typeof err === 'string'
        ? err
        : 'Error desconocido al actualizar la extensión.';
  const lower = msg.toLowerCase();

  if (
    lower.includes('permission') ||
    lower.includes('request_install_packages') ||
    lower.includes('denied') ||
    lower.includes('unknown')
  ) {
    return 'Falta el permiso "Instalar aplicaciones desconocidas" para BakaList-web en Ajustes de Android.';
  }
  if (lower.includes('timeout') || lower.includes('timed out')) {
    return 'Tiempo de espera agotado al descargar el APK desde Keiyoushi.';
  }
  if (lower.includes('network') || lower.includes('failed to connect') || lower.includes('unable to resolve')) {
    return 'Error de red al descargar el APK de la extensión.';
  }
  return msg;
}

export async function updateExtension(
  update: ExtensionUpdate,
  onProgress?: (stage: string) => void,
): Promise<ExtensionInstallResult> {
  if (!isTrustedExtensionApkUrl(update.apkUrl)) {
    return {
      ok: false,
      launchedInstaller: false,
      error: `URL de descarga no válida o no confiable para ${update.sourceName}.`,
    };
  }

  if (!isNativeRuntime()) {
    return {
      ok: false,
      launchedInstaller: false,
      error: 'La instalación directa de APKs solo está disponible dentro de la app Android.',
    };
  }

  const filename = buildSafeApkFilename(update);
  const relPath = `${EXT_UPDATES_DIR}/${filename}`;

  try {
    onProgress?.(`Descargando ${update.sourceName} v${update.latestVersion}...`);

    await Filesystem.mkdir({
      directory: Directory.Cache,
      path: EXT_UPDATES_DIR,
      recursive: true,
    }).catch(() => undefined);

    await Filesystem.deleteFile({
      directory: Directory.Cache,
      path: relPath,
    }).catch(() => undefined);

    await Filesystem.downloadFile({
      url: update.apkUrl,
      path: relPath,
      directory: Directory.Cache,
      recursive: true,
      headers: {
        Accept: 'application/vnd.android.package-archive, application/octet-stream, */*',
      },
      connectTimeout: 20000,
      readTimeout: 90000,
    });

    const stat = await Filesystem.stat({
      directory: Directory.Cache,
      path: relPath,
    }).catch(() => null);

    if (!stat || stat.size < 20_000) {
      await Filesystem.deleteFile({ directory: Directory.Cache, path: relPath }).catch(() => undefined);
      return {
        ok: false,
        launchedInstaller: false,
        error: `El APK descargado para ${update.sourceName} está vacío o incompleto.`,
      };
    }

    const uriRes = await Filesystem.getUri({
      directory: Directory.Cache,
      path: relPath,
    });

    onProgress?.(`Abriendo instalador para ${update.sourceName}...`);

    let launched = false;

    if (Capacitor.isPluginAvailable('AutoUpdater')) {
      try {
        const perm = await AutoUpdater.checkInstallPermission();
        if (!perm.granted) {
          return {
            ok: false,
            launchedInstaller: false,
            needsPermission: true,
            error: 'Activa "Instalar aplicaciones desconocidas" en Ajustes de Android y vuelve a intentarlo.',
          };
        }
        const installRes = await AutoUpdater.installApk({ path: uriRes.uri });
        if (installRes.needsPermission) {
          return {
            ok: false,
            launchedInstaller: false,
            needsPermission: true,
            error: 'Activa "Instalar aplicaciones desconocidas" en Ajustes de Android y vuelve a intentarlo.',
          };
        }
        launched = Boolean(installRes.started);
      } catch {
        // Fallback to FileOpener below
      }
    }

    if (!launched) {
      await FileOpener.open({
        filePath: uriRes.uri,
        contentType: 'application/vnd.android.package-archive',
        openWithDefault: true,
      });
      launched = true;
    }

    persistUpdatedSourceVersion(update);
    invalidateNativeExtensionCache();
    void cleanupOldExtensionApks();

    return {
      ok: true,
      launchedInstaller: launched,
    };
  } catch (err) {
    await Filesystem.deleteFile({ directory: Directory.Cache, path: relPath }).catch(() => undefined);
    return {
      ok: false,
      launchedInstaller: false,
      error: formatInstallerError(err),
    };
  }
}

export async function updateAllExtensions(
  updates: ExtensionUpdate[],
  options: {
    delayMs?: number;
    onItemStart?: (update: ExtensionUpdate, index: number, total: number) => void;
    onItemDone?: (update: ExtensionUpdate, result: ExtensionInstallResult) => void;
  } = {},
): Promise<{
  updatedPackages: string[];
  failed: Array<{ packageName: string; sourceName: string; error: string }>;
  needsPermission: boolean;
}> {
  const delayMs = options.delayMs ?? 2000;
  const updatedPackages: string[] = [];
  const failed: Array<{ packageName: string; sourceName: string; error: string }> = [];
  let needsPermission = false;

  for (let i = 0; i < updates.length; i++) {
    const ext = updates[i];
    options.onItemStart?.(ext, i, updates.length);

    const res = await updateExtension(ext);
    options.onItemDone?.(ext, res);

    if (res.ok) {
      updatedPackages.push(ext.packageName);
    } else {
      failed.push({
        packageName: ext.packageName,
        sourceName: ext.sourceName,
        error: res.error || 'No se pudo actualizar la extensión.',
      });
      if (res.needsPermission) {
        needsPermission = true;
        break;
      }
    }

    if (i < updates.length - 1) {
      await new Promise((resolve) => setTimeout(resolve, delayMs));
    }
  }

  return { updatedPackages, failed, needsPermission };
}
