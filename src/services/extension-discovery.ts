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
  loadExtensionApk,
  pickBestLoadedSource,
  type NativeRuntimeSourceInfo,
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

function normalizeNameKey(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/^(?:tachiyomi|mihon|keiyoushi|aniyomi)\s*:\s*/i, '')
    .replace(/[^a-z0-9]/g, '');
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

  const pkgHint = (hint.pkg || '').trim().toLowerCase();
  const idHint = (hint.sourceId || '').trim().toLowerCase();
  const nameHintKey = normalizeNameKey(hint.sourceName || idHint);
  const langHint = (hint.lang || '').trim().toLowerCase();

  let matched: NativeDetectedExtension | undefined;

  if (pkgHint) {
    matched = installed.find((ext) => ext.packageName.toLowerCase() === pkgHint);
  }
  if (!matched && idHint && idHint.includes('.')) {
    matched = installed.find((ext) => ext.packageName.toLowerCase() === idHint);
  }
  if (!matched && nameHintKey) {
    const candidates = installed.filter((ext) => {
      const appKey = normalizeNameKey(cleanExtensionAppLabel(ext.appName, ext.sourceName));
      const srcKey = normalizeNameKey(ext.sourceName);
      return appKey === nameHintKey || srcKey === nameHintKey;
    });
    if (candidates.length === 1) {
      matched = candidates[0];
    } else if (candidates.length > 1) {
      matched =
        candidates.find((c) => c.sourceLang.toLowerCase() === langHint) ||
        candidates.find((c) => c.sourceLang.toLowerCase() === 'all') ||
        candidates[0];
    }
  }

  if (!matched) return null;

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
  if (!resolved) return null;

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

  const byPkg = new Map<string, NativeDetectedExtension>();
  const byName = new Map<string, NativeDetectedExtension[]>();

  for (const ext of installed) {
    byPkg.set(ext.packageName.toLowerCase(), ext);
    const key = normalizeNameKey(cleanExtensionAppLabel(ext.appName, ext.sourceName));
    if (key) {
      const list = byName.get(key) ?? [];
      list.push(ext);
      byName.set(key, list);
    }
  }

  let changed = false;
  const next = sources.map((src) => {
    const pkgKey = (src.pkg || '').toLowerCase();
    let match = pkgKey ? byPkg.get(pkgKey) : undefined;
    if (!match) {
      const nameCandidates = byName.get(normalizeNameKey(src.name || src.id));
      if (nameCandidates && nameCandidates.length > 0) {
        const srcLang = (src.lang || '').toLowerCase();
        match =
          nameCandidates.find((c) => c.sourceLang.toLowerCase() === srcLang) ||
          nameCandidates.find((c) => c.sourceLang.toLowerCase() === 'all') ||
          nameCandidates[0];
      }
    }

    if (!match) {
      if (src.hasNativeApk) {
        changed = true;
        return { ...src, hasNativeApk: false };
      }
      return src;
    }

    const nextPkg = src.pkg || match.packageName;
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
