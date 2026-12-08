import crypto from 'node:crypto';
import zlib from 'node:zlib';
import type {
  CatalogSourceItem,
  ChapterInfo,
  ReaderPagesResult,
  SourceCustomHeaders,
  SourceMangaResult,
} from './types.ts';

export const DEFAULT_KEIYOUSHI_REPO = 'https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb';

const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

interface DedicatedSourceDef {
  id: string;
  name: string;
  lang: 'es' | 'en';
  baseUrl: string;
  hosts: string[];
  note: string;
}

export const BUILTIN_SOURCES: DedicatedSourceDef[] = [
  {
    id: 'eternalmangas',
    name: 'EternalMangas',
    lang: 'es',
    baseUrl: 'https://eternalmangas.org',
    hosts: ['eternalmangas.org'],
    note: 'Catálogo español completo con capítulos e imágenes directas WebP.',
  },
  {
    id: 'anzmanga',
    name: 'AnzManga',
    lang: 'es',
    baseUrl: 'https://www.anzmanga25.com',
    hosts: ['anzmanga25.com', 'anzmanga.com'],
    note: 'Manga clásico y actual en español (catálogo myMangaReaderCMS).',
  },
  {
    id: 'visormanga',
    name: 'VisorManga',
    lang: 'es',
    baseUrl: 'https://visormanga.com',
    hosts: ['visormanga.com'],
    note: 'Catálogo y capítulos en español (el CDN de páginas puede requerir cabeceras/Cookie).',
  },
  {
    id: 'mangapill',
    name: 'MangaPill',
    lang: 'en',
    baseUrl: 'https://mangapill.com',
    hosts: ['mangapill.com'],
    note: 'Catálogo inglés estable con carga directa de páginas.',
  },
  {
    id: 'weebcentral',
    name: 'WeebCentral',
    lang: 'en',
    baseUrl: 'https://weebcentral.com',
    hosts: ['weebcentral.com'],
    note: 'Alta calidad en inglés con capítulos completos e imágenes PNG.',
  },
];

// Ephemeral in-memory header registry (kept out of disk/URLs; cleared automatically after TTL)
interface EphemeralHeaderEntry {
  headers: SourceCustomHeaders;
  expiresAt: number;
}
const ephemeralHeaderMap = new Map<string, EphemeralHeaderEntry>();

export function registerEphemeralHeaders(headers?: SourceCustomHeaders): string | undefined {
  if (!headers) return undefined;
  const hasAny = Boolean(headers.referer?.trim() || headers.userAgent?.trim() || headers.cookie?.trim());
  if (!hasAny) return undefined;
  const now = Date.now();
  for (const [k, v] of ephemeralHeaderMap.entries()) {
    if (v.expiresAt < now) ephemeralHeaderMap.delete(k);
  }
  const key = crypto.randomUUID();
  ephemeralHeaderMap.set(key, { headers, expiresAt: now + 30 * 60 * 1000 });
  return key;
}

export function getEphemeralHeaders(key?: string): SourceCustomHeaders | undefined {
  if (!key) return undefined;
  const entry = ephemeralHeaderMap.get(key);
  if (!entry) return undefined;
  if (entry.expiresAt < Date.now()) {
    ephemeralHeaderMap.delete(key);
    return undefined;
  }
  return entry.headers;
}

export function getEnvSourceHeaders(sourceId?: string): SourceCustomHeaders | undefined {
  const raw = process.env.SOURCE_HEADERS_JSON;
  if (!raw || !sourceId) return undefined;
  try {
    const parsed = JSON.parse(raw) as Record<string, SourceCustomHeaders>;
    return parsed[sourceId];
  } catch {
    return undefined;
  }
}

export function makeProxyImageUrl(
  rawUrl: string,
  referer?: string,
  hkey?: string,
): string {
  const params = new URLSearchParams({ url: rawUrl });
  if (referer) params.set('referer', referer);
  if (hkey) params.set('hkey', hkey);
  return `/api/image-proxy?${params.toString()}`;
}

function buildRequestHeaders(
  baseUrl?: string,
  custom?: SourceCustomHeaders,
  extraAccept?: string,
): Record<string, string> {
  const headers: Record<string, string> = {
    'User-Agent': custom?.userAgent?.trim() || DEFAULT_UA,
    Accept: extraAccept || 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8',
    'Accept-Language': 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7',
  };
  const ref = custom?.referer?.trim() || baseUrl;
  if (ref) headers.Referer = ref;
  if (custom?.cookie?.trim()) headers.Cookie = custom.cookie.trim();
  return headers;
}

async function fetchWithTimeout(
  url: string,
  init: RequestInit = {},
  timeoutMs = 12000,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetch(url, {
      ...init,
      redirect: 'follow',
      signal: controller.signal,
    });
  } finally {
    clearTimeout(timer);
  }
}

function looksLikeChallenge(status: number, body: string): boolean {
  if (status === 401 || status === 403 || status === 429 || status === 503) return true;
  const lower = body.slice(0, 4000).toLowerCase();
  return (
    lower.includes('just a moment...') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('attention required! | cloudflare') ||
    lower.includes('/cdn-cgi/challenge-platform/') && lower.includes('challenge-form')
  );
}

function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function stripTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, ' '));
}

function toAbsoluteUrl(raw: string, baseUrl: string): string {
  const trimmed = raw.trim();
  if (!trimmed) return '';
  if (trimmed.startsWith('http://') || trimmed.startsWith('https://')) return trimmed;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  try {
    return new URL(trimmed, baseUrl).toString();
  } catch {
    return trimmed;
  }
}

// ---------------- Keiyoushi Protobuf & JSON Catalog Parser ----------------

function readVarint(buf: Buffer, pos: number): [number, number] {
  let res = 0n;
  let shift = 0n;
  let cursor = pos;
  while (cursor < buf.length) {
    const b = BigInt(buf[cursor++]);
    res |= (b & 0x7fn) << shift;
    if ((b & 0x80n) === 0n) break;
    shift += 7n;
  }
  return [Number(res), cursor];
}

function parseProtoMsg(buf: Buffer): Record<number, Array<number | Buffer>> {
  const out: Record<number, Array<number | Buffer>> = {};
  let pos = 0;
  while (pos < buf.length) {
    const [tag, p1] = readVarint(buf, pos);
    pos = p1;
    const field = tag >> 3;
    const wire = tag & 7;
    let val: number | Buffer;
    if (wire === 0) {
      [val, pos] = readVarint(buf, pos);
    } else if (wire === 2) {
      const [len, p2] = readVarint(buf, pos);
      pos = p2;
      val = buf.subarray(pos, pos + len);
      pos += len;
    } else if (wire === 1) {
      val = buf.subarray(pos, pos + 8);
      pos += 8;
    } else if (wire === 5) {
      val = buf.subarray(pos, pos + 4);
      pos += 4;
    } else {
      break;
    }
    if (!out[field]) out[field] = [];
    out[field].push(val);
  }
  return out;
}

function protoStr(msg: Record<number, Array<number | Buffer>>, field: number): string {
  const v = msg[field]?.[0];
  return Buffer.isBuffer(v) ? v.toString('utf8') : '';
}

interface CachedCatalog {
  repoUrl: string;
  fetchedAt: number;
  items: CatalogSourceItem[];
  warning?: string;
}

let catalogCache: CachedCatalog | null = null;
const CATALOG_TTL_MS = 15 * 60 * 1000;

function normalizeRepoUrl(raw?: string): string {
  const trimmed = (raw || '').trim();
  if (!trimmed) return DEFAULT_KEIYOUSHI_REPO;
  if (trimmed.endsWith('/index.min.proto')) {
    return trimmed.replace(/\/index\.min\.proto$/, '/index.pb');
  }
  return trimmed;
}

function matchDedicatedSource(idOrUrl: string): DedicatedSourceDef | undefined {
  const needle = idOrUrl.toLowerCase().trim();
  if (!needle) return undefined;
  const byId = BUILTIN_SOURCES.find((s) => s.id === needle);
  if (byId) return byId;
  return BUILTIN_SOURCES.find((s) => s.hosts.some((h) => needle.includes(h)));
}

function buildBuiltinCatalogItems(): CatalogSourceItem[] {
  return BUILTIN_SOURCES.map((s) => {
    let fallbackIcon: string | null = null;
    try {
      const host = new URL(s.baseUrl).hostname;
      fallbackIcon = makeProxyImageUrl(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
    } catch {
      fallbackIcon = null;
    }
    return {
      id: s.id,
      name: s.name,
      pkg: `eu.kanade.tachiyomi.extension.${s.lang}.${s.id}`,
      lang: s.lang,
      baseUrl: s.baseUrl,
      iconUrl: fallbackIcon,
      version: 'Web 1.0',
      nsfw: 'SFW',
      repoOrigin: 'Adaptador integrado',
      adapterSupported: true,
      adapterKind: 'dedicated',
      note: s.note,
    };
  });
}

export async function getKeiyoushiCatalog(options: {
  repoUrl?: string;
  lang?: string;
  query?: string;
  forceRefresh?: boolean;
  enabled?: boolean;
}): Promise<{
  items: CatalogSourceItem[];
  total: number;
  fetchedAt: number;
  repoUrl: string;
  offlineFallback?: boolean;
  warning?: string;
}> {
  const effectiveRepo = normalizeRepoUrl(options.repoUrl);
  const builtin = buildBuiltinCatalogItems();

  let allItems: CatalogSourceItem[] = [];
  let fetchedAt = Date.now();
  let offlineFallback = false;
  let warning: string | undefined;

  if (options.enabled === false) {
    allItems = builtin;
  } else {
    const canUseCache =
      !options.forceRefresh &&
      catalogCache &&
      catalogCache.repoUrl === effectiveRepo &&
      Date.now() - catalogCache.fetchedAt < CATALOG_TTL_MS;

    if (canUseCache && catalogCache) {
      allItems = catalogCache.items;
      fetchedAt = catalogCache.fetchedAt;
      warning = catalogCache.warning;
    } else {
      try {
        const res = await fetchWithTimeout(effectiveRepo, {
          headers: { 'User-Agent': DEFAULT_UA },
        }, 15000);
        if (!res.ok) throw new Error(`HTTP ${res.status}`);

        const buf = Buffer.from(await res.arrayBuffer());
        const parsedMap = new Map<string, CatalogSourceItem>();

        for (const b of builtin) {
          parsedMap.set(b.id, b);
        }

        const isJson =
          effectiveRepo.endsWith('.json') ||
          buf.subarray(0, 20).toString('utf8').trimStart().startsWith('[') ||
          buf.subarray(0, 20).toString('utf8').trimStart().startsWith('{');

        if (isJson) {
          const jsonData = JSON.parse(buf.toString('utf8')) as Array<{
            name?: string;
            pkg?: string;
            lang?: string;
            version?: string;
            nsfw?: number;
            sources?: Array<{ name?: string; lang?: string; id?: string | number; baseUrl?: string }>;
          }>;
          if (Array.isArray(jsonData) && jsonData.length <= 3 && jsonData.some((e) => (e.name || '').includes('Outdated'))) {
            warning = 'El índice .json heredado está obsoleto; usando index.pb / adaptadores integrados.';
          } else if (Array.isArray(jsonData)) {
            for (const ext of jsonData) {
              const nsfwTag: CatalogSourceItem['nsfw'] = ext.nsfw === 1 ? '18+' : 'SFW';
              for (const src of ext.sources ?? []) {
                const baseUrl = (src.baseUrl ?? '').trim();
                if (!baseUrl) continue;
                const matched = matchDedicatedSource(baseUrl) || matchDedicatedSource(src.name ?? '');
                const sid = matched?.id ?? String(src.id || `${ext.pkg}-${src.lang}`).toLowerCase();
                if (!parsedMap.has(sid)) {
                  let fallbackIcon: string | null = null;
                  try {
                    const host = new URL(baseUrl).hostname;
                    fallbackIcon = makeProxyImageUrl(`https://www.google.com/s2/favicons?domain=${encodeURIComponent(host)}&sz=128`);
                  } catch {
                    fallbackIcon = null;
                  }
                  parsedMap.set(sid, {
                    id: sid,
                    name: src.name || ext.name || 'Fuente',
                    pkg: ext.pkg || sid,
                    lang: (src.lang || ext.lang || 'all').toLowerCase(),
                    baseUrl,
                    iconUrl: fallbackIcon,
                    version: ext.version,
                    nsfw: nsfwTag,
                    repoOrigin: 'Keiyoushi',
                    adapterSupported: true,
                    adapterKind: matched ? 'dedicated' : 'generic',
                    note: matched?.note,
                  });
                }
              }
            }
          }
        } else {
          let raw = buf;
          if (buf[0] === 0x1f && buf[1] === 0x8b) {
            raw = zlib.gunzipSync(buf);
          }
          const root = parseProtoMsg(raw);
          const container = Buffer.isBuffer(root[101]?.[0]) ? parseProtoMsg(root[101][0]) : root;
          const extBufs = (container[1] ?? []).filter((x): x is Buffer => Buffer.isBuffer(x));
          for (const eb of extBufs) {
            const ext = parseProtoMsg(eb);
            const extName = protoStr(ext, 1);
            const pkg = protoStr(ext, 2);
            const metaBuf = ext[3]?.[0];
            const meta = Buffer.isBuffer(metaBuf) ? parseProtoMsg(metaBuf) : {};
            const iconUrl = protoStr(meta, 2) || null;
            const proxiedIcon = iconUrl ? makeProxyImageUrl(iconUrl, 'https://cdn.jsdelivr.net/') : null;
            const version = protoStr(ext, 6) || undefined;
            const nsfwRaw = typeof ext[7]?.[0] === 'number' ? ext[7][0] : 1;
            const nsfwTag: CatalogSourceItem['nsfw'] =
              nsfwRaw === 3 ? '18+' : nsfwRaw === 2 ? 'MIXED' : 'SFW';
            const sourceBufs = (ext[8] ?? []).filter((x): x is Buffer => Buffer.isBuffer(x));
            for (const sb of sourceBufs) {
              const s = parseProtoMsg(sb);
              const rawId = s[1]?.[0];
              const sName = protoStr(s, 2) || extName;
              const lang = (protoStr(s, 3) || 'all').toLowerCase();
              const baseUrl = protoStr(s, 4);
              if (!baseUrl || !baseUrl.startsWith('http')) continue;
              const matched = matchDedicatedSource(baseUrl) || matchDedicatedSource(sName);
              const sid = matched?.id ?? (typeof rawId === 'number' ? String(rawId) : `${pkg}:${sName}`);
              const existing = parsedMap.get(sid);
              if (existing && matched) {
                parsedMap.set(sid, {
                  ...existing,
                  iconUrl: proxiedIcon || existing.iconUrl,
                  version: version || existing.version,
                  nsfw: nsfwTag,
                  pkg: pkg || existing.pkg,
                  repoOrigin: 'Keiyoushi + Directo',
                });
              } else if (!existing) {
                parsedMap.set(sid, {
                  id: sid,
                  name: sName,
                  pkg,
                  lang,
                  baseUrl,
                  iconUrl: proxiedIcon,
                  version,
                  nsfw: nsfwTag,
                  repoOrigin: 'Keiyoushi',
                  adapterSupported: true,
                  adapterKind: matched ? 'dedicated' : 'generic',
                  note: matched?.note,
                });
              }
            }
          }
        }

        allItems = Array.from(parsedMap.values());
        catalogCache = { repoUrl: effectiveRepo, fetchedAt, items: allItems, warning };
      } catch (err) {
        offlineFallback = true;
        warning = `No se pudo descargar el índice Keiyoushi (${err instanceof Error ? err.message : 'red'}). Usando fuentes locales integradas.`;
        allItems = builtin;
      }
    }
  }

  const langFilter = (options.lang || 'Todos').toLowerCase();
  const q = (options.query || '').trim().toLowerCase();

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
    const aPref = (langFilter === 'español' && a.lang === 'es') || (langFilter === 'english' && a.lang === 'en') ? 0 : 1;
    const bPref = (langFilter === 'español' && b.lang === 'es') || (langFilter === 'english' && b.lang === 'en') ? 0 : 1;
    if (aPref !== bPref) return aPref - bPref;
    return a.name.localeCompare(b.name);
  });

  const total = filtered.length;
  return {
    items: filtered.slice(0, 250),
    total,
    fetchedAt,
    repoUrl: effectiveRepo,
    offlineFallback,
    warning,
  };
}

// ---------------- Source Adapters (Search, Chapters, Pages) ----------------

function normalizeTitleForMatch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^a-z0-9\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

function scoreTitleMatch(query: string, candidate: string): number {
  const q = normalizeTitleForMatch(query);
  const c = normalizeTitleForMatch(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;
  if (c.startsWith(q) || q.startsWith(c)) return 85;
  if (c.includes(q)) return 75;
  const qWords = q.split(' ').filter((w) => w.length > 1);
  const cWords = new Set(c.split(' '));
  if (qWords.length === 0) return 0;
  const overlap = qWords.filter((w) => cWords.has(w)).length;
  return Math.round((overlap / qWords.length) * 65);
}

function parseChapterNumber(raw: string): number {
  const m = raw.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  return Number.parseFloat(m[1]) || 0;
}

function resolveAdapterContext(sourceId: string, baseUrl?: string, customHeaders?: SourceCustomHeaders) {
  const dedicated = matchDedicatedSource(sourceId) || (baseUrl ? matchDedicatedSource(baseUrl) : undefined);
  const resolvedId = dedicated?.id ?? sourceId;
  const resolvedBase = (dedicated?.baseUrl || baseUrl || 'https://eternalmangas.org').replace(/\/+$/, '');
  const resolvedName = dedicated?.name || new URL(resolvedBase).hostname.replace(/^www\./, '');
  const resolvedLang = dedicated?.lang || 'all';
  const mergedHeaders: SourceCustomHeaders = {
    ...getEnvSourceHeaders(resolvedId),
    ...customHeaders,
  };
  return {
    id: resolvedId,
    name: resolvedName,
    lang: resolvedLang,
    baseUrl: resolvedBase,
    dedicated,
    headers: mergedHeaders,
    hkey: registerEphemeralHeaders(mergedHeaders),
  };
}

export async function searchSourceCatalog(params: {
  sourceId: string;
  baseUrl?: string;
  query: string;
  customHeaders?: SourceCustomHeaders;
}): Promise<{
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
  results: SourceMangaResult[];
  requiresHeaders?: boolean;
  error?: string;
}> {
  const ctx = resolveAdapterContext(params.sourceId, params.baseUrl, params.customHeaders);
  const q = params.query.trim();
  if (!q) {
    return { sourceId: ctx.id, sourceName: ctx.name, lang: ctx.lang, baseUrl: ctx.baseUrl, results: [] };
  }

  try {
    const reqHeaders = buildRequestHeaders(ctx.baseUrl, ctx.headers);

    if (ctx.id === 'eternalmangas') {
      const res = await fetchWithTimeout(`${ctx.baseUrl}/series?search=${encodeURIComponent(q)}`, { headers: reqHeaders });
      const html = await res.text();
      if (looksLikeChallenge(res.status, html)) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          results: [],
          requiresHeaders: true,
          error: `EternalMangas respondió HTTP ${res.status} (posible protección o requiere Cookie/User-Agent).`,
        };
      }
      const results: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const cardRegex = /<a[^>]+href="(https:\/\/eternalmangas\.org\/series\/[^"/?#]+)"[^>]*class="[^"]*em-series-catalog-card[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
      let match: RegExpExecArray | null;
      while ((match = cardRegex.exec(html)) !== null) {
        const url = match[1];
        if (seen.has(url)) continue;
        seen.add(url);
        const block = match[2];
        const imgMatch = block.match(/<img[^>]+src="([^"]+)"[^>]*alt="([^"]*)"/i);
        const rawCover = imgMatch?.[1] && !imgMatch[1].includes('img_404') ? imgMatch[1] : null;
        const title = decodeHtmlEntities(imgMatch?.[2] || url.split('/').pop()?.replace(/-/g, ' ') || '');
        results.push({
          id: url.split('/').pop() || url,
          title,
          url,
          coverUrl: rawCover ? makeProxyImageUrl(rawCover, `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      if (results.length === 0) {
        const linkRegex = /href="(https:\/\/eternalmangas\.org\/series\/([a-z0-9-]+))"/gi;
        while ((match = linkRegex.exec(html)) !== null) {
          const url = match[1];
          const slug = match[2];
          if (seen.has(url)) continue;
          seen.add(url);
          results.push({
            id: slug,
            title: slug.replace(/-/g, ' '),
            url,
            coverUrl: null,
            sourceId: ctx.id,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
      }
      return { sourceId: ctx.id, sourceName: ctx.name, lang: ctx.lang, baseUrl: ctx.baseUrl, results: results.slice(0, 24) };
    }

    if (ctx.id === 'anzmanga') {
      const res = await fetchWithTimeout(`${ctx.baseUrl}/search?query=${encodeURIComponent(q)}`, { headers: reqHeaders });
      const text = await res.text();
      if (looksLikeChallenge(res.status, text)) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          results: [],
          requiresHeaders: true,
          error: `AnzManga respondió HTTP ${res.status}. Puede requerir Cookie o User-Agent.`,
        };
      }
      const results: SourceMangaResult[] = [];
      try {
        const json = JSON.parse(text) as { suggestions?: Array<{ value?: string; data?: string }> };
        for (const item of json.suggestions ?? []) {
          if (!item.data) continue;
          results.push({
            id: item.data,
            title: decodeHtmlEntities(item.value || item.data),
            url: `${ctx.baseUrl}/manga/${item.data}`,
            coverUrl: makeProxyImageUrl(`${ctx.baseUrl}/uploads/manga/${item.data}/cover/cover_250x350.jpg`, `${ctx.baseUrl}/`, ctx.hkey),
            sourceId: ctx.id,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
      } catch {
        // Fallback to filterList HTML
        const flRes = await fetchWithTimeout(`${ctx.baseUrl}/filterList?page=1&sortBy=name&asc=true&alpha=${encodeURIComponent(q)}`, { headers: reqHeaders });
        const flHtml = await flRes.text();
        const cardRegex = /<a[^>]+href="(https?:\/\/[^"]+\/manga\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
        const seen = new Set<string>();
        let m: RegExpExecArray | null;
        while ((m = cardRegex.exec(flHtml)) !== null) {
          if (seen.has(m[1])) continue;
          seen.add(m[1]);
          const img = m[3].match(/src=['"]([^'"]+)['"]/i)?.[1];
          const title = stripTags(m[3]) || m[2].replace(/-/g, ' ');
          results.push({
            id: m[2],
            title,
            url: m[1],
            coverUrl: img ? makeProxyImageUrl(toAbsoluteUrl(img, ctx.baseUrl), `${ctx.baseUrl}/`, ctx.hkey) : null,
            sourceId: ctx.id,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
      }
      return { sourceId: ctx.id, sourceName: ctx.name, lang: ctx.lang, baseUrl: ctx.baseUrl, results: results.slice(0, 24) };
    }

    if (ctx.id === 'visormanga') {
      const res = await fetchWithTimeout(`${ctx.baseUrl}/biblioteca?search=${encodeURIComponent(q)}`, { headers: reqHeaders });
      const html = await res.text();
      if (looksLikeChallenge(res.status, html)) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          results: [],
          requiresHeaders: true,
          error: `VisorManga respondió HTTP ${res.status}. Requiere cabeceras/Cookie.`,
        };
      }
      const results: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const regex = /<a[^>]+href="(https:\/\/visormanga\.com\/manga\/([^"/?#]+))"[^>]*title="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(html)) !== null) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const img = m[4].match(/<img[^>]+src="([^"]+)"/i)?.[1];
        results.push({
          id: m[2],
          title: decodeHtmlEntities(m[3] || m[2].replace(/-/g, ' ')),
          url: m[1],
          coverUrl: img ? makeProxyImageUrl(img, `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      return { sourceId: ctx.id, sourceName: ctx.name, lang: ctx.lang, baseUrl: ctx.baseUrl, results: results.slice(0, 24) };
    }

    if (ctx.id === 'mangapill') {
      const res = await fetchWithTimeout(`${ctx.baseUrl}/search?q=${encodeURIComponent(q)}`, { headers: reqHeaders });
      const html = await res.text();
      if (looksLikeChallenge(res.status, html)) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          results: [],
          requiresHeaders: true,
          error: `MangaPill respondió HTTP ${res.status}.`,
        };
      }
      const results: SourceMangaResult[] = [];
      const cardRegex = /<a[^>]+href="(\/manga\/(\d+\/[^"]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      const seen = new Set<string>();
      let m: RegExpExecArray | null;
      while ((m = cardRegex.exec(html)) !== null) {
        const pathUrl = m[1];
        const fullUrl = toAbsoluteUrl(pathUrl, ctx.baseUrl);
        if (seen.has(fullUrl)) continue;
        const inner = m[3];
        const img = inner.match(/(?:data-src|src)="([^"]+)"/i)?.[1];
        const alt = inner.match(/alt="([^"]+)"/i)?.[1];
        const slugTitle = pathUrl.split('/').pop()?.replace(/-/g, ' ') || 'Manga';
        const title = decodeHtmlEntities(alt || stripTags(inner) || slugTitle);
        if (!img && !alt && title.length < 2) continue;
        seen.add(fullUrl);
        results.push({
          id: m[2],
          title,
          url: fullUrl,
          coverUrl: img ? makeProxyImageUrl(img, `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      return { sourceId: ctx.id, sourceName: ctx.name, lang: ctx.lang, baseUrl: ctx.baseUrl, results: results.slice(0, 24) };
    }

    if (ctx.id === 'weebcentral') {
      const searchUrl = `${ctx.baseUrl}/search/data?text=${encodeURIComponent(q)}&sort=Best+Match&order=Descending&display_mode=Full+Display`;
      const res = await fetchWithTimeout(searchUrl, { headers: reqHeaders });
      const html = await res.text();
      if (looksLikeChallenge(res.status, html)) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          results: [],
          requiresHeaders: true,
          error: `WeebCentral respondió HTTP ${res.status}.`,
        };
      }
      const results: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const artRegex = /<article[^>]*>([\s\S]*?)<\/article>/gi;
      let m: RegExpExecArray | null;
      while ((m = artRegex.exec(html)) !== null) {
        const block = m[1];
        const href = block.match(/href="(https:\/\/weebcentral\.com\/series\/([^"/?#]+)\/[^"]+)"/i)?.[1];
        if (!href || seen.has(href)) continue;
        seen.add(href);
        const img = block.match(/(?:srcset|src)="([^"\s]+)"/i)?.[1];
        const alt = block.match(/alt="([^"]+)"/i)?.[1]?.replace(/\s+cover$/i, '');
        const slugTitle = href.split('/').pop()?.replace(/-/g, ' ') || '';
        results.push({
          id: href.split('/')[4] || href,
          title: decodeHtmlEntities(alt || slugTitle),
          url: href,
          coverUrl: img ? makeProxyImageUrl(img, `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      return { sourceId: ctx.id, sourceName: ctx.name, lang: ctx.lang, baseUrl: ctx.baseUrl, results: results.slice(0, 24) };
    }

    // Generic CMS / Keiyoushi baseUrl scraper (WP-Madara, myMangaReaderCMS, or standard search)
    const candidateSearchUrls = [
      `${ctx.baseUrl}/?s=${encodeURIComponent(q)}&post_type=wp-manga`,
      `${ctx.baseUrl}/search?q=${encodeURIComponent(q)}`,
      `${ctx.baseUrl}/search?query=${encodeURIComponent(q)}`,
    ];
    for (const candidateUrl of candidateSearchUrls) {
      const res = await fetchWithTimeout(candidateUrl, { headers: reqHeaders }, 9000);
      const body = await res.text();
      if (looksLikeChallenge(res.status, body)) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          results: [],
          requiresHeaders: true,
          error: `${ctx.name} bloqueó la petición (HTTP ${res.status} / Cloudflare). Configura Cookie o User-Agent en Fuentes.`,
        };
      }
      if (!res.ok) continue;

      const results: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const linkRegex = /<a[^>]+href="([^"]*\/(?:manga|series|comic|manhwa|obra)\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = linkRegex.exec(body)) !== null) {
        const abs = toAbsoluteUrl(m[1], ctx.baseUrl);
        if (seen.has(abs) || abs.includes('/chapter') || abs.includes('/capitulo')) continue;
        const inner = m[2];
        const title = decodeHtmlEntities(
          m[0].match(/title="([^"]+)"/i)?.[1] ||
            inner.match(/alt="([^"]+)"/i)?.[1] ||
            stripTags(inner) ||
            abs.split('/').filter(Boolean).pop()?.replace(/-/g, ' ') ||
            '',
        );
        if (title.length < 2) continue;
        seen.add(abs);
        const img = inner.match(/(?:data-src|src)="([^"]+)"/i)?.[1];
        results.push({
          id: abs,
          title,
          url: abs,
          coverUrl: img ? makeProxyImageUrl(toAbsoluteUrl(img, ctx.baseUrl), `${ctx.baseUrl}/`, ctx.hkey) : null,
          sourceId: ctx.id,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      if (results.length > 0) {
        return { sourceId: ctx.id, sourceName: ctx.name, lang: ctx.lang, baseUrl: ctx.baseUrl, results: results.slice(0, 20) };
      }
    }

    return {
      sourceId: ctx.id,
      sourceName: ctx.name,
      lang: ctx.lang,
      baseUrl: ctx.baseUrl,
      results: [],
      error: `No se encontraron resultados compatibles en ${ctx.name} con el scraper web genérico. Prueba EternalMangas, AnzManga, MangaPill o WeebCentral.`,
    };
  } catch (err) {
    return {
      sourceId: ctx.id,
      sourceName: ctx.name,
      lang: ctx.lang,
      baseUrl: ctx.baseUrl,
      results: [],
      error: `Error al conectar con ${ctx.name}: ${err instanceof Error ? err.message : 'tiempo agotado'}`,
    };
  }
}

export async function fetchSourceChaptersFromSite(params: {
  sourceId: string;
  baseUrl?: string;
  seriesTitle: string;
  alternativeTitles?: string[];
  mangaUrl?: string;
  customHeaders?: SourceCustomHeaders;
}): Promise<{
  sourceId: string;
  sourceName: string;
  baseUrl: string;
  matchedManga: SourceMangaResult | null;
  chapters: ChapterInfo[];
  requiresHeaders?: boolean;
  error?: string;
}> {
  const ctx = resolveAdapterContext(params.sourceId, params.baseUrl, params.customHeaders);
  const reqHeaders = buildRequestHeaders(ctx.baseUrl, ctx.headers);

  try {
    let targetMangaUrl = params.mangaUrl;
    let matchedManga: SourceMangaResult | null = null;

    if (!targetMangaUrl) {
      const latinAlts = (params.alternativeTitles ?? []).filter((t) => /[a-zA-Z]/.test(t));
      const otherAlts = (params.alternativeTitles ?? []).filter((t) => !/[a-zA-Z]/.test(t));
      const queries = Array.from(new Set([params.seriesTitle, ...latinAlts, ...otherAlts].filter(Boolean))).slice(0, 5);
      let best: { item: SourceMangaResult; score: number } | null = null;

      for (const q of queries) {
        const searchRes = await searchSourceCatalog({
          sourceId: ctx.id,
          baseUrl: ctx.baseUrl,
          query: q,
          customHeaders: ctx.headers,
        });
        if (searchRes.requiresHeaders && searchRes.results.length === 0) {
          return {
            sourceId: ctx.id,
            sourceName: ctx.name,
            baseUrl: ctx.baseUrl,
            matchedManga: null,
            chapters: [],
            requiresHeaders: true,
            error: searchRes.error,
          };
        }
        for (const item of searchRes.results) {
          const sc = Math.max(scoreTitleMatch(params.seriesTitle, item.title), scoreTitleMatch(q, item.title));
          if (!best || sc > best.score) {
            best = { item, score: sc };
          }
        }
        if (best && best.score >= 70) break;
      }

      if (!best || best.score < 20) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga: null,
          chapters: [],
          error: `No se encontró "${params.seriesTitle}" automáticamente en ${ctx.name}. Usa el buscador manual de fuente.`,
        };
      }
      matchedManga = best.item;
      targetMangaUrl = best.item.url;
    }

    if (ctx.id === 'weebcentral') {
      const idMatch = targetMangaUrl.match(/\/series\/([^/?#]+)/);
      const seriesSlugId = idMatch?.[1];
      const listUrl = seriesSlugId
        ? `${ctx.baseUrl}/series/${seriesSlugId}/full-chapter-list`
        : targetMangaUrl;
      const res = await fetchWithTimeout(listUrl, { headers: reqHeaders });
      const html = await res.text();
      if (looksLikeChallenge(res.status, html)) {
        return {
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga,
          chapters: [],
          requiresHeaders: true,
          error: `WeebCentral respondió HTTP ${res.status}.`,
        };
      }
      const chapters: ChapterInfo[] = [];
      const seen = new Set<string>();
      const chRegex = /<a[^>]+href="((?:https:\/\/weebcentral\.com)?\/chapters\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = toAbsoluteUrl(m[1], ctx.baseUrl);
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const text = stripTags(m[3]);
        const titleClean = text.replace(/\b\d{4}-\d{2}-\d{2}T[\d:.Z]+/g, '').trim() || `Chapter ${chapters.length + 1}`;
        const num = parseChapterNumber(titleClean);
        const dateMatch = text.match(/(\d{4}-\d{2}-\d{2})/);
        chapters.push({
          id: m[2],
          number: num,
          title: titleClean,
          url: chUrl,
          date: dateMatch?.[1] || 'Reciente',
          group: 'WeebCentral',
          lang: 'en',
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      return { sourceId: ctx.id, sourceName: ctx.name, baseUrl: ctx.baseUrl, matchedManga, chapters };
    }

    const res = await fetchWithTimeout(targetMangaUrl, { headers: reqHeaders });
    const html = await res.text();
    if (looksLikeChallenge(res.status, html)) {
      return {
        sourceId: ctx.id,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        matchedManga,
        chapters: [],
        requiresHeaders: true,
        error: `${ctx.name} respondió HTTP ${res.status} al cargar capítulos. Configura Cookie/Referer en Fuentes.`,
      };
    }

    const chapters: ChapterInfo[] = [];
    const seen = new Set<string>();

    if (ctx.id === 'eternalmangas') {
      const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
      const chRegex = new RegExp(`href="(https:\\/\\/eternalmangas\\.org${seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/([^"?#]+))"`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = m[1];
        const seg = m[2];
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const num = parseChapterNumber(decodeURIComponent(seg));
        chapters.push({
          id: seg,
          number: num,
          title: `Capítulo ${num || decodeURIComponent(seg)}`,
          url: chUrl,
          date: 'Disponible',
          group: 'EternalMangas',
          lang: 'es',
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.id === 'anzmanga') {
      const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
      const chRegex = new RegExp(`href="(https?:\\/\\/[^"]*${seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/([^"?#]+))"`, 'gi');
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = m[1];
        const seg = m[2];
        if (seen.has(chUrl) || seg.includes('cover')) continue;
        seen.add(chUrl);
        const num = parseChapterNumber(seg);
        chapters.push({
          id: seg,
          number: num,
          title: `Capítulo ${num || seg}`,
          url: chUrl,
          date: 'Disponible',
          group: 'AnzManga',
          lang: 'es',
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.id === 'visormanga') {
      const chRegex = /href="(https:\/\/visormanga\.com\/leer\/([^"?#]+))"/gi;
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = m[1];
        const seg = m[2];
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const numMatch = seg.match(/-(\d+(?:\.\d+)?)$/);
        const num = numMatch ? Number.parseFloat(numMatch[1]) : parseChapterNumber(seg);
        chapters.push({
          id: seg,
          number: num,
          title: `Capítulo ${num || seg}`,
          url: chUrl,
          date: 'Disponible',
          group: 'VisorManga',
          lang: 'es',
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.id === 'mangapill') {
      const chRegex = /<a[^>]+href="(\/chapters\/([^"?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = toAbsoluteUrl(m[1], ctx.baseUrl);
        if (seen.has(chUrl)) continue;
        seen.add(chUrl);
        const label = stripTags(m[3]) || m[2];
        const num = parseChapterNumber(label);
        chapters.push({
          id: m[2],
          number: num,
          title: label,
          url: chUrl,
          date: 'Disponible',
          group: 'MangaPill',
          lang: 'en',
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
    } else {
      // Generic chapter link extraction
      const chRegex = /<a[^>]+href="([^"]*(?:chapter|capitulo|cap|leer|read|\/c\d)[^"#]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = chRegex.exec(html)) !== null) {
        const chUrl = toAbsoluteUrl(m[1], ctx.baseUrl);
        if (seen.has(chUrl) || chUrl === targetMangaUrl) continue;
        seen.add(chUrl);
        const label = stripTags(m[2]) || chUrl.split('/').filter(Boolean).pop() || 'Capítulo';
        const num = parseChapterNumber(label) || parseChapterNumber(chUrl);
        chapters.push({
          id: chUrl,
          number: num,
          title: label.slice(0, 80),
          url: chUrl,
          date: 'Disponible',
          group: ctx.name,
          lang: ctx.lang,
          sourceId: ctx.id,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
    }

    return {
      sourceId: ctx.id,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      matchedManga,
      chapters,
      error: chapters.length === 0 ? `La serie se encontró en ${ctx.name}, pero no se detectaron capítulos públicos.` : undefined,
    };
  } catch (err) {
    return {
      sourceId: ctx.id,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      matchedManga: null,
      chapters: [],
      error: `Error al listar capítulos de ${ctx.name}: ${err instanceof Error ? err.message : 'error de red'}`,
    };
  }
}

export async function fetchReaderPagesFromSite(params: {
  sourceId: string;
  chapterUrl?: string;
  seriesId?: number;
  chapter?: number;
  baseUrl?: string;
  customHeaders?: SourceCustomHeaders;
}): Promise<ReaderPagesResult> {
  const ctx = resolveAdapterContext(params.sourceId, params.baseUrl, params.customHeaders);

  if (!params.chapterUrl || !params.chapterUrl.startsWith('http')) {
    return {
      pages: [],
      sourceId: ctx.id,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      error: 'Este capítulo no tiene URL de fuente real. Selecciona una fuente en la pestaña Fuentes.',
    };
  }

  try {
    const reqHeaders = buildRequestHeaders(ctx.baseUrl, ctx.headers);
    let targetUrl = params.chapterUrl;

    if (ctx.id === 'weebcentral' && !targetUrl.includes('/images')) {
      targetUrl = `${targetUrl.replace(/\/+$/, '')}/images?is_prev=False&current_page=1&reading_style=long_strip`;
    }

    const res = await fetchWithTimeout(targetUrl, { headers: reqHeaders }, 14000);
    const html = await res.text();
    if (looksLikeChallenge(res.status, html)) {
      return {
        pages: [],
        sourceId: ctx.id,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        requiresHeaders: true,
        error: `${ctx.name} bloqueó la carga del capítulo (HTTP ${res.status}). Configura Referer/User-Agent/Cookie en Configuración de Fuentes.`,
      };
    }

    const rawImages: string[] = [];
    const seen = new Set<string>();
    const addImg = (u?: string) => {
      if (!u) return;
      const abs = toAbsoluteUrl(u.trim(), ctx.baseUrl);
      if (!abs.startsWith('http')) return;
      const lower = abs.toLowerCase();
      if (
        lower.includes('favicon') ||
        lower.includes('logo') ||
        lower.includes('avatar') ||
        lower.includes('img_404') ||
        lower.includes('chapter-badge') ||
        lower.includes('/cover') && !lower.includes('chapter')
      ) {
        return;
      }
      if (!seen.has(abs)) {
        seen.add(abs);
        rawImages.push(abs);
      }
    };

    if (ctx.id === 'eternalmangas') {
      const imgTagRegex = /<img[^>]+class="[^"]*em-reader-img[^"]*"[^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = imgTagRegex.exec(html)) !== null) {
        const tag = m[0];
        const src = tag.match(/(?:data-src|src)="([^"]+)"/i)?.[1];
        addImg(src);
      }
      if (rawImages.length === 0) {
        const fallbackRegex = /https:\/\/storage\.eternalmangas\.org\/upload\/series\/[^"'\s<>]+\.(?:webp|jpg|jpeg|png)/gi;
        while ((m = fallbackRegex.exec(html)) !== null) {
          addImg(m[0]);
        }
      }
    } else if (ctx.id === 'anzmanga') {
      const containerMatch = html.match(/<div[^>]+id="all"[^>]*>([\s\S]*?)<\/div>\s*<div/i);
      const scope = containerMatch?.[1] || html;
      const imgRegex = /<img[^>]+(?:data-src|src)=['"]([^'"]+)['"][^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = imgRegex.exec(scope)) !== null) {
        const u = m[1].trim();
        if (u.includes('blogger.googleusercontent.com') || u.includes('/manga/') || u.includes('/uploads/')) {
          addImg(u);
        }
      }
    } else if (ctx.id === 'mangapill') {
      const imgRegex = /<img[^>]+class="[^"]*js-page[^"]*"[^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = imgRegex.exec(html)) !== null) {
        const src = m[0].match(/(?:data-src|src)="([^"]+)"/i)?.[1];
        addImg(src);
      }
      if (rawImages.length === 0) {
        const cdnRegex = /https:\/\/cdn\.[^"'\s<>]+\/file\/mangap\/[^"'\s<>]+/gi;
        while ((m = cdnRegex.exec(html)) !== null) addImg(m[0]);
      }
    } else if (ctx.id === 'weebcentral') {
      const imgRegex = /<img[^>]+src="([^"]+)"[^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = imgRegex.exec(html)) !== null) {
        addImg(m[1]);
      }
    } else {
      // Generic reader image extraction (VisorManga, WP-Madara, standard readers)
      const readerTagRegex = /<img[^>]+(?:data-src|data-lazy-src|src)="([^"]+\.(?:jpg|jpeg|png|webp)[^"]*)"[^>]*>/gi;
      let m: RegExpExecArray | null;
      while ((m = readerTagRegex.exec(html)) !== null) {
        const fullTag = m[0];
        const url = m[1];
        if (fullTag.includes('wp-manga-chapter-img') || fullTag.includes('chapter') || url.includes('/content/') || url.includes('/chapter') || !url.includes('thumb')) {
          addImg(url);
        }
      }
    }

    if (rawImages.length === 0) {
      return {
        pages: [],
        sourceId: ctx.id,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        error: `No se encontraron imágenes de páginas en ${ctx.name} (puede usar visor protegido o requerir otra fuente).`,
      };
    }

    const refererForProxy = ctx.headers.referer?.trim() || `${ctx.baseUrl}/`;
    const pages = rawImages.map((imgUrl) => makeProxyImageUrl(imgUrl, refererForProxy, ctx.hkey));

    return {
      pages,
      sourceId: ctx.id,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      isFallback: false,
    };
  } catch (err) {
    return {
      pages: [],
      sourceId: ctx.id,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      error: `Error al obtener páginas desde ${ctx.name}: ${err instanceof Error ? err.message : 'red no disponible'}`,
    };
  }
}

interface CachedImageEntry {
  contentType: string;
  buffer: Buffer;
  expiresAt: number;
}
const imageProxyCache = new Map<string, CachedImageEntry>();
const IMAGE_CACHE_MAX = 360;
const IMAGE_CACHE_TTL_MS = 60 * 60 * 1000;

export async function proxyRemoteImage(params: {
  url: string;
  referer?: string;
  hkey?: string;
}): Promise<{
  ok: boolean;
  status: number;
  contentType?: string;
  buffer?: Buffer;
  requiresHeaders?: boolean;
  error?: string;
}> {
  if (!params.url || (!params.url.startsWith('http://') && !params.url.startsWith('https://'))) {
    return { ok: false, status: 400, error: 'URL de imagen inválida' };
  }

  const custom = getEphemeralHeaders(params.hkey);
  const cacheKey = !custom ? `${params.url}|${params.referer || ''}` : null;
  if (cacheKey) {
    const cached = imageProxyCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return { ok: true, status: 200, contentType: cached.contentType, buffer: cached.buffer };
    }
    if (cached) imageProxyCache.delete(cacheKey);
  }

  const targetOrigin = (() => {
    try {
      const u = new URL(params.url);
      if (u.hostname.includes('mangaupdates.com') || u.hostname.includes('s3.amazonaws.com')) {
        return 'https://www.mangaupdates.com/';
      }
      return `${u.origin}/`;
    } catch {
      return undefined;
    }
  })();

  const headers: Record<string, string> = {
    'User-Agent': custom?.userAgent?.trim() || DEFAULT_UA,
    Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
    'Accept-Language': 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7',
    Referer: custom?.referer?.trim() || params.referer || targetOrigin || '',
  };
  if (!headers.Referer) delete headers.Referer;
  if (custom?.cookie?.trim()) headers.Cookie = custom.cookie.trim();

  try {
    const res = await fetchWithTimeout(params.url, { headers }, 14000);
    const ct = res.headers.get('content-type') || '';
    if (!res.ok) {
      return {
        ok: false,
        status: res.status,
        requiresHeaders: res.status === 401 || res.status === 403 || res.status === 503,
        error: `El servidor de imágenes devolvió HTTP ${res.status}`,
      };
    }
    if (ct && !ct.toLowerCase().startsWith('image/') && !ct.toLowerCase().includes('octet-stream')) {
      return {
        ok: false,
        status: 403,
        requiresHeaders: true,
        error: `La fuente devolvió "${ct}" en lugar de una imagen (bloqueo hotlink o Cloudflare).`,
      };
    }
    const buffer = Buffer.from(await res.arrayBuffer());
    const contentType = ct || 'image/jpeg';
    if (cacheKey && buffer.byteLength > 0 && buffer.byteLength < 4 * 1024 * 1024) {
      if (imageProxyCache.size >= IMAGE_CACHE_MAX) {
        const oldestKey = imageProxyCache.keys().next().value;
        if (oldestKey) imageProxyCache.delete(oldestKey);
      }
      imageProxyCache.set(cacheKey, {
        contentType,
        buffer,
        expiresAt: Date.now() + IMAGE_CACHE_TTL_MS,
      });
    }
    return {
      ok: true,
      status: 200,
      contentType,
      buffer,
    };
  } catch (err) {
    return {
      ok: false,
      status: 502,
      error: `Error al descargar imagen: ${err instanceof Error ? err.message : 'timeout'}`,
    };
  }
}
