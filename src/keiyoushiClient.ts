import { Directory, Filesystem } from '@capacitor/filesystem';
import {
  BUILTIN_SOURCES,
  matchDedicatedSource,
  type DedicatedSourceDef,
} from './cmsExtractors';
import {
  cleanExtensionAppLabel,
  getNativeInstalledExtensions,
  type NativeDetectedExtension,
} from './extensionDetector';
import { HttpStatusError, isNativeRuntime, requestBytes } from './nativeHttp';
import { classifySensitiveLabel } from './sensitive';
import type { CatalogSourceItem } from './types';

export { BUILTIN_SOURCES };

export const DEFAULT_KEIYOUSHI_REPO =
  'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb';

const KEIYOUSHI_CACHE_KEY = 'bakalist_keiyoushi_catalog_v3';
const KNOWN_CACHED_EXTENSIONS_KEY = 'bakalist_cached_extensions_v1';
const EXT_ICON_CACHE_KEY = 'bakalist_ext_icon_cache';
const CATALOG_TTL_MS = 15 * 60 * 1000;

export function isSensitiveExtension(
  src: Pick<CatalogSourceItem, 'nsfw' | 'name' | 'pkg' | 'note'>,
): boolean {
  if (src.nsfw === '18+') return true;
  if (classifySensitiveLabel(src.name) !== null) return true;
  if (classifySensitiveLabel(src.pkg) !== null) return true;
  return false;
}

function faviconUrl(baseUrl: string): string | null {
  try {
    const host = new URL(baseUrl).hostname;
    return `https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`;
  } catch {
    return null;
  }
}

export type { DedicatedSourceDef };

export function buildBuiltinCatalogItems(): CatalogSourceItem[] {
  return BUILTIN_SOURCES.map((s) => ({
    id: s.id,
    name: s.name,
    pkg: `eu.kanade.tachiyomi.extension.${s.lang}.${s.id}`,
    lang: s.lang,
    baseUrl: s.baseUrl,
    iconUrl: faviconUrl(s.baseUrl),
    version: 'Web 1.0',
    nsfw: 'SFW',
    repoOrigin: 'Adaptador integrado',
    adapterSupported: true,
    adapterKind: 'dedicated',
    note: s.note,
  }));
}

export function normalizeKeiyoushiRepoUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return DEFAULT_KEIYOUSHI_REPO;

  // Convert github.com/<owner>/<repo>/raw/<branch>/<path> or /blob/ into raw.githubusercontent.com
  const ghMatch = trimmed.match(
    /^https?:\/\/github\.com\/([^/]+)\/([^/]+)\/(?:raw|blob)\/([^/]+)\/(.+)$/i,
  );
  let normalized = ghMatch
    ? `https://raw.githubusercontent.com/${ghMatch[1]}/${ghMatch[2]}/${ghMatch[3]}/${ghMatch[4]}`
    : trimmed;

  if (normalized.endsWith('/index.min.proto')) {
    normalized = normalized.replace(/\/index\.min\.proto$/, '/index.pb');
  }
  return normalized;
}

function buildCandidateRepoUrls(effectiveRepo: string): string[] {
  const out = new Set<string>([effectiveRepo]);
  if (effectiveRepo.endsWith('/index.min.json')) {
    out.add(effectiveRepo.replace(/\/index\.min\.json$/, '/index.pb'));
    out.add(effectiveRepo.replace(/\/index\.min\.json$/, '/index.json'));
  } else if (effectiveRepo.endsWith('/index.pb')) {
    out.add(effectiveRepo.replace(/\/index\.pb$/, '/index.json'));
  } else if (effectiveRepo.endsWith('/index.json')) {
    out.add(effectiveRepo.replace(/\/index\.json$/, '/index.pb'));
  } else if (effectiveRepo.endsWith('/repo.json')) {
    out.add(effectiveRepo.replace(/\/repo\.json$/, '/index.pb'));
    out.add(effectiveRepo.replace(/\/repo\.json$/, '/index.json'));
  }
  return Array.from(out);
}

// ---------------- Pure Uint8Array Protobuf & Gzip Decoder ----------------

const utf8Decoder = new TextDecoder('utf-8');

function readVarintBig(bytes: Uint8Array, pos: number): [bigint, number] {
  let res = 0n;
  let shift = 0n;
  let cursor = pos;
  while (cursor < bytes.length) {
    const b = BigInt(bytes[cursor++]);
    res |= (b & 0x7fn) << shift;
    if ((b & 0x80n) === 0n) break;
    shift += 7n;
    if (shift > 70n) break;
  }
  return [res, cursor];
}

function parseProtoMsg(bytes: Uint8Array): Record<number, Array<bigint | Uint8Array>> {
  const out: Record<number, Array<bigint | Uint8Array>> = {};
  let pos = 0;
  while (pos < bytes.length) {
    const [tagBig, p1] = readVarintBig(bytes, pos);
    pos = p1;
    const tag = Number(tagBig);
    const field = tag >>> 3;
    const wire = tag & 7;
    if (field <= 0) break;

    let val: bigint | Uint8Array;
    if (wire === 0) {
      [val, pos] = readVarintBig(bytes, pos);
    } else if (wire === 2) {
      const [lenBig, p2] = readVarintBig(bytes, pos);
      const len = Number(lenBig);
      pos = p2;
      if (!Number.isFinite(len) || len < 0 || pos + len > bytes.length) break;
      val = bytes.subarray(pos, pos + len);
      pos += len;
    } else if (wire === 1) {
      if (pos + 8 > bytes.length) break;
      val = bytes.subarray(pos, pos + 8);
      pos += 8;
    } else if (wire === 5) {
      if (pos + 4 > bytes.length) break;
      val = bytes.subarray(pos, pos + 4);
      pos += 4;
    } else {
      break;
    }
    if (!out[field]) out[field] = [];
    out[field].push(val);
  }
  return out;
}

function protoStr(msg: Record<number, Array<bigint | Uint8Array>>, field: number): string {
  const v = msg[field]?.[0];
  return v instanceof Uint8Array ? utf8Decoder.decode(v) : '';
}

function protoInt(msg: Record<number, Array<bigint | Uint8Array>>, field: number): number | undefined {
  const v = msg[field]?.[0];
  if (typeof v === 'bigint') {
    const n = Number(v);
    return Number.isFinite(n) ? n : undefined;
  }
  if (v instanceof Uint8Array) {
    const parsed = Number.parseInt(utf8Decoder.decode(v).trim(), 10);
    return Number.isFinite(parsed) ? parsed : undefined;
  }
  return undefined;
}

function resolveApkDownloadUrl(rawApk: string | undefined, sourceUrl: string): string | undefined {
  const trimmed = (rawApk || '').trim();
  if (!trimmed) return undefined;
  if (/^https?:\/\//i.test(trimmed)) {
    return trimmed;
  }
  try {
    const cleanFile = trimmed.replace(/^\/+/, '');
    const base = new URL(sourceUrl);
    const dir = base.pathname.replace(/\/[^/]*$/, '');
    const rel = cleanFile.includes('/') ? cleanFile : `apk/${cleanFile}`;
    return `${base.origin}${dir}/${rel}`;
  } catch {
    return undefined;
  }
}

async function maybeGunzip(bytes: Uint8Array): Promise<Uint8Array> {
  if (bytes.length < 2 || bytes[0] !== 0x1f || bytes[1] !== 0x8b) {
    return bytes;
  }
  if (typeof DecompressionStream !== 'undefined') {
    const copy = new Uint8Array(bytes.byteLength);
    copy.set(bytes);
    const stream = new Blob([copy]).stream().pipeThrough(new DecompressionStream('gzip'));
    const ab = await new Response(stream).arrayBuffer();
    return new Uint8Array(ab);
  }
  throw new Error('Este entorno no soporta descompresión gzip para index.pb.');
}

interface RawJsonSource {
  id?: string | number;
  name?: string;
  lang?: string;
  language?: string;
  baseUrl?: string;
  homeUrl?: string;
}

interface RawJsonExtension {
  name?: string;
  pkg?: string;
  packageName?: string;
  apk?: string;
  lang?: string;
  language?: string;
  code?: number;
  versionCode?: number;
  version?: string;
  versionName?: string;
  nsfw?: number;
  hasNSFW?: boolean;
  contentWarning?: string;
  iconUrl?: string;
  icon?: string;
  resources?: {
    apkUrl?: string;
    iconUrl?: string;
  };
  sources?: RawJsonSource[];
}

function extractExtensionsArrayFromJson(parsed: unknown): RawJsonExtension[] {
  if (Array.isArray(parsed)) return parsed as RawJsonExtension[];
  if (!parsed || typeof parsed !== 'object') return [];
  const obj = parsed as {
    extensionList?: { extensions?: RawJsonExtension[] } | RawJsonExtension[];
    extensions?: RawJsonExtension[];
  };
  if (Array.isArray(obj.extensions)) return obj.extensions;
  if (Array.isArray(obj.extensionList)) return obj.extensionList;
  if (obj.extensionList && Array.isArray(obj.extensionList.extensions)) {
    return obj.extensionList.extensions;
  }
  return [];
}

function mapJsonNsfw(ext: RawJsonExtension): CatalogSourceItem['nsfw'] {
  if (ext.contentWarning === 'CONTENT_WARNING_NSFW' || ext.hasNSFW === true) return '18+';
  if (ext.contentWarning === 'CONTENT_WARNING_MIXED') return 'MIXED';
  if (ext.contentWarning === 'CONTENT_WARNING_SAFE') return 'SFW';
  if (ext.nsfw === 1 || ext.nsfw === 3) return '18+';
  if (ext.nsfw === 2) return 'MIXED';
  return 'SFW';
}

export async function parseKeiyoushiPayload(
  bytes: Uint8Array,
  sourceUrl: string,
): Promise<{ items: CatalogSourceItem[]; outdatedStub?: boolean }> {
  const raw = await maybeGunzip(bytes);
  const headText = utf8Decoder.decode(raw.subarray(0, 64)).trimStart();
  const looksJson =
    headText.startsWith('[') || headText.startsWith('{') || sourceUrl.toLowerCase().endsWith('.json');

  const parsedMap = new Map<string, CatalogSourceItem>();
  for (const b of buildBuiltinCatalogItems()) {
    parsedMap.set(b.id, b);
  }

  if (looksJson && (headText.startsWith('[') || headText.startsWith('{'))) {
    const jsonParsed = JSON.parse(utf8Decoder.decode(raw)) as unknown;
    const extList = extractExtensionsArrayFromJson(jsonParsed);
    if (
      extList.length > 0 &&
      extList.length <= 3 &&
      extList.some((e) => (e.name || '').toLowerCase().includes('outdated'))
    ) {
      return { items: [], outdatedStub: true };
    }

    for (const ext of extList) {
      const nsfwTag = mapJsonNsfw(ext);
      const pkg = (ext.packageName || ext.pkg || '').trim();
      const version = (ext.versionName || ext.version || '').trim() || undefined;
      const versionCode =
        typeof ext.versionCode === 'number' && Number.isFinite(ext.versionCode)
          ? ext.versionCode
          : typeof ext.code === 'number' && Number.isFinite(ext.code)
            ? ext.code
            : undefined;
      const apkUrl = resolveApkDownloadUrl(ext.resources?.apkUrl || ext.apk, sourceUrl);
      const extIcon = (ext.resources?.iconUrl || ext.iconUrl || ext.icon || '').trim() || null;

      for (const src of ext.sources ?? []) {
        const baseUrl = (src.homeUrl || src.baseUrl || '').trim();
        if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) continue;
        const sName = (src.name || ext.name || 'Fuente').trim();
        const lang = (src.language || src.lang || ext.language || ext.lang || 'all').toLowerCase();
        const matched = matchDedicatedSource(baseUrl) || matchDedicatedSource(sName);
        const sid = matched?.id ?? String(src.id || `${pkg || sName}:${lang}`).toLowerCase();
        const resolvedIcon = extIcon || faviconUrl(baseUrl);
        const existing = parsedMap.get(sid);

        if (existing && matched) {
          parsedMap.set(sid, {
            ...existing,
            iconUrl: resolvedIcon || existing.iconUrl,
            version: version || existing.version,
            versionCode: versionCode ?? existing.versionCode,
            apkUrl: apkUrl || existing.apkUrl,
            nsfw: nsfwTag,
            pkg: pkg || existing.pkg,
            repoOrigin: 'Keiyoushi + Directo',
          });
        } else if (!existing) {
          parsedMap.set(sid, {
            id: sid,
            name: sName,
            pkg: pkg || sid,
            lang,
            baseUrl,
            iconUrl: resolvedIcon,
            version,
            versionCode,
            apkUrl,
            nsfw: nsfwTag,
            repoOrigin: 'Keiyoushi',
            adapterSupported: true,
            adapterKind: matched ? 'dedicated' : 'generic',
            note: matched?.note,
          });
        }
      }
    }

    return { items: Array.from(parsedMap.values()) };
  }

  const root = parseProtoMsg(raw);
  const first101 = root[101]?.[0];
  const container = first101 instanceof Uint8Array ? parseProtoMsg(first101) : root;
  const extBufs = (container[1] ?? []).filter((x): x is Uint8Array => x instanceof Uint8Array);

  for (const eb of extBufs) {
    const ext = parseProtoMsg(eb);
    const extName = protoStr(ext, 1);
    const pkg = protoStr(ext, 2);
    const metaBuf = ext[3]?.[0];
    const meta = metaBuf instanceof Uint8Array ? parseProtoMsg(metaBuf) : {};
    const apkUrl = resolveApkDownloadUrl(protoStr(meta, 1), sourceUrl);
    const iconUrl = protoStr(meta, 2) || null;
    const versionCode = protoInt(ext, 5);
    const version = protoStr(ext, 6) || undefined;
    const nsfwRaw = typeof ext[7]?.[0] === 'bigint' ? Number(ext[7][0]) : 1;
    const nsfwTag: CatalogSourceItem['nsfw'] =
      nsfwRaw === 3 ? '18+' : nsfwRaw === 2 ? 'MIXED' : 'SFW';

    const sourceBufs = (ext[8] ?? []).filter((x): x is Uint8Array => x instanceof Uint8Array);
    for (const sb of sourceBufs) {
      const s = parseProtoMsg(sb);
      const rawId = s[1]?.[0];
      const sName = protoStr(s, 2) || extName || 'Fuente';
      const lang = (protoStr(s, 3) || 'all').toLowerCase();
      const baseUrl = protoStr(s, 4).trim();
      if (!baseUrl || !/^https?:\/\//i.test(baseUrl)) continue;
      const matched = matchDedicatedSource(baseUrl) || matchDedicatedSource(sName);
      const idStr =
        typeof rawId === 'bigint'
          ? rawId.toString()
          : `${pkg}:${sName}`;
      const sid = matched?.id ?? idStr;
      const resolvedIcon = iconUrl || faviconUrl(baseUrl);
      const existing = parsedMap.get(sid);

      if (existing && matched) {
        parsedMap.set(sid, {
          ...existing,
          iconUrl: resolvedIcon || existing.iconUrl,
          version: version || existing.version,
          versionCode: versionCode ?? existing.versionCode,
          apkUrl: apkUrl || existing.apkUrl,
          nsfw: nsfwTag,
          pkg: pkg || existing.pkg,
          repoOrigin: 'Keiyoushi + Directo',
        });
      } else if (!existing) {
        parsedMap.set(sid, {
          id: sid,
          name: sName,
          pkg: pkg || sid,
          lang,
          baseUrl,
          iconUrl: resolvedIcon,
          version,
          versionCode,
          apkUrl,
          nsfw: nsfwTag,
          repoOrigin: 'Keiyoushi',
          adapterSupported: true,
          adapterKind: matched ? 'dedicated' : 'generic',
          note: matched?.note,
        });
      }
    }
  }

  return { items: Array.from(parsedMap.values()) };
}

interface StoredKeiyoushiCache {
  repoUrl: string;
  fetchedAt: number;
  items: CatalogSourceItem[];
}

function readStoredCatalogCache(): StoredKeiyoushiCache | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(KEIYOUSHI_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredKeiyoushiCache>;
    if (!Array.isArray(parsed.items) || parsed.items.length === 0) return null;
    return {
      repoUrl: typeof parsed.repoUrl === 'string' ? parsed.repoUrl : DEFAULT_KEIYOUSHI_REPO,
      fetchedAt: typeof parsed.fetchedAt === 'number' ? parsed.fetchedAt : 0,
      items: parsed.items,
    };
  } catch {
    return null;
  }
}

function writeStoredCatalogCache(entry: StoredKeiyoushiCache) {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(KEIYOUSHI_CACHE_KEY, JSON.stringify(entry));
  } catch {
    // Ignore quota limits
  }
}

function formatDownloadFailure(err: unknown): string {
  if (err instanceof HttpStatusError) {
    return err.status === 408 ? err.message : `HTTP ${err.status}: ${err.message}`;
  }
  if (err instanceof Error && err.message) {
    return err.message;
  }
  return 'error de red';
}

export async function fetchKeiyoushiCatalogDirect(params: {
  repoUrl?: string;
  lang?: string;
  query?: string;
  refresh?: boolean;
  enabled?: boolean;
}): Promise<{
  items: CatalogSourceItem[];
  total: number;
  fetchedAt: number;
  repoUrl: string;
  offlineFallback?: boolean;
  warning?: string;
}> {
  const effectiveRepo = normalizeKeiyoushiRepoUrl(params.repoUrl);
  const builtin = buildBuiltinCatalogItems();

  let allItems: CatalogSourceItem[] = builtin;
  let fetchedAt = Date.now();
  let offlineFallback = false;
  let warning: string | undefined;

  if (params.enabled !== false) {
    const cached = readStoredCatalogCache();
    const cacheValid =
      !params.refresh &&
      cached &&
      cached.repoUrl === effectiveRepo &&
      Date.now() - cached.fetchedAt < CATALOG_TTL_MS;

    if (cacheValid && cached) {
      allItems = cached.items;
      fetchedAt = cached.fetchedAt;
    } else {
      const candidates = buildCandidateRepoUrls(effectiveRepo);
      let loadedItems: CatalogSourceItem[] | null = null;
      let lastErrorMsg = '';
      let usedFallbackUrl: string | null = null;

      for (const candidateUrl of candidates) {
        try {
          const bytes = await requestBytes(candidateUrl, { timeoutMs: 20000 });
          const parsed = await parseKeiyoushiPayload(bytes, candidateUrl);
          if (parsed.outdatedStub) {
            lastErrorMsg = `El índice ${candidateUrl} está marcado como obsoleto.`;
            continue;
          }
          if (parsed.items.length > builtin.length) {
            loadedItems = parsed.items;
            if (candidateUrl !== effectiveRepo) {
              usedFallbackUrl = candidateUrl;
            }
            break;
          }
          lastErrorMsg = `El índice ${candidateUrl} no contenía extensiones válidas.`;
        } catch (err) {
          lastErrorMsg = formatDownloadFailure(err);
        }
      }

      if (loadedItems) {
        allItems = loadedItems;
        fetchedAt = Date.now();
        writeStoredCatalogCache({
          repoUrl: effectiveRepo,
          fetchedAt,
          items: loadedItems,
        });
        if (usedFallbackUrl) {
          warning = `El enlace configurado devolvió formato obsoleto; cargado desde ${usedFallbackUrl}.`;
        }
      } else {
        offlineFallback = true;
        if (cached && cached.items.length > 0) {
          allItems = cached.items;
          fetchedAt = cached.fetchedAt;
          warning = `No se pudo actualizar el repositorio Keiyoushi (${lastErrorMsg || 'sin red'}). Mostrando catálogo en caché local.`;
        } else {
          allItems = builtin;
          warning = `No se pudo descargar el repositorio Keiyoushi (${lastErrorMsg || 'sin red'}). Mostrando fuentes integradas.`;
        }
      }
    }
  }

  const langFilter = (params.lang || 'Todos').toLowerCase();
  const q = (params.query || '').trim().toLowerCase();

  const filtered = allItems.filter((item) => {
    if (langFilter === 'español' || langFilter === 'es') {
      if (item.lang !== 'es' && item.lang !== 'all') return false;
    } else if (langFilter === 'english' || langFilter === 'en') {
      if (item.lang !== 'en' && item.lang !== 'all') return false;
    }
    if (q) {
      return (
        item.name.toLowerCase().includes(q) ||
        item.baseUrl.toLowerCase().includes(q) ||
        item.pkg.toLowerCase().includes(q) ||
        (item.version || '').toLowerCase().includes(q)
      );
    }
    return true;
  });

  filtered.sort((a, b) => {
    if (a.adapterKind !== b.adapterKind) return a.adapterKind === 'dedicated' ? -1 : 1;
    const aPref =
      (langFilter === 'español' && a.lang === 'es') ||
      (langFilter === 'english' && a.lang === 'en')
        ? 0
        : 1;
    const bPref =
      (langFilter === 'español' && b.lang === 'es') ||
      (langFilter === 'english' && b.lang === 'en')
        ? 0
        : 1;
    if (aPref !== bPref) return aPref - bPref;
    return a.name.localeCompare(b.name);
  });

  return {
    items: filtered.slice(0, 350),
    total: filtered.length,
    fetchedAt,
    repoUrl: effectiveRepo,
    offlineFallback,
    warning,
  };
}

export async function fetchAllKeiyoushiCatalogItems(params: {
  repoUrl?: string;
  refresh?: boolean;
  enabled?: boolean;
} = {}): Promise<{
  items: CatalogSourceItem[];
  fetchedAt: number;
  repoUrl: string;
  offlineFallback?: boolean;
  warning?: string;
}> {
  const effectiveRepo = normalizeKeiyoushiRepoUrl(params.repoUrl);
  const builtin = buildBuiltinCatalogItems();

  if (params.enabled === false) {
    return { items: builtin, fetchedAt: Date.now(), repoUrl: effectiveRepo };
  }

  const cached = readStoredCatalogCache();
  const cacheValid =
    !params.refresh &&
    cached &&
    cached.repoUrl === effectiveRepo &&
    Date.now() - cached.fetchedAt < CATALOG_TTL_MS;

  if (cacheValid && cached) {
    return {
      items: cached.items,
      fetchedAt: cached.fetchedAt,
      repoUrl: effectiveRepo,
    };
  }

  const candidates = buildCandidateRepoUrls(effectiveRepo);
  let loadedItems: CatalogSourceItem[] | null = null;
  let lastErrorMsg = '';

  for (const candidateUrl of candidates) {
    try {
      const bytes = await requestBytes(candidateUrl, { timeoutMs: 25000 });
      const parsed = await parseKeiyoushiPayload(bytes, candidateUrl);
      if (parsed.outdatedStub) {
        lastErrorMsg = `El índice ${candidateUrl} está marcado como obsoleto.`;
        continue;
      }
      if (parsed.items.length > builtin.length) {
        loadedItems = parsed.items;
        break;
      }
      lastErrorMsg = `El índice ${candidateUrl} no contenía extensiones válidas.`;
    } catch (err) {
      lastErrorMsg = formatDownloadFailure(err);
    }
  }

  if (loadedItems) {
    const fetchedAt = Date.now();
    writeStoredCatalogCache({
      repoUrl: effectiveRepo,
      fetchedAt,
      items: loadedItems,
    });
    return {
      items: loadedItems,
      fetchedAt,
      repoUrl: effectiveRepo,
    };
  }

  if (cached && cached.items.length > 0) {
    return {
      items: cached.items,
      fetchedAt: cached.fetchedAt,
      repoUrl: effectiveRepo,
      offlineFallback: true,
      warning: lastErrorMsg || 'Sin conexión con Keiyoushi.',
    };
  }

  return {
    items: builtin,
    fetchedAt: Date.now(),
    repoUrl: effectiveRepo,
    offlineFallback: true,
    warning: lastErrorMsg || 'Sin conexión con Keiyoushi.',
  };
}

function readKnownCachedExtensions(): CatalogSourceItem[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(KNOWN_CACHED_EXTENSIONS_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed.filter(
      (item): item is CatalogSourceItem =>
        Boolean(item && typeof item === 'object' && typeof (item as CatalogSourceItem).id === 'string'),
    );
  } catch {
    return [];
  }
}

export function rememberCachedExtension(item: CatalogSourceItem): void {
  try {
    if (typeof localStorage === 'undefined' || !item?.id) return;
    const current = readKnownCachedExtensions().filter((x) => x.id !== item.id);
    const next = [{ ...item }, ...current].slice(0, 150);
    localStorage.setItem(KNOWN_CACHED_EXTENSIONS_KEY, JSON.stringify(next));
  } catch {
    // Ignore quota errors
  }
}

function readCachedIconKeys(): string[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(EXT_ICON_CACHE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as Record<string, unknown>;
    return parsed && typeof parsed === 'object' ? Object.keys(parsed) : [];
  } catch {
    return [];
  }
}

function readLegacyCachedExtensions(): Array<Partial<CatalogSourceItem> & { id?: string; pkg?: string }> {
  const out: Array<Partial<CatalogSourceItem> & { id?: string; pkg?: string }> = [];
  if (typeof localStorage === 'undefined') return out;
  for (const key of ['bakalist_downloaded_extensions', 'keiyoushi_installed_extensions', 'tachiyomi_extensions']) {
    try {
      const raw = localStorage.getItem(key);
      if (!raw) continue;
      const parsed = JSON.parse(raw) as unknown;
      if (Array.isArray(parsed)) {
        for (const entry of parsed) {
          if (entry && typeof entry === 'object') {
            out.push(entry as Partial<CatalogSourceItem> & { id?: string; pkg?: string });
          } else if (typeof entry === 'string' && entry.trim()) {
            out.push({ pkg: entry.trim(), id: entry.trim() });
          }
        }
      }
    } catch {
      // Ignore malformed legacy keys
    }
  }
  return out;
}

async function scanNativeExtensionFiles(): Promise<string[]> {
  if (!isNativeRuntime()) return [];
  const discoveredNames: string[] = [];
  const dirs = [Directory.Cache, Directory.ExternalCache, Directory.Data];
  const paths = ['', 'extensions', 'keiyoushi', 'updates'];

  for (const directory of dirs) {
    for (const relPath of paths) {
      try {
        const res = await Filesystem.readdir({ directory, path: relPath });
        for (const entry of res.files) {
          const name = entry.name || '';
          const lower = name.toLowerCase();
          if (
            entry.type === 'file' &&
            lower.endsWith('.apk') &&
            !lower.startsWith('bakalist')
          ) {
            discoveredNames.push(name);
          }
        }
      } catch {
        // Directory does not exist or not readable
      }
    }
  }
  return discoveredNames;
}

function synthesizeFromApkFilename(filename: string): CatalogSourceItem | null {
  const clean = filename.replace(/\.apk$/i, '').trim();
  if (!clean) return null;
  const pkgMatch = clean.match(/(eu\.kanade\.tachiyomi\.extension\.[a-z0-9_.-]+|keiyoushi\.[a-z0-9_.-]+)/i);
  const pkg = pkgMatch ? pkgMatch[1] : clean;
  const parts = pkg.split('.');
  const rawName = parts[parts.length - 1] || clean;
  const langCandidate = parts.length >= 2 && /^[a-z]{2,3}$/i.test(parts[parts.length - 2])
    ? parts[parts.length - 2].toLowerCase()
    : 'all';
  const prettyName = rawName
    .replace(/[-_]+/g, ' ')
    .replace(/\b\w/g, (ch) => ch.toUpperCase());

  return {
    id: pkg.toLowerCase(),
    name: prettyName,
    pkg,
    lang: langCandidate,
    baseUrl: `https://${rawName.toLowerCase()}.org`,
    repoOrigin: 'APK detectado en almacenamiento',
    nsfw: 'SFW',
    adapterSupported: true,
    adapterKind: 'generic',
    note: `Detectado localmente (${filename})`,
  };
}

function synthesizeFromNativeExtension(ext: NativeDetectedExtension): CatalogSourceItem {
  const displayName = cleanExtensionAppLabel(ext.appName, ext.sourceName);
  const matched =
    matchDedicatedSource(ext.packageName) ||
    matchDedicatedSource(ext.sourceName) ||
    matchDedicatedSource(displayName);

  const cleanSourceSlug = ext.sourceName
    .toLowerCase()
    .replace(/[^a-z0-9._-]/g, '');
  const guessedHost = cleanSourceSlug.includes('_')
    ? cleanSourceSlug.replace(/_/g, '.')
    : `${cleanSourceSlug || 'source'}.org`;
  const baseUrl = matched?.baseUrl || `https://${guessedHost}`;

  return {
    id: matched?.id ?? ext.packageName.toLowerCase(),
    name: displayName,
    pkg: ext.packageName,
    lang: (ext.sourceLang || 'all').toLowerCase(),
    baseUrl,
    iconUrl: ext.icon,
    version: ext.versionName || undefined,
    versionCode: ext.versionCode || undefined,
    apkPath: ext.apkPath,
    sourceClassName: ext.sourceClassName,
    hasNativeApk: true,
    nsfw: ext.isNsfw ? '18+' : 'SFW',
    repoOrigin: 'APK instalado en dispositivo',
    adapterSupported: true,
    adapterKind: matched ? 'dedicated' : 'generic',
    note: matched?.note || `Paquete Android: ${ext.packageName}`,
  };
}

export interface DetectedExtensionsResult {
  items: CatalogSourceItem[];
  fromStorageCount: number;
  deviceDetectedCount: number;
  deviceInstalledPkgs: string[];
}

export async function detectCachedAndInstalledExtensions(params: {
  activeInstalled: CatalogSourceItem[];
  catalogItems?: CatalogSourceItem[];
  sourceHeaders?: Record<string, unknown>;
  allowSensitive: boolean;
  includeCatalogCacheFallback?: boolean;
  forceRefreshNative?: boolean;
}): Promise<DetectedExtensionsResult> {
  const activeIds = new Set(params.activeInstalled.map((s) => s.id.toLowerCase()));
  const activePkgs = new Set(
    params.activeInstalled.map((s) => s.pkg.toLowerCase()).filter(Boolean),
  );

  const catalogById = new Map<string, CatalogSourceItem>();
  const catalogByPkg = new Map<string, CatalogSourceItem[]>();
  const catalogByName = new Map<string, CatalogSourceItem>();

  const registerCatalog = (list: CatalogSourceItem[]) => {
    for (const item of list) {
      if (!item?.id) continue;
      const idKey = item.id.toLowerCase();
      if (!catalogById.has(idKey)) {
        catalogById.set(idKey, item);
      }
      if (item.pkg) {
        const pkgKey = item.pkg.toLowerCase();
        const arr = catalogByPkg.get(pkgKey) ?? [];
        if (!arr.some((x) => x.id.toLowerCase() === idKey)) {
          arr.push(item);
          catalogByPkg.set(pkgKey, arr);
        }
      }
      if (item.name) {
        const nameKey = item.name.trim().toLowerCase();
        if (nameKey && !catalogByName.has(nameKey)) {
          catalogByName.set(nameKey, item);
        }
      }
    }
  };

  registerCatalog(buildBuiltinCatalogItems());
  const cachedCatalog = readStoredCatalogCache();
  if (cachedCatalog?.items) registerCatalog(cachedCatalog.items);
  if (params.catalogItems) registerCatalog(params.catalogItems);

  const detectedMap = new Map<string, CatalogSourceItem>();
  const addCandidate = (item: CatalogSourceItem | undefined | null) => {
    if (!item || !item.id) return;
    if (!params.allowSensitive && isSensitiveExtension(item)) return;
    const idKey = item.id.toLowerCase();
    const pkgKey = (item.pkg || '').toLowerCase();
    if (activeIds.has(idKey) || (pkgKey && activePkgs.has(pkgKey))) return;
    if (!detectedMap.has(idKey)) {
      detectedMap.set(idKey, item);
    }
  };

  // 0. Real Android PackageManager scan (Tachiyomi / Mihon / Keiyoushi APKs installed on device)
  const nativeExtensions = await getNativeInstalledExtensions(Boolean(params.forceRefreshNative));
  const deviceInstalledPkgs: string[] = [];

  for (const ext of nativeExtensions) {
    if (!params.allowSensitive && ext.isNsfw) continue;
    deviceInstalledPkgs.push(ext.packageName.toLowerCase());
    const pkgLower = ext.packageName.toLowerCase();
    const displayName = cleanExtensionAppLabel(ext.appName, ext.sourceName);
    const catalogMatches = catalogByPkg.get(pkgLower);

    if (catalogMatches && catalogMatches.length > 0) {
      for (const catItem of catalogMatches) {
        addCandidate({
          ...catItem,
          name: catItem.name || displayName,
          pkg: ext.packageName,
          lang: catItem.lang || ext.sourceLang || 'all',
          version: ext.versionName || catItem.version,
          versionCode: ext.versionCode || catItem.versionCode,
          apkPath: ext.apkPath,
          sourceClassName: ext.sourceClassName,
          hasNativeApk: true,
          iconUrl: ext.icon || catItem.iconUrl || null,
          nsfw: ext.isNsfw ? '18+' : catItem.nsfw || 'SFW',
          repoOrigin: 'APK instalado en dispositivo',
        });
      }
    } else {
      const nameMatch = catalogByName.get(displayName.toLowerCase());
      if (nameMatch) {
        addCandidate({
          ...nameMatch,
          pkg: ext.packageName,
          lang: nameMatch.lang || ext.sourceLang || 'all',
          version: ext.versionName || nameMatch.version,
          versionCode: ext.versionCode || nameMatch.versionCode,
          apkPath: ext.apkPath,
          sourceClassName: ext.sourceClassName,
          hasNativeApk: true,
          iconUrl: ext.icon || nameMatch.iconUrl || null,
          nsfw: ext.isNsfw ? '18+' : nameMatch.nsfw || 'SFW',
          repoOrigin: 'APK instalado en dispositivo',
        });
      } else {
        addCandidate(synthesizeFromNativeExtension(ext));
      }
    }
  }

  // 1. Extensions previously cached/downloaded in persistent app history
  for (const known of readKnownCachedExtensions()) {
    const resolved = catalogById.get(known.id.toLowerCase()) || known;
    addCandidate({
      ...resolved,
      repoOrigin: resolved.repoOrigin || 'Guardada en caché local',
    });
  }

  // 2. Cached icons or custom headers
  const referencedIds = new Set<string>(readCachedIconKeys());
  if (params.sourceHeaders) {
    for (const key of Object.keys(params.sourceHeaders)) {
      referencedIds.add(key);
    }
  }
  for (const refId of referencedIds) {
    const match =
      catalogById.get(refId.toLowerCase()) || catalogByPkg.get(refId.toLowerCase())?.[0];
    if (match) {
      addCandidate({
        ...match,
        repoOrigin: match.repoOrigin || 'Detectada en caché local',
      });
    }
  }

  // 3. Legacy extension keys
  for (const legacy of readLegacyCachedExtensions()) {
    const match =
      (legacy.id && catalogById.get(legacy.id.toLowerCase())) ||
      (legacy.pkg && catalogByPkg.get(legacy.pkg.toLowerCase())?.[0]);
    if (match) {
      addCandidate(match);
    } else if (legacy.id && legacy.name && legacy.baseUrl) {
      addCandidate({
        id: legacy.id,
        name: legacy.name,
        pkg: legacy.pkg || legacy.id,
        lang: (legacy.lang || 'all').toLowerCase(),
        baseUrl: legacy.baseUrl,
        iconUrl: legacy.iconUrl || null,
        version: legacy.version,
        nsfw: legacy.nsfw || 'SFW',
        repoOrigin: 'Almacenamiento local',
        adapterSupported: true,
        adapterKind: legacy.adapterKind || 'generic',
      });
    }
  }

  // 4. Native Android APK files in app cache/files folders
  const apkFiles = await scanNativeExtensionFiles();
  for (const filename of apkFiles) {
    const lowerFile = filename.toLowerCase();
    let matched: CatalogSourceItem | undefined;
    for (const [pkg, items] of catalogByPkg.entries()) {
      if (pkg && lowerFile.includes(pkg) && items[0]) {
        matched = items[0];
        break;
      }
    }
    if (!matched) {
      matched = synthesizeFromApkFilename(filename) ?? undefined;
    }
    if (matched) {
      addCandidate({
        ...matched,
        repoOrigin: 'APK en caché local',
      });
    }
  }

  const fromStorageCount = detectedMap.size;

  // 5. When manually triggered ("Detectar instaladas"), also surface cached ready-to-use extensions if none were flagged yet
  if (params.includeCatalogCacheFallback && detectedMap.size === 0) {
    const fallbackPool = [
      ...(cachedCatalog?.items ?? []),
      ...buildBuiltinCatalogItems(),
    ].filter((item) => item.adapterKind === 'dedicated');
    for (const item of fallbackPool) {
      addCandidate({
        ...item,
        repoOrigin: item.repoOrigin || 'Catálogo en caché',
      });
    }
  }

  const items = Array.from(detectedMap.values()).sort((a, b) => a.name.localeCompare(b.name));
  return {
    items,
    fromStorageCount,
    deviceDetectedCount: deviceInstalledPkgs.length,
    deviceInstalledPkgs,
  };
}
