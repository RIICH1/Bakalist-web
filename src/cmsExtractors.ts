import type { ChapterInfo } from './types';

export interface DedicatedSourceDef {
  id: string;
  name: string;
  lang: 'es' | 'en' | 'all';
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
    hosts: ['eternalmangas.org', 'eternalmangas.com', 'eternal_mangas'],
    note: 'Catálogo español completo con capítulos e imágenes directas WebP.',
  },
  {
    id: 'mangasin',
    name: 'Mangas.in',
    lang: 'es',
    baseUrl: 'https://m440.in',
    hosts: ['m440.in', 'mangas.in', 'mangas_in', 'mangasin', '3344386250058668000'],
    note: 'Catálogo español myMangaReaderCMS con descifrado automático de capítulos y páginas.',
  },
  {
    id: 'mangadex',
    name: 'MangaDex',
    lang: 'all',
    baseUrl: 'https://mangadex.org',
    hosts: ['mangadex.org', 'api.mangadex.org', '2499283573021220255'],
    note: 'Consulta oficial vía API REST de MangaDex (evita bloqueos HTML 403).',
  },
  {
    id: 'anzmanga',
    name: 'AnzManga',
    lang: 'es',
    baseUrl: 'https://www.anzmanga25.com',
    hosts: ['anzmanga25.com', 'anzmanga.com', 'anzmanga'],
    note: 'Manga clásico y actual en español (catálogo myMangaReaderCMS).',
  },
  {
    id: 'visormanga',
    name: 'VisorManga',
    lang: 'es',
    baseUrl: 'https://visormanga.com',
    hosts: ['visormanga.com', 'visormanga'],
    note: 'Catálogo y capítulos en español (el CDN de páginas puede requerir cabeceras/Cookie).',
  },
  {
    id: 'mangapill',
    name: 'MangaPill',
    lang: 'en',
    baseUrl: 'https://mangapill.com',
    hosts: ['mangapill.com', 'mangapill'],
    note: 'Catálogo inglés estable con carga directa de páginas.',
  },
  {
    id: 'weebcentral',
    name: 'WeebCentral',
    lang: 'en',
    baseUrl: 'https://weebcentral.com',
    hosts: ['weebcentral.com', 'weebcentral'],
    note: 'Alta calidad en inglés con capítulos completos e imágenes PNG.',
  },
  {
    id: 'zonatmo',
    name: 'ZonaTMO',
    lang: 'es',
    baseUrl: 'https://zonatmo.org',
    hosts: [
      'zonatmo.org',
      'www.zonatmo.org',
      'zonatmo.net',
      'zonatmo.com',
      'lectortmo.com',
      'lectortmo.online',
      'visortmo.com',
      'tmofans',
      'zonatmo',
      'lectortmo',
    ],
    note: 'Catálogo español ZonaTMO (zonatmo.org) con búsqueda multi-título y soporte de espejos.',
  },
  {
    id: 'submanhwa',
    name: 'Submanhwa',
    lang: 'es',
    baseUrl: 'https://submanhwa.com',
    hosts: ['submanhwa.com', 'submanhwa'],
    note: 'Catálogo en español con búsqueda filtrada por palabra clave.',
  },
];

export const ZONATMO_DOMAINS = [
  'https://zonatmo.org',
  'https://www.zonatmo.org',
  'https://zonatmo.net',
];

export const DEAD_ZONATMO_HOSTS = new Set([
  'zonatmo.com',
  'www.zonatmo.com',
  'lectortmo.com',
  'www.lectortmo.com',
  'lectortmo.online',
  'visortmo.com',
  'www.visortmo.com',
]);

export function matchDedicatedSource(idOrUrl: string): DedicatedSourceDef | undefined {
  const needle = idOrUrl.toLowerCase().trim();
  if (!needle) return undefined;
  const byId = BUILTIN_SOURCES.find((s) => s.id === needle);
  if (byId) return byId;

  const pkgTail = !needle.includes('://') && needle.includes('.')
    ? (needle.split('.').pop() || '').replace(/[-_]+/g, '')
    : '';
  if (pkgTail) {
    const byPkgTail = BUILTIN_SOURCES.find((s) => s.id === pkgTail);
    if (byPkgTail) return byPkgTail;
  }

  const normalizedNeedle = needle.replace(/[-_]+/g, '');
  return BUILTIN_SOURCES.find((s) =>
    s.hosts.some((h) => needle.includes(h) || normalizedNeedle.includes(h.replace(/[-_.]+/g, ''))),
  );
}

export function decodeHtmlEntities(input: string): string {
  return input
    .replace(/&amp;/g, '&')
    .replace(/&quot;/g, '"')
    .replace(/&#039;|&apos;|&#39;/g, "'")
    .replace(/&lt;/g, '<')
    .replace(/&gt;/g, '>')
    .replace(/&nbsp;/g, ' ')
    .replace(/&#(\d+);/g, (full, num) => {
      const n = Number.parseInt(num, 10);
      return Number.isFinite(n) && n > 0 && n <= 0x10ffff ? String.fromCodePoint(n) : full;
    })
    .replace(/\s+/g, ' ')
    .trim();
}

export function stripTags(input: string): string {
  return decodeHtmlEntities(input.replace(/<[^>]+>/g, ' '));
}

export function toAbsoluteUrl(raw: string, baseUrl: string): string {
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

export function extractImageAttr(tagOrHtml: string): string | undefined {
  const attrs = ['data-src', 'data-lazy-src', 'data-original', 'data-cfsrc', 'srcset', 'src'];
  for (const attr of attrs) {
    const regex = new RegExp(`\\b${attr}\\s*=\\s*(['"])([^'"]+)\\1`, 'i');
    const m = tagOrHtml.match(regex);
    if (!m?.[2]) continue;
    let candidate = m[2].trim();
    if (attr === 'srcset') {
      candidate = candidate.split(',')[0]?.trim().split(/\s+/)[0] || '';
    }
    if (!candidate) continue;
    const lower = candidate.toLowerCase();
    if (
      lower.startsWith('data:image/') ||
      lower.includes('loading.gif') ||
      lower.includes('placeholder') ||
      lower.includes('spinner')
    ) {
      continue;
    }
    return candidate;
  }
  return undefined;
}

export function decodeObfuscatedImageUrl(raw: string, baseUrl: string): string {
  const trimmed = decodeHtmlEntities(raw.trim());
  if (!trimmed) return '';
  const schemeMatch = trimmed.match(/^https?:\/\/(aHR0[A-Za-z0-9+/=_-]+)$/i);
  if (schemeMatch?.[1]) {
    try {
      const normalized = schemeMatch[1].replace(/-/g, '+').replace(/_/g, '/');
      const bin = atob(normalized);
      const bytes = new Uint8Array(bin.length);
      for (let i = 0; i < bin.length; i += 1) {
        bytes[i] = bin.charCodeAt(i);
      }
      const utf8 = new TextDecoder().decode(bytes);
      const uriDecoded = decodeURIComponent(utf8);
      if (uriDecoded.startsWith('http://') || uriDecoded.startsWith('https://')) {
        return uriDecoded;
      }
    } catch {
      // Fall through to standard URL normalization
    }
  }
  return toAbsoluteUrl(trimmed, baseUrl);
}

export function extractCssBackgroundImage(htmlFragment: string): string | undefined {
  const m = htmlFragment.match(/background-image\s*:\s*url\(\s*(['"]?)([^'")\s]+)\1\s*\)/i);
  if (!m?.[2]) return undefined;
  const candidate = decodeHtmlEntities(m[2].trim());
  if (!candidate) return undefined;
  const lower = candidate.toLowerCase();
  if (lower.startsWith('data:image/') || lower.includes('placeholder') || lower.includes('spinner')) {
    return undefined;
  }
  return candidate;
}

const MATCH_STOP_WORDS = new Set([
  'de',
  'del',
  'la',
  'el',
  'los',
  'las',
  'un',
  'una',
  'unos',
  'unas',
  'en',
  'y',
  'o',
  'e',
  'a',
  'con',
  'por',
  'para',
  'al',
  'lo',
  'su',
  'sus',
  'the',
  'of',
  'and',
  'to',
  'in',
  'for',
  'on',
  'at',
  'by',
  'with',
  'is',
  'it',
  'my',
  'as',
  'from',
  'no',
  'ga',
  'wa',
  'wo',
  'ni',
  'ka',
  'san',
  'kun',
  'chan',
  'vol',
  'raw',
  'manga',
  'manhwa',
  'manhua',
  'webtoon',
]);

export function normalizeTitleForMatch(s: string): string {
  return s
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[^\p{L}\p{N}\s]/gu, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function scoreTitleMatch(query: string, candidate: string): number {
  const q = normalizeTitleForMatch(query);
  const c = normalizeTitleForMatch(candidate);
  if (!q || !c) return 0;
  if (q === c) return 100;

  const qCompact = q.replace(/\s+/g, '');
  const cCompact = c.replace(/\s+/g, '');
  if (qCompact.length >= 4 && qCompact === cCompact) return 96;

  const hasCjk = /[\u3040-\u30ff\u4e00-\u9faf\uac00-\ud7af]/.test(q);
  const minSubLen = hasCjk ? 2 : 4;
  const minLen = Math.min(q.length, c.length);
  if (minLen >= minSubLen && (c.startsWith(q) || q.startsWith(c))) return 85;
  if (minLen >= minSubLen && (c.includes(q) || q.includes(c))) return 75;
  if (
    qCompact.length >= (hasCjk ? 2 : 4) &&
    cCompact.length >= (hasCjk ? 2 : 4) &&
    (cCompact.includes(qCompact) || qCompact.includes(cCompact))
  ) {
    return 75;
  }

  const rawQWords = q.split(' ').filter(Boolean);
  let qMeaningful = rawQWords.filter((w) => w.length >= 3 && !MATCH_STOP_WORDS.has(w));
  if (qMeaningful.length === 0) {
    qMeaningful = rawQWords.filter((w) => w.length >= 2 && !MATCH_STOP_WORDS.has(w));
  }
  if (qMeaningful.length === 0) return 0;

  const cWordList = c.split(' ').filter(Boolean);
  const cWords = new Set(cWordList);

  let exactOverlap = 0;
  let hasDistinctiveMatch = false;
  for (const qw of qMeaningful) {
    if (cWords.has(qw)) {
      exactOverlap += 1;
      if (qw.length >= 4 || qMeaningful.length === 1) {
        hasDistinctiveMatch = true;
      }
    }
  }

  if (exactOverlap === 0) {
    let fuzzyHits = 0;
    for (const qw of qMeaningful) {
      if (qw.length < 5) continue;
      const prefix = qw.slice(0, 5);
      if (cWordList.some((cw) => cw.length >= 5 && (cw.startsWith(prefix) || qw.startsWith(cw.slice(0, 5))))) {
        fuzzyHits += 1;
      }
    }
    if (fuzzyHits === 0) return 0;
    return Math.min(55, Math.round((fuzzyHits / qMeaningful.length) * 55));
  }

  if (qMeaningful.length >= 2 && exactOverlap === 1 && !hasDistinctiveMatch) {
    return 25;
  }

  const ratio = exactOverlap / qMeaningful.length;
  return Math.max(35, Math.round(ratio * 70));
}

export const DEFAULT_SPA_WAIT_SELECTOR =
  'a[href*="/manga"], a[href*="/library/"], a[href*="/chapter"], .manga-item, .element, .media-list, .chapter-item, .upload-link, img.viewer-image, .reading-content img';

const NON_HTML_API_HOSTS = new Set([
  'api.mangadex.org',
  'api.mangaupdates.com',
  'graphql.anilist.co',
  'api.jikan.moe',
  'api.mangaplus.shueisha.co.jp',
]);

export function isLikelyHtmlDocumentUrl(
  url: string,
  contentType?: string,
  method = 'GET',
  isXhr = false,
): boolean {
  if (method.toUpperCase() !== 'GET' || isXhr) return false;
  if (contentType) {
    const ct = contentType.toLowerCase();
    if (!ct.includes('text/html') && !ct.includes('application/xhtml')) {
      return false;
    }
  }
  try {
    const parsed = new URL(url);
    const host = parsed.hostname.toLowerCase();
    if (NON_HTML_API_HOSTS.has(host)) return false;
    const path = parsed.pathname.toLowerCase();
    if (
      path.includes('/wp-json/') ||
      path.includes('/wp-api/') ||
      path.startsWith('/api/') ||
      path.includes('/api/v') ||
      path === '/graphql'
    ) {
      return false;
    }
    if (/\.(?:js|mjs|css|json|xml|txt|png|jpe?g|webp|gif|svg|ico|woff2?|ttf|pdf|zip|apk)$/i.test(path)) {
      return false;
    }
    return true;
  } catch {
    return false;
  }
}

export function createSpaDomainCache(maxEntries = 500, ttlMs = 6 * 60 * 60 * 1000) {
  const store = new Map<string, { isSpa: boolean; expiresAt: number }>();

  const toOriginKey = (rawUrl: string): string | null => {
    try {
      return new URL(rawUrl).origin.toLowerCase();
    } catch {
      return null;
    }
  };

  return {
    get(rawUrl: string): boolean | undefined {
      const key = toOriginKey(rawUrl);
      if (!key) return undefined;
      const entry = store.get(key);
      if (!entry) return undefined;
      if (entry.expiresAt <= Date.now()) {
        store.delete(key);
        return undefined;
      }
      return entry.isSpa;
    },
    set(rawUrl: string, isSpa: boolean): void {
      const key = toOriginKey(rawUrl);
      if (!key) return;
      if (store.size >= maxEntries && !store.has(key)) {
        const oldest = store.keys().next().value;
        if (oldest) store.delete(oldest);
      }
      store.set(key, { isSpa, expiresAt: Date.now() + ttlMs });
    },
    clear(): void {
      store.clear();
    },
  };
}

export function isSpaEmptyShell(html: string): boolean {
  if (!html) return true;
  const trimmed = html.trim();
  // Strip inline <script>/<style>/<noscript> before checking rendered DOM so JS configs don't look like content
  const renderedMarkup = trimmed
    .replace(/<script\b[^>]*>[\s\S]*?<\/script>/gi, ' ')
    .replace(/<style\b[^>]*>[\s\S]*?<\/style>/gi, ' ')
    .replace(/<noscript\b[^>]*>[\s\S]*?<\/noscript>/gi, ' ');

  const hasContentLinks =
    /\/library\/(?:manga|manhwa|manhua|one_shot|doujinshi|novel|oel)\//i.test(renderedMarkup) ||
    /\/(?:manga|chapter|capitulo|view_uploads)\/[^"'#?\s]+/i.test(renderedMarkup) ||
    /class=["'][^"']*(?:upload-link|chapter-item|chapter-list-item|wp-manga-chapter|media-list|viewer-image|reading-content|manga-item|page-item-detail|wp-manga)[^"']*["']/i.test(
      renderedMarkup,
    ) ||
    /<(?:h1|h2|article)\b[^>]*>[\s\S]*?\S[\s\S]*?<\/(?:h1|h2|article)>/i.test(renderedMarkup);
  if (hasContentLinks) return false;
  if (trimmed.length < 400) return true;

  const lower = trimmed.toLowerCase();
  const hasRootMount =
    /<div[^>]+id=["'](?:root|app|__next)["'][^>]*>\s*<\/div>/i.test(renderedMarkup) ||
    /<div[^>]+data-reactroot\b[^>]*>\s*<\/div>/i.test(renderedMarkup) ||
    /<app-root\b[^>]*>\s*<\/app-root>/i.test(renderedMarkup) ||
    lower.includes('<div id="root"></div>') ||
    lower.includes("<div id='root'></div>");
  if (hasRootMount) return true;

  const hasAnySpaRoot =
    /id=["'](?:root|app|__next)["']|data-reactroot|<app-root\b/i.test(renderedMarkup);
  if (hasAnySpaRoot) {
    const bodyInner = (renderedMarkup.match(/<body\b[^>]*>([\s\S]*?)<\/body>/i)?.[1] ?? renderedMarkup)
      .replace(/<[^>]+>/g, ' ')
      .replace(/\s+/g, ' ')
      .trim();
    if (bodyInner.length < 40) return true;
  }

  return false;
}

export function extractSpaSiteConfig(html: string): {
  apiUrl?: string;
  imageUrl?: string;
  mangaPrefix?: string;
} | null {
  const idx = html.indexOf('window.siteConfig');
  if (idx === -1) return null;
  const slice = html.slice(idx, idx + 4000);
  const apiUrl = slice.match(/\bapiUrl\s*:\s*['"](https?:\/\/[^'"]+)['"]/i)?.[1]?.replace(/\/+$/, '');
  const imageUrl = slice.match(/\bimageUrl\s*:\s*['"](https?:\/\/[^'"]+)['"]/i)?.[1]?.replace(/\/+$/, '');
  const mangaPrefix = slice
    .match(/(?:["']manga["']|\bmanga)\s*:\s*["']([^"']+)["']/i)?.[1]
    ?.replace(/\\\//g, '/');
  if (!apiUrl && !imageUrl) return null;
  return { apiUrl, imageUrl, mangaPrefix };
}

export function extractZonaTmoCards(
  html: string,
  baseUrl: string,
  queries: string[],
): Array<{ id: string; title: string; url: string; rawCover: string | null; score: number }> {
  const items: Array<{ id: string; title: string; url: string; rawCover: string | null; score: number }> = [];
  const seen = new Set<string>();
  const cleanQueries = queries.map((q) => q.trim()).filter(Boolean);
  const scoreFor = (title: string) => {
    let best = 0;
    for (const q of cleanQueries) {
      const s = scoreTitleMatch(q, title);
      if (s > best) best = s;
    }
    return best;
  };

  // Map CSS class selectors (e.g. .book-thumbnail-12345 { background-image: url(...) }) across the page
  const styleBgByClass = new Map<string, string>();
  const styleBlockRegex = /<style[^>]*>([\s\S]*?)<\/style>/gi;
  let sm: RegExpExecArray | null;
  while ((sm = styleBlockRegex.exec(html)) !== null) {
    const ruleRegex = /\.([a-zA-Z0-9_-]+)\s*\{[^}]*?background-image\s*:\s*url\(\s*(['"]?)([^'")\s]+)\2\s*\)/gi;
    let rm: RegExpExecArray | null;
    while ((rm = ruleRegex.exec(sm[1])) !== null) {
      const cls = rm[1];
      const imgUrl = decodeHtmlEntities(rm[3].trim());
      if (imgUrl && !imgUrl.toLowerCase().startsWith('data:image/')) {
        styleBgByClass.set(cls, imgUrl);
      }
    }
  }

  const findStyleBgInBlock = (block: string): string | undefined => {
    const classMatches = block.matchAll(/class=["']([^"']+)["']/gi);
    for (const cm of classMatches) {
      for (const cls of cm[1].split(/\s+/)) {
        const hit = styleBgByClass.get(cls);
        if (hit) return hit;
      }
    }
    return undefined;
  };

  const hrefPattern =
    /href=["']([^"']*\/(?:library\/(?:manga|manhwa|manhua|one_shot|doujinshi|novel|oel)|series|manga)\/[^"'#?]+)["']/i;

  const pushBlock = (block: string) => {
    const hrefMatch = block.match(hrefPattern);
    if (!hrefMatch?.[1]) return;
    const absUrl = toAbsoluteUrl(hrefMatch[1], baseUrl).replace(/\/+$/, '');
    const lowerUrl = absUrl.toLowerCase();
    if (
      !absUrl ||
      seen.has(absUrl) ||
      lowerUrl.includes('/chapter') ||
      lowerUrl.includes('/capitulo') ||
      lowerUrl.includes('/genre') ||
      lowerUrl.includes('/genero') ||
      lowerUrl.includes('/tag/') ||
      /\/(?:library|manga|series)\/?$/i.test(lowerUrl)
    ) {
      return;
    }

    const h4Title =
      block.match(/<h4[^>]*\btitle=["']([^"']+)["'][^>]*>/i)?.[1] ||
      block.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i)?.[1];
    const headingTitle =
      block.match(/class=["'][^"']*(?:media-title|list-group-item-heading|card-title|manga-title)[^"']*["'][^>]*>([\s\S]*?)<\/(?:h\d|div|span|a|p)>/i)?.[1];
    const anchorTitle = block.match(/\btitle=["']([^"']+)["']/i)?.[1];
    const altTitle = block.match(/\balt=["']([^"']+)["']/i)?.[1];
    const anchorInner = block.match(/<a[^>]+href=["'][^"']+["'][^>]*>([\s\S]*?)<\/a>/i)?.[1];
    const slugTitle = absUrl.split('/').filter(Boolean).pop()?.replace(/-/g, ' ') || '';
    const title = decodeHtmlEntities(
      stripTags(h4Title || headingTitle || anchorTitle || altTitle || anchorInner || slugTitle),
    );
    if (!title || title.length < 2) return;

    const score = cleanQueries.length > 0 ? scoreFor(title) : 50;
    if (cleanQueries.length > 0 && score < 35) return;

    seen.add(absUrl);
    const rawImg =
      extractImageAttr(block) ||
      extractCssBackgroundImage(block) ||
      findStyleBgInBlock(block);
    const idParts = absUrl.split('/').filter(Boolean);
    const id =
      idParts.length >= 2
        ? `${idParts[idParts.length - 2]}-${idParts[idParts.length - 1]}`
        : idParts.pop() || absUrl;

    items.push({
      id,
      title,
      url: absUrl,
      rawCover: rawImg ? decodeObfuscatedImageUrl(rawImg, baseUrl) : null,
      score,
    });
  };

  // 1. Split by known card containers (.element, .media, .list-group-item, .card, .manga-item) without greedy cross-card spanning
  const containerMarkers = /<(?:div|li|article)[^>]+class=["'][^"']*\b(?:element|media|list-group-item|card|manga-item)\b[^"']*["'][^>]*>/gi;
  const markerIndices: number[] = [];
  let mm: RegExpExecArray | null;
  while ((mm = containerMarkers.exec(html)) !== null) {
    markerIndices.push(mm.index);
  }
  for (let i = 0; i < markerIndices.length; i += 1) {
    const start = markerIndices[i];
    const end = Math.min(
      markerIndices[i + 1] ?? html.length,
      start + 3200,
    );
    pushBlock(html.slice(start, end));
  }

  // 2. Fallback: direct anchor scan for /library/... or /series/... or /manga/... links
  const anchorRegex =
    /<a[^>]+href=["']([^"']*\/(?:library\/(?:manga|manhwa|manhua|one_shot|doujinshi|novel|oel)|series|manga)\/[^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let am: RegExpExecArray | null;
  while ((am = anchorRegex.exec(html)) !== null) {
    pushBlock(am[0]);
  }

  items.sort((a, b) => b.score - a.score);
  return items;
}

export function extractSubmanhwaCards(
  html: string,
  baseUrl: string,
  queries: string[],
): Array<{ id: string; title: string; url: string; rawCover: string | null; score: number }> {
  const byUrl = new Map<string, { id: string; title: string; url: string; rawCover: string | null; score: number }>();
  const cleanQueries = queries.map((q) => q.trim()).filter(Boolean);
  const scoreFor = (title: string) => {
    let best = 0;
    for (const q of cleanQueries) {
      const s = scoreTitleMatch(q, title);
      if (s > best) best = s;
    }
    return best;
  };

  const linkRegex =
    /<a[^>]+href=["']([^"']*\/(?:manga|manhwa|series|comic|obra|leer)\/[^"'#?]+)["'][^>]*>([\s\S]*?)<\/a>/gi;
  let m: RegExpExecArray | null;
  while ((m = linkRegex.exec(html)) !== null) {
    const absUrl = toAbsoluteUrl(m[1], baseUrl).replace(/\/+$/, '');
    const lower = absUrl.toLowerCase();
    if (
      !absUrl ||
      lower.includes('/chapter') ||
      lower.includes('/capitulo') ||
      lower.includes('/genre') ||
      lower.includes('/genero') ||
      lower.includes('/tag/')
    ) {
      continue;
    }
    const inner = m[2];
    const attrTitle = m[0].match(/\btitle=["']([^"']+)["']/i)?.[1];
    const imgAlt = inner.match(/\balt=["']([^"']+)["']/i)?.[1];
    const textTitle = stripTags(inner);
    const candidateTitle = decodeHtmlEntities(attrTitle || textTitle || imgAlt || '');
    const img = extractImageAttr(inner) || extractCssBackgroundImage(inner);
    const rawCover = img ? decodeObfuscatedImageUrl(img, baseUrl) : null;
    const sc = candidateTitle ? scoreFor(candidateTitle) : 0;

    const existing = byUrl.get(absUrl);
    if (!existing) {
      const fallbackTitle =
        candidateTitle || decodeHtmlEntities(absUrl.split('/').filter(Boolean).pop()?.replace(/-/g, ' ') || '');
      const finalScore = scoreFor(fallbackTitle);
      byUrl.set(absUrl, {
        id: absUrl.split('/').filter(Boolean).pop() || absUrl,
        title: fallbackTitle,
        url: absUrl,
        rawCover,
        score: finalScore,
      });
    } else {
      if (!existing.rawCover && rawCover) existing.rawCover = rawCover;
      if (sc > existing.score || (!existing.title && candidateTitle)) {
        existing.title = candidateTitle;
        existing.score = Math.max(existing.score, sc);
      }
    }
  }

  const out = Array.from(byUrl.values()).filter((item) => item.title.length >= 2 && item.score >= 35);
  out.sort((a, b) => b.score - a.score);
  return out;
}

export function parseChapterNumber(raw: string): number {
  const m = raw.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  return Number.parseFloat(m[1]) || 0;
}

export function detectMadaraAjaxCandidates(
  html: string,
  targetMangaUrl: string,
  baseUrl: string,
): { ajaxChaptersUrl: string; adminAjaxUrl: string; mangaPostId: string | null } {
  const cleanMangaUrl = targetMangaUrl.replace(/\/+$/, '');
  const cleanBase = baseUrl.replace(/\/+$/, '');

  const idHolder =
    html.match(/id=["']manga-chapters-holder["'][^>]*data-id=["'](\d+)["']/i)?.[1] ||
    html.match(/data-id=["'](\d+)["'][^>]*id=["']manga-chapters-holder["']/i)?.[1] ||
    html.match(/var\s+manga\s*=\s*\{[^}]*["']?manga_id["']?\s*:\s*["']?(\d+)/i)?.[1] ||
    html.match(/<link[^>]+rel=["']shortlink["'][^>]+href=["'][^"']*\?p=(\d+)["']/i)?.[1] ||
    html.match(/class=["'][^"']*postid-(\d+)/i)?.[1] ||
    null;

  return {
    ajaxChaptersUrl: `${cleanMangaUrl}/ajax/chapters/`,
    adminAjaxUrl: `${cleanBase}/wp-admin/admin-ajax.php`,
    mangaPostId: idHolder,
  };
}

function isIgnoredChapterLink(chUrl: string, targetMangaUrl: string): boolean {
  const normTarget = targetMangaUrl.replace(/\/+$/, '');
  const normCh = chUrl.replace(/\/+$/, '');
  if (!normCh || normCh === normTarget) return true;
  const lower = normCh.toLowerCase();
  if (
    lower.includes('#') ||
    lower.includes('/cover') ||
    lower.includes('/login') ||
    lower.includes('/register') ||
    lower.includes('/genre') ||
    lower.includes('/tag/') ||
    lower.includes('/author/') ||
    lower.endsWith('.jpg') ||
    lower.endsWith('.png') ||
    lower.endsWith('.webp')
  ) {
    return true;
  }
  return false;
}

export function extractChaptersFromHtml(
  html: string,
  targetMangaUrl: string,
  ctx: { sourceId: string; name: string; lang: string; baseUrl: string },
): ChapterInfo[] {
  const chapters: ChapterInfo[] = [];
  const seen = new Set<string>();

  const pushChapter = (rawUrl: string, rawTitle: string, rawDate = 'Disponible', explicitNum?: number) => {
    const chUrl = toAbsoluteUrl(rawUrl, ctx.baseUrl);
    if (!chUrl || seen.has(chUrl) || isIgnoredChapterLink(chUrl, targetMangaUrl)) return;
    seen.add(chUrl);
    const title = decodeHtmlEntities(rawTitle).slice(0, 100) || chUrl.split('/').filter(Boolean).pop() || 'Capítulo';
    const num = explicitNum !== undefined && Number.isFinite(explicitNum)
      ? explicitNum
      : parseChapterNumber(title) || parseChapterNumber(chUrl);
    chapters.push({
      id: chUrl,
      number: num,
      title,
      url: chUrl,
      date: rawDate || 'Disponible',
      group: ctx.name,
      lang: ctx.lang,
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
    });
  };

  // 1. WP-Madara (`<li class="wp-manga-chapter...">`)
  const madaraLiRegex = /<li[^>]+class=["'][^"']*wp-manga-chapter[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  let m: RegExpExecArray | null;
  while ((m = madaraLiRegex.exec(html)) !== null) {
    const block = m[1];
    const aMatch = block.match(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
    if (!aMatch) continue;
    const dateMatch = block.match(/<span[^>]+class=["'][^"']*chapter-release-date[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
    const label = stripTags(aMatch[2]) || aMatch[1].split('/').filter(Boolean).pop() || 'Capítulo';
    const dateStr = dateMatch ? stripTags(dateMatch[1]) : 'Disponible';
    pushChapter(aMatch[1], label, dateStr);
  }
  if (chapters.length > 0) {
    chapters.sort((a, b) => b.number - a.number);
    return chapters;
  }

  // 2. MangaThemesia (`<div id="chapterlist">` ... `<li><a href="...">`)
  const themesiaMatch = html.match(/<div[^>]+id=["']chapterlist["'][^>]*>([\s\S]*?)<\/div>\s*(?:<\/div>|<div[^>]+class=)/i)
    || html.match(/<div[^>]+id=["']chapterlist["'][^>]*>([\s\S]{0,180000})/i);
  if (themesiaMatch?.[1]) {
    const listScope = themesiaMatch[1];
    const liRegex = /<li[^>]*>([\s\S]*?)<\/li>/gi;
    while ((m = liRegex.exec(listScope)) !== null) {
      const block = m[1];
      const href = block.match(/href=["']([^"']+)["']/i)?.[1];
      if (!href) continue;
      const numAttr = m[0].match(/data-num=["']([^"']+)["']/i)?.[1];
      const chNameMatch = block.match(/class=["'][^"']*chapternum[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
      const chDateMatch = block.match(/class=["'][^"']*chapterdate[^"']*["'][^>]*>([\s\S]*?)<\/span>/i);
      const label = (chNameMatch ? stripTags(chNameMatch[1]) : stripTags(block)) || `Capítulo ${numAttr || ''}`;
      const dateStr = chDateMatch ? stripTags(chDateMatch[1]) : 'Disponible';
      const parsedNum = numAttr ? Number.parseFloat(numAttr) : undefined;
      pushChapter(href, label, dateStr, Number.isFinite(parsedNum) ? parsedNum : undefined);
    }
    if (chapters.length > 0) {
      chapters.sort((a, b) => b.number - a.number);
      return chapters;
    }
  }

  // 3. ZonaTMO / LectorTMO (`ul.list-group` chapter headers + `upload-link` rows or `.chapter-list .chapter-item`)
  const tmoChapterSections = html.split(/<li[^>]+class=["'][^"']*list-group-item[^"']*upload-link/i);
  if (tmoChapterSections.length > 1) {
    const blockRegex = /(<h4[^>]*>[\s\S]*?<\/h4>[\s\S]{0,6000}?)(?=<h4[^>]*>|<\/div>\s*<\/div>\s*<\/div>|$)/gi;
    let secMatch: RegExpExecArray | null;
    while ((secMatch = blockRegex.exec(html)) !== null) {
      const sec = secMatch[1];
      const heading = stripTags(sec.match(/<h4[^>]*>([\s\S]*?)<\/h4>/i)?.[1] || '');
      if (!heading || !/\d/.test(heading)) continue;
      const uploadRegex = /<li[^>]+class=["'][^"']*upload-link[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
      let um: RegExpExecArray | null;
      while ((um = uploadRegex.exec(sec)) !== null) {
        const href = um[1].match(/href=["']([^"']*(?:view_uploads|news|leer|chapter|viewer)[^"']*)["']/i)?.[1];
        if (!href) continue;
        const scanText = stripTags(um[1]).replace(/\s+/g, ' ').trim();
        const label = scanText ? `${heading} · ${scanText}` : heading;
        pushChapter(href, label, 'Disponible', parseChapterNumber(heading));
      }
    }
  }
  if (chapters.length === 0) {
    const tmoRegex = /<li[^>]+class=["'][^"']*upload-link[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
    while ((m = tmoRegex.exec(html)) !== null) {
      const block = m[1];
      const href = block.match(/href=["']([^"']*(?:view_uploads|news|leer|chapter|viewer)[^"']*)["']/i)?.[1];
      if (!href) continue;
      const label = stripTags(block) || href.split('/').filter(Boolean).pop() || 'Capítulo';
      pushChapter(href, label);
    }
  }
  if (chapters.length === 0) {
    const spaChItemRegex = /<[^>]+class=["'][^"']*(?:chapter-item|chapter-list-item)[^"']*["'][^>]*>([\s\S]*?)<\/(?:li|div|article)>/gi;
    while ((m = spaChItemRegex.exec(html)) !== null) {
      const aMatch = m[1].match(/<a[^>]+href=["']([^"']+)["'][^>]*>([\s\S]*?)<\/a>/i);
      if (!aMatch) continue;
      const label = stripTags(aMatch[2]) || stripTags(m[1]) || aMatch[1].split('/').filter(Boolean).pop() || 'Capítulo';
      pushChapter(aMatch[1], label);
    }
  }
  if (chapters.length > 0) {
    chapters.sort((a, b) => b.number - a.number);
    return chapters;
  }

  // 4. Path-matched anchors (`${seriesPath}/${seg}`)
  try {
    const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
    if (seriesPath && seriesPath !== '/') {
      const escapedPath = seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
      const pathChRegex = new RegExp(
        `<a[^>]+href=["']((?:https?:\\/\\/[^"']*)?${escapedPath}\\/([^"'?#]+))["'][^>]*>([\\s\\S]*?)<\\/a>`,
        'gi',
      );
      while ((m = pathChRegex.exec(html)) !== null) {
        const seg = m[2];
        const label = stripTags(m[3]) || `Capítulo ${parseChapterNumber(seg) || seg}`;
        pushChapter(m[1], label);
      }
    }
  } catch {
    // Ignore malformed targetMangaUrl
  }

  // 5. Keyword anchors (`chapter`, `capitulo`, `cap`, `leer`, `read`, `episodio`, `/c\d`, `/view_uploads`)
  if (chapters.length === 0) {
    const chRegex =
      /<a[^>]+href=["']([^"']*(?:chapter|capitulo|cap[-_/]?\d|leer|read|episodio|\/c\d|\/view_uploads)[^"'#]*)["'][^>]*>([\s\S]*?)<\/a>/gi;
    while ((m = chRegex.exec(html)) !== null) {
      const label = stripTags(m[2]) || m[1].split('/').filter(Boolean).pop() || 'Capítulo';
      pushChapter(m[1], label);
    }
  }

  // 6. Embedded Next.js / SPA JSON hydration fallback (`"chapters":[{...}]`)
  if (chapters.length === 0) {
    const jsonBlocks = html.matchAll(/"chapters"\s*:\s*(\[\s*\{[\s\S]{1,80000}?\}\s*\])/g);
    for (const jb of jsonBlocks) {
      try {
        const parsed = JSON.parse(jb[1]) as Array<Record<string, unknown>>;
        if (!Array.isArray(parsed)) continue;
        const cleanBaseSeries = targetMangaUrl.replace(/\/+$/, '');
        for (const ch of parsed) {
          if (!ch || typeof ch !== 'object') continue;
          const slug = String(ch.slug ?? ch.chapter_slug ?? ch.id ?? ch.number ?? '').trim();
          const rawUrl = typeof ch.url === 'string' && ch.url ? ch.url : slug ? `${cleanBaseSeries}/${slug}` : '';
          if (!rawUrl) continue;
          const rawNum = ch.number ?? ch.chapter ?? ch.cap;
          const titleStr =
            (typeof ch.title === 'string' && ch.title.trim()) ||
            (typeof ch.name === 'string' && ch.name.trim()) ||
            `Capítulo ${rawNum ?? slug}`;
          const numVal = rawNum != null ? Number(rawNum) : undefined;
          pushChapter(
            rawUrl,
            titleStr,
            typeof ch.created_at === 'string' ? ch.created_at.slice(0, 10) : 'Disponible',
            numVal !== undefined && Number.isFinite(numVal) ? numVal : undefined,
          );
        }
        if (chapters.length > 0) break;
      } catch {
        // Ignore partial JSON match
      }
    }
  }

  chapters.sort((a, b) => b.number - a.number);
  return chapters;
}

export function extractReaderImagesFromHtml(
  html: string,
  ctx: { adapterId: string; baseUrl: string },
): string[] {
  const rawImages: string[] = [];
  const seen = new Set<string>();

  const addImg = (u?: string) => {
    if (!u) return;
    const abs = decodeObfuscatedImageUrl(u, ctx.baseUrl);
    if (!abs.startsWith('http://') && !abs.startsWith('https://')) return;
    const lower = abs.toLowerCase();
    if (
      lower.includes('favicon') ||
      lower.includes('loading.gif') ||
      lower.includes('logo') ||
      lower.includes('avatar') ||
      lower.includes('img_404') ||
      lower.includes('chapter-badge') ||
      (lower.includes('/cover') && !lower.includes('chapter'))
    ) {
      return;
    }
    if (!seen.has(abs)) {
      seen.add(abs);
      rawImages.push(abs);
    }
  };

  if (ctx.adapterId === 'mangasin') {
    const allStart = html.indexOf('id="all"');
    const allEnd = allStart > -1 ? html.indexOf('id="ppp"', allStart) : -1;
    const scope =
      allStart > -1 ? html.slice(allStart, allEnd > allStart ? allEnd : allStart + 65000) : html;
    const imgTagRegex = /<img[^>]+>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgTagRegex.exec(scope)) !== null) {
      const tag = m[0];
      if (!tag.includes('img-responsive') && allStart === -1) continue;
      addImg(extractImageAttr(tag));
    }
    return rawImages;
  }

  if (ctx.adapterId === 'eternalmangas') {
    const imgTagRegex = /<img[^>]+class="[^"]*em-reader-img[^"]*"[^>]*>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgTagRegex.exec(html)) !== null) {
      addImg(extractImageAttr(m[0]));
    }
    if (rawImages.length === 0) {
      const fallbackRegex =
        /https:\/\/storage\.eternalmangas\.org\/upload\/series\/[^"'\s<>]+\.(?:webp|jpg|jpeg|png)/gi;
      while ((m = fallbackRegex.exec(html)) !== null) {
        addImg(m[0]);
      }
    }
    return rawImages;
  }

  if (ctx.adapterId === 'anzmanga') {
    const containerMatch = html.match(/<div[^>]+id="all"[^>]*>([\s\S]*?)<\/div>\s*<div/i);
    const scope = containerMatch?.[1] || html;
    const imgRegex = /<img[^>]+>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgRegex.exec(scope)) !== null) {
      const u = extractImageAttr(m[0]);
      if (
        u &&
        (u.includes('blogger.googleusercontent.com') || u.includes('/manga/') || u.includes('/uploads/'))
      ) {
        addImg(u);
      }
    }
    return rawImages;
  }

  if (ctx.adapterId === 'mangapill') {
    const imgRegex = /<img[^>]+class="[^"]*js-page[^"]*"[^>]*>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgRegex.exec(html)) !== null) {
      addImg(extractImageAttr(m[0]));
    }
    if (rawImages.length === 0) {
      const cdnRegex = /https:\/\/cdn\.[^"'\s<>]+\/file\/mangap\/[^"'\s<>]+/gi;
      while ((m = cdnRegex.exec(html)) !== null) addImg(m[0]);
    }
    return rawImages;
  }

  if (ctx.adapterId === 'weebcentral') {
    const imgRegex = /<img[^>]+>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgRegex.exec(html)) !== null) {
      addImg(extractImageAttr(m[0]));
    }
    return rawImages;
  }

  // MangaThemesia `ts_reader.run({...})`
  const tsReaderMatch = html.match(/ts_reader\.run\s*\(\s*(\{[\s\S]*?\})\s*\)/i);
  if (tsReaderMatch?.[1]) {
    try {
      const parsed = JSON.parse(tsReaderMatch[1]) as {
        sources?: Array<{ images?: string[] }>;
      };
      for (const src of parsed.sources ?? []) {
        for (const img of src.images ?? []) {
          addImg(img);
        }
      }
    } catch {
      // Fallback: extract image array URLs inside ts_reader payload
      const urlMatches = tsReaderMatch[1].matchAll(/https?:\\?\/\\?\/[^"'\s]+\.(?:webp|jpg|jpeg|png|avif)/gi);
      for (const um of urlMatches) {
        addImg(um[0].replace(/\\\//g, '/'));
      }
    }
    if (rawImages.length > 0) return rawImages;
  }

  // MangaThemesia `#readerarea` or WP-Madara `.reading-content` container
  const areaMatch =
    html.match(/<div[^>]+id=["']readerarea["'][^>]*>([\s\S]*?)<\/div>\s*(?:<div[^>]+class=|<script)/i) ||
    html.match(/<div[^>]+class=["'][^"']*reading-content[^"']*["'][^>]*>([\s\S]*?)<\/div>\s*<div/i);
  if (areaMatch?.[1]) {
    const imgRegex = /<img[^>]+>/gi;
    let m: RegExpExecArray | null;
    while ((m = imgRegex.exec(areaMatch[1])) !== null) {
      addImg(extractImageAttr(m[0]));
    }
    if (rawImages.length > 0) return rawImages;
  }

  // Generic reader image extraction (VisorManga, WP-Madara, LectorTMO, myMangaReaderCMS)
  const readerTagRegex = /<img[^>]+>/gi;
  let m: RegExpExecArray | null;
  while ((m = readerTagRegex.exec(html)) !== null) {
    const fullTag = m[0];
    const url = extractImageAttr(fullTag);
    if (!url) continue;
    const hasReaderHint =
      fullTag.includes('wp-manga-chapter-img') ||
      fullTag.includes('img-responsive') ||
      fullTag.includes('viewer-image') ||
      fullTag.includes('chapter') ||
      fullTag.includes('ts-main-image') ||
      url.includes('/content/') ||
      url.includes('/chapter') ||
      url.includes('/wp-content/uploads/') ||
      url.includes('aHR0');
    if (hasReaderHint && !url.includes('thumb')) {
      addImg(url);
    }
  }

  if (rawImages.length === 0 && ctx.adapterId === 'zonatmo') {
    const viewerScope =
      html.match(/<div[^>]+id=["']main-container["'][^>]*>([\s\S]*?)<\/div>\s*<div[^>]+class=["'][^"']*footer/i)?.[1] ||
      html;
    const fallbackImgRegex = /<img[^>]+>/gi;
    while ((m = fallbackImgRegex.exec(viewerScope)) !== null) {
      const u = extractImageAttr(m[0]);
      if (u && !u.includes('avatar') && !u.includes('logo')) {
        addImg(u);
      }
    }
  }

  return rawImages;
}
