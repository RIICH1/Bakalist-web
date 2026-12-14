import { Capacitor, registerPlugin } from '@capacitor/core';
import { useSyncExternalStore } from 'react';
import { isNativeRuntime } from '../nativeHttp';

export interface NativeRuntimeSourceInfo {
  sourceId: string;
  name: string;
  lang: string;
  baseUrl: string;
  supportsLatest?: boolean;
  packageName: string;
  apkPath: string;
  className: string;
}

export interface NativeInspectResult {
  packageName: string;
  apkPath: string;
  sourceClassName: string;
  sourceClassNames: string[];
  appName: string;
  versionName: string;
  versionCode: number;
}

export interface NativeLoadExtensionResult {
  loaded?: boolean;
  cached?: boolean;
  durationMs?: number;
  runtime?: 'native';
  packageName: string;
  apkPath: string;
  sourceClassName: string;
  className?: string;
  sourceName?: string;
  primarySourceId: string;
  sources: NativeRuntimeSourceInfo[];
}

export interface NativeVerifyRuntimeResult {
  ok: boolean;
  injektReady: boolean;
  hasSourceClass: boolean;
  hasCatalogueSourceClass: boolean;
  hasHttpSourceClass: boolean;
  hasParsedHttpSourceClass: boolean;
  hasNetworkHelperClass: boolean;
  hasInjektClass: boolean;
  hasRxJavaClass: boolean;
  hasOkHttpClass: boolean;
  hasJsoupClass: boolean;
  loadedPackagesCount: number;
  loadedSourcesCount: number;
  missing: string[];
  durationMs: number;
  runtime: 'native';
}

export interface NativeMangaItem {
  url: string;
  fullUrl: string;
  title: string;
  author?: string;
  artist?: string;
  description?: string;
  genre?: string;
  status?: number;
  thumbnailUrl?: string;
  initialized?: boolean;
}

export interface NativeMangasPageResult {
  sourceId: string;
  sourceName?: string;
  hasNextPage: boolean;
  durationMs?: number;
  runtime?: 'native';
  mangas: NativeMangaItem[];
}

export interface NativeChapterItem {
  url: string;
  fullUrl: string;
  name: string;
  chapterNumber: number;
  dateUpload: number;
  scanlator?: string;
}

export interface NativePageItem {
  index: number;
  pageUrl: string;
  imageUrl: string;
}

export interface NativePagesResult {
  sourceId: string;
  sourceName?: string;
  baseUrl: string;
  headers: Record<string, string>;
  durationMs?: number;
  runtime?: 'native';
  pages: NativePageItem[];
}

export interface NativeHeadersResult {
  sourceId: string;
  sourceName?: string;
  baseUrl: string;
  headers: Record<string, string>;
  runtime?: 'native';
}

export type NativeRuntimeLoadStatus = 'unloaded' | 'loading' | 'loaded' | 'failed';

export interface NativeRuntimeStatusEntry {
  status: NativeRuntimeLoadStatus;
  packageName?: string;
  sourceId?: string;
  sourceName?: string;
  className?: string;
  sourcesCount?: number;
  durationMs?: number;
  lastError?: string;
  updatedAt: number;
}

interface TachiyomiExtensionHostPlugin {
  verifyRuntime(): Promise<NativeVerifyRuntimeResult>;
  inspectExtension(opts: {
    packageName?: string;
    apkPath?: string;
  }): Promise<NativeInspectResult>;
  loadExtension(opts: {
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativeLoadExtensionResult>;
  listLoadedExtensions(): Promise<{
    sources: NativeRuntimeSourceInfo[];
    loadedPackagesCount?: number;
    loadedSourcesCount?: number;
  }>;
  getSourceHeaders(opts: {
    sourceId: string;
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativeHeadersResult>;
  search(opts: {
    sourceId: string;
    query: string;
    page?: number;
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativeMangasPageResult>;
  getPopularManga(opts: {
    sourceId: string;
    page?: number;
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativeMangasPageResult>;
  getLatestUpdates(opts: {
    sourceId: string;
    page?: number;
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativeMangasPageResult>;
  getMangaDetails(opts: {
    sourceId: string;
    mangaUrl: string;
    title?: string;
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativeMangaItem>;
  getChapters(opts: {
    sourceId: string;
    mangaUrl: string;
    title?: string;
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<{
    sourceId: string;
    sourceName?: string;
    chapters: NativeChapterItem[];
    durationMs?: number;
    runtime?: 'native';
  }>;
  getPages(opts: {
    sourceId: string;
    chapterUrl: string;
    chapterName?: string;
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativePagesResult>;
}

const TachiyomiExtensionHost = registerPlugin<TachiyomiExtensionHostPlugin>(
  'TachiyomiExtensionHost',
);

const loadedExtensionCache = new Map<string, NativeLoadExtensionResult>();
const inflightLoadCache = new Map<string, Promise<NativeLoadExtensionResult>>();

let runtimeStatuses: Record<string, NativeRuntimeStatusEntry> = {};
const statusListeners = new Set<() => void>();

function emitStatusChange(): void {
  for (const listener of statusListeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber error
    }
  }
}

function setRuntimeStatuses(entries: Array<[string, NativeRuntimeStatusEntry]>): void {
  const next = { ...runtimeStatuses };
  for (const [k, val] of entries) {
    const norm = k.trim().toLowerCase();
    if (!norm) continue;
    next[norm] = val;
  }
  runtimeStatuses = next;
  emitStatusChange();
}

export function markNativeRuntimeFailed(
  key: string,
  error: string,
  packageName?: string,
  sourceName?: string,
): void {
  const entry: NativeRuntimeStatusEntry = {
    status: 'failed',
    packageName: packageName || undefined,
    sourceId: key || undefined,
    sourceName: sourceName || undefined,
    lastError: error,
    updatedAt: Date.now(),
  };
  const updates: Array<[string, NativeRuntimeStatusEntry]> = [];
  if (key) updates.push([key, entry]);
  if (packageName && packageName.toLowerCase() !== key.toLowerCase()) {
    updates.push([packageName, entry]);
  }
  if (updates.length > 0) {
    setRuntimeStatuses(updates);
  }
}

export function getNativeRuntimeStatus(
  pkgOrSourceId?: string,
  fallbackId?: string,
): NativeRuntimeStatusEntry | null {
  if (pkgOrSourceId) {
    const hit = runtimeStatuses[pkgOrSourceId.trim().toLowerCase()];
    if (hit) return hit;
  }
  if (fallbackId) {
    const hit = runtimeStatuses[fallbackId.trim().toLowerCase()];
    if (hit) return hit;
  }
  return null;
}

export function useNativeExtensionRuntimeStates(): Record<string, NativeRuntimeStatusEntry> {
  return useSyncExternalStore(
    (onStoreChange) => {
      statusListeners.add(onStoreChange);
      return () => {
        statusListeners.delete(onStoreChange);
      };
    },
    () => runtimeStatuses,
    () => runtimeStatuses,
  );
}

/**
 * Fase 0 stabilization: keep native DelegateLastClassLoader / DexClassLoader
 * execution dormant until Fase 1 completes the full Keiyoushi KeiSource Kotlin runtime.
 */
export const NATIVE_EXTENSION_HOST_ENABLED = false;

export function isNativeExtensionRuntimeAvailable(): boolean {
  if (!NATIVE_EXTENSION_HOST_ENABLED) return false;
  if (!isNativeRuntime()) return false;
  try {
    return Capacitor.isPluginAvailable('TachiyomiExtensionHost');
  } catch {
    return true;
  }
}

export function clearLoadedExtensionRuntimeCache(): void {
  loadedExtensionCache.clear();
  inflightLoadCache.clear();
  runtimeStatuses = {};
  emitStatusChange();
}

export async function verifyNativeRuntime(): Promise<NativeVerifyRuntimeResult> {
  if (!isNativeExtensionRuntimeAvailable()) {
    throw new Error('El plugin nativo TachiyomiExtensionHost solo está disponible en Android.');
  }
  const started = Date.now();
  console.log('[Native] Verifying TachiyomiExtensionHost runtime classpath & Injekt...');
  const res = await TachiyomiExtensionHost.verifyRuntime();
  console.log(
    `[Native] verifyRuntime completed in ${Date.now() - started}ms -> ok=${res.ok}, loadedPackages=${res.loadedPackagesCount}, loadedSources=${res.loadedSourcesCount}`,
    res,
  );
  return res;
}

export async function inspectExtensionApk(params: {
  packageName?: string;
  apkPath?: string;
}): Promise<NativeInspectResult> {
  return TachiyomiExtensionHost.inspectExtension(params);
}

export async function loadExtensionApk(params: {
  packageName?: string;
  apkPath?: string;
  className?: string;
  forceReload?: boolean;
}): Promise<NativeLoadExtensionResult> {
  const pkgLower = (params.packageName || '').trim().toLowerCase();
  const key = `${pkgLower}|${(params.apkPath || '').trim()}`;
  if (!params.forceReload && key !== '|') {
    const cached = loadedExtensionCache.get(key);
    if (cached) return cached;
    const inflight = inflightLoadCache.get(key);
    if (inflight) return inflight;
  }

  if (pkgLower) {
    setRuntimeStatuses([
      [
        pkgLower,
        {
          status: 'loading',
          packageName: params.packageName,
          className: params.className,
          updatedAt: Date.now(),
        },
      ],
    ]);
  }

  const started = Date.now();
  console.log('[Native] Loading APK via DexClassLoader:', {
    packageName: params.packageName,
    apkPath: params.apkPath,
    className: params.className,
  });

  const run = TachiyomiExtensionHost.loadExtension({
    packageName: params.packageName,
    apkPath: params.apkPath,
    className: params.className,
  })
    .then((res) => {
      const elapsed = res.durationMs ?? Date.now() - started;
      console.log(
        `[Native] ✅ Loaded APK ${res.packageName} (${res.sources.length} sources) in ${elapsed}ms`,
        res.sources.map((s) => `${s.name} [${s.lang}] (${s.sourceId})`),
      );
      if (key !== '|') {
        loadedExtensionCache.set(key, res);
      }
      if (res.packageName) {
        loadedExtensionCache.set(`${res.packageName.toLowerCase()}|${res.apkPath}`, res);
      }

      const statusEntry: NativeRuntimeStatusEntry = {
        status: 'loaded',
        packageName: res.packageName,
        sourceId: res.primarySourceId,
        sourceName: res.sourceName || res.sources[0]?.name,
        className: res.className || res.sourceClassName,
        sourcesCount: res.sources.length,
        durationMs: elapsed,
        updatedAt: Date.now(),
      };
      const updates: Array<[string, NativeRuntimeStatusEntry]> = [];
      if (res.packageName) updates.push([res.packageName, statusEntry]);
      if (pkgLower && pkgLower !== res.packageName.toLowerCase()) {
        updates.push([pkgLower, statusEntry]);
      }
      for (const s of res.sources) {
        updates.push([
          s.sourceId,
          {
            ...statusEntry,
            sourceId: s.sourceId,
            sourceName: s.name,
            className: s.className,
          },
        ]);
      }
      setRuntimeStatuses(updates);
      return res;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err || 'Error al cargar APK');
      console.error(`[Native] ❌ Failed loading APK ${params.packageName || params.apkPath}:`, msg);
      if (pkgLower) {
        markNativeRuntimeFailed(pkgLower, msg, params.packageName);
      }
      throw err;
    })
    .finally(() => {
      inflightLoadCache.delete(key);
    });

  if (key !== '|') {
    inflightLoadCache.set(key, run);
  }
  return run;
}

export function pickBestLoadedSource(
  sources: NativeRuntimeSourceInfo[],
  hint: {
    nativeSourceId?: string;
    sourceId?: string;
    sourceName?: string;
    lang?: string;
    baseUrl?: string;
  },
): NativeRuntimeSourceInfo | null {
  if (!Array.isArray(sources) || sources.length === 0) return null;
  if (sources.length === 1) return sources[0];

  const targetNativeId = (hint.nativeSourceId || hint.sourceId || '').trim();
  if (targetNativeId && /^\d+$/.test(targetNativeId)) {
    const byId = sources.find((s) => s.sourceId === targetNativeId);
    if (byId) return byId;
  }

  let hintHost = '';
  if (hint.baseUrl) {
    try {
      hintHost = new URL(hint.baseUrl).hostname.replace(/^www\./, '').toLowerCase();
    } catch {
      hintHost = '';
    }
  }
  const hintName = (hint.sourceName || '').trim().toLowerCase();
  const hintLang = (hint.lang || '').trim().toLowerCase();

  let best: { item: NativeRuntimeSourceInfo; score: number } | null = null;
  for (const s of sources) {
    let score = 0;
    const sLang = (s.lang || '').toLowerCase();
    const sName = (s.name || '').toLowerCase();
    let sHost = '';
    if (s.baseUrl) {
      try {
        sHost = new URL(s.baseUrl).hostname.replace(/^www\./, '').toLowerCase();
      } catch {
        sHost = '';
      }
    }

    if (hintHost && sHost && (hintHost === sHost || sHost.includes(hintHost) || hintHost.includes(sHost))) {
      score += 50;
    }
    if (hintName && sName) {
      if (sName === hintName) score += 40;
      else if (sName.includes(hintName) || hintName.includes(sName)) score += 20;
    }
    if (hintLang && sLang) {
      if (sLang === hintLang) score += 25;
      else if (hintLang === 'es' && sLang.startsWith('es')) score += 20;
      else if (sLang === 'all') score += 5;
    }
    if (!best || score > best.score) {
      best = { item: s, score };
    }
  }

  return best?.item ?? sources[0];
}

export async function listLoadedNativeExtensions(): Promise<NativeRuntimeSourceInfo[]> {
  if (!isNativeExtensionRuntimeAvailable()) return [];
  const res = await TachiyomiExtensionHost.listLoadedExtensions();
  const sources = Array.isArray(res?.sources) ? res.sources : [];
  if (sources.length > 0) {
    const updates: Array<[string, NativeRuntimeStatusEntry]> = [];
    for (const s of sources) {
      const entry: NativeRuntimeStatusEntry = {
        status: 'loaded',
        packageName: s.packageName,
        sourceId: s.sourceId,
        sourceName: s.name,
        className: s.className,
        updatedAt: Date.now(),
      };
      updates.push([s.sourceId, entry]);
      if (s.packageName) {
        updates.push([s.packageName, entry]);
      }
    }
    setRuntimeStatuses(updates);
  }
  return sources;
}

export async function getSourceHeadersFromNativeExtension(
  sourceId: string,
): Promise<NativeHeadersResult> {
  return TachiyomiExtensionHost.getSourceHeaders({ sourceId });
}

export async function searchInNativeExtension(
  sourceId: string,
  query: string,
  page = 1,
  hint?: { packageName?: string; apkPath?: string; className?: string },
): Promise<NativeMangasPageResult> {
  const started = Date.now();
  console.log(`[Native] Search -> sourceId=${sourceId}, query="${query}", page=${page}`);
  try {
    const res = await TachiyomiExtensionHost.search({
      sourceId,
      query,
      page,
      packageName: hint?.packageName,
      apkPath: hint?.apkPath,
      className: hint?.className,
    });
    const elapsed = res.durationMs ?? Date.now() - started;
    console.log(
      `[Native] ✅ Search result -> ${res.sourceName || sourceId}: ${res.mangas?.length ?? 0} mangas in ${elapsed}ms`,
    );
    return res;
  } catch (err) {
    console.error(`[Native] ❌ Search error -> sourceId=${sourceId} (${Date.now() - started}ms):`, err);
    throw err;
  }
}

export async function getPopularFromNativeExtension(
  sourceId: string,
  page = 1,
): Promise<NativeMangasPageResult> {
  return TachiyomiExtensionHost.getPopularManga({ sourceId, page });
}

export async function getLatestFromNativeExtension(
  sourceId: string,
  page = 1,
): Promise<NativeMangasPageResult> {
  return TachiyomiExtensionHost.getLatestUpdates({ sourceId, page });
}

export async function getMangaDetailsFromNativeExtension(
  sourceId: string,
  mangaUrl: string,
  title?: string,
): Promise<NativeMangaItem> {
  return TachiyomiExtensionHost.getMangaDetails({ sourceId, mangaUrl, title });
}

export async function getChaptersFromNativeExtension(
  sourceId: string,
  mangaUrl: string,
  title?: string,
  hint?: { packageName?: string; apkPath?: string; className?: string },
): Promise<NativeChapterItem[]> {
  const started = Date.now();
  console.log(`[Native] getChapters -> sourceId=${sourceId}, mangaUrl=${mangaUrl}`);
  try {
    const res = await TachiyomiExtensionHost.getChapters({
      sourceId,
      mangaUrl,
      title,
      packageName: hint?.packageName,
      apkPath: hint?.apkPath,
      className: hint?.className,
    });
    const chapters = Array.isArray(res?.chapters) ? res.chapters : [];
    console.log(
      `[Native] ✅ getChapters -> ${res.sourceName || sourceId}: ${chapters.length} chapters in ${res.durationMs ?? Date.now() - started}ms`,
    );
    return chapters;
  } catch (err) {
    console.error(`[Native] ❌ getChapters error -> sourceId=${sourceId}:`, err);
    throw err;
  }
}

export async function getPagesFromNativeExtension(
  sourceId: string,
  chapterUrl: string,
  chapterName?: string,
  hint?: { packageName?: string; apkPath?: string; className?: string },
): Promise<NativePagesResult> {
  const started = Date.now();
  console.log(`[Native] getPages -> sourceId=${sourceId}, chapterUrl=${chapterUrl}`);
  try {
    const res = await TachiyomiExtensionHost.getPages({
      sourceId,
      chapterUrl,
      chapterName,
      packageName: hint?.packageName,
      apkPath: hint?.apkPath,
      className: hint?.className,
    });
    console.log(
      `[Native] ✅ getPages -> ${res.sourceName || sourceId}: ${res.pages?.length ?? 0} pages in ${res.durationMs ?? Date.now() - started}ms`,
    );
    return res;
  } catch (err) {
    console.error(`[Native] ❌ getPages error -> sourceId=${sourceId}:`, err);
    throw err;
  }
}

export function isNativeRuntimeCloudflareError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return (
    msg.includes('http_403') ||
    msg.includes('http_503') ||
    msg.includes('código 403') ||
    msg.includes('código 503') ||
    msg.includes('cloudflare')
  );
}

export function isNativeRuntimeDnsError(err: unknown): boolean {
  const msg = String(err instanceof Error ? err.message : err || '').toLowerCase();
  return (
    msg.includes('unknownhostexception') ||
    msg.includes('unable to resolve host') ||
    msg.includes('enotfound') ||
    msg.includes('eai_again') ||
    msg.includes('failed to connect')
  );
}
