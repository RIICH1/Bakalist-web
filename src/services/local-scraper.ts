import {
  clearNativeCookies,
  isNativeCfSolverAvailable,
  scrapePageOnDevice,
  solveCloudflareOnDevice,
} from '../cloudflareSolver';
import {
  createSpaDomainCache,
  DEFAULT_SPA_WAIT_SELECTOR,
  extractSpaSiteConfig,
  isLikelyHtmlDocumentUrl,
  isSpaEmptyShell,
} from '../cmsExtractors';

export interface LocalScrapeOptions {
  url: string;
  timeoutMs?: number;
  userAgent?: string;
  waitForSelector?: string;
  waitForTimeoutMs?: number;
}

export interface LocalScrapeResult {
  html: string;
  url: string;
  cookie: string;
  userAgent: string;
  usedWebView: boolean;
}

const localSpaCache = createSpaDomainCache();

const WEBVIEW_FIRST_HOST_RE =
  /(?:^|\.)(?:zonatmo|lectortmo|visortmo|tmofans|vermanhwas|manhuarm)\./i;

const WEBVIEW_FIRST_ADAPTERS = new Set([
  'zonatmo',
  'lectortmo',
  'visortmo',
  'vermanhwas',
  'manhuarm',
]);

export function shouldPreferLocalWebView(urlOrAdapterId: string): boolean {
  const clean = urlOrAdapterId.trim().toLowerCase();
  if (!clean) return false;
  if (WEBVIEW_FIRST_ADAPTERS.has(clean)) return true;
  if (localSpaCache.get(clean) === true) return true;
  try {
    const parsed = new URL(clean);
    return WEBVIEW_FIRST_HOST_RE.test(parsed.hostname.toLowerCase());
  } catch {
    return WEBVIEW_FIRST_HOST_RE.test(clean);
  }
}

export function recordDomainSpaStatus(url: string, isSpa: boolean): void {
  localSpaCache.set(url, isSpa);
}

export function getRecordedDomainSpaStatus(url: string): boolean | undefined {
  return localSpaCache.get(url);
}

function looksLikeCloudflareHtml(body: string): boolean {
  if (!body || body.length >= 45000) return false;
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

/**
 * Scrapes a full page LOCALLY on the Android device using the native WebView
 * (residential IP, real Chrome User-Agent, cookies, and native JS execution).
 */
export async function scrapeLocally(options: LocalScrapeOptions): Promise<LocalScrapeResult | null> {
  if (!isNativeCfSolverAvailable()) return null;

  const waitForSelector = options.waitForSelector || DEFAULT_SPA_WAIT_SELECTOR;
  const waitForTimeoutMs = options.waitForTimeoutMs ?? 4500;
  const timeoutMs = options.timeoutMs ?? 25000;

  let res = await scrapePageOnDevice(options.url, {
    timeoutMs,
    userAgent: options.userAgent,
    waitForSelector,
    waitForTimeoutMs,
  });

  if (!res.solved || !res.html) {
    res = await solveCloudflareOnDevice(options.url, {
      interactive: false,
      timeoutMs,
      userAgent: options.userAgent,
      waitForSelector,
      waitForTimeoutMs,
    });
  }

  if (!res.solved || !res.html || looksLikeCloudflareHtml(res.html)) {
    return null;
  }

  const hasSpaApi = Boolean(extractSpaSiteConfig(res.html)?.apiUrl);
  if (isSpaEmptyShell(res.html) && !hasSpaApi) {
    localSpaCache.set(options.url, true);
    return null;
  }

  return {
    html: res.html,
    url: res.url || options.url,
    cookie: res.cookie || '',
    userAgent: res.userAgent || '',
    usedWebView: true,
  };
}

export function isSmartHtmlCandidate(
  url: string,
  contentType?: string,
  method = 'GET',
  isXhr = false,
): boolean {
  return isLikelyHtmlDocumentUrl(url, contentType, method, isXhr);
}

export async function clearLocalCookies(url?: string): Promise<void> {
  await clearNativeCookies(url);
}
