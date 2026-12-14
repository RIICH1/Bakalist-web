import { Capacitor } from '@capacitor/core';
import { Directory, Encoding, Filesystem } from '@capacitor/filesystem';
import { fetchReaderPages, loadSettings } from '../api';
import { getCachedCfSession } from '../cloudflareSolver';
import { fetchImageBytes, isNativeRuntime } from '../nativeHttp';
import type { SourceCustomHeaders } from '../types';

const CHAPTERS_ROOT = 'chapters';
const INDEX_FILE_PATH = `${CHAPTERS_ROOT}/_index.json`;
const INDEX_STORAGE_KEY = 'bakalist_offline_chapters_index_v1';

export type DownloadStatus =
  | 'idle'
  | 'resolving'
  | 'downloading'
  | 'completed'
  | 'error'
  | 'cancelled';

export interface DownloadProgress {
  key: string;
  mangaId: string;
  chapterId: string;
  mangaTitle: string;
  chapterTitle: string;
  chapterNumber: number;
  sourceId: string;
  sourceName: string;
  downloaded: number;
  total: number;
  status: DownloadStatus;
  error?: string;
}

export interface DownloadedPageEntry {
  fileName: string;
  mimeType: string;
  sizeBytes: number;
}

export interface DownloadedChapterMetadata {
  mangaId: string;
  chapterId: string;
  seriesId: number;
  mangaTitle: string;
  chapterTitle: string;
  chapterNumber: number;
  sourceId: string;
  sourceName: string;
  chapterUrl?: string;
  baseUrl?: string;
  downloadedAt: number;
  totalPages: number;
  failedPages?: number;
  sizeBytes: number;
  pages: DownloadedPageEntry[];
}

export interface LocalPageAsset {
  src: string;
  path: string;
  mimeType: string;
}

export interface OfflineChapterIdentityInput {
  mangaId?: string;
  seriesId?: number;
  mangaTitle?: string;
  sourceId: string;
  chapterNumber?: number;
  chapterId?: string;
  chapterUrl?: string;
}

export interface DownloadChapterParams {
  mangaId?: string;
  seriesId?: number;
  mangaTitle: string;
  chapterId?: string;
  chapterTitle: string;
  chapterNumber: number;
  sourceId: string;
  sourceName?: string;
  chapterUrl?: string;
  baseUrl?: string;
  customHeaders?: SourceCustomHeaders;
  imageUrls?: string[];
  onProgress?: (progress: DownloadProgress) => void;
}

type DownloaderListener = () => void;

interface NetworkInfoLike {
  type?: string;
  effectiveType?: string;
}

function fnv1aHex(input: string): string {
  let hash = 0x811c9dc5;
  for (let i = 0; i < input.length; i++) {
    hash ^= input.charCodeAt(i);
    hash = Math.imul(hash, 0x01000193);
  }
  return (hash >>> 0).toString(16).padStart(8, '0');
}

export function sanitizeStorageKey(raw: string): string {
  const input = (raw || '').trim() || 'item';
  const cleaned = input
    .toLowerCase()
    .replace(/[^a-z0-9._-]+/g, '_')
    .replace(/^[._-]+|[._-]+$/g, '');

  const safePrefix = (cleaned || 'item').slice(0, 48);
  if (cleaned === input.toLowerCase() && input.length <= 48 && /^[a-z0-9._-]+$/i.test(input)) {
    return safePrefix;
  }
  return `${safePrefix}_${fnv1aHex(input)}`;
}

export function buildOfflineChapterIds(input: OfflineChapterIdentityInput): {
  mangaKey: string;
  chapterKey: string;
} {
  const rawManga =
    (input.mangaId && input.mangaId.trim()) ||
    (input.seriesId && input.seriesId > 0 ? String(input.seriesId) : '') ||
    (input.mangaTitle && input.mangaTitle.trim()
      ? `title:${input.mangaTitle.trim().toLowerCase()}`
      : 'manga');

  const rawChapterBase =
    (input.chapterUrl && input.chapterUrl.trim()) ||
    (input.chapterId && input.chapterId.trim()) ||
    `cap_${input.chapterNumber ?? 0}`;

  const rawChapter = `${input.sourceId || 'source'}__${rawChapterBase}`;

  return {
    mangaKey: sanitizeStorageKey(rawManga),
    chapterKey: sanitizeStorageKey(rawChapter),
  };
}

export function inferImageExtension(mimeType?: string, url?: string): string {
  const ct = (mimeType || '').toLowerCase();
  if (ct.includes('png')) return 'png';
  if (ct.includes('webp')) return 'webp';
  if (ct.includes('gif')) return 'gif';
  if (ct.includes('avif')) return 'avif';
  if (ct.includes('jpeg') || ct.includes('jpg')) return 'jpg';

  if (url) {
    const cleanUrl = url.split('?')[0].split('#')[0].toLowerCase();
    if (cleanUrl.endsWith('.png')) return 'png';
    if (cleanUrl.endsWith('.webp')) return 'webp';
    if (cleanUrl.endsWith('.gif')) return 'gif';
    if (cleanUrl.endsWith('.avif')) return 'avif';
  }
  return 'jpg';
}

export function bytesToBase64(bytes: Uint8Array): string {
  const chunkSize = 0x8000;
  const parts: string[] = [];
  for (let i = 0; i < bytes.length; i += chunkSize) {
    const slice = bytes.subarray(i, i + chunkSize);
    parts.push(String.fromCharCode(...slice));
  }
  const binary = parts.join('');
  if (typeof btoa === 'function') {
    return btoa(binary);
  }
  return Buffer.from(bytes).toString('base64');
}

export function base64ToBytes(base64: string): Uint8Array {
  const clean = base64.replace(/^data:[^;]+;base64,/, '').replace(/\s+/g, '');
  if (typeof atob === 'function') {
    const binary = atob(clean);
    const out = new Uint8Array(binary.length);
    for (let i = 0; i < binary.length; i++) {
      out[i] = binary.charCodeAt(i);
    }
    return out;
  }
  return new Uint8Array(Buffer.from(clean, 'base64'));
}

export function formatBytesMb(bytes: number): string {
  if (!Number.isFinite(bytes) || bytes <= 0) return '0.0 MB';
  const mb = bytes / (1024 * 1024);
  if (mb < 0.1) return '<0.1 MB';
  return `${mb.toFixed(1)} MB`;
}

function getCompoundKey(mangaKey: string, chapterKey: string): string {
  return `${mangaKey}::${chapterKey}`;
}

function getChapterDir(mangaKey: string, chapterKey: string): string {
  return `${CHAPTERS_ROOT}/${mangaKey}/${chapterKey}`;
}

function readLocalIndexCache(): DownloadedChapterMetadata[] {
  if (typeof localStorage === 'undefined') return [];
  try {
    const raw = localStorage.getItem(INDEX_STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as DownloadedChapterMetadata[]) : [];
  } catch {
    return [];
  }
}

function writeLocalIndexCache(items: DownloadedChapterMetadata[]) {
  if (typeof localStorage === 'undefined') return;
  try {
    localStorage.setItem(INDEX_STORAGE_KEY, JSON.stringify(items));
  } catch {
    // Ignore storage quota errors
  }
}

function checkNetworkAllowed(wifiOnly: boolean): string | null {
  if (typeof navigator === 'undefined') return null;
  if (navigator.onLine === false) {
    return 'Sin conexión a internet para descargar el capítulo.';
  }
  if (!wifiOnly) return null;

  const nav = navigator as Navigator & {
    connection?: NetworkInfoLike;
    mozConnection?: NetworkInfoLike;
    webkitConnection?: NetworkInfoLike;
  };
  const conn = nav.connection || nav.mozConnection || nav.webkitConnection;
  if (conn?.type) {
    const connType = conn.type.toLowerCase();
    if (connType === 'cellular' || connType === 'wimax' || connType === 'bluetooth') {
      return 'Descarga bloqueada: activado "Solo Wi-Fi" en Configuración.';
    }
  }
  return null;
}

class ChapterDownloaderService {
  private activeControllers = new Map<string, AbortController>();
  private progressMap = new Map<string, DownloadProgress>();
  private listeners = new Set<DownloaderListener>();
  private indexCache: DownloadedChapterMetadata[] | null = null;
  private indexLoadPromise: Promise<DownloadedChapterMetadata[]> | null = null;

  subscribe(listener: DownloaderListener): () => void {
    this.listeners.add(listener);
    return () => {
      this.listeners.delete(listener);
    };
  }

  private emit() {
    for (const listener of this.listeners) {
      try {
        listener();
      } catch {
        // Ignore subscriber errors
      }
    }
  }

  getProgress(mangaId: string, chapterId: string): DownloadProgress | undefined {
    return this.progressMap.get(getCompoundKey(mangaId, chapterId));
  }

  getProgressByInput(input: OfflineChapterIdentityInput): DownloadProgress | undefined {
    const { mangaKey, chapterKey } = buildOfflineChapterIds(input);
    return this.progressMap.get(getCompoundKey(mangaKey, chapterKey));
  }

  private setProgress(progress: DownloadProgress, callback?: (p: DownloadProgress) => void) {
    this.progressMap.set(progress.key, progress);
    callback?.(progress);
    this.emit();
  }

  private async readIndexFromDisk(): Promise<DownloadedChapterMetadata[]> {
    try {
      const res = await Filesystem.readFile({
        path: INDEX_FILE_PATH,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      if (typeof res.data === 'string' && res.data.trim()) {
        const parsed = JSON.parse(res.data) as unknown;
        if (Array.isArray(parsed)) {
          return parsed as DownloadedChapterMetadata[];
        }
      }
    } catch {
      // Index file may not exist yet; fall back to scanning directories
    }

    // Scan filesystem directories if _index.json is missing
    const discovered: DownloadedChapterMetadata[] = [];
    try {
      const mangaDirs = await Filesystem.readdir({
        path: CHAPTERS_ROOT,
        directory: Directory.Data,
      });
      for (const mEntry of mangaDirs.files) {
        if (mEntry.type !== 'directory') continue;
        const mPath = `${CHAPTERS_ROOT}/${mEntry.name}`;
        try {
          const chDirs = await Filesystem.readdir({
            path: mPath,
            directory: Directory.Data,
          });
          for (const cEntry of chDirs.files) {
            if (cEntry.type !== 'directory') continue;
            try {
              const metaRes = await Filesystem.readFile({
                path: `${mPath}/${cEntry.name}/metadata.json`,
                directory: Directory.Data,
                encoding: Encoding.UTF8,
              });
              if (typeof metaRes.data === 'string') {
                const meta = JSON.parse(metaRes.data) as DownloadedChapterMetadata;
                if (meta && meta.mangaId && meta.chapterId && Array.isArray(meta.pages)) {
                  discovered.push(meta);
                }
              }
            } catch {
              // Skip incomplete chapter folder
            }
          }
        } catch {
          // Ignore unreadable manga directory
        }
      }
    } catch {
      // chapters/ directory doesn't exist yet
      return readLocalIndexCache();
    }

    if (discovered.length > 0) {
      await this.saveIndex(discovered);
    }
    return discovered;
  }

  private async saveIndex(items: DownloadedChapterMetadata[]): Promise<void> {
    const sorted = [...items].sort((a, b) => b.downloadedAt - a.downloadedAt);
    this.indexCache = sorted;
    writeLocalIndexCache(sorted);
    try {
      await Filesystem.writeFile({
        path: INDEX_FILE_PATH,
        data: JSON.stringify(sorted),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });
    } catch {
      // Non-fatal if index write fails; individual metadata.json files remain intact
    }
  }

  async listDownloadedChapters(forceRefresh = false): Promise<DownloadedChapterMetadata[]> {
    if (!forceRefresh && this.indexCache) {
      return this.indexCache;
    }
    if (!forceRefresh && this.indexLoadPromise) {
      return this.indexLoadPromise;
    }
    this.indexLoadPromise = this.readIndexFromDisk()
      .then((items) => {
        const sorted = [...items].sort((a, b) => b.downloadedAt - a.downloadedAt);
        this.indexCache = sorted;
        writeLocalIndexCache(sorted);
        return sorted;
      })
      .finally(() => {
        this.indexLoadPromise = null;
      });
    return this.indexLoadPromise;
  }

  isChapterDownloadedSync(input: OfflineChapterIdentityInput): boolean {
    const list = this.indexCache ?? readLocalIndexCache();
    return Boolean(this.matchMetadataInList(list, input));
  }

  private matchMetadataInList(
    list: DownloadedChapterMetadata[],
    input: OfflineChapterIdentityInput,
  ): DownloadedChapterMetadata | undefined {
    const { mangaKey, chapterKey } = buildOfflineChapterIds(input);
    const exact = list.find((m) => m.mangaId === mangaKey && m.chapterId === chapterKey);
    if (exact) return exact;

    if (input.chapterUrl) {
      const cleanUrl = input.chapterUrl.trim();
      const byUrl = list.find(
        (m) => m.sourceId === input.sourceId && m.chapterUrl?.trim() === cleanUrl,
      );
      if (byUrl) return byUrl;
    }

    if (input.seriesId && input.seriesId > 0 && input.chapterNumber != null) {
      const bySeriesAndNum = list.find(
        (m) =>
          m.seriesId === input.seriesId &&
          m.sourceId === input.sourceId &&
          m.chapterNumber === input.chapterNumber,
      );
      if (bySeriesAndNum) return bySeriesAndNum;
    }

    return undefined;
  }

  async findLocalChapter(
    input: OfflineChapterIdentityInput,
  ): Promise<DownloadedChapterMetadata | null> {
    const list = await this.listDownloadedChapters();
    const matched = this.matchMetadataInList(list, input);
    if (!matched) return null;

    // Verify metadata.json actually exists on disk
    try {
      const metaRes = await Filesystem.readFile({
        path: `${getChapterDir(matched.mangaId, matched.chapterId)}/metadata.json`,
        directory: Directory.Data,
        encoding: Encoding.UTF8,
      });
      if (typeof metaRes.data === 'string') {
        return JSON.parse(metaRes.data) as DownloadedChapterMetadata;
      }
    } catch {
      // Stale index entry; remove it cleanly
      await this.removeFromIndex(matched.mangaId, matched.chapterId);
      return null;
    }
    return matched;
  }

  async isChapterDownloaded(mangaId: string, chapterId: string): Promise<boolean> {
    try {
      await Filesystem.stat({
        path: `${getChapterDir(mangaId, chapterId)}/metadata.json`,
        directory: Directory.Data,
      });
      return true;
    } catch {
      return false;
    }
  }

  async isChapterDownloadedByInput(input: OfflineChapterIdentityInput): Promise<boolean> {
    const found = await this.findLocalChapter(input);
    return Boolean(found);
  }

  async getDownloadedSize(): Promise<number> {
    const list = await this.listDownloadedChapters();
    let total = 0;
    for (const item of list) {
      if (Number.isFinite(item.sizeBytes) && item.sizeBytes > 0) {
        total += item.sizeBytes;
      }
    }
    return total;
  }

  private async upsertIndex(entry: DownloadedChapterMetadata): Promise<void> {
    const list = await this.listDownloadedChapters();
    const filtered = list.filter(
      (m) => !(m.mangaId === entry.mangaId && m.chapterId === entry.chapterId),
    );
    filtered.unshift(entry);
    await this.saveIndex(filtered);
    this.emit();
  }

  private async removeFromIndex(mangaId: string, chapterId: string): Promise<void> {
    const list = await this.listDownloadedChapters();
    const filtered = list.filter(
      (m) => !(m.mangaId === mangaId && m.chapterId === chapterId),
    );
    await this.saveIndex(filtered);
    this.emit();
  }

  async downloadChapter(params: DownloadChapterParams): Promise<DownloadedChapterMetadata> {
    const { mangaKey, chapterKey } = buildOfflineChapterIds({
      mangaId: params.mangaId,
      seriesId: params.seriesId,
      mangaTitle: params.mangaTitle,
      sourceId: params.sourceId,
      chapterNumber: params.chapterNumber,
      chapterId: params.chapterId,
      chapterUrl: params.chapterUrl,
    });
    const compoundKey = getCompoundKey(mangaKey, chapterKey);

    // If already downloading, avoid starting a duplicate job
    if (this.activeControllers.has(compoundKey)) {
      const existing = this.progressMap.get(compoundKey);
      throw new Error(
        existing?.status === 'downloading' || existing?.status === 'resolving'
          ? 'Este capítulo ya se está descargando.'
          : 'Descarga en curso.',
      );
    }

    const settings = loadSettings();
    const networkError = checkNetworkAllowed(settings.wifiOnly);
    if (networkError) {
      const errProgress: DownloadProgress = {
        key: compoundKey,
        mangaId: mangaKey,
        chapterId: chapterKey,
        mangaTitle: params.mangaTitle,
        chapterTitle: params.chapterTitle,
        chapterNumber: params.chapterNumber,
        sourceId: params.sourceId,
        sourceName: params.sourceName || params.sourceId,
        downloaded: 0,
        total: 0,
        status: 'error',
        error: networkError,
      };
      this.setProgress(errProgress, params.onProgress);
      throw new Error(networkError);
    }

    const maxMb = settings.offlineMaxMb ?? 500;
    if (maxMb > 0) {
      const usedBytes = await this.getDownloadedSize();
      const limitBytes = maxMb * 1024 * 1024;
      if (usedBytes >= limitBytes) {
        const limitMsg = `Límite offline alcanzado (${maxMb} MB). Elimina capítulos o amplía el límite en Cuenta.`;
        this.setProgress(
          {
            key: compoundKey,
            mangaId: mangaKey,
            chapterId: chapterKey,
            mangaTitle: params.mangaTitle,
            chapterTitle: params.chapterTitle,
            chapterNumber: params.chapterNumber,
            sourceId: params.sourceId,
            sourceName: params.sourceName || params.sourceId,
            downloaded: 0,
            total: 0,
            status: 'error',
            error: limitMsg,
          },
          params.onProgress,
        );
        throw new Error(limitMsg);
      }
    }

    const controller = new AbortController();
    this.activeControllers.set(compoundKey, controller);
    const chapterDir = getChapterDir(mangaKey, chapterKey);

    try {
      let imageUrls = (params.imageUrls ?? []).filter(Boolean);
      let resolvedHeaders: Record<string, string> | undefined;
      let resolvedBaseUrl = params.baseUrl;
      if (imageUrls.length === 0) {
        this.setProgress(
          {
            key: compoundKey,
            mangaId: mangaKey,
            chapterId: chapterKey,
            mangaTitle: params.mangaTitle,
            chapterTitle: params.chapterTitle,
            chapterNumber: params.chapterNumber,
            sourceId: params.sourceId,
            sourceName: params.sourceName || params.sourceId,
            downloaded: 0,
            total: 0,
            status: 'resolving',
          },
          params.onProgress,
        );

        const resolved = await fetchReaderPages({
          seriesId: params.seriesId ?? 0,
          chapter: params.chapterNumber,
          sourceId: params.sourceId,
          chapterUrl: params.chapterUrl,
          baseUrl: params.baseUrl,
          customHeaders: params.customHeaders,
        });

        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }
        resolvedHeaders = resolved.headers;
        resolvedBaseUrl = resolved.baseUrl || resolvedBaseUrl;
        imageUrls = (resolved.pages ?? []).filter(Boolean);
        if (imageUrls.length === 0) {
          throw new Error(
            resolved.error || 'No se encontraron páginas disponibles para descargar en este capítulo.',
          );
        }
      }

      const total = imageUrls.length;
      const pagesMeta: DownloadedPageEntry[] = [];
      let totalBytes = 0;
      let failedPagesCount = 0;

      this.setProgress(
        {
          key: compoundKey,
          mangaId: mangaKey,
          chapterId: chapterKey,
          mangaTitle: params.mangaTitle,
          chapterTitle: params.chapterTitle,
          chapterNumber: params.chapterNumber,
          sourceId: params.sourceId,
          sourceName: params.sourceName || params.sourceId,
          downloaded: 0,
          total,
          status: 'downloading',
        },
        params.onProgress,
      );

      for (let i = 0; i < total; i++) {
        if (controller.signal.aborted) {
          throw new DOMException('Aborted', 'AbortError');
        }

        const pageUrl = imageUrls[i];
        try {
          let payload: { bytes: Uint8Array; mimeType: string } | null = null;

          if (pageUrl.startsWith('data:')) {
            const match = pageUrl.match(/^data:([^;]+);base64,(.+)$/);
            if (match) {
              payload = {
                mimeType: match[1] || 'image/jpeg',
                bytes: base64ToBytes(match[2]),
              };
            }
          } else {
            const headers = {
              ...(resolvedHeaders ?? {}),
              ...this.buildImageRequestHeaders(
                pageUrl,
                params.chapterUrl,
                resolvedBaseUrl,
                params.customHeaders,
              ),
            };
            payload = await fetchImageBytes(pageUrl, headers, 25000, controller.signal);
            if (!payload && !controller.signal.aborted) {
              await new Promise((r) => setTimeout(r, 600));
              payload = await fetchImageBytes(pageUrl, headers, 25000, controller.signal);
            }
          }

          if (controller.signal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (!payload || payload.bytes.length === 0) {
            failedPagesCount += 1;
            console.warn(
              `[ChapterDownloader] Página ${i + 1}/${total} vacía o fallida; continuando con las siguientes:`,
              pageUrl,
            );
          } else {
            const ext = inferImageExtension(payload.mimeType, pageUrl);
            const fileName = `${String(i + 1).padStart(3, '0')}.${ext}`;
            const filePath = `${chapterDir}/${fileName}`;
            const base64Data = bytesToBase64(payload.bytes);

            await Filesystem.writeFile({
              path: filePath,
              data: base64Data,
              directory: Directory.Data,
              recursive: true,
            });

            totalBytes += payload.bytes.byteLength;
            pagesMeta.push({
              fileName,
              mimeType: payload.mimeType || 'image/jpeg',
              sizeBytes: payload.bytes.byteLength,
            });
          }
        } catch (pageErr) {
          if (
            controller.signal.aborted ||
            (pageErr instanceof DOMException && pageErr.name === 'AbortError')
          ) {
            throw pageErr;
          }
          failedPagesCount += 1;
          console.warn(
            `[ChapterDownloader] Error en página ${i + 1}/${total}; continuando con la siguiente:`,
            pageErr,
          );
        }

        this.setProgress(
          {
            key: compoundKey,
            mangaId: mangaKey,
            chapterId: chapterKey,
            mangaTitle: params.mangaTitle,
            chapterTitle: params.chapterTitle,
            chapterNumber: params.chapterNumber,
            sourceId: params.sourceId,
            sourceName: params.sourceName || params.sourceId,
            downloaded: i + 1,
            total,
            status: 'downloading',
          },
          params.onProgress,
        );
      }

      if (pagesMeta.length === 0) {
        throw new Error('No se pudo descargar ninguna página de este capítulo.');
      }

      const metadata: DownloadedChapterMetadata = {
        mangaId: mangaKey,
        chapterId: chapterKey,
        seriesId: params.seriesId ?? 0,
        mangaTitle: params.mangaTitle,
        chapterTitle: params.chapterTitle,
        chapterNumber: params.chapterNumber,
        sourceId: params.sourceId,
        sourceName: params.sourceName || params.sourceId,
        chapterUrl: params.chapterUrl,
        baseUrl: resolvedBaseUrl,
        downloadedAt: Date.now(),
        totalPages: pagesMeta.length,
        ...(failedPagesCount > 0 ? { failedPages: failedPagesCount } : {}),
        sizeBytes: totalBytes,
        pages: pagesMeta,
      };

      await Filesystem.writeFile({
        path: `${chapterDir}/metadata.json`,
        data: JSON.stringify(metadata),
        directory: Directory.Data,
        encoding: Encoding.UTF8,
        recursive: true,
      });

      await this.upsertIndex(metadata);

      this.setProgress(
        {
          key: compoundKey,
          mangaId: mangaKey,
          chapterId: chapterKey,
          mangaTitle: params.mangaTitle,
          chapterTitle: params.chapterTitle,
          chapterNumber: params.chapterNumber,
          sourceId: params.sourceId,
          sourceName: params.sourceName || params.sourceId,
          downloaded: total,
          total,
          status: 'completed',
        },
        params.onProgress,
      );

      return metadata;
    } catch (err) {
      // Remove incomplete files so corrupted partial chapters aren't left behind
      await Filesystem.rmdir({
        path: chapterDir,
        directory: Directory.Data,
        recursive: true,
      }).catch(() => undefined);

      const aborted =
        controller.signal.aborted ||
        (err instanceof DOMException && err.name === 'AbortError');
      const message = aborted
        ? 'Descarga cancelada.'
        : err instanceof Error
          ? err.message
          : 'Error al descargar el capítulo.';

      this.setProgress(
        {
          key: compoundKey,
          mangaId: mangaKey,
          chapterId: chapterKey,
          mangaTitle: params.mangaTitle,
          chapterTitle: params.chapterTitle,
          chapterNumber: params.chapterNumber,
          sourceId: params.sourceId,
          sourceName: params.sourceName || params.sourceId,
          downloaded: 0,
          total: 0,
          status: aborted ? 'cancelled' : 'error',
          error: aborted ? undefined : message,
        },
        params.onProgress,
      );

      throw new Error(message);
    } finally {
      this.activeControllers.delete(compoundKey);
    }
  }

  private buildImageRequestHeaders(
    imageUrl: string,
    chapterUrl?: string,
    baseUrl?: string,
    customHeaders?: SourceCustomHeaders,
  ): Record<string, string> {
    const headers: Record<string, string> = {};
    const cfSession =
      getCachedCfSession(imageUrl) ||
      (chapterUrl ? getCachedCfSession(chapterUrl) : null) ||
      (baseUrl ? getCachedCfSession(baseUrl) : null);

    const ref =
      customHeaders?.referer?.trim() ||
      chapterUrl?.trim() ||
      (baseUrl ? `${baseUrl.replace(/\/+$/, '')}/` : '');
    if (ref) headers.Referer = ref;

    const ua = customHeaders?.userAgent?.trim() || cfSession?.userAgent;
    if (ua) headers['User-Agent'] = ua;

    const ck = customHeaders?.cookie?.trim() || cfSession?.cookie;
    if (ck) headers.Cookie = ck;

    return headers;
  }

  cancelDownload(mangaId: string, chapterId: string) {
    const key = getCompoundKey(mangaId, chapterId);
    const controller = this.activeControllers.get(key);
    if (controller) {
      controller.abort();
    }
  }

  async getLocalPages(mangaId: string, chapterId: string): Promise<LocalPageAsset[]> {
    const chapterDir = getChapterDir(mangaId, chapterId);
    const metaRes = await Filesystem.readFile({
      path: `${chapterDir}/metadata.json`,
      directory: Directory.Data,
      encoding: Encoding.UTF8,
    });
    if (typeof metaRes.data !== 'string') return [];
    const meta = JSON.parse(metaRes.data) as DownloadedChapterMetadata;
    const pages: LocalPageAsset[] = [];

    for (const p of meta.pages) {
      const filePath = `${chapterDir}/${p.fileName}`;
      if (isNativeRuntime()) {
        try {
          const uriRes = await Filesystem.getUri({
            path: filePath,
            directory: Directory.Data,
          });
          if (uriRes?.uri && uriRes.uri.startsWith('file://')) {
            pages.push({
              src: Capacitor.convertFileSrc(uriRes.uri),
              path: filePath,
              mimeType: p.mimeType || 'image/jpeg',
            });
            continue;
          }
        } catch {
          // Fall back to reading file directly below
        }
      }

      const blobUrl = await this.readLocalPageBlobUrl(filePath, p.mimeType || 'image/jpeg');
      if (blobUrl) {
        pages.push({
          src: blobUrl,
          path: filePath,
          mimeType: p.mimeType || 'image/jpeg',
        });
      }
    }

    return pages;
  }

  async getLocalImages(mangaId: string, chapterId: string): Promise<string[]> {
    const assets = await this.getLocalPages(mangaId, chapterId);
    return assets.map((a) => a.src);
  }

  async readLocalPageBlobUrl(filePath: string, mimeType = 'image/jpeg'): Promise<string | null> {
    try {
      const fileRes = await Filesystem.readFile({
        path: filePath,
        directory: Directory.Data,
      });
      if (typeof fileRes.data === 'string' && fileRes.data.length > 0) {
        const bytes = base64ToBytes(fileRes.data);
        const safeBytes = new Uint8Array(bytes.byteLength);
        safeBytes.set(bytes);
        const blob = new Blob([safeBytes.buffer], { type: mimeType });
        return URL.createObjectURL(blob);
      }
      if (fileRes.data instanceof Blob) {
        return URL.createObjectURL(fileRes.data);
      }
    } catch {
      return null;
    }
    return null;
  }

  async deleteChapter(mangaId: string, chapterId: string): Promise<void> {
    const key = getCompoundKey(mangaId, chapterId);
    this.cancelDownload(mangaId, chapterId);
    this.progressMap.delete(key);

    await Filesystem.rmdir({
      path: getChapterDir(mangaId, chapterId),
      directory: Directory.Data,
      recursive: true,
    }).catch(() => undefined);

    // Clean up empty parent manga folder if nothing left inside
    try {
      const entries = await Filesystem.readdir({
        path: `${CHAPTERS_ROOT}/${mangaId}`,
        directory: Directory.Data,
      });
      if (entries.files.length === 0) {
        await Filesystem.rmdir({
          path: `${CHAPTERS_ROOT}/${mangaId}`,
          directory: Directory.Data,
          recursive: true,
        }).catch(() => undefined);
      }
    } catch {
      // Parent folder already gone
    }

    await this.removeFromIndex(mangaId, chapterId);
  }

  async clearAllDownloads(): Promise<void> {
    for (const controller of this.activeControllers.values()) {
      controller.abort();
    }
    this.activeControllers.clear();
    this.progressMap.clear();

    await Filesystem.rmdir({
      path: CHAPTERS_ROOT,
      directory: Directory.Data,
      recursive: true,
    }).catch(() => undefined);

    this.indexCache = [];
    writeLocalIndexCache([]);
    this.emit();
  }
}

export const chapterDownloader = new ChapterDownloaderService();

export async function downloadChapter(
  sourceId: string,
  chapterUrl: string,
  chapterName: string,
  pages: string[],
  onProgress?: (progress: DownloadProgress) => void,
): Promise<DownloadedChapterMetadata> {
  const numMatch = chapterName.match(/(\d+(?:\.\d+)?)/);
  const chapterNumber = numMatch ? Number(numMatch[1]) : 1;
  return chapterDownloader.downloadChapter({
    sourceId,
    chapterUrl,
    chapterId: chapterUrl || chapterName,
    chapterTitle: chapterName,
    chapterNumber: Number.isFinite(chapterNumber) ? chapterNumber : 1,
    mangaTitle: chapterName,
    imageUrls: pages,
    onProgress,
  });
}
