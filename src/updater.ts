import { App } from '@capacitor/app';
import { Directory, Filesystem } from '@capacitor/filesystem';
import { FileOpener } from '@capacitor-community/file-opener';
import { isNativeRuntime, requestJson } from './nativeHttp';

const ENV_META = (import.meta as unknown as { env?: Record<string, string | undefined> }).env ?? {};
const LAST_DOWNLOAD_META_KEY = 'bakalist_apk_download_meta';
const UPDATES_SUBDIR = 'updates';

export interface InstalledAppMeta {
  version: string;
  build: string;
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

export function getDefaultGithubRepo(): string {
  return (ENV_META.VITE_GITHUB_REPO || '').trim();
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
  const fallbackVersion = (ENV_META.VITE_APP_VERSION || '1.0.0').replace(/^v/i, '');
  const fallbackBuild = ENV_META.VITE_APP_BUILD || '1';
  const isNative = isNativeRuntime();

  if (isNative) {
    try {
      const info = await App.getInfo();
      return {
        version: (info.version || fallbackVersion).replace(/^v/i, ''),
        build: info.build || fallbackBuild,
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
    packageId: 'com.riichi.bakalist.web',
    isNative,
  };
}

export async function checkGithubLatestRelease(repoInput: string): Promise<ReleaseCheckResult> {
  const cleanRepo = repoInput
    .trim()
    .replace(/^https?:\/\/github\.com\//i, '')
    .replace(/\.git$/i, '')
    .replace(/^\/+|\/+$/g, '');

  if (!/^[^/\s]+\/[^/\s]+$/.test(cleanRepo)) {
    throw new Error('Ingresa el repositorio en formato usuario/repositorio (ej. tuusuario/BakaList-web).');
  }

  const installed = await getInstalledAppMeta();

  interface GithubReleaseApi {
    tag_name?: string;
    name?: string;
    published_at?: string;
    body?: string;
    assets?: Array<{
      name?: string;
      size?: number;
      browser_download_url?: string;
      content_type?: string;
    }>;
  }

  const release = await requestJson<GithubReleaseApi>(
    `https://api.github.com/repos/${cleanRepo}/releases/latest`,
    {
      headers: {
        Accept: 'application/vnd.github+json',
      },
      timeoutMs: 12000,
    },
  );

  const tagName = release.tag_name || release.name || '';
  if (!tagName) {
    throw new Error('GitHub Releases no devolvió un tag de versión válido.');
  }

  const apkAsset =
    (release.assets ?? []).find((a) => /BakaList.*\.apk$/i.test(a.name || '')) ??
    (release.assets ?? []).find((a) => /\.apk$/i.test(a.name || ''));

  const latestClean = tagName.replace(/^v/i, '').trim();
  const hasUpdate = compareVersions(installed.version, latestClean) < 0;

  return {
    repo: cleanRepo,
    installedVersion: installed.version,
    latestVersion: latestClean,
    tagName,
    releaseName: release.name || tagName,
    publishedAt: release.published_at ?? null,
    releaseNotes: release.body ?? '',
    downloadUrl: apkAsset?.browser_download_url ?? null,
    assetName: apkAsset?.name ?? null,
    assetSizeBytes: typeof apkAsset?.size === 'number' ? apkAsset.size : null,
    hasUpdate,
  };
}

export async function listResidualApks(): Promise<ResidualFilesInfo> {
  if (!isNativeRuntime()) {
    return { count: 0, totalBytes: 0, files: [] };
  }

  const files: string[] = [];
  let totalBytes = 0;

  for (const dir of [Directory.Cache, Directory.ExternalCache]) {
    try {
      const res = await Filesystem.readdir({ directory: dir, path: UPDATES_SUBDIR });
      for (const entry of res.files) {
        if (entry.type === 'file' && entry.name.toLowerCase().endsWith('.apk')) {
          files.push(`${UPDATES_SUBDIR}/${entry.name}`);
          totalBytes += entry.size || 0;
        }
      }
    } catch {
      // Directory may not exist yet
    }
  }

  return { count: files.length, totalBytes, files };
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
      // Clean any orphaned APKs older than 12 hours
      const now = Date.now();
      let removed = 0;
      for (const dir of [Directory.Cache, Directory.ExternalCache]) {
        try {
          const listing = await Filesystem.readdir({ directory: dir, path: UPDATES_SUBDIR });
          for (const entry of listing.files) {
            if (entry.type === 'file' && entry.name.toLowerCase().endsWith('.apk')) {
              const ageMs = now - (entry.mtime || 0);
              if (!entry.mtime || ageMs > 12 * 3600_000) {
                await Filesystem.deleteFile({ directory: dir, path: `${UPDATES_SUBDIR}/${entry.name}` }).catch(
                  () => undefined,
                );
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
    const expired = parsed.downloadedAt ? Date.now() - parsed.downloadedAt > 24 * 3600_000 : true;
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

export async function downloadAndLaunchApkInstaller(params: {
  downloadUrl: string;
  assetName?: string | null;
  targetVersion: string;
  onProgress?: (percent: number, stage: string) => void;
}): Promise<{ filePath: string }> {
  const { downloadUrl, assetName, targetVersion, onProgress } = params;

  if (!isNativeRuntime()) {
    throw new Error(
      'La descarga e instalación directa de APK solo está disponible dentro de la app Android (APK). En navegador web puedes descargarla desde GitHub Releases.',
    );
  }

  onProgress?.(0, 'Limpiando descargas anteriores...');
  await cleanupResidualApks();

  const safeName = (assetName || `BakaList-web-${targetVersion}.apk`).replace(/[^a-zA-Z0-9._-]/g, '_');
  const relPath = `${UPDATES_SUBDIR}/${safeName}`;

  await Filesystem.mkdir({
    directory: Directory.Cache,
    path: UPDATES_SUBDIR,
    recursive: true,
  }).catch(() => undefined);

  onProgress?.(2, 'Descargando APK desde GitHub Releases...');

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
  } finally {
    await handle.remove();
  }

  const stat = await Filesystem.stat({ directory: Directory.Cache, path: relPath });
  if (!stat || stat.size < 100_000) {
    await cleanupResidualApks();
    throw new Error('El archivo descargado no parece un APK válido (tamaño insuficiente).');
  }

  const uriRes = await Filesystem.getUri({
    directory: Directory.Cache,
    path: relPath,
  });

  localStorage.setItem(
    LAST_DOWNLOAD_META_KEY,
    JSON.stringify({ version: targetVersion, downloadedAt: Date.now(), path: relPath }),
  );

  onProgress?.(100, 'Abriendo instalador de Android...');

  await FileOpener.open({
    filePath: uriRes.uri,
    contentType: 'application/vnd.android.package-archive',
    openWithDefault: true,
  });

  return { filePath: uriRes.uri };
}
