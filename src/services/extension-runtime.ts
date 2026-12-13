import { Capacitor, registerPlugin } from '@capacitor/core';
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
  packageName: string;
  apkPath: string;
  sourceClassName: string;
  primarySourceId: string;
  sources: NativeRuntimeSourceInfo[];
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
  hasNextPage: boolean;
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
  baseUrl: string;
  headers: Record<string, string>;
  pages: NativePageItem[];
}

export interface NativeHeadersResult {
  sourceId: string;
  baseUrl: string;
  headers: Record<string, string>;
}

interface TachiyomiExtensionHostPlugin {
  inspectExtension(opts: {
    packageName?: string;
    apkPath?: string;
  }): Promise<NativeInspectResult>;
  loadExtension(opts: {
    packageName?: string;
    apkPath?: string;
    className?: string;
  }): Promise<NativeLoadExtensionResult>;
  listLoadedExtensions(): Promise<{ sources: NativeRuntimeSourceInfo[] }>;
  getSourceHeaders(opts: { sourceId: string }): Promise<NativeHeadersResult>;
  search(opts: {
    sourceId: string;
    query: string;
    page?: number;
  }): Promise<NativeMangasPageResult>;
  getPopularManga(opts: {
    sourceId: string;
    page?: number;
  }): Promise<NativeMangasPageResult>;
  getLatestUpdates(opts: {
    sourceId: string;
    page?: number;
  }): Promise<NativeMangasPageResult>;
  getMangaDetails(opts: {
    sourceId: string;
    mangaUrl: string;
    title?: string;
  }): Promise<NativeMangaItem>;
  getChapters(opts: {
    sourceId: string;
    mangaUrl: string;
    title?: string;
  }): Promise<{ sourceId: string; chapters: NativeChapterItem[] }>;
  getPages(opts: {
    sourceId: string;
    chapterUrl: string;
    chapterName?: string;
  }): Promise<NativePagesResult>;
}

const TachiyomiExtensionHost = registerPlugin<TachiyomiExtensionHostPlugin>(
  'TachiyomiExtensionHost',
);

const loadedExtensionCache = new Map<string, NativeLoadExtensionResult>();
const inflightLoadCache = new Map<string, Promise<NativeLoadExtensionResult>>();

export function isNativeExtensionRuntimeAvailable(): boolean {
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
  const key = `${(params.packageName || '').trim().toLowerCase()}|${(params.apkPath || '').trim()}`;
  if (!params.forceReload && key !== '|') {
    const cached = loadedExtensionCache.get(key);
    if (cached) return cached;
    const inflight = inflightLoadCache.get(key);
    if (inflight) return inflight;
  }

  const run = TachiyomiExtensionHost.loadExtension({
    packageName: params.packageName,
    apkPath: params.apkPath,
    className: params.className,
  })
    .then((res) => {
      if (key !== '|') {
        loadedExtensionCache.set(key, res);
      }
      if (res.packageName) {
        loadedExtensionCache.set(`${res.packageName.toLowerCase()}|${res.apkPath}`, res);
      }
      return res;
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
  return Array.isArray(res?.sources) ? res.sources : [];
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
): Promise<NativeMangasPageResult> {
  return TachiyomiExtensionHost.search({ sourceId, query, page });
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
): Promise<NativeChapterItem[]> {
  const res = await TachiyomiExtensionHost.getChapters({ sourceId, mangaUrl, title });
  return Array.isArray(res?.chapters) ? res.chapters : [];
}

export async function getPagesFromNativeExtension(
  sourceId: string,
  chapterUrl: string,
  chapterName?: string,
): Promise<NativePagesResult> {
  return TachiyomiExtensionHost.getPages({ sourceId, chapterUrl, chapterName });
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
