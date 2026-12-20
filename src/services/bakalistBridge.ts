import { Capacitor, registerPlugin } from '@capacitor/core';
import type { ReaderSettings } from './reader-settings';
import { useSyncExternalStore } from 'react';
import { isNativeRuntime } from '../nativeHttp';
import type { CatalogSourceItem } from '../types';

export interface BakalistBridgeSource {
  id: string;
  sourceId: string;
  name: string;
  lang: string;
  baseUrl: string;
  supportsLatest?: boolean;
  packageName: string;
  className: string;
  apkPath?: string;
  isLoaded: boolean;
  error?: string;
}

export interface BakalistBridgeExtension {
  name: string;
  pkgName: string;
  packageName: string;
  versionName: string;
  versionCode: number;
  libVersion: number;
  lang: string;
  isNsfw: boolean;
  apkPath?: string;
  isLoaded: boolean;
  sourcesCount: number;
  sources: BakalistBridgeSource[];
}

export interface BakalistBridgeFailure {
  packageName: string;
  appName: string;
  error: string;
  isLoaded: false;
}

export interface BakalistBridgeSummary {
  loadedCount: number;
  failedCount: number;
  totalApks: number;
  durationMs: number;
  extensions: BakalistBridgeExtension[];
  sources: BakalistBridgeSource[];
  failed: BakalistBridgeFailure[];
  error?: string;
}

export interface BakalistBridgeState {
  loading: boolean;
  initialized: boolean;
  loadedCount: number;
  failedCount: number;
  totalApks: number;
  durationMs: number;
  extensions: BakalistBridgeExtension[];
  sources: BakalistBridgeSource[];
  failed: BakalistBridgeFailure[];
  loadedPackages: Record<string, BakalistBridgeExtension>;
  loadedSourceIds: Record<string, BakalistBridgeSource>;
  failedPackages: Record<string, string>;
  error?: string;
  updatedAt: number;
}

export interface BakalistBridgeMangaItem {
  url: string;
  fullUrl?: string;
  title: string;
  thumbnailUrl?: string | null;
  author?: string | null;
  artist?: string | null;
  description?: string | null;
  status?: number;
  genre?: string[];
}

export interface BakalistBridgeSearchResult {
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
  durationMs: number;
  runtime: 'native';
  status?: string;
  needsCloudflare?: boolean;
  requiresJsFallback?: boolean;
  error?: string;
  mangas: BakalistBridgeMangaItem[];
}

export interface BakalistBridgeChapterItem {
  url: string;
  fullUrl?: string;
  name: string;
  chapterNumber: number;
  dateUpload: number;
  scanlator?: string | null;
}

export interface BakalistBridgeChaptersResult {
  sourceId: string;
  sourceName: string;
  baseUrl: string;
  durationMs: number;
  runtime: 'native';
  chapters: BakalistBridgeChapterItem[];
}

export interface BakalistBridgePageItem {
  index: number;
  imageUrl: string;
  pageUrl?: string;
  url?: string;
}

export interface BakalistBridgePagesResult {
  sourceId: string;
  sourceName: string;
  baseUrl?: string;
  headers?: Record<string, string>;
  durationMs: number;
  runtime: 'native';
  pages: BakalistBridgePageItem[];
}

interface BakalistBridgePluginInterface {
  loadExtensions(): Promise<BakalistBridgeSummary>;
  getAllSources(): Promise<BakalistBridgeSummary>;
  isSourceLoaded(opts: {
    sourceId?: string;
    packageName?: string;
  }): Promise<{ loaded: boolean; sourceId?: string; packageName?: string }>;
  reloadExtensions(): Promise<BakalistBridgeSummary>;
  searchInSource(opts: {
    sourceId?: string;
    packageName?: string;
    query: string;
    page?: number;
    timeoutMs?: number;
  }): Promise<BakalistBridgeSearchResult>;
  getMangaDetails(opts: {
    sourceId?: string;
    packageName?: string;
    mangaUrl: string;
    mangaTitle?: string;
  }): Promise<BakalistBridgeMangaItem>;
  getChapterList(opts: {
    sourceId?: string;
    packageName?: string;
    mangaUrl: string;
    mangaTitle?: string;
  }): Promise<BakalistBridgeChaptersResult>;
  getPageList(opts: {
    sourceId?: string;
    packageName?: string;
    chapterUrl: string;
    chapterName?: string;
  }): Promise<BakalistBridgePagesResult>;
  openNativeReader(opts: {
    title: string;
    chapter: string;
    sourceName: string;
    pages: string[];
    headers?: Record<string, string>;
    settings?: ReaderSettings;
  }): Promise<{ opened: boolean }>;
  addListener?(
    eventName: 'chapterEnd',
    listenerFunc: (event: BakalistChapterEndEvent) => void,
  ): Promise<{ remove: () => Promise<void> }>;
}

export interface BakalistChapterEndEvent {
  title: string;
  chapter: string;
  currentPage: number;
  totalPages: number;
}

const BakalistBridge = registerPlugin<BakalistBridgePluginInterface>('BakalistBridge');

const INITIAL_STATE: BakalistBridgeState = {
  loading: false,
  initialized: false,
  loadedCount: 0,
  failedCount: 0,
  totalApks: 0,
  durationMs: 0,
  extensions: [],
  sources: [],
  failed: [],
  loadedPackages: {},
  loadedSourceIds: {},
  failedPackages: {},
  updatedAt: 0,
};

let bridgeState: BakalistBridgeState = INITIAL_STATE;
let inflightLoad: Promise<BakalistBridgeSummary> | null = null;
const listeners = new Set<() => void>();

function emitBridgeChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber error
    }
  }
}

function emptySummary(error?: string): BakalistBridgeSummary {
  return {
    loadedCount: 0,
    failedCount: 0,
    totalApks: 0,
    durationMs: 0,
    extensions: [],
    sources: [],
    failed: [],
    ...(error ? { error } : {}),
  };
}

function normalizeSummary(raw: unknown): BakalistBridgeSummary {
  if (!raw || typeof raw !== 'object') return emptySummary();
  const obj = raw as Record<string, unknown>;
  const extensions = Array.isArray(obj.extensions)
    ? (obj.extensions as BakalistBridgeExtension[]).filter(
        (ext) => Boolean(ext && (ext.pkgName || ext.packageName) && ext.isLoaded !== false),
      )
    : [];
  const sources = Array.isArray(obj.sources)
    ? (obj.sources as BakalistBridgeSource[]).filter(
        (src) => Boolean(src && (src.id || src.sourceId) && src.isLoaded !== false),
      )
    : [];
  const failed = Array.isArray(obj.failed)
    ? (obj.failed as BakalistBridgeFailure[]).filter(
        (f) => Boolean(f && f.packageName),
      )
    : [];

  return {
    loadedCount:
      typeof obj.loadedCount === 'number' ? obj.loadedCount : extensions.length,
    failedCount:
      typeof obj.failedCount === 'number' ? obj.failedCount : failed.length,
    totalApks:
      typeof obj.totalApks === 'number'
        ? obj.totalApks
        : extensions.length + failed.length,
    durationMs: typeof obj.durationMs === 'number' ? obj.durationMs : 0,
    extensions,
    sources,
    failed,
    error: typeof obj.error === 'string' && obj.error.trim() ? obj.error : undefined,
  };
}

function commitSummary(summary: BakalistBridgeSummary): void {
  const loadedPackages: Record<string, BakalistBridgeExtension> = {};
  const loadedSourceIds: Record<string, BakalistBridgeSource> = {};
  const failedPackages: Record<string, string> = {};

  for (const ext of summary.extensions) {
    if (!ext.isLoaded) continue;
    const pkgKey = (ext.pkgName || ext.packageName || '').trim().toLowerCase();
    if (pkgKey) {
      loadedPackages[pkgKey] = ext;
    }
  }

  for (const src of summary.sources) {
    if (!src.isLoaded) continue;
    const idKey = String(src.id || src.sourceId || '').trim().toLowerCase();
    if (idKey) {
      loadedSourceIds[idKey] = src;
    }
  }

  for (const fail of summary.failed) {
    const pkgKey = (fail.packageName || '').trim().toLowerCase();
    if (pkgKey) {
      failedPackages[pkgKey] = fail.error || 'Error al cargar APK';
    }
  }

  bridgeState = {
    loading: false,
    initialized: true,
    loadedCount: summary.loadedCount,
    failedCount: summary.failedCount,
    totalApks: summary.totalApks,
    durationMs: summary.durationMs,
    extensions: summary.extensions,
    sources: summary.sources,
    failed: summary.failed,
    loadedPackages,
    loadedSourceIds,
    failedPackages,
    error: summary.error,
    updatedAt: Date.now(),
  };
  emitBridgeChange();
}

export function isBakalistBridgeAvailable(): boolean {
  if (!isNativeRuntime()) return false;
  try {
    return Capacitor.isPluginAvailable('BakalistBridge');
  } catch {
    return false;
  }
}

export function useBakalistBridgeState(): BakalistBridgeState {
  return useSyncExternalStore(
    (onStoreChange) => {
      listeners.add(onStoreChange);
      return () => {
        listeners.delete(onStoreChange);
      };
    },
    () => bridgeState,
    () => bridgeState,
  );
}

export function getBakalistBridgeState(): BakalistBridgeState {
  return bridgeState;
}

export async function loadBakalistBridgeExtensions(
  forceReload = false,
): Promise<BakalistBridgeSummary> {
  if (!isBakalistBridgeAvailable()) {
    return emptySummary();
  }
  if (!forceReload && inflightLoad) {
    return inflightLoad;
  }

  bridgeState = { ...bridgeState, loading: true };
  emitBridgeChange();

  const run = (
    forceReload ? BakalistBridge.reloadExtensions() : BakalistBridge.loadExtensions()
  )
    .then((raw) => {
      const normalized = normalizeSummary(raw);
      commitSummary(normalized);
      return normalized;
    })
    .catch((err) => {
      const msg = err instanceof Error ? err.message : String(err || 'Error en BakalistBridge');
      const fallback = emptySummary(msg);
      commitSummary(fallback);
      return fallback;
    })
    .finally(() => {
      if (inflightLoad === run) {
        inflightLoad = null;
      }
    });

  inflightLoad = run;
  return run;
}

export async function getBakalistBridgeSources(): Promise<BakalistBridgeSource[]> {
  if (!isBakalistBridgeAvailable()) return [];
  try {
    const raw = await BakalistBridge.getAllSources();
    const normalized = normalizeSummary(raw);
    commitSummary(normalized);
    return normalized.sources;
  } catch {
    return bridgeState.sources;
  }
}

export async function isBakalistBridgeSourceLoaded(opts: {
  sourceId?: string;
  packageName?: string;
}): Promise<boolean> {
  if (!isBakalistBridgeAvailable()) return false;
  try {
    const res = await BakalistBridge.isSourceLoaded(opts);
    return Boolean(res?.loaded);
  } catch {
    return false;
  }
}

export function resolveBridgeLoadStatus(
  state: BakalistBridgeState,
  src: Pick<CatalogSourceItem, 'id' | 'pkg' | 'nativeSourceId'>,
): {
  status: 'loaded' | 'failed' | 'unloaded';
  sourcesCount?: number;
  error?: string;
} {
  const pkgKey = (src.pkg || '').trim().toLowerCase();
  if (pkgKey) {
    const loadedPkg = state.loadedPackages[pkgKey];
    if (loadedPkg?.isLoaded) {
      return { status: 'loaded', sourcesCount: loadedPkg.sourcesCount };
    }
    const failedErr = state.failedPackages[pkgKey];
    if (failedErr) {
      return { status: 'failed', error: failedErr };
    }
  }

  const nativeIdKey = (src.nativeSourceId || '').trim().toLowerCase();
  if (nativeIdKey && state.loadedSourceIds[nativeIdKey]?.isLoaded) {
    return { status: 'loaded', sourcesCount: 1 };
  }

  const idKey = (src.id || '').trim().toLowerCase();
  if (idKey && state.loadedSourceIds[idKey]?.isLoaded) {
    return { status: 'loaded', sourcesCount: 1 };
  }

  return { status: 'unloaded' };
}

function normalizeHostName(rawUrl?: string | null): string {
  if (!rawUrl) return '';
  try {
    return new URL(rawUrl).hostname.toLowerCase().replace(/^www\./, '');
  } catch {
    return rawUrl
      .trim()
      .toLowerCase()
      .replace(/^https?:\/\//, '')
      .replace(/^www\./, '')
      .split('/')[0] ?? '';
  }
}

function normalizeAlphaNum(value?: string | null): string {
  return (value || '').toLowerCase().replace(/[^a-z0-9]/g, '');
}

export function matchBridgeSourceInState(
  state: BakalistBridgeState,
  hint: {
    sourceId?: string;
    nativeSourceId?: string;
    pkg?: string;
    sourceName?: string;
    lang?: string;
    baseUrl?: string;
  },
): BakalistBridgeSource | null {
  const loadedSources = state.sources.filter((s) => s.isLoaded !== false);
  if (loadedSources.length === 0) return null;

  const nativeId = (hint.nativeSourceId || '').trim().toLowerCase();
  if (nativeId) {
    const exactNative = loadedSources.find(
      (s) =>
        String(s.id || '').trim().toLowerCase() === nativeId ||
        String(s.sourceId || '').trim().toLowerCase() === nativeId,
    );
    if (exactNative) return exactNative;
  }

  const srcId = (hint.sourceId || '').trim().toLowerCase();
  if (srcId) {
    const exactId = loadedSources.find(
      (s) =>
        String(s.id || '').trim().toLowerCase() === srcId ||
        String(s.sourceId || '').trim().toLowerCase() === srcId,
    );
    if (exactId) return exactId;
  }

  const hintHost = normalizeHostName(hint.baseUrl);
  const hintName = normalizeAlphaNum(hint.sourceName);
  const hintLang = (hint.lang || '').trim().toLowerCase();

  const scoreCandidate = (cand: BakalistBridgeSource): number => {
    let score = 0;
    const candHost = normalizeHostName(cand.baseUrl);
    if (hintHost && candHost && candHost === hintHost) {
      score += 100;
    }
    const candName = normalizeAlphaNum(cand.name);
    if (hintName && candName) {
      if (candName === hintName) score += 60;
      else if (candName.includes(hintName) || hintName.includes(candName)) score += 30;
    }
    const candLang = (cand.lang || '').trim().toLowerCase();
    if (hintLang && candLang && (candLang === hintLang || candLang.startsWith(hintLang))) {
      score += 20;
    }
    return score;
  };

  const pkgKey = (hint.pkg || '').trim().toLowerCase();
  if (pkgKey) {
    const pkgSources = loadedSources.filter(
      (s) => (s.packageName || '').trim().toLowerCase() === pkgKey,
    );
    if (pkgSources.length === 1) return pkgSources[0];
    if (pkgSources.length > 1) {
      const sorted = [...pkgSources].sort((a, b) => scoreCandidate(b) - scoreCandidate(a));
      return sorted[0];
    }
  }

  if (hintHost) {
    const hostMatches = loadedSources.filter((s) => normalizeHostName(s.baseUrl) === hintHost);
    if (hostMatches.length > 0) {
      return [...hostMatches].sort((a, b) => scoreCandidate(b) - scoreCandidate(a))[0];
    }
  }

  if (hintName.length >= 3) {
    const nameMatches = loadedSources.filter((s) => normalizeAlphaNum(s.name) === hintName);
    if (nameMatches.length > 0) {
      return [...nameMatches].sort((a, b) => scoreCandidate(b) - scoreCandidate(a))[0];
    }
  }

  return null;
}

export function isSourceMatchedInBridgeState(
  state: BakalistBridgeState,
  hint: {
    sourceId?: string;
    nativeSourceId?: string;
    pkg?: string;
    sourceName?: string;
    name?: string;
    lang?: string;
    baseUrl?: string;
  },
): boolean {
  return Boolean(
    matchBridgeSourceInState(state, {
      ...hint,
      sourceName: hint.sourceName ?? hint.name,
    }),
  );
}

export async function findMatchingBridgeSource(hint: {
  sourceId?: string;
  nativeSourceId?: string;
  pkg?: string;
  sourceName?: string;
  lang?: string;
  baseUrl?: string;
}): Promise<BakalistBridgeSource | null> {
  if (!isBakalistBridgeAvailable()) return null;
  if (!bridgeState.initialized) {
    await loadBakalistBridgeExtensions(false);
  }
  return matchBridgeSourceInState(bridgeState, hint);
}

export async function searchBridgeSource(opts: {
  sourceId?: string;
  packageName?: string;
  query: string;
  page?: number;
  timeoutMs?: number;
}): Promise<BakalistBridgeSearchResult> {
  if (!isBakalistBridgeAvailable()) {
    throw new Error('BakalistBridge no disponible en este entorno.');
  }
  return BakalistBridge.searchInSource({
    sourceId: opts.sourceId,
    packageName: opts.packageName,
    query: opts.query,
    page: opts.page ?? 1,
    timeoutMs: opts.timeoutMs,
  });
}

export async function getBridgeMangaDetails(opts: {
  sourceId?: string;
  packageName?: string;
  mangaUrl: string;
  mangaTitle?: string;
}): Promise<BakalistBridgeMangaItem> {
  if (!isBakalistBridgeAvailable()) {
    throw new Error('BakalistBridge no disponible en este entorno.');
  }
  return BakalistBridge.getMangaDetails(opts);
}

export async function getBridgeChapterList(opts: {
  sourceId?: string;
  packageName?: string;
  mangaUrl: string;
  mangaTitle?: string;
}): Promise<BakalistBridgeChaptersResult> {
  if (!isBakalistBridgeAvailable()) {
    throw new Error('BakalistBridge no disponible en este entorno.');
  }
  return BakalistBridge.getChapterList(opts);
}

export async function getBridgePageList(opts: {
  sourceId?: string;
  packageName?: string;
  chapterUrl: string;
  chapterName?: string;
}): Promise<BakalistBridgePagesResult> {
  if (!isBakalistBridgeAvailable()) {
    throw new Error('BakalistBridge no disponible en este entorno.');
  }
  return BakalistBridge.getPageList(opts);
}

export async function openBridgeNativeReader(opts: {
  title: string;
  chapter: string;
  sourceName: string;
  pages: string[];
  headers?: Record<string, string>;
  settings?: ReaderSettings;
}): Promise<boolean> {
  if (!isBakalistBridgeAvailable()) return false;
  const cleanPages = opts.pages.map((u) => u.trim()).filter(Boolean);
  if (cleanPages.length === 0) return false;
  const res = await BakalistBridge.openNativeReader({
    title: opts.title,
    chapter: opts.chapter,
    sourceName: opts.sourceName,
    pages: cleanPages,
    headers: opts.headers ?? {},
    settings: opts.settings,
  });
  return Boolean(res?.opened);
}

export function subscribeNativeChapterEnd(
  listener: (event: BakalistChapterEndEvent) => void,
): () => void {
  if (!isBakalistBridgeAvailable() || typeof BakalistBridge.addListener !== 'function') {
    return () => {};
  }
  let removed = false;
  let removeHandle: (() => Promise<void>) | null = null;
  void BakalistBridge.addListener('chapterEnd', listener)
    .then((handle) => {
      if (removed) {
        void handle.remove();
      } else {
        removeHandle = () => handle.remove();
      }
    })
    .catch(() => {
      // Ignore listener registration errors on older APK builds
    });
  return () => {
    removed = true;
    if (removeHandle) {
      void removeHandle();
      removeHandle = null;
    }
  };
}

export function isBridgeCloudflareError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return (
    msg.includes('cloudflare') ||
    msg.includes('needs cloudflare') ||
    msg.includes('use js fallback') ||
    msg.includes('cloudflare_required') ||
    msg.includes('cf-mitigated') ||
    msg.includes('http 403') ||
    msg.includes('http 503') ||
    msg.includes('http_403') ||
    msg.includes('http_503') ||
    msg.includes('status code 403') ||
    msg.includes('status code 503') ||
    msg.includes('failed to bypass')
  );
}

export function isBridgeDnsError(error: unknown): boolean {
  const msg = (error instanceof Error ? error.message : String(error ?? '')).toLowerCase();
  return (
    msg.includes('unknownhost') ||
    msg.includes('unable to resolve host') ||
    msg.includes('dns') ||
    msg.includes('no address associated with hostname')
  );
}

