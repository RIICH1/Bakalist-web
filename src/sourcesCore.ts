// Pure, environment-independent helpers shared between sourcesBackend.ts and sourcesClient.ts.
// Functions that depend on Node APIs (Buffer/crypto/process.env), fetch/CapacitorHttp,
// or backend-only proxy URLs intentionally remain in their respective modules.

import { normalizeTitleForMatch } from './cmsExtractors.ts';
import type { SourceCustomHeaders } from './types.ts';

export const DEFAULT_UA =
  'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Safari/537.36';

export const MANGADEX_API_UA = 'BakaList/1.0 (+https://github.com/RIICH1/Bakalist-web)';

export function sanitizeHeaderValue(val?: string | null): string | undefined {
  if (!val) return undefined;
  const cleaned = val.replace(/[\r\n\0]+/g, ' ').trim();
  return cleaned || undefined;
}

export function buildRequestHeaders(
  baseUrl?: string,
  custom?: SourceCustomHeaders,
  extraAccept?: string,
  useAltUa = false,
  isXhr = false,
  altUa = DEFAULT_UA,
): Record<string, string> {
  const cleanUa = sanitizeHeaderValue(custom?.userAgent);
  const headers: Record<string, string> = {
    'User-Agent': cleanUa || (useAltUa ? altUa : DEFAULT_UA),
    Accept:
      extraAccept ||
      (isXhr
        ? 'application/json, text/javascript, */*; q=0.01'
        : 'text/html,application/xhtml+xml,application/xml;q=0.9,application/json,*/*;q=0.8'),
    'Accept-Language': 'es-ES,es;q=0.9,en-US;q=0.8,en;q=0.7',
    'Sec-Fetch-Dest': isXhr ? 'empty' : 'document',
    'Sec-Fetch-Mode': isXhr ? 'cors' : 'navigate',
    'Sec-Fetch-Site': useAltUa ? 'none' : 'same-origin',
  };
  if (!isXhr) {
    headers['Upgrade-Insecure-Requests'] = '1';
  }
  const ref =
    sanitizeHeaderValue(custom?.referer) ||
    (baseUrl ? `${baseUrl.replace(/\/+$/, '')}/` : undefined);
  if (ref) headers.Referer = ref;
  const cookie = sanitizeHeaderValue(custom?.cookie);
  if (cookie) headers.Cookie = cookie;
  return headers;
}

export function isDnsError(err: unknown): boolean {
  const anyErr = err as {
    code?: string;
    message?: string;
    cause?: { code?: string; message?: string };
  };
  const code = String(anyErr?.cause?.code || anyErr?.code || '').toUpperCase();
  const msg = String(anyErr?.cause?.message || anyErr?.message || '').toLowerCase();
  return (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNREFUSED' ||
    msg.includes('enotfound') ||
    msg.includes('getaddrinfo') ||
    msg.includes('unable to resolve host') ||
    msg.includes('unknownhostexception')
  );
}

export function looksLikeChallenge(status: number, body: string): boolean {
  if (status === 401 || status === 403 || status === 429 || status === 503) return true;
  if (body.length >= 45000) return false;
  const lower = body.slice(0, 8000).toLowerCase();
  return (
    lower.includes('<title>just a moment') ||
    lower.includes('just a moment...</title>') ||
    lower.includes('cf-browser-verification') ||
    lower.includes('attention required! | cloudflare') ||
    (lower.includes('/cdn-cgi/challenge-platform/') &&
      (lower.includes('challenge-form') || lower.includes('_cf_chl_opt')))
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
    .replace(/&#(\d+);/g, (_, num) => {
      const n = Number.parseInt(num, 10);
      return Number.isFinite(n) ? String.fromCodePoint(n) : _;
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

export function buildQueryVariants(rawQuery: string): string[] {
  const seen = new Set<string>();
  const variants: string[] = [];
  const push = (v: string) => {
    const clean = v.replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = clean.toLowerCase();
    if (seen.has(key)) return;
    seen.add(key);
    variants.push(clean);
  };

  push(rawQuery);
  const noPunct = rawQuery.replace(/[^\p{L}\p{N}\s]/gu, ' ');
  push(noPunct);
  const norm = normalizeTitleForMatch(rawQuery);
  push(norm);
  const compact = norm.replace(/\s+/g, '');
  if (compact.length >= 3 && compact !== norm) {
    push(compact);
  }
  const words = norm.split(' ').filter((w) => w.length > 2);
  if (words.length >= 2) {
    push(words.slice(0, 3).join(' '));
  }
  return variants.slice(0, 4);
}

export function buildTitleBatch(primaryQuery: string, alternativeTitles?: string[]): string[] {
  const seen = new Set<string>();
  const batch: string[] = [];
  const pushTitle = (t?: string | null) => {
    const clean = (t ?? '').replace(/\s+/g, ' ').trim();
    if (!clean) return;
    const key = normalizeTitleForMatch(clean) || clean.toLowerCase();
    if (!key || seen.has(key)) return;
    seen.add(key);
    batch.push(clean);
  };

  pushTitle(primaryQuery);
  const alts = Array.isArray(alternativeTitles) ? alternativeTitles : [];
  // Reserve room for both Latin/Romaji and non-Latin/CJK titles so CJK aliases are not truncated
  const latinAlts = alts.filter((t) => /[a-zA-Z]/.test(t));
  const otherAlts = alts.filter((t) => !/[a-zA-Z]/.test(t));
  for (const t of latinAlts.slice(0, 4)) {
    if (batch.length >= 5) break;
    pushTitle(t);
  }
  for (const t of otherAlts.slice(0, 4)) {
    if (batch.length >= 8) break;
    pushTitle(t);
  }
  for (const t of latinAlts.slice(4)) {
    if (batch.length >= 8) break;
    pushTitle(t);
  }
  return batch;
}

export function parseChapterNumber(raw: string): number {
  const m = raw.match(/(\d+(?:\.\d+)?)/);
  if (!m) return 0;
  return Number.parseFloat(m[1]) || 0;
}

export async function withHardTimeout<T>(
  promise: Promise<T>,
  ms: number,
  onTimeout: () => T,
): Promise<T> {
  let timer: ReturnType<typeof setTimeout> | undefined;
  try {
    return await Promise.race([
      promise,
      new Promise<T>((resolve) => {
        timer = setTimeout(() => resolve(onTimeout()), ms);
      }),
    ]);
  } finally {
    if (timer) clearTimeout(timer);
  }
}
