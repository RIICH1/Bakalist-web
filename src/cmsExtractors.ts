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
];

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

  // 3. ZonaTMO / LectorTMO (`ul.list-group` / `upload-link`)
  const tmoRegex = /<li[^>]+class=["'][^"']*upload-link[^"']*["'][^>]*>([\s\S]*?)<\/li>/gi;
  while ((m = tmoRegex.exec(html)) !== null) {
    const block = m[1];
    const href = block.match(/href=["']([^"']*(?:view_uploads|news|leer)[^"']*)["']/i)?.[1];
    if (!href) continue;
    const label = stripTags(block) || href.split('/').filter(Boolean).pop() || 'Capítulo';
    pushChapter(href, label);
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

  return rawImages;
}
