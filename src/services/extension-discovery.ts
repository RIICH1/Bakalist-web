import {
  cleanExtensionAppLabel,
  getNativeInstalledExtensions,
  type NativeDetectedExtension,
} from '../extensionDetector';
import { isNativeRuntime } from '../nativeHttp';
import type { CatalogSourceItem } from '../types';
import {
  inspectExtensionApk,
  isNativeExtensionRuntimeAvailable,
  listLoadedNativeExtensions,
  loadExtensionApk,
  pickBestLoadedSource,
  verifyNativeRuntime,
  type NativeRuntimeSourceInfo,
  type NativeVerifyRuntimeResult,
} from './extension-runtime';

export interface ResolvedNativeExtension {
  packageName: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
  appName: string;
  lang: string;
  versionName: string;
}

const SLUG_ALIASES: Record<string, string[]> = {
  zonatmo: ['tmofans', 'tumangaonline', 'lectortmo', 'zonatmo'],
  tmofans: ['zonatmo', 'tumangaonline', 'lectortmo'],
  olympus: ['olympusscanlation', 'olympusbiblioteca', 'olympus'],
  lectortmo: ['tmofans', 'tumangaonline', 'zonatmo'],
  mangasin: ['mangasin', 'mangas'],
  mangain: ['mangain', 'mangaindo'],
  tmohentai: ['tmohentai', 'tmoh'],
};

function normalizeNameKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(?:tachiyomi|mihon|keiyoushi|aniyomi)\s*:\s*/i, '')
    .replace(/[^a-z0-9]/g, '');
}

function extractHostSlug(rawUrl?: string): string {
  if (!rawUrl) return '';
  try {
    const host = new URL(rawUrl).hostname.replace(/^www\./, '').toLowerCase();
    return host.split('.')[0] || host;
  } catch {
    return '';
  }
}

function getCandidateSlugs(hint: {
  sourceId?: string;
  sourceName?: string;
  pkg?: string;
  baseUrl?: string;
}): string[] {
  const out = new Set<string>();
  const addWithAliases = (raw?: string) => {
    const k = normalizeNameKey(raw || '');
    if (!k) return;
    out.add(k);
    const aliases = SLUG_ALIASES[k];
    if (aliases) {
      for (const a of aliases) out.add(a);
    }
  };
  addWithAliases(hint.sourceId);
  addWithAliases(hint.sourceName);
  const pkgTail = (hint.pkg || '').split('.').pop();
  addWithAliases(pkgTail);
  addWithAliases(extractHostSlug(hint.baseUrl));
  return Array.from(out);
}

function matchInstalledExtensionByHint(
  installed: NativeDetectedExtension[],
  hint: {
    sourceId?: string;
    pkg?: string;
    sourceName?: string;
    lang?: string;
    baseUrl?: string;
  },
): NativeDetectedExtension | undefined {
  if (installed.length === 0) return undefined;

  const pkgHint = (hint.pkg || '').trim().toLowerCase();
  const idHint = (hint.sourceId || '').trim().toLowerCase();
  const langHint = (hint.lang || '').trim().toLowerCase();

  if (pkgHint) {
    const directPkg = installed.find((ext) => ext.packageName.toLowerCase() === pkgHint);
    if (directPkg) return directPkg;
  }
  if (idHint && idHint.includes('.')) {
    const idPkg = installed.find((ext) => ext.packageName.toLowerCase() === idHint);
    if (idPkg) return idPkg;
  }

  const candidateSlugs = getCandidateSlugs(hint);
  if (candidateSlugs.length === 0) return undefined;

  const candidates = installed.filter((ext) => {
    const appKey = normalizeNameKey(cleanExtensionAppLabel(ext.appName, ext.sourceName));
    const srcKey = normalizeNameKey(ext.sourceName);
    const pkgTailKey = normalizeNameKey(ext.packageName.split('.').pop() || '');
    return candidateSlugs.some(
      (slug) => appKey === slug || srcKey === slug || pkgTailKey === slug,
    );
  });

  if (candidates.length === 0) return undefined;
  if (candidates.length === 1) return candidates[0];

  return (
    candidates.find((c) => c.sourceLang.toLowerCase() === langHint) ||
    candidates.find((c) => langHint === 'es' && c.sourceLang.toLowerCase().startsWith('es')) ||
    candidates.find((c) => c.sourceLang.toLowerCase() === 'all') ||
    candidates[0]
  );
}

export async function discoverSourceClass(params: {
  packageName?: string;
  apkPath?: string;
}): Promise<{
  packageName: string;
  apkPath: string;
  sourceClassName: string;
  sourceClassNames: string[];
} | null> {
  if (!isNativeExtensionRuntimeAvailable()) return null;
  try {
    const info = await inspectExtensionApk(params);
    return {
      packageName: info.packageName,
      apkPath: info.apkPath,
      sourceClassName: info.sourceClassName,
      sourceClassNames: info.sourceClassNames ?? [],
    };
  } catch {
    return null;
  }
}

export async function resolveInstalledNativeExtension(hint: {
  sourceId?: string;
  pkg?: string;
  sourceName?: string;
  lang?: string;
  baseUrl?: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
}): Promise<ResolvedNativeExtension | null> {
  if (!isNativeRuntime()) return null;

  // Fast path if the caller already carries explicit APK metadata
  if (hint.pkg && hint.apkPath) {
    return {
      packageName: hint.pkg,
      apkPath: hint.apkPath,
      sourceClassName: hint.sourceClassName,
      nativeSourceId: hint.nativeSourceId,
      appName: hint.sourceName || hint.pkg,
      lang: hint.lang || 'all',
      versionName: '',
    };
  }

  const installed = await getNativeInstalledExtensions(false);
  if (installed.length === 0) return null;

  const matched = matchInstalledExtensionByHint(installed, hint);
  if (matched) {
    return {
      packageName: matched.packageName,
      apkPath: hint.apkPath || matched.apkPath,
      sourceClassName: hint.sourceClassName || matched.sourceClassName,
      nativeSourceId: hint.nativeSourceId,
      appName: cleanExtensionAppLabel(matched.appName, matched.sourceName),
      lang: matched.sourceLang,
      versionName: matched.versionName,
    };
  }

  // Secondary check against already-loaded sources in DexClassLoader by host/name
  if (hint.baseUrl) {
    const targetHost = extractHostSlug(hint.baseUrl);
    if (targetHost) {
      const loadedSources = await listLoadedNativeExtensions().catch(() => []);
      const hostMatch = loadedSources.find(
        (s) => extractHostSlug(s.baseUrl) === targetHost,
      );
      if (hostMatch) {
        return {
          packageName: hostMatch.packageName,
          apkPath: hostMatch.apkPath,
          sourceClassName: hostMatch.className,
          nativeSourceId: hostMatch.sourceId,
          appName: hostMatch.name,
          lang: hostMatch.lang,
          versionName: '',
        };
      }
    }
  }

  return null;
}

export async function ensureNativeRuntimeSourceLoaded(hint: {
  sourceId?: string;
  pkg?: string;
  sourceName?: string;
  lang?: string;
  baseUrl?: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
}): Promise<{
  resolved: ResolvedNativeExtension;
  source: NativeRuntimeSourceInfo;
} | null> {
  if (!isNativeExtensionRuntimeAvailable()) return null;

  const resolved = await resolveInstalledNativeExtension(hint);
  if (!resolved) {
    console.log('[Native] No installed APK found for source:', {
      sourceId: hint.sourceId,
      sourceName: hint.sourceName,
      pkg: hint.pkg,
    });
    return null;
  }

  const loadRes = await loadExtensionApk({
    packageName: resolved.packageName,
    apkPath: resolved.apkPath,
    className: resolved.sourceClassName,
  });

  const bestSource = pickBestLoadedSource(loadRes.sources, {
    nativeSourceId: resolved.nativeSourceId,
    sourceId: hint.sourceId,
    sourceName: hint.sourceName || resolved.appName,
    lang: hint.lang || resolved.lang,
    baseUrl: hint.baseUrl,
  });

  if (!bestSource) return null;
  return { resolved, source: bestSource };
}

export async function preloadAllInstalledNativeExtensions(
  forceReload = false,
): Promise<{
  verify: NativeVerifyRuntimeResult;
  totalApks: number;
  loadedPackages: number;
  loadedSources: number;
  failedPackages: Array<{ packageName: string; appName: string; error: string }>;
  durationMs: number;
}> {
  const started = Date.now();
  const verify = await verifyNativeRuntime();
  const installed = await getNativeInstalledExtensions(true);

  let loadedPackages = 0;
  let loadedSources = 0;
  const failedPackages: Array<{ packageName: string; appName: string; error: string }> = [];

  for (const ext of installed) {
    try {
      const res = await loadExtensionApk({
        packageName: ext.packageName,
        apkPath: ext.apkPath,
        className: ext.sourceClassName,
        forceReload,
      });
      loadedPackages += 1;
      loadedSources += res.sources.length;
    } catch (err) {
      failedPackages.push({
        packageName: ext.packageName,
        appName: cleanExtensionAppLabel(ext.appName, ext.sourceName),
        error: err instanceof Error ? err.message : String(err || 'Error desconocido'),
      });
    }
  }

  const durationMs = Date.now() - started;
  console.log(
    `[Native] Verification summary: ${loadedPackages}/${installed.length} APKs loaded (${loadedSources} sources), ${failedPackages.length} failed in ${durationMs}ms`,
  );

  return {
    verify,
    totalApks: installed.length,
    loadedPackages,
    loadedSources,
    failedPackages,
    durationMs,
  };
}

export async function enrichSourcesWithNativeApkMetadata(
  sources: CatalogSourceItem[],
  forceRefresh = false,
): Promise<{ items: CatalogSourceItem[]; changed: boolean }> {
  if (!isNativeRuntime() || sources.length === 0) {
    return { items: sources, changed: false };
  }

  const installed = await getNativeInstalledExtensions(forceRefresh);
  if (installed.length === 0) {
    const anyHad = sources.some((s) => s.hasNativeApk);
    if (!anyHad) return { items: sources, changed: false };
    return {
      items: sources.map((s) =>
        s.hasNativeApk
          ? { ...s, hasNativeApk: false }
          : s,
      ),
      changed: true,
    };
  }

  let changed = false;
  const next = sources.map((src) => {
    const match = matchInstalledExtensionByHint(installed, {
      sourceId: src.id,
      pkg: src.pkg,
      sourceName: src.name,
      lang: src.lang,
      baseUrl: src.baseUrl,
    });

    if (!match) {
      if (src.hasNativeApk) {
        changed = true;
        return { ...src, hasNativeApk: false };
      }
      return src;
    }

    const nextPkg = match.packageName || src.pkg;
    const nextApkPath = match.apkPath || src.apkPath;
    const nextClass = match.sourceClassName || src.sourceClassName;
    const nextVersion = match.versionName || src.version;

    if (
      !src.hasNativeApk ||
      src.pkg !== nextPkg ||
      src.apkPath !== nextApkPath ||
      src.sourceClassName !== nextClass ||
      src.version !== nextVersion
    ) {
      changed = true;
      return {
        ...src,
        pkg: nextPkg,
        apkPath: nextApkPath,
        sourceClassName: nextClass,
        version: nextVersion,
        hasNativeApk: true,
      };
    }

    return src;
  });

  return { items: next, changed };
}
