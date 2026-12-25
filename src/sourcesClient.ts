import {
  getCachedCfSession,
  isNativeCfSolverAvailable,
  markSilentCfFailed,
  shouldAttemptSilentCfSolve,
  solveCloudflareOnDevice,
} from './cloudflareSolver';
import {
  BUILTIN_SOURCES,
  createSpaDomainCache,
  DEAD_ZONATMO_HOSTS,
  DEFAULT_SPA_WAIT_SELECTOR,
  detectMadaraAjaxCandidates,
  extractChaptersFromHtml,
  extractCssBackgroundImage,
  extractReaderImagesFromHtml,
  extractSpaSiteConfig,
  extractSubmanhwaCards,
  extractZonaTmoCards,
  isLikelyHtmlDocumentUrl,
  isSpaEmptyShell,
  matchDedicatedSource,
  scoreTitleMatch,
  ZONATMO_DOMAINS,
} from './cmsExtractors';
import {
  enqueueDomainRequest,
  isAbortError,
  isTimeoutErrorLike,
  logSourceError,
  runWithBackoffRetry,
  sleepMs,
} from './domainRequestQueue';
import { requestText, type NativeTextResponse } from './nativeHttp';
import {
  findMatchingBridgeSource,
  getBridgeChapterList,
  getBridgePageList,
  isBakalistBridgeAvailable,
  isBridgeCloudflareError,
  searchBridgeSource,
} from './services/bakalistBridge';
import { ensureNativeRuntimeSourceLoaded } from './services/extension-discovery';
import {
  getChaptersFromNativeExtension,
  getPagesFromNativeExtension,
  isNativeExtensionRuntimeAvailable,
  markNativeRuntimeFailed,
  searchInNativeExtension,
} from './services/extension-runtime';
import { scrapeLocally, shouldPreferLocalWebView } from './services/local-scraper';
import {
  getSourcePriorityScore,
  recordSourceFailure,
  recordSourceSuccess,
} from './services/source-reliability';
import type {
  CatalogSourceItem,
  ChapterInfo,
  GlobalSourceSearchGroup,
  GlobalSourceSearchResponse,
  GlobalSourceSearchStatus,
  ReaderPagesResult,
  SourceCustomHeaders,
  SourceMangaResult,
} from './types';
import {
  buildQueryVariants,
  buildRequestHeaders as buildCoreRequestHeaders,
  buildTitleBatch,
  decodeHtmlEntities,
  extractImageAttr,
  isDnsError,
  looksLikeChallenge,
  MANGADEX_API_UA,
  parseChapterNumber,
  sanitizeHeaderValue,
  stripTags,
  toAbsoluteUrl,
  withHardTimeout,
} from './sourcesCore';

const ALT_UA =
  'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';

function assertSafeClientHttpUrl(rawUrl: string): string {
  const parsed = new URL(rawUrl.trim());
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
    throw new Error('Solo se permiten URLs http o https');
  }
  if (parsed.username || parsed.password) {
    throw new Error('Credenciales incrustadas en la URL no permitidas');
  }
  const host = parsed.hostname.toLowerCase();
  if (!host || host === 'localhost' || host.endsWith('.localhost') || host.endsWith('.local')) {
    throw new Error('Host local no permitido');
  }
  return parsed.toString();
}

function buildRequestHeaders(
  baseUrl?: string,
  custom?: SourceCustomHeaders,
  extraAccept?: string,
  useAltUa = false,
  isXhr = false,
): Record<string, string> {
  return buildCoreRequestHeaders(baseUrl, custom, extraAccept, useAltUa, isXhr, ALT_UA);
}

async function fetchMangaDexApiDirect(
  url: string,
  custom?: SourceCustomHeaders,
  timeoutMs = 30000,
  signal?: AbortSignal,
): Promise<NativeTextResponse> {
  const safeUrl = assertSafeClientHttpUrl(url);
  const headers: Record<string, string> = {
    'User-Agent': sanitizeHeaderValue(custom?.userAgent) || MANGADEX_API_UA,
    Accept: 'application/json',
  };
  const ref = sanitizeHeaderValue(custom?.referer);
  const cookie = sanitizeHeaderValue(custom?.cookie);
  if (ref) headers.Referer = ref;
  if (cookie) headers.Cookie = cookie;
  return enqueueDomainRequest(
    safeUrl,
    () =>
      runWithBackoffRetry(
        () => requestText(safeUrl, { headers, timeoutMs, signal }),
        {
          signal,
          shouldAbortError: (err) => Boolean(signal?.aborted) || isAbortError(err) || isDnsError(err),
        },
      ),
    undefined,
    signal,
  );
}

const clientSpaDomainCache = createSpaDomainCache();

interface DirectSpaOptions {
  waitForSelector?: string;
  waitForTimeoutMs?: number;
  preferWebView?: boolean;
  skipSilentWebView?: boolean;
}

async function fetchWithRealisticRetryDirect(
  url: string,
  baseUrl: string,
  custom?: SourceCustomHeaders,
  timeoutMs = 30000,
  extraHeaders?: Record<string, string>,
  method: 'GET' | 'POST' = 'GET',
  body?: string,
  signal?: AbortSignal,
  spaOptions?: DirectSpaOptions,
): Promise<NativeTextResponse> {
  const safeUrl = assertSafeClientHttpUrl(url);
  const cachedCf = getCachedCfSession(safeUrl) || getCachedCfSession(baseUrl);
  const effectiveCustom: SourceCustomHeaders = {
    userAgent: custom?.userAgent || cachedCf?.userAgent,
    cookie: custom?.cookie || cachedCf?.cookie,
    referer: custom?.referer,
  };
  const isXhr = Boolean(
    extraHeaders?.['X-Requested-With'] || extraHeaders?.Accept?.includes('application/json'),
  );
  const isHtmlCandidate = isLikelyHtmlDocumentUrl(safeUrl, undefined, method, isXhr);
  const knownSpa = isHtmlCandidate ? clientSpaDomainCache.get(safeUrl) : undefined;
  const effectiveSpaOptions: DirectSpaOptions | undefined =
    spaOptions ??
    (knownSpa === true
      ? {
          waitForSelector: DEFAULT_SPA_WAIT_SELECTOR,
          waitForTimeoutMs: 5000,
          preferWebView: true,
        }
      : undefined);

  const preferWebViewFirst =
    !effectiveSpaOptions?.skipSilentWebView &&
    isHtmlCandidate &&
    isNativeCfSolverAvailable() &&
    (Boolean(effectiveSpaOptions?.preferWebView) ||
      knownSpa === true ||
      shouldPreferLocalWebView(safeUrl));

  if (preferWebViewFirst) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const localRes = await scrapeLocally({
      url: safeUrl,
      timeoutMs: Math.max(4000, Math.min(45000, timeoutMs)),
      userAgent: effectiveCustom.userAgent,
      waitForSelector: effectiveSpaOptions?.waitForSelector || DEFAULT_SPA_WAIT_SELECTOR,
      waitForTimeoutMs: effectiveSpaOptions?.waitForTimeoutMs ?? 4500,
    });
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (localRes?.html) {
      return {
        status: 200,
        ok: true,
        url: localRes.url || safeUrl,
        text: localRes.html,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      };
    }
  }

  const res = await enqueueDomainRequest(
    safeUrl,
    () =>
      runWithBackoffRetry(
        async (attempt) => {
          const useAlt = attempt > 0;
          const headers = {
            ...buildRequestHeaders(baseUrl, effectiveCustom, extraHeaders?.Accept, useAlt, isXhr),
            ...extraHeaders,
          };
          const out = await requestText(safeUrl, { method, headers, body, timeoutMs, signal });
          if (
            !effectiveSpaOptions?.skipSilentWebView &&
            (out.status === 403 || out.status === 503) &&
            attempt === 0
          ) {
            await sleepMs(300, signal);
            const altHeaders = {
              ...buildRequestHeaders(baseUrl, effectiveCustom, extraHeaders?.Accept, true, isXhr),
              ...extraHeaders,
            };
            return requestText(safeUrl, { method, headers: altHeaders, body, timeoutMs, signal });
          }
          return out;
        },
        {
          signal,
          shouldAbortError: (err) => Boolean(signal?.aborted) || isAbortError(err) || isDnsError(err),
        },
      ),
    undefined,
    signal,
  );

  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  const resContentType = res.headers['content-type'] || res.headers['Content-Type'] || '';
  const htmlCandidateAfterRes =
    isHtmlCandidate && isLikelyHtmlDocumentUrl(safeUrl, resContentType, method, isXhr);
  const hasSpaApi = htmlCandidateAfterRes ? Boolean(extractSpaSiteConfig(res.text)?.apiUrl) : false;
  const needsSpaRender =
    res.ok && htmlCandidateAfterRes && !hasSpaApi && isSpaEmptyShell(res.text);

  if (res.ok && htmlCandidateAfterRes) {
    clientSpaDomainCache.set(safeUrl, needsSpaRender);
  }

  const isChallenge = looksLikeChallenge(res.status, res.text);
  const canTrySilentCf = !isChallenge || shouldAttemptSilentCfSolve(safeUrl);
  if (
    !effectiveSpaOptions?.skipSilentWebView &&
    res.status !== 429 &&
    isNativeCfSolverAvailable() &&
    method === 'GET' &&
    !isXhr &&
    ((isChallenge && canTrySilentCf) || needsSpaRender)
  ) {
    const activeSpaOpts: DirectSpaOptions | undefined = needsSpaRender
      ? {
          waitForSelector: effectiveSpaOptions?.waitForSelector || DEFAULT_SPA_WAIT_SELECTOR,
          waitForTimeoutMs: effectiveSpaOptions?.waitForTimeoutMs ?? 5000,
        }
      : effectiveSpaOptions;
    let solved = await solveCloudflareOnDevice(safeUrl, {
      interactive: false,
      timeoutMs: activeSpaOpts?.waitForSelector
        ? Math.min(30000, Math.max(4000, timeoutMs))
        : Math.min(20000, Math.max(4000, timeoutMs)),
      userAgent: effectiveCustom.userAgent,
      waitForSelector: activeSpaOpts?.waitForSelector,
      waitForTimeoutMs: activeSpaOpts?.waitForTimeoutMs,
      signal,
    });
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }

    if (
      solved.solved &&
      solved.html &&
      !looksLikeChallenge(200, solved.html) &&
      htmlCandidateAfterRes &&
      !activeSpaOpts?.waitForTimeoutMs &&
      !extractSpaSiteConfig(solved.html)?.apiUrl &&
      isSpaEmptyShell(solved.html)
    ) {
      clientSpaDomainCache.set(safeUrl, true);
      const spaSolved = await solveCloudflareOnDevice(safeUrl, {
        interactive: false,
        timeoutMs: Math.min(25000, Math.max(4000, timeoutMs)),
        userAgent: solved.userAgent || effectiveCustom.userAgent,
        waitForSelector: DEFAULT_SPA_WAIT_SELECTOR,
        waitForTimeoutMs: 5000,
        signal,
      });
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (spaSolved.solved && spaSolved.html && !looksLikeChallenge(200, spaSolved.html)) {
        solved = spaSolved;
      }
    }

    if (solved.solved && solved.html && !looksLikeChallenge(200, solved.html)) {
      if (htmlCandidateAfterRes) {
        const stillEmpty =
          !extractSpaSiteConfig(solved.html)?.apiUrl && isSpaEmptyShell(solved.html);
        if (!stillEmpty) clientSpaDomainCache.set(safeUrl, Boolean(needsSpaRender));
      }
      return {
        status: 200,
        ok: true,
        url: solved.url || safeUrl,
        text: solved.html,
        headers: { 'content-type': 'text/html; charset=utf-8' },
      };
    }
    if (solved.solved && solved.cookie && !needsSpaRender) {
      const solvedHeaders = {
        ...buildRequestHeaders(
          baseUrl,
          {
            referer: effectiveCustom.referer,
            userAgent: solved.userAgent || effectiveCustom.userAgent,
            cookie: solved.cookie,
          },
          extraHeaders?.Accept,
          false,
          isXhr,
        ),
        ...extraHeaders,
      };
      return enqueueDomainRequest(
        safeUrl,
        () => requestText(safeUrl, { method, headers: solvedHeaders, body, timeoutMs, signal }),
        undefined,
        signal,
      );
    }
  }

  return res;
}

function classifyNetworkOrParseError(
  err: unknown,
  sourceName: string,
  baseUrl?: string,
  sourceId?: string,
  mangaId?: string,
): { status: GlobalSourceSearchStatus; error: string } {
  const anyErr = err as {
    code?: string;
    message?: string;
    name?: string;
    status?: number;
    cause?: { code?: string; message?: string };
  };
  const code = String(anyErr?.cause?.code || anyErr?.code || '').toUpperCase();
  const rawMsg = String(anyErr?.cause?.message || anyErr?.message || err || 'error desconocido');
  const lowerMsg = rawMsg.toLowerCase();
  let host = baseUrl || sourceName;
  try {
    if (baseUrl) host = new URL(baseUrl).hostname;
  } catch {
    // Keep raw
  }

  if (
    code === 'ENOTFOUND' ||
    code === 'EAI_AGAIN' ||
    code === 'ECONNREFUSED' ||
    code === 'ERR_INVALID_URL' ||
    lowerMsg.includes('enotfound') ||
    lowerMsg.includes('getaddrinfo') ||
    lowerMsg.includes('unable to resolve host') ||
    lowerMsg.includes('unknownhostexception')
  ) {
    const msg = `Host no resuelto / error de DNS (${host}). El dominio puede haber cambiado o estar caído.`;
    logSourceError({
      sourceId: sourceId || sourceName,
      host: baseUrl || sourceName,
      kind: 'dns',
      error: msg,
      mangaId,
    });
    return {
      status: 'dns',
      error: msg,
    };
  }

  if (
    err instanceof SyntaxError ||
    lowerMsg.includes('suggestiondto') ||
    lowerMsg.includes('unexpected token') ||
    lowerMsg.includes('json')
  ) {
    return {
      status: 'parse',
      error: `Error de estructura o parseo en ${sourceName}: ${rawMsg.slice(0, 100)}`,
    };
  }

  if (isTimeoutErrorLike(err)) {
    const msg = `Tiempo de espera agotado al conectar con ${sourceName}. Puedes reintentar.`;
    logSourceError({
      sourceId: sourceId || sourceName,
      host: baseUrl || sourceName,
      kind: 'timeout',
      error: msg,
      mangaId,
    });
    return {
      status: 'error',
      error: msg,
    };
  }

  const msg = `Error al conectar con ${sourceName}: ${rawMsg}`;
  logSourceError({
    sourceId: sourceId || sourceName,
    host: baseUrl || sourceName,
    kind: 'network',
    error: msg,
    mangaId,
  });
  return {
    status: 'error',
    error: msg,
  };
}

function buildBlockedHttpOutcome(
  httpStatus: number,
  ctx: { sourceId?: string; name: string; baseUrl: string },
  mangaId?: string,
): { status: GlobalSourceSearchStatus; results: SourceMangaResult[]; requiresHeaders: boolean; error: string } {
  if (httpStatus === 429) {
    const msg = `Demasiadas peticiones en ${ctx.name} (HTTP 429). Reintenta en unos segundos.`;
    logSourceError({
      sourceId: ctx.sourceId || ctx.name,
      host: ctx.baseUrl,
      kind: 'rate_limit',
      error: msg,
      mangaId,
    });
    return {
      status: 'error',
      results: [],
      requiresHeaders: false,
      error: msg,
    };
  }
  const msg = `Fallo al evitar Cloudflare en ${ctx.name} (HTTP ${httpStatus}).`;
  logSourceError({
    sourceId: ctx.sourceId || ctx.name,
    host: ctx.baseUrl,
    kind: 'cloudflare',
    error: msg,
    mangaId,
  });
  return {
    status: 'cloudflare',
    results: [],
    requiresHeaders: true,
    error: msg,
  };
}

function base64ToUtf8(b64: string): string {
  const normalized = b64.replace(/-/g, '+').replace(/_/g, '/');
  const bin = atob(normalized);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return new TextDecoder().decode(bytes);
}

function base64ToBytes(b64: string): Uint8Array {
  const normalized = b64.replace(/\s+/g, '');
  const bin = atob(normalized);
  const bytes = new Uint8Array(bin.length);
  for (let i = 0; i < bin.length; i += 1) {
    bytes[i] = bin.charCodeAt(i);
  }
  return bytes;
}

function hexToBytes(hex: string): Uint8Array {
  const clean = hex.replace(/[^0-9a-f]/gi, '');
  const out = new Uint8Array(Math.floor(clean.length / 2));
  for (let i = 0; i < out.length; i += 1) {
    out[i] = Number.parseInt(clean.slice(i * 2, i * 2 + 2), 16);
  }
  return out;
}

function decodeObfuscatedImageUrl(raw: string, baseUrl: string): string {
  const trimmed = decodeHtmlEntities(raw.trim());
  if (!trimmed) return '';
  const schemeMatch = trimmed.match(/^https?:\/\/(aHR0[A-Za-z0-9+/=_-]+)$/i);
  if (schemeMatch?.[1]) {
    try {
      const b64 = base64ToUtf8(schemeMatch[1]);
      const uriDecoded = decodeURIComponent(b64);
      if (uriDecoded.startsWith('http://') || uriDecoded.startsWith('https://')) {
        return uriDecoded;
      }
    } catch {
      // Fall through to standard URL normalization
    }
  }
  return toAbsoluteUrl(trimmed, baseUrl);
}

// ---------------- Safe Pure-TS Mangas.in (m440.in) Decryption ----------------

function evalSafeMathExpr(expr: string): number | null {
  const tokens = expr.match(/0x[0-9a-f]+|\d+|[+\-*/()]/gi);
  if (!tokens || tokens.length === 0) return null;
  let pos = 0;

  function parseExpr(): number | null {
    let left = parseTerm();
    if (left === null) return null;
    while (pos < tokens!.length && (tokens![pos] === '+' || tokens![pos] === '-')) {
      const op = tokens![pos++];
      const right = parseTerm();
      if (right === null) return null;
      left = op === '+' ? left + right : left - right;
    }
    return left;
  }

  function parseTerm(): number | null {
    let left = parseFactor();
    if (left === null) return null;
    while (pos < tokens!.length && (tokens![pos] === '*' || tokens![pos] === '/')) {
      const op = tokens![pos++];
      const right = parseFactor();
      if (right === null) return null;
      left = op === '*' ? left * right : Math.trunc(left / right);
    }
    return left;
  }

  function parseFactor(): number | null {
    if (pos >= tokens!.length) return null;
    const tok = tokens![pos];
    if (tok === '+' || tok === '-') {
      pos += 1;
      const v = parseFactor();
      return v === null ? null : tok === '-' ? -v : v;
    }
    if (tok === '(') {
      pos += 1;
      const v = parseExpr();
      if (tokens![pos] === ')') pos += 1;
      return v;
    }
    pos += 1;
    if (/^0x/i.test(tok)) {
      const n = Number.parseInt(tok, 16);
      return Number.isFinite(n) ? n : null;
    }
    const n = Number.parseInt(tok, 10);
    return Number.isFinite(n) ? n : null;
  }

  const res = parseExpr();
  return res !== null && Number.isFinite(res) ? res : null;
}

function parseJsStringArrayLiteral(arrayBody: string): string[] {
  const out: string[] = [];
  let i = 0;
  const len = arrayBody.length;
  while (i < len) {
    const ch = arrayBody[i];
    if (ch !== "'" && ch !== '"') {
      i += 1;
      continue;
    }
    const quote = ch;
    i += 1;
    let val = '';
    while (i < len && arrayBody[i] !== quote) {
      if (arrayBody[i] === '\\' && i + 1 < len) {
        const next = arrayBody[i + 1];
        if (next === 'x' && i + 3 < len) {
          const hex = arrayBody.slice(i + 2, i + 4);
          const code = Number.parseInt(hex, 16);
          val += Number.isFinite(code) ? String.fromCharCode(code) : '';
          i += 4;
          continue;
        }
        if (next === 'u' && i + 5 < len) {
          const hex = arrayBody.slice(i + 2, i + 6);
          const code = Number.parseInt(hex, 16);
          val += Number.isFinite(code) ? String.fromCharCode(code) : '';
          i += 6;
          continue;
        }
        if (next === 'n') val += '\n';
        else if (next === 'r') val += '\r';
        else if (next === 't') val += '\t';
        else val += next;
        i += 2;
      } else {
        val += arrayBody[i++];
      }
    }
    i += 1;
    out.push(val);
  }
  return out;
}

function unescapeJsSingleLiteral(raw: string): string {
  const inner = raw.slice(1, -1);
  return inner.replace(/\\x([0-9a-fA-F]{2})|\\u([0-9a-fA-F]{4})|\\(.)/g, (_, hx, hu, esc) => {
    if (hx) return String.fromCharCode(Number.parseInt(hx, 16));
    if (hu) return String.fromCharCode(Number.parseInt(hu, 16));
    if (esc === 'n') return '\n';
    if (esc === 'r') return '\r';
    if (esc === 't') return '\t';
    return esc;
  });
}

function extractMangasInKeyStatic(jsCode: string): string | null {
  const arrFnMatch = jsCode.match(/function\s+(_0x[a-f0-9]+)\s*\(\)\s*\{\s*var\s+_0x[a-f0-9]+\s*=\s*\[([\s\S]*?)\];/);
  if (!arrFnMatch) return null;
  const strings = parseJsStringArrayLiteral(arrFnMatch[2]);
  if (strings.length < 10) return null;

  const baseFnMatch = jsCode.match(
    /function\s+(_0x[a-f0-9]+)\s*\([^)]+\)\s*\{[\s\S]{0,180}?\1\s*=\s*function\s*\(\s*(_0x[a-f0-9]+)\s*,[^)]+\)\s*\{\s*\2\s*=\s*\2\s*-\s*\(([^;]+)\);/,
  );
  if (!baseFnMatch) return null;
  const baseFnName = baseFnMatch[1];
  const baseOffset = evalSafeMathExpr(baseFnMatch[3]);
  if (baseOffset === null) return null;

  const wrappers = new Map<string, { paramIdx: number; offset: number }>();
  const wrapperRegex = new RegExp(
    `function\\s+(_0x[a-f0-9]+)\\s*\\(([^)]+)\\)\\s*\\{\\s*return\\s+${baseFnName}\\s*\\(\\s*(_0x[a-f0-9]+)\\s*-\\s*([^,]+),`,
    'g',
  );
  let wm: RegExpExecArray | null;
  while ((wm = wrapperRegex.exec(jsCode)) !== null) {
    const fnName = wm[1];
    const params = wm[2].split(',').map((p) => p.trim());
    const usedParam = wm[3].trim();
    const paramIdx = params.indexOf(usedParam);
    const offset = evalSafeMathExpr(wm[4]);
    if (paramIdx >= 0 && offset !== null) {
      wrappers.set(fnName, { paramIdx, offset });
    }
  }
  if (wrappers.size === 0) return null;

  const resolveRawCallIdx = (fnName: string, argsRaw: string): number | null => {
    const w = wrappers.get(fnName);
    if (!w) return null;
    const args = argsRaw.split(',').map((a) => evalSafeMathExpr(a.trim()));
    const val = args[w.paramIdx];
    if (val == null) return null;
    return val - w.offset - baseOffset;
  };

  // Find CryptoJS[W1(...)][W2(...)+'pt'](UsaPoncho, keyVar, ...) signature to lock exact rotation
  const decCallMatch = jsCode.match(
    /CryptoJS\[(_0x[a-f0-9]+)\(([^)]+)\)\]\[(_0x[a-f0-9]+)\(([^)]+)\)\s*\+\s*['"]pt['"]\]\s*\(\s*UsaPoncho\s*,\s*([a-zA-Z0-9_$]+)\s*,/,
  );
  if (!decCallMatch) return null;

  const aesRawIdx = resolveRawCallIdx(decCallMatch[1], decCallMatch[2]);
  const decryRawIdx = resolveRawCallIdx(decCallMatch[3], decCallMatch[4]);
  const keyVarName = decCallMatch[5];
  if (aesRawIdx === null || decryRawIdx === null) return null;

  const mod = (n: number, m: number) => ((n % m) + m) % m;
  let foundRotation = -1;
  for (let rot = 0; rot < strings.length; rot += 1) {
    if (
      strings[mod(aesRawIdx + rot, strings.length)] === 'AES' &&
      strings[mod(decryRawIdx + rot, strings.length)] === 'decry'
    ) {
      foundRotation = rot;
      break;
    }
  }
  if (foundRotation < 0) return null;

  const keyAssignRegex = new RegExp(`(?:let|var|const)\\s+${keyVarName}\\s*=\\s*([^;]+);`);
  const keyAssignMatch = jsCode.match(keyAssignRegex);
  if (!keyAssignMatch) return null;

  const parts = keyAssignMatch[1].split('+');
  let passphrase = '';
  for (const rawPart of parts) {
    const part = rawPart.trim();
    if (!part) continue;
    if ((part.startsWith("'") && part.endsWith("'")) || (part.startsWith('"') && part.endsWith('"'))) {
      passphrase += unescapeJsSingleLiteral(part);
      continue;
    }
    const callM = part.match(/^(_0x[a-f0-9]+)\(([^)]+)\)$/);
    if (!callM) return null;
    const rawIdx = resolveRawCallIdx(callM[1], callM[2]);
    if (rawIdx === null) return null;
    const resolved = strings[mod(rawIdx + foundRotation, strings.length)];
    if (typeof resolved !== 'string') return null;
    passphrase += resolved;
  }
  return passphrase || null;
}

function md5Bytes(input: Uint8Array): Uint8Array {
  const s = [
    7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22, 7, 12, 17, 22,
    5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20, 5, 9, 14, 20,
    4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23, 4, 11, 16, 23,
    6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21, 6, 10, 15, 21,
  ];
  const K = new Uint32Array(64);
  for (let i = 0; i < 64; i += 1) {
    K[i] = Math.floor(Math.abs(Math.sin(i + 1)) * 0x100000000) >>> 0;
  }
  const origLen = input.length;
  const paddedLen = ((origLen + 8) >> 6) * 64 + 64;
  const msg = new Uint8Array(paddedLen);
  msg.set(input);
  msg[origLen] = 0x80;
  const bitLen = BigInt(origLen) * 8n;
  const view = new DataView(msg.buffer);
  view.setUint32(paddedLen - 8, Number(bitLen & 0xffffffffn), true);
  view.setUint32(paddedLen - 4, Number((bitLen >> 32n) & 0xffffffffn), true);

  let a0 = 0x67452301;
  let b0 = 0xefcdab89;
  let c0 = 0x98badcfe;
  let d0 = 0x10325476;

  for (let offset = 0; offset < paddedLen; offset += 64) {
    const M = new Uint32Array(16);
    for (let j = 0; j < 16; j += 1) {
      M[j] = view.getUint32(offset + j * 4, true);
    }
    let A = a0;
    let B = b0;
    let C = c0;
    let D = d0;
    for (let i = 0; i < 64; i += 1) {
      let F = 0;
      let g = 0;
      if (i < 16) {
        F = (B & C) | (~B & D);
        g = i;
      } else if (i < 32) {
        F = (D & B) | (~D & C);
        g = (5 * i + 1) % 16;
      } else if (i < 48) {
        F = B ^ C ^ D;
        g = (3 * i + 5) % 16;
      } else {
        F = C ^ (B | ~D);
        g = (7 * i) % 16;
      }
      const temp = (F + A + K[i] + M[g]) >>> 0;
      A = D;
      D = C;
      C = B;
      const shift = s[i];
      B = (B + (((temp << shift) | (temp >>> (32 - shift))) >>> 0)) >>> 0;
    }
    a0 = (a0 + A) >>> 0;
    b0 = (b0 + B) >>> 0;
    c0 = (c0 + C) >>> 0;
    d0 = (d0 + D) >>> 0;
  }

  const out = new Uint8Array(16);
  const outView = new DataView(out.buffer);
  outView.setUint32(0, a0, true);
  outView.setUint32(4, b0, true);
  outView.setUint32(8, c0, true);
  outView.setUint32(12, d0, true);
  return out;
}

function evpBytesToKey(password: Uint8Array, salt: Uint8Array): { key: Uint8Array; iv: Uint8Array } {
  const blocks: Uint8Array[] = [];
  let last: Uint8Array = new Uint8Array(0);
  let totalLen = 0;
  while (totalLen < 48) {
    const combined = new Uint8Array(last.length + password.length + salt.length);
    combined.set(last, 0);
    combined.set(password, last.length);
    combined.set(salt, last.length + password.length);
    last = md5Bytes(combined);
    blocks.push(last);
    totalLen += last.length;
  }
  const derived = new Uint8Array(totalLen);
  let pos = 0;
  for (const b of blocks) {
    derived.set(b, pos);
    pos += b.length;
  }
  return { key: derived.slice(0, 32), iv: derived.slice(32, 48) };
}

let mangasinKeyCache: { key: string; fetchedAt: number } | null = null;
const MANGASIN_KEY_TTL_MS = 30 * 60 * 1000;

async function fetchMangasInKeyDirect(
  baseUrl: string,
  custom?: SourceCustomHeaders,
  forceRefresh = false,
): Promise<string | null> {
  let safeHost = '';
  try {
    const parsed = new URL(baseUrl);
    if (parsed.protocol !== 'https:') return null;
    safeHost = parsed.hostname.toLowerCase();
  } catch {
    return null;
  }
  const isOfficial =
    safeHost === 'm440.in' ||
    safeHost.endsWith('.m440.in') ||
    safeHost === 'mangas.in' ||
    safeHost.endsWith('.mangas.in');
  if (!isOfficial) return null;

  if (!forceRefresh && mangasinKeyCache && Date.now() - mangasinKeyCache.fetchedAt < MANGASIN_KEY_TTL_MS) {
    return mangasinKeyCache.key;
  }
  try {
    const res = await fetchWithRealisticRetryDirect(
      `${baseUrl.replace(/\/+$/, '')}/js/ads2.js`,
      baseUrl,
      custom,
      30000,
    );
    if (!res.ok) return mangasinKeyCache?.key ?? null;
    const extracted = extractMangasInKeyStatic(res.text);
    if (extracted) {
      mangasinKeyCache = { key: extracted, fetchedAt: Date.now() };
      return extracted;
    }
    return mangasinKeyCache?.key ?? null;
  } catch {
    return mangasinKeyCache?.key ?? null;
  }
}

async function decryptMangasInPayloadDirect(
  rawUsaPonchoJson: string,
  passphrase: string,
): Promise<
  Array<{
    id?: string | number;
    slug?: string;
    name?: string;
    number?: string | number;
    created_at?: string;
  }>
> {
  let outer: unknown = JSON.parse(rawUsaPonchoJson);
  if (typeof outer === 'string') {
    outer = JSON.parse(outer);
  }
  const payload = outer as { ct?: string; iv?: string; s?: string };
  if (!payload?.ct || !payload?.s) {
    throw new Error('UsaPoncho inválido');
  }
  const salt = hexToBytes(payload.s);
  const { key, iv } = evpBytesToKey(new TextEncoder().encode(passphrase), salt);
  const keyBuf = new ArrayBuffer(key.byteLength);
  new Uint8Array(keyBuf).set(key);
  const ivBuf = new ArrayBuffer(iv.byteLength);
  new Uint8Array(ivBuf).set(iv);
  const ctBytes = base64ToBytes(payload.ct);
  const ctBuf = new ArrayBuffer(ctBytes.byteLength);
  new Uint8Array(ctBuf).set(ctBytes);

  const cryptoKey = await crypto.subtle.importKey('raw', keyBuf, { name: 'AES-CBC' }, false, ['decrypt']);
  const plainBuf = await crypto.subtle.decrypt({ name: 'AES-CBC', iv: ivBuf }, cryptoKey, ctBuf);
  const plainStr = new TextDecoder().decode(plainBuf);
  let parsed: unknown = JSON.parse(plainStr);
  if (typeof parsed === 'string') {
    parsed = JSON.parse(parsed);
  }
  return Array.isArray(parsed)
    ? (parsed as Array<{
        id?: string | number;
        slug?: string;
        name?: string;
        number?: string | number;
        created_at?: string;
      }>)
    : [];
}

// ---------------- Shared Match & Context Helpers ----------------

// matchDedicatedSource is imported from ./cmsExtractors

// normalizeTitleForMatch and scoreTitleMatch are imported from ./cmsExtractors

function resolveAdapterContext(
  sourceId: string,
  baseUrl?: string,
  customHeaders?: SourceCustomHeaders,
  sourceNameOverride?: string,
  langOverride?: string,
) {
  const dedicated =
    matchDedicatedSource(sourceId) ||
    (baseUrl ? matchDedicatedSource(baseUrl) : undefined) ||
    (sourceNameOverride?.toLowerCase().includes('mangadex')
      ? BUILTIN_SOURCES.find((s) => s.id === 'mangadex')
      : undefined);
  const adapterId = dedicated?.id ?? sourceId;
  let resolvedBase = (dedicated?.baseUrl || 'https://eternalmangas.org').replace(/\/+$/, '');
  if (baseUrl) {
    try {
      const parsedBase = new URL(baseUrl.trim());
      if (
        (parsedBase.protocol === 'http:' || parsedBase.protocol === 'https:') &&
        !parsedBase.username &&
        !parsedBase.password
      ) {
        const host = parsedBase.hostname.toLowerCase();
        const isAllowedForDedicated =
          !dedicated ||
          (parsedBase.protocol === 'https:' &&
            dedicated.hosts.some((h) => !/^\d+$/.test(h) && (host === h || host.endsWith(`.${h}`))));
        if (isAllowedForDedicated) {
          resolvedBase = `${parsedBase.origin}${parsedBase.pathname}`.replace(/\/+$/, '');
        }
      }
    } catch {
      // Keep default or dedicated baseUrl when invalid
    }
  }
  if (adapterId === 'zonatmo') {
    try {
      const resolvedHost = new URL(resolvedBase).hostname.toLowerCase();
      if (DEAD_ZONATMO_HOSTS.has(resolvedHost)) {
        resolvedBase = ZONATMO_DOMAINS[0];
      }
    } catch {
      resolvedBase = ZONATMO_DOMAINS[0];
    }
  }
  const resolvedName =
    sourceNameOverride ||
    dedicated?.name ||
    (() => {
      try {
        return new URL(resolvedBase).hostname.replace(/^www\./, '');
      } catch {
        return sourceId;
      }
    })();
  const resolvedLang = langOverride || dedicated?.lang || 'all';
  return {
    sourceId,
    adapterId,
    name: resolvedName,
    lang: resolvedLang,
    baseUrl: resolvedBase,
    dedicated,
    headers: customHeaders ?? {},
  };
}

function parseJsonSearchArray(
  text: string,
  ctx: ReturnType<typeof resolveAdapterContext>,
  relevanceQueries?: string[],
): { results: SourceMangaResult[]; validJson: boolean; parseError?: string } {
  const trimmed = text.trim();
  if (!trimmed.startsWith('[') && !trimmed.startsWith('{')) {
    return { results: [], validJson: false };
  }
  const cleanRelQueries = (relevanceQueries ?? []).map((rq) => rq.trim()).filter(Boolean);
  const getBestScore = (title: string) => {
    if (cleanRelQueries.length === 0) return 100;
    let best = 0;
    for (const rq of cleanRelQueries) {
      const s = scoreTitleMatch(rq, title);
      if (s > best) best = s;
    }
    return best;
  };
  try {
    const parsed = JSON.parse(trimmed) as unknown;
    const rawList: Array<{
      value?: unknown;
      label?: unknown;
      data?: unknown;
      title?: unknown;
      name?: unknown;
      slug?: unknown;
      url?: unknown;
      id?: unknown;
      cover?: unknown;
      image?: unknown;
    }> = Array.isArray(parsed)
      ? parsed
      : parsed && typeof parsed === 'object'
        ? Array.isArray((parsed as { suggestions?: unknown }).suggestions)
          ? (parsed as { suggestions: Array<Record<string, unknown>> }).suggestions
          : Array.isArray((parsed as { results?: unknown }).results)
            ? (parsed as { results: Array<Record<string, unknown>> }).results
            : Array.isArray((parsed as { data?: unknown }).data)
              ? (parsed as { data: Array<Record<string, unknown>> }).data
              : []
        : [];

    const scoredOut: Array<{ item: SourceMangaResult; score: number }> = [];
    const seen = new Set<string>();
    for (const item of rawList) {
      if (!item || typeof item !== 'object') continue;
      const labelHtml = typeof item.label === 'string' ? item.label : '';
      const hrefFromLabel = labelHtml.match(/href=['"]([^'"]+)['"]/i)?.[1];
      const imgFromLabel = labelHtml ? extractImageAttr(labelHtml) : undefined;
      const slugOrData = String(item.data ?? item.slug ?? item.id ?? '').trim();
      const rawUrl =
        (typeof item.url === 'string' ? item.url : '') ||
        hrefFromLabel ||
        (slugOrData ? `${ctx.baseUrl}/manga/${slugOrData}` : '');
      const absUrl = rawUrl ? toAbsoluteUrl(rawUrl, ctx.baseUrl) : '';
      if (!absUrl || seen.has(absUrl)) continue;
      seen.add(absUrl);

      const rawTitle =
        (typeof item.value === 'string' ? item.value : '') ||
        (typeof item.title === 'string' ? item.title : '') ||
        (typeof item.name === 'string' ? item.name : '') ||
        (labelHtml ? stripTags(labelHtml) : '') ||
        slugOrData.replace(/-/g, ' ');
      const title = decodeHtmlEntities(String(rawTitle || '').trim());
      if (!title) continue;

      const relScore = getBestScore(title);
      if (cleanRelQueries.length > 0 && relScore < 35) continue;

      const rawCover =
        imgFromLabel ||
        (typeof item.cover === 'string' ? item.cover : undefined) ||
        (typeof item.image === 'string' ? item.image : undefined) ||
        (slugOrData && (ctx.adapterId === 'anzmanga' || ctx.adapterId === 'mangasin')
          ? `${ctx.baseUrl}/uploads/manga/${slugOrData}/cover/cover_250x350.jpg`
          : undefined);

      scoredOut.push({
        score: relScore,
        item: {
          id: slugOrData || absUrl.split('/').filter(Boolean).pop() || absUrl,
          title,
          url: absUrl,
          coverUrl: rawCover ? toAbsoluteUrl(rawCover, ctx.baseUrl) : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        },
      });
    }
    if (cleanRelQueries.length > 0) {
      scoredOut.sort((a, b) => b.score - a.score);
    }
    return { results: scoredOut.map((entry) => entry.item), validJson: true };
  } catch (err) {
    return {
      results: [],
      validJson: false,
      parseError: err instanceof Error ? err.message : 'JSON inválido',
    };
  }
}

interface SingleSearchOutcome {
  status: GlobalSourceSearchStatus;
  results: SourceMangaResult[];
  requiresHeaders?: boolean;
  error?: string;
}

async function runSingleTitleSearch(
  ctx: ReturnType<typeof resolveAdapterContext>,
  q: string,
  maxVariants = 3,
  signal?: AbortSignal,
  mangaId?: string,
  allSearchTitles?: string[],
  requestTimeoutMs = 15000,
  skipSilentWebView = false,
): Promise<SingleSearchOutcome> {
  const variants = buildQueryVariants(q).slice(0, maxVariants);
  const reqTimeoutMs = Math.max(2500, Math.min(30000, requestTimeoutMs));
  const noWebViewSpaOpts: DirectSpaOptions | undefined = skipSilentWebView
    ? { skipSilentWebView: true }
    : undefined;

  try {
    if (ctx.adapterId === 'mangadex') {
      for (const variant of variants) {
        const apiUrl =
          `https://api.mangadex.org/manga?title=${encodeURIComponent(variant)}` +
          `&limit=18&includes[]=cover_art&order[relevance]=desc` +
          `&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`;
        const res = await fetchMangaDexApiDirect(apiUrl, ctx.headers, reqTimeoutMs, signal);
        const body = res.text;
        if (looksLikeChallenge(res.status, body)) {
          return buildBlockedHttpOutcome(res.status, ctx, mangaId);
        }
        if (!res.ok) continue;

        let parsedJson: {
          data?: Array<{
            id: string;
            attributes?: {
              title?: Record<string, string>;
              altTitles?: Array<Record<string, string>>;
            };
            relationships?: Array<{
              type?: string;
              attributes?: { fileName?: string };
            }>;
          }>;
        };
        try {
          parsedJson = JSON.parse(body) as typeof parsedJson;
        } catch (err) {
          return { ...classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl), results: [] };
        }

        const results: SourceMangaResult[] = [];
        for (const item of parsedJson.data ?? []) {
          if (!item?.id) continue;
          const titleMap = item.attributes?.title ?? {};
          const altMaps = item.attributes?.altTitles ?? [];
          const pickFromRecord = (rec: Record<string, string>) =>
            rec.es ||
            rec['es-la'] ||
            rec.en ||
            rec['ja-ro'] ||
            rec.ja ||
            Object.values(rec)[0] ||
            '';
          let title = pickFromRecord(titleMap);
          if (!title) {
            for (const alt of altMaps) {
              title = pickFromRecord(alt);
              if (title) break;
            }
          }
          title = (title || 'MangaDex Series').trim();

          const coverRel = (item.relationships ?? []).find(
            (r) => r.type === 'cover_art' && r.attributes?.fileName,
          );
          const rawCover = coverRel?.attributes?.fileName
            ? `https://uploads.mangadex.org/covers/${item.id}/${coverRel.attributes.fileName}.512.jpg`
            : null;

          results.push({
            id: item.id,
            title,
            url: `https://mangadex.org/title/${item.id}`,
            coverUrl: rawCover,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }

        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 18) };
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'eternalmangas') {
      for (const variant of variants) {
        const res = await fetchWithRealisticRetryDirect(
          `${ctx.baseUrl}/series?search=${encodeURIComponent(variant)}`,
          ctx.baseUrl,
          ctx.headers,
          reqTimeoutMs,
          undefined,
          'GET',
          undefined,
          signal,
          noWebViewSpaOpts,
        );
        const html = res.text;
        if (looksLikeChallenge(res.status, html)) {
          return buildBlockedHttpOutcome(res.status, ctx, mangaId);
        }
        const results: SourceMangaResult[] = [];
        const seen = new Set<string>();
        const cardRegex =
          /<a[^>]+href="(https:\/\/eternalmangas\.org\/series\/[^"/?#]+)"[^>]*class="[^"]*em-series-catalog-card[^"]*"[^>]*>([\s\S]*?)<\/a>/gi;
        let match: RegExpExecArray | null;
        while ((match = cardRegex.exec(html)) !== null) {
          const url = match[1];
          if (seen.has(url)) continue;
          seen.add(url);
          const block = match[2];
          const imgMatch = block.match(/<img[^>]+alt="([^"]*)"/i);
          const rawCover = extractImageAttr(block);
          const cleanCover = rawCover && !rawCover.includes('img_404') ? toAbsoluteUrl(rawCover, ctx.baseUrl) : null;
          const title = decodeHtmlEntities(imgMatch?.[1] || url.split('/').pop()?.replace(/-/g, ' ') || '');
          results.push({
            id: url.split('/').pop() || url,
            title,
            url,
            coverUrl: cleanCover,
            sourceId: ctx.sourceId,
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
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              lang: ctx.lang,
              baseUrl: ctx.baseUrl,
            });
          }
        }
        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 24) };
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'mangasin') {
      let jsonSearchOk = false;
      let lastParseError: string | undefined;
      for (const variant of variants) {
        if (variant.length < 3) continue;
        const searchRes = await fetchWithRealisticRetryDirect(
          `${ctx.baseUrl}/search?q=${encodeURIComponent(variant)}`,
          ctx.baseUrl,
          ctx.headers,
          reqTimeoutMs,
          {
            Accept: 'application/json, text/javascript, */*; q=0.01',
            'X-Requested-With': 'XMLHttpRequest',
          },
          'GET',
          undefined,
          signal,
        );
        const text = searchRes.text;
        if (looksLikeChallenge(searchRes.status, text)) {
          return buildBlockedHttpOutcome(searchRes.status, ctx, mangaId);
        }
        const parsed = parseJsonSearchArray(text, ctx, [variant, q]);
        if (searchRes.ok && parsed.validJson) {
          jsonSearchOk = true;
        }
        if (parsed.parseError) {
          lastParseError = parsed.parseError;
        }
        if (parsed.results.length > 0) {
          return { status: 'ok', results: parsed.results.slice(0, 24) };
        }
      }

      if (jsonSearchOk) {
        return { status: 'empty', results: [] };
      }

      const flRes = await fetchWithRealisticRetryDirect(
        `${ctx.baseUrl}/filterList?page=1&sortBy=name&asc=true&alpha=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        reqTimeoutMs,
        undefined,
        'GET',
        undefined,
        signal,
      );
      const flHtml = flRes.text;
      if (looksLikeChallenge(flRes.status, flHtml)) {
        if (lastParseError && flRes.status !== 429) {
          return {
            status: 'parse',
            results: [],
            error: `Error de esquema JSON en ${ctx.name}: ${lastParseError}`,
          };
        }
        return buildBlockedHttpOutcome(flRes.status, ctx, mangaId);
      }
      const flResults: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const cardRegex = /<a[^>]+href="(https?:\/\/[^"]+\/manga\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = cardRegex.exec(flHtml)) !== null) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const img = extractImageAttr(m[3]);
        const title = stripTags(m[3]) || m[2].replace(/-/g, ' ');
        if (scoreTitleMatch(q, title) < 35) continue;
        flResults.push({
          id: m[2],
          title,
          url: m[1],
          coverUrl: img ? decodeObfuscatedImageUrl(img, ctx.baseUrl) : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      flResults.sort((a, b) => scoreTitleMatch(q, b.title) - scoreTitleMatch(q, a.title));
      if (flResults.length > 0) {
        return { status: 'ok', results: flResults.slice(0, 24) };
      }
      if (lastParseError) {
        return {
          status: 'parse',
          results: [],
          error: `Error de estructura JSON en ${ctx.name}: ${lastParseError}`,
        };
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'anzmanga') {
      const res = await fetchWithRealisticRetryDirect(
        `${ctx.baseUrl}/search?query=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        reqTimeoutMs,
        { Accept: 'application/json, */*' },
        'GET',
        undefined,
        signal,
      );
      const text = res.text;
      if (looksLikeChallenge(res.status, text)) {
        return buildBlockedHttpOutcome(res.status, ctx, mangaId);
      }
      const parsed = parseJsonSearchArray(text, ctx, [q]);
      if (parsed.results.length > 0) {
        return { status: 'ok', results: parsed.results.slice(0, 24) };
      }
      const flRes = await fetchWithRealisticRetryDirect(
        `${ctx.baseUrl}/filterList?page=1&sortBy=name&asc=true&alpha=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        reqTimeoutMs,
        undefined,
        'GET',
        undefined,
        signal,
      );
      const flHtml = flRes.text;
      if (looksLikeChallenge(flRes.status, flHtml)) {
        return buildBlockedHttpOutcome(flRes.status, ctx, mangaId);
      }
      const results: SourceMangaResult[] = [];
      const cardRegex = /<a[^>]+href="(https?:\/\/[^"]+\/manga\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
      const seen = new Set<string>();
      let m: RegExpExecArray | null;
      while ((m = cardRegex.exec(flHtml)) !== null) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const img = extractImageAttr(m[3]);
        const title = stripTags(m[3]) || m[2].replace(/-/g, ' ');
        if (scoreTitleMatch(q, title) < 35) continue;
        results.push({
          id: m[2],
          title,
          url: m[1],
          coverUrl: img ? toAbsoluteUrl(img, ctx.baseUrl) : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      results.sort((a, b) => scoreTitleMatch(q, b.title) - scoreTitleMatch(q, a.title));
      return {
        status: results.length > 0 ? 'ok' : 'empty',
        results: results.slice(0, 24),
      };
    }

    if (ctx.adapterId === 'visormanga') {
      const res = await fetchWithRealisticRetryDirect(
        `${ctx.baseUrl}/biblioteca?search=${encodeURIComponent(q)}`,
        ctx.baseUrl,
        ctx.headers,
        reqTimeoutMs,
        undefined,
        'GET',
        undefined,
        signal,
      );
      const html = res.text;
      if (looksLikeChallenge(res.status, html)) {
        return buildBlockedHttpOutcome(res.status, ctx, mangaId);
      }
      const results: SourceMangaResult[] = [];
      const seen = new Set<string>();
      const regex =
        /<a[^>]+href="(https:\/\/visormanga\.com\/manga\/([^"/?#]+))"[^>]*title="([^"]*)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = regex.exec(html)) !== null) {
        if (seen.has(m[1])) continue;
        seen.add(m[1]);
        const img = extractImageAttr(m[4]);
        const title = decodeHtmlEntities(m[3] || m[2].replace(/-/g, ' '));
        if (scoreTitleMatch(q, title) < 30) continue;
        results.push({
          id: m[2],
          title,
          url: m[1],
          coverUrl: img ? toAbsoluteUrl(img, ctx.baseUrl) : null,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }
      results.sort((a, b) => scoreTitleMatch(q, b.title) - scoreTitleMatch(q, a.title));
      return {
        status: results.length > 0 ? 'ok' : 'empty',
        results: results.slice(0, 24),
      };
    }

    if (ctx.adapterId === 'zonatmo') {
      const candidateDomains: string[] = [];
      const addDomain = (rawDomain: string) => {
        const clean = rawDomain.replace(/\/+$/, '');
        if (!clean) return;
        try {
          const host = new URL(clean).hostname.toLowerCase();
          if (DEAD_ZONATMO_HOSTS.has(host)) return;
        } catch {
          return;
        }
        if (!candidateDomains.includes(clean)) candidateDomains.push(clean);
      };
      addDomain(ctx.baseUrl);
      for (const domain of ZONATMO_DOMAINS) addDomain(domain);

      const zonaTmoSpaOptions: DirectSpaOptions = {
        waitForSelector: '.element, .media-list, .media, .manga-item, a[href*="/library/manga/"], a[href*="/manga/"]',
        waitForTimeoutMs: 5000,
        preferWebView: !skipSilentWebView,
        skipSilentWebView,
      };
      const allQueriesForScore = [q, ...(allSearchTitles ?? [])];

      let blockedOutcome: SingleSearchOutcome | null = null;
      let firstNetworkErr: unknown = null;
      let domainRespondedValid = false;

      for (const domain of candidateDomains) {
        let domainFailedTransport = false;
        let domainGotValidPage = false;

        for (const variant of variants) {
          const candidateUrls = [
            `${domain}/library?_pg=1&title=${encodeURIComponent(variant)}`,
            `${domain}/library?title=${encodeURIComponent(variant)}`,
          ];
          for (const targetUrl of candidateUrls) {
            try {
              const res = await fetchWithRealisticRetryDirect(
                targetUrl,
                domain,
                ctx.headers,
                reqTimeoutMs,
                undefined,
                'GET',
                undefined,
                signal,
                zonaTmoSpaOptions,
              );
              const html = res.text;
              if (looksLikeChallenge(res.status, html)) {
                if (!blockedOutcome) {
                  blockedOutcome = buildBlockedHttpOutcome(
                    res.status,
                    { ...ctx, baseUrl: domain },
                    mangaId,
                  );
                }
                domainFailedTransport = true;
                break;
              }
              if (!res.ok) continue;

              const spaCfg = extractSpaSiteConfig(html);
              if (spaCfg?.apiUrl) {
                try {
                  const apiSearchUrl = `${spaCfg.apiUrl}/listing/manga?search=${encodeURIComponent(variant)}&page=1&postsPerPage=24`;
                  const apiRes = await fetchWithRealisticRetryDirect(
                    apiSearchUrl,
                    domain,
                    ctx.headers,
                    20000,
                    { 'X-App': 'manga', Accept: 'application/json', Referer: `${domain}/` },
                    'GET',
                    undefined,
                    signal,
                  );
                  if (apiRes.ok) {
                    const apiJson = JSON.parse(apiRes.text) as {
                      data?: {
                        items?: Array<{
                          _id?: string | number;
                          id?: string | number;
                          title?: string;
                          slug?: string;
                          cover?: string;
                          alt_titles?: string[];
                        }>;
                      };
                    };
                    domainGotValidPage = true;
                    domainRespondedValid = true;
                    const mangaPath = (spaCfg.mangaPrefix || '/manga/').replace(/\/+$/, '');
                    const imgBase = (spaCfg.imageUrl || `${domain}/wp-content/uploads`).replace(/\/+$/, '');
                    const spaResults: Array<{ item: SourceMangaResult; score: number }> = [];
                    for (const entry of apiJson.data?.items ?? []) {
                      const entryTitle = String(entry.title || '').trim();
                      const slug = String(entry.slug || '').trim();
                      if (!entryTitle || !slug) continue;
                      const candidates = [entryTitle, ...(Array.isArray(entry.alt_titles) ? entry.alt_titles : [])];
                      let bestSc = 0;
                      for (const qt of [variant, ...allQueriesForScore]) {
                        for (const ct of candidates) {
                          bestSc = Math.max(bestSc, scoreTitleMatch(qt, ct));
                        }
                      }
                      if (bestSc < 35) continue;
                      const rawCov = entry.cover
                        ? entry.cover.startsWith('http')
                          ? entry.cover
                          : `${imgBase}${entry.cover.startsWith('/') ? '' : '/'}${entry.cover}`
                        : null;
                      spaResults.push({
                        score: bestSc,
                        item: {
                          id: String(entry._id ?? entry.id ?? slug),
                          title: entryTitle,
                          url: `${domain}${mangaPath.startsWith('/') ? '' : '/'}${mangaPath}/${slug}`,
                          coverUrl: rawCov,
                          sourceId: ctx.sourceId,
                          sourceName: ctx.name,
                          lang: ctx.lang,
                          baseUrl: domain,
                        },
                      });
                    }
                    if (spaResults.length > 0) {
                      spaResults.sort((a, b) => b.score - a.score);
                      return {
                        status: 'ok',
                        results: spaResults.slice(0, 24).map((x) => x.item),
                      };
                    }
                  }
                } catch {
                  // Continue to HTML extraction fallback
                }
              }

              const emptySpa = isSpaEmptyShell(html);
              if (
                !emptySpa &&
                html.length > 2000 &&
                (html.includes('/library') ||
                  html.includes('TuMangaOnline') ||
                  html.includes('zonatmo'))
              ) {
                domainGotValidPage = true;
                domainRespondedValid = true;
              }
              const extracted = extractZonaTmoCards(html, domain, [
                variant,
                ...allQueriesForScore,
              ]);
              if (extracted.length > 0) {
                return {
                  status: 'ok',
                  results: extracted.slice(0, 24).map((item) => ({
                    id: item.id,
                    title: item.title,
                    url: item.url,
                    coverUrl: item.rawCover,
                    sourceId: ctx.sourceId,
                    sourceName: ctx.name,
                    lang: ctx.lang,
                    baseUrl: domain,
                  })),
                };
              }
            } catch (err) {
              if (signal?.aborted || isAbortError(err)) throw err;
              if (!firstNetworkErr) firstNetworkErr = err;
              domainFailedTransport = true;
              break;
            }
          }
          if (domainFailedTransport) break;
        }

        if (domainGotValidPage) {
          break;
        }
      }

      if (blockedOutcome && !domainRespondedValid) {
        return blockedOutcome;
      }
      if (firstNetworkErr && !domainRespondedValid) {
        return {
          ...classifyNetworkOrParseError(firstNetworkErr, ctx.name, ctx.baseUrl, ctx.sourceId, mangaId),
          results: [],
        };
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'submanhwa') {
      for (const variant of variants) {
        const candidateUrls = [
          `${ctx.baseUrl}/search?keyword=${encodeURIComponent(variant)}`,
          `${ctx.baseUrl}/?s=${encodeURIComponent(variant)}`,
        ];
        for (const targetUrl of candidateUrls) {
          const res = await fetchWithRealisticRetryDirect(
            targetUrl,
            ctx.baseUrl,
            ctx.headers,
            reqTimeoutMs,
            undefined,
            'GET',
            undefined,
            signal,
          );
          const html = res.text;
          if (looksLikeChallenge(res.status, html)) {
            return buildBlockedHttpOutcome(res.status, ctx, mangaId);
          }
          if (!res.ok) continue;
          const extracted = extractSubmanhwaCards(html, ctx.baseUrl, [variant, q]);
          if (extracted.length > 0) {
            return {
              status: 'ok',
              results: extracted.slice(0, 24).map((item) => ({
                id: item.id,
                title: item.title,
                url: item.url,
                coverUrl: item.rawCover,
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                lang: ctx.lang,
                baseUrl: ctx.baseUrl,
              })),
            };
          }
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'mangapill') {
      for (const variant of variants) {
        const res = await fetchWithRealisticRetryDirect(
          `${ctx.baseUrl}/search?q=${encodeURIComponent(variant)}`,
          ctx.baseUrl,
          ctx.headers,
          reqTimeoutMs,
          undefined,
          'GET',
          undefined,
          signal,
        );
        const html = res.text;
        if (looksLikeChallenge(res.status, html)) {
          return buildBlockedHttpOutcome(res.status, ctx, mangaId);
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
          const img = extractImageAttr(inner);
          const alt = inner.match(/alt="([^"]+)"/i)?.[1];
          const slugTitle = pathUrl.split('/').pop()?.replace(/-/g, ' ') || 'Manga';
          const title = decodeHtmlEntities(alt || stripTags(inner) || slugTitle);
          if (!img && !alt && title.length < 2) continue;
          if (Math.max(scoreTitleMatch(variant, title), scoreTitleMatch(q, title)) < 25) continue;
          seen.add(fullUrl);
          results.push({
            id: m[2],
            title,
            url: fullUrl,
            coverUrl: img ? toAbsoluteUrl(img, ctx.baseUrl) : null,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 24) };
        }
      }
      return { status: 'empty', results: [] };
    }

    if (ctx.adapterId === 'weebcentral') {
      for (const variant of variants) {
        const searchUrl = `${ctx.baseUrl}/search/data?text=${encodeURIComponent(variant)}&sort=Best+Match&order=Descending&display_mode=Full+Display`;
        const res = await fetchWithRealisticRetryDirect(
          searchUrl,
          ctx.baseUrl,
          ctx.headers,
          reqTimeoutMs,
          undefined,
          'GET',
          undefined,
          signal,
        );
        const html = res.text;
        if (looksLikeChallenge(res.status, html)) {
          return buildBlockedHttpOutcome(res.status, ctx, mangaId);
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
          const img = extractImageAttr(block);
          const alt = block.match(/alt="([^"]+)"/i)?.[1]?.replace(/\s+cover$/i, '');
          const slugTitle = href.split('/').pop()?.replace(/-/g, ' ') || '';
          const title = decodeHtmlEntities(alt || slugTitle);
          if (Math.max(scoreTitleMatch(variant, title), scoreTitleMatch(q, title)) < 25) continue;
          results.push({
            id: href.split('/')[4] || href,
            title,
            url: href,
            coverUrl: img ? toAbsoluteUrl(img, ctx.baseUrl) : null,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: ctx.lang,
            baseUrl: ctx.baseUrl,
          });
        }
        if (results.length > 0) {
          return { status: 'ok', results: results.slice(0, 24) };
        }
      }
      return { status: 'empty', results: [] };
    }

    // Generic CMS / Keiyoushi baseUrl scraper (JSON autocomplete, WP-Madara, MangaThemesia, myMangaReaderCMS, LectorTMO clones)
    const primaryQ = variants[0] || q;
    const candidateSearchUrls = [
      `${ctx.baseUrl}/?s=${encodeURIComponent(primaryQ)}&post_type=wp-manga`,
      `${ctx.baseUrl}/search?keyword=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/library?title=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/search?q=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/search?query=${encodeURIComponent(primaryQ)}`,
      `${ctx.baseUrl}/manga/?title=${encodeURIComponent(primaryQ)}`,
    ].slice(0, skipSilentWebView ? 2 : maxVariants >= 2 ? 6 : 4);

    let blockedStatus: number | null = null;
    let challengeHits = 0;
    let firstNetworkErr: unknown = null;
    let lastParseErr: string | undefined;

    for (const candidateUrl of candidateSearchUrls) {
      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      let res: NativeTextResponse;
      try {
        res = await fetchWithRealisticRetryDirect(
          candidateUrl,
          ctx.baseUrl,
          ctx.headers,
          reqTimeoutMs,
          undefined,
          'GET',
          undefined,
          signal,
          noWebViewSpaOpts,
        );
      } catch (err) {
        if (signal?.aborted || isAbortError(err)) throw err;
        if (!firstNetworkErr) firstNetworkErr = err;
        if (isDnsError(err)) break;
        continue;
      }
      const body = res.text;
      if (looksLikeChallenge(res.status, body)) {
        blockedStatus = res.status;
        challengeHits += 1;
        const lowerBody = body.slice(0, 4000).toLowerCase();
        const isExplicitChallenge =
          lowerBody.includes('just a moment') ||
          lowerBody.includes('cf-chl') ||
          lowerBody.includes('challenge-platform') ||
          lowerBody.includes('cf-browser-verification') ||
          lowerBody.includes('attention required! | cloudflare') ||
          lowerBody.includes('turnstile');
        if (
          res.status === 429 ||
          res.status === 503 ||
          skipSilentWebView ||
          isExplicitChallenge ||
          challengeHits >= 2
        ) {
          break;
        }
        continue;
      }
      if (!res.ok) continue;

      const jsonParsed = parseJsonSearchArray(body, ctx, [primaryQ, q]);
      if (jsonParsed.parseError) lastParseErr = jsonParsed.parseError;
      if (jsonParsed.results.length > 0) {
        return { status: 'ok', results: jsonParsed.results.slice(0, 20) };
      }

      if (/\/library\/|class=["'][^"']*\b(?:element|manga-item)\b/i.test(body)) {
        const tmoCards = extractZonaTmoCards(body, ctx.baseUrl, [primaryQ, q]);
        if (tmoCards.length > 0) {
          return {
            status: 'ok',
            results: tmoCards.slice(0, 20).map((item) => ({
              id: item.id,
              title: item.title,
              url: item.url,
              coverUrl: item.rawCover,
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              lang: ctx.lang,
              baseUrl: ctx.baseUrl,
            })),
          };
        }
      }

      // Collect & merge anchors by normalized URL so WP-Madara thumb + heading links combine cleanly
      const byUrl = new Map<string, { title: string; coverUrl: string | null }>();
      const linkRegex =
        /<a[^>]+href="([^"]*\/(?:manga|series|comic|comics|manhwa|obra|title|leer|library|ver)\/[^"#?]+)"[^>]*>([\s\S]*?)<\/a>/gi;
      let m: RegExpExecArray | null;
      while ((m = linkRegex.exec(body)) !== null) {
        const abs = toAbsoluteUrl(m[1], ctx.baseUrl).replace(/\/+$/, '');
        if (
          !abs ||
          abs.includes('/chapter') ||
          abs.includes('/capitulo') ||
          abs.includes('/genre') ||
          abs.includes('/genero') ||
          abs.includes('/tag/')
        ) {
          continue;
        }
        const inner = m[2];
        const attrTitle = m[0].match(/\btitle="([^"]+)"/i)?.[1];
        const imgAlt = inner.match(/\balt="([^"]+)"/i)?.[1];
        const textTitle = stripTags(inner);
        const candidateTitle = decodeHtmlEntities(attrTitle || textTitle || imgAlt || '');
        const img = extractImageAttr(inner) || extractCssBackgroundImage(inner);
        const cleanCover = img ? decodeObfuscatedImageUrl(img, ctx.baseUrl) : null;

        const existing = byUrl.get(abs);
        if (!existing) {
          byUrl.set(abs, { title: candidateTitle, coverUrl: cleanCover });
        } else {
          if (!existing.coverUrl && cleanCover) existing.coverUrl = cleanCover;
          if (
            candidateTitle.length > existing.title.length ||
            scoreTitleMatch(primaryQ, candidateTitle) > scoreTitleMatch(primaryQ, existing.title)
          ) {
            existing.title = candidateTitle;
          }
        }
      }

      const results: SourceMangaResult[] = [];
      for (const [abs, info] of byUrl.entries()) {
        const fallbackSlug = abs.split('/').filter(Boolean).pop()?.replace(/-/g, ' ') || '';
        const title = info.title.length >= 2 ? info.title : decodeHtmlEntities(fallbackSlug);
        if (title.length < 2) continue;
        if (Math.max(scoreTitleMatch(primaryQ, title), scoreTitleMatch(q, title)) < 35) continue;
        results.push({
          id: abs.split('/').filter(Boolean).pop() || abs,
          title,
          url: abs,
          coverUrl: info.coverUrl,
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
      }

      if (results.length > 0) {
        results.sort((a, b) => scoreTitleMatch(primaryQ, b.title) - scoreTitleMatch(primaryQ, a.title));
        return { status: 'ok', results: results.slice(0, 20) };
      }
    }

    if (blockedStatus != null) {
      return buildBlockedHttpOutcome(blockedStatus, ctx, mangaId);
    }

    if (lastParseErr) {
      return {
        status: 'parse',
        results: [],
        error: `Error de estructura JSON en ${ctx.name}: ${lastParseErr}`,
      };
    }

    if (firstNetworkErr) {
      return {
        ...classifyNetworkOrParseError(firstNetworkErr, ctx.name, ctx.baseUrl, ctx.sourceId, mangaId),
        results: [],
      };
    }

    return { status: 'empty', results: [] };
  } catch (err) {
    if (signal?.aborted || isAbortError(err)) throw err;
    return {
      ...classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl, ctx.sourceId, mangaId),
      results: [],
    };
  }
}

export const NATIVE_SEARCH_TIMEOUT_MS = 20_000;
export const JS_SEARCH_TIMEOUT_MS = 25_000;

export async function searchSourceDirect(params: {
  sourceId: string;
  pkg?: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
  sourceName?: string;
  lang?: string;
  baseUrl?: string;
  query: string;
  alternativeTitles?: string[];
  customHeaders?: SourceCustomHeaders;
  signal?: AbortSignal;
  mangaId?: string;
  timeoutMs?: number;
  onTitleAttempt?: (title: string) => void;
}): Promise<{
  sourceId: string;
  sourceName: string;
  lang: string;
  baseUrl: string;
  status: GlobalSourceSearchStatus;
  results: SourceMangaResult[];
  matchedQuery?: string;
  testedQueries?: string[];
  requiresHeaders?: boolean;
  error?: string;
  runtime?: 'native' | 'js' | 'server';
  viaCloudflareFallback?: boolean;
}> {
  if (params.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const ctx = resolveAdapterContext(
    params.sourceId,
    params.baseUrl,
    params.customHeaders,
    params.sourceName,
    params.lang,
  );
  const q = params.query.trim();
  const titleBatch = buildTitleBatch(q, params.alternativeTitles);
  if (titleBatch.length === 0) {
    return {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      lang: ctx.lang,
      baseUrl: ctx.baseUrl,
      status: 'empty',
      results: [],
      testedQueries: [],
    };
  }

  const langLower = ctx.lang.toLowerCase();
  const isLatinSite = langLower.startsWith('es') || langLower.startsWith('en');
  const orderedBatch = isLatinSite
    ? [
        ...titleBatch.filter((t) => /[a-zA-Z]/.test(t)),
        ...titleBatch.filter((t) => !/[a-zA-Z]/.test(t)),
      ]
    : titleBatch;

  type SearchOut = {
    sourceId: string;
    sourceName: string;
    lang: string;
    baseUrl: string;
    status: GlobalSourceSearchStatus;
    results: SourceMangaResult[];
    matchedQuery?: string;
    testedQueries: string[];
    requiresHeaders?: boolean;
    error?: string;
    runtime?: 'native' | 'js' | 'server';
    viaCloudflareFallback?: boolean;
  };

  let fellBackFromNativeCloudflare = false;
  let activeRuntime: 'native' | 'js' = 'js';
  let waitingForCloudflare = false;

  const searchStartedAt = Date.now();
  const effectiveTimeoutMs = Math.max(1000, params.timeoutMs ?? JS_SEARCH_TIMEOUT_MS);
  const deadlineAt = searchStartedAt + effectiveTimeoutMs;
  const timeoutController = new AbortController();
  const forwardAbort = () => timeoutController.abort();
  params.signal?.addEventListener('abort', forwardAbort, { once: true });
  const timeoutTimer = setTimeout(() => timeoutController.abort(), effectiveTimeoutMs);
  const effectiveSignal = timeoutController.signal;

  const executeSearch = async (): Promise<SearchOut> => {
    if (isNativeExtensionRuntimeAvailable()) {
    try {
      const loaded = await ensureNativeRuntimeSourceLoaded({
        sourceId: ctx.sourceId,
        pkg: params.pkg,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
        apkPath: params.apkPath,
        sourceClassName: params.sourceClassName,
        nativeSourceId: params.nativeSourceId,
      });

      if (loaded) {
        activeRuntime = 'native';
        console.log('[Extension] Search method: NATIVE (DexClassLoader)', {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          packageName: loaded.resolved.packageName,
          nativeSourceId: loaded.source.sourceId,
        });
        const nativeBase = loaded.source.baseUrl || ctx.baseUrl;
        const testedNative: string[] = [];
        const nativeDeadlineAt = searchStartedAt + Math.min(NATIVE_SEARCH_TIMEOUT_MS, effectiveTimeoutMs);
        for (const candidateQ of orderedBatch.slice(0, 6)) {
          if (effectiveSignal.aborted) {
            throw new DOMException('Aborted', 'AbortError');
          }
          if (testedNative.length > 0 && Date.now() + 2500 >= nativeDeadlineAt) {
            break;
          }
          params.onTitleAttempt?.(candidateQ);
          testedNative.push(candidateQ);
          const pageRes = await searchInNativeExtension(
            loaded.source.sourceId,
            candidateQ,
            1,
            {
              packageName: loaded.resolved.packageName,
              apkPath: loaded.resolved.apkPath,
              className: loaded.resolved.sourceClassName,
            },
          );
          const mappedResults: SourceMangaResult[] = (pageRes.mangas ?? [])
            .filter((m) => Boolean(m?.title && (m.fullUrl || m.url)))
            .map((m) => {
              const resolvedUrl = m.fullUrl || toAbsoluteUrl(m.url, nativeBase);
              return {
                id: m.url || resolvedUrl,
                title: m.title.trim(),
                url: resolvedUrl,
                coverUrl: m.thumbnailUrl ? toAbsoluteUrl(m.thumbnailUrl, nativeBase) : null,
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                lang: loaded.source.lang || ctx.lang,
                baseUrl: nativeBase,
              };
            });

          if (mappedResults.length > 0) {
            console.log(
              `[Extension] Response time: ${Date.now() - searchStartedAt} ms (NATIVE) -> ${ctx.name} (${mappedResults.length} results)`,
            );
            return {
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              lang: loaded.source.lang || ctx.lang,
              baseUrl: nativeBase,
              status: 'ok',
              results: mappedResults.slice(0, 24),
              matchedQuery: candidateQ,
              testedQueries: testedNative,
              runtime: 'native',
            };
          }
        }

        console.log(
          `[Extension] Response time: ${Date.now() - searchStartedAt} ms (NATIVE) -> ${ctx.name} (0 results)`,
        );
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: loaded.source.lang || ctx.lang,
          baseUrl: nativeBase,
          status: 'empty',
          results: [],
          testedQueries: testedNative,
          runtime: 'native',
        };
      }
      console.log('[Extension] Search method: JS SCRAPER (No APK installed)', {
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        pkg: params.pkg,
      });
    } catch (nativeErr) {
      if (isAbortError(nativeErr)) throw nativeErr;
      const nativeMsg =
        nativeErr instanceof Error
          ? nativeErr.message
          : String(nativeErr || `Error ejecutando APK nativo de ${ctx.name}`);

      markNativeRuntimeFailed(params.pkg || ctx.sourceId, nativeMsg, params.pkg, ctx.name);
      console.debug(
        `[Native] Native search unavailable for ${ctx.name} (${params.pkg || ctx.sourceId}), falling back to JS scraper:`,
        nativeMsg,
      );
    }
  } else if (isBakalistBridgeAvailable()) {
    try {
      const bridgeSource = await findMatchingBridgeSource({
        sourceId: ctx.sourceId,
        nativeSourceId: params.nativeSourceId,
        pkg: params.pkg,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
      });

      if (bridgeSource) {
        activeRuntime = 'native';
        const nativeBudgetMs = Math.min(NATIVE_SEARCH_TIMEOUT_MS, Math.max(8000, effectiveTimeoutMs));
        const nativeDeadlineAt = Date.now() + nativeBudgetMs;
        const nativeTimeoutSentinel = Symbol('native_timeout');
        const nativeCloudflareSentinel = Symbol('native_cloudflare_required');
        console.log('[Extension] Search method: NATIVE (BakalistBridge)', {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          packageName: bridgeSource.packageName,
          bridgeSourceId: bridgeSource.id || bridgeSource.sourceId,
          nativeBudgetMs,
        });
        const nativeBase = bridgeSource.baseUrl || ctx.baseUrl;
        const testedNative: string[] = [];

        const runNativeAttempt = async (
          attemptDeadlineAt: number,
        ): Promise<
          SearchOut | typeof nativeTimeoutSentinel | typeof nativeCloudflareSentinel
        > => {
          for (const candidateQ of orderedBatch.slice(0, 6)) {
            if (effectiveSignal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            const remainingNativeMs = attemptDeadlineAt - Date.now();
            if (testedNative.length > 0 && remainingNativeMs < 2500) {
              break;
            }
            const perNativeCallMs = Math.min(10_000, Math.max(4_000, remainingNativeMs));
            params.onTitleAttempt?.(candidateQ);
            testedNative.push(candidateQ);

            let pageRes;
            try {
              pageRes = await searchBridgeSource({
                sourceId: bridgeSource.id || bridgeSource.sourceId,
                packageName: bridgeSource.packageName,
                query: candidateQ,
                page: 1,
                timeoutMs: perNativeCallMs,
              });
            } catch (callErr) {
              if (isBridgeCloudflareError(callErr)) {
                console.warn(
                  `[BakalistBridge] ${ctx.name} necesita Cloudflare en nativo (${callErr instanceof Error ? callErr.message : String(callErr)}) -> fallback inmediato a JS`,
                );
                return nativeCloudflareSentinel;
              }
              throw callErr;
            }

            if (
              pageRes.needsCloudflare ||
              pageRes.requiresJsFallback ||
              pageRes.status === 'cloudflare_required'
            ) {
              console.warn(
                `[BakalistBridge] ${ctx.name} marcó cloudflare_required (${pageRes.error || 'sin detalle'}) -> fallback inmediato a JS`,
              );
              return nativeCloudflareSentinel;
            }

            const mappedResults: SourceMangaResult[] = (pageRes.mangas ?? [])
              .filter((m) => Boolean(m?.title && (m.fullUrl || m.url)))
              .map((m) => {
                const resolvedUrl = m.fullUrl || toAbsoluteUrl(m.url, nativeBase);
                return {
                  id: m.url || resolvedUrl,
                  title: m.title.trim(),
                  url: resolvedUrl,
                  coverUrl: m.thumbnailUrl ? toAbsoluteUrl(m.thumbnailUrl, nativeBase) : null,
                  sourceId: ctx.sourceId,
                  sourceName: ctx.name,
                  lang: bridgeSource.lang || ctx.lang,
                  baseUrl: nativeBase,
                };
              });

            if (mappedResults.length > 0) {
              console.log(
                `[Extension] Response time: ${Date.now() - searchStartedAt} ms (BakalistBridge) -> ${ctx.name} (${mappedResults.length} results)`,
              );
              return {
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                lang: bridgeSource.lang || ctx.lang,
                baseUrl: nativeBase,
                status: 'ok',
                results: mappedResults.slice(0, 24),
                matchedQuery: candidateQ,
                testedQueries: testedNative,
                runtime: 'native',
              };
            }
          }

          console.log(
            `[Extension] Response time: ${Date.now() - searchStartedAt} ms (BakalistBridge) -> ${ctx.name} (0 results)`,
          );
          return {
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: bridgeSource.lang || ctx.lang,
            baseUrl: nativeBase,
            status: 'empty',
            results: [],
            testedQueries: testedNative,
            runtime: 'native',
          };
        };

        const nativeOutcome = await withHardTimeout<
          SearchOut | typeof nativeTimeoutSentinel | typeof nativeCloudflareSentinel
        >(runNativeAttempt(nativeDeadlineAt), nativeBudgetMs, () => nativeTimeoutSentinel);

        if (nativeOutcome === nativeCloudflareSentinel) {
          const remainingBeforeSolve = deadlineAt - Date.now();
          if (
            isNativeCfSolverAvailable() &&
            shouldAttemptSilentCfSolve(nativeBase) &&
            remainingBeforeSolve >= 6500
          ) {
            let solveTarget = nativeBase;
            try {
              solveTarget = `${new URL(nativeBase).origin}/`;
            } catch {
              solveTarget = nativeBase;
            }
            const solveBudgetMs = Math.min(10_000, Math.max(5_000, remainingBeforeSolve - 3500));
            console.log(
              `[BakalistBridge] Intentando resolver Cloudflare en silencio para ${ctx.name} (${solveTarget}, ${solveBudgetMs}ms)`,
            );
            waitingForCloudflare = true;
            let solved;
            try {
              solved = await solveCloudflareOnDevice(solveTarget, {
                interactive: false,
                timeoutMs: solveBudgetMs,
                signal: effectiveSignal,
              });
            } finally {
              waitingForCloudflare = false;
            }
            if (effectiveSignal.aborted) {
              throw new DOMException('Aborted', 'AbortError');
            }
            if (solved.solved && (solved.hasClearance || solved.cookie.includes('cf_clearance='))) {
              console.log(
                `[BakalistBridge] Cloudflare resuelto en silencio para ${ctx.name} -> reintentando nativo`,
              );
              testedNative.length = 0;
              const retryBudgetMs = Math.min(12_000, Math.max(4_000, deadlineAt - Date.now()));
              const retryOutcome = await withHardTimeout<
                SearchOut | typeof nativeTimeoutSentinel | typeof nativeCloudflareSentinel
              >(
                runNativeAttempt(Date.now() + retryBudgetMs),
                retryBudgetMs,
                () => nativeTimeoutSentinel,
              );
              if (
                retryOutcome !== nativeTimeoutSentinel &&
                retryOutcome !== nativeCloudflareSentinel
              ) {
                return retryOutcome;
              }
              if (retryOutcome === nativeCloudflareSentinel) {
                markSilentCfFailed(nativeBase);
                return {
                  sourceId: ctx.sourceId,
                  sourceName: ctx.name,
                  lang: bridgeSource.lang || ctx.lang,
                  baseUrl: nativeBase,
                  status: 'cloudflare',
                  results: [],
                  testedQueries: testedNative,
                  requiresHeaders: true,
                  error: `Cloudflare requiere verificación manual en ${ctx.name}. Pulsa "Resolver Cloudflare".`,
                  runtime: 'native',
                };
              }
              return {
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                lang: bridgeSource.lang || ctx.lang,
                baseUrl: nativeBase,
                status: 'error',
                results: [],
                testedQueries: testedNative,
                error: `Tiempo de espera agotado al reintentar ${ctx.name} tras resolver Cloudflare.`,
                runtime: 'native',
              };
            }
            markSilentCfFailed(nativeBase);
            return {
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              lang: bridgeSource.lang || ctx.lang,
              baseUrl: nativeBase,
              status: 'cloudflare',
              results: [],
              testedQueries: testedNative,
              requiresHeaders: true,
              error:
                solved.error ||
                `Cloudflare requiere verificación manual en ${ctx.name}. Pulsa "Resolver Cloudflare".`,
              runtime: 'native',
            };
          }
          // Mirror Mihon: do NOT fall back to a secondary JS scraper when a native extension hits Cloudflare
          return {
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: bridgeSource.lang || ctx.lang,
            baseUrl: nativeBase,
            status: 'cloudflare',
            results: [],
            testedQueries: testedNative,
            requiresHeaders: true,
            error: `Cloudflare requiere verificación manual en ${ctx.name}. Pulsa "Resolver Cloudflare".`,
            runtime: 'native',
          };
        } else if (nativeOutcome !== nativeTimeoutSentinel) {
          return nativeOutcome;
        } else {
          const timeoutMsg = `Tiempo de espera agotado (${Math.round(nativeBudgetMs / 1000)}s) al consultar ${ctx.name} en nativo. Puedes reintentar.`;
          console.warn(
            `[BakalistBridge] Native search exceeded ${nativeBudgetMs}ms for ${ctx.name}`,
          );
          logSourceError({
            sourceId: ctx.sourceId,
            host: nativeBase,
            kind: 'timeout',
            error: timeoutMsg,
            mangaId: params.mangaId,
          });
          return {
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            lang: bridgeSource.lang || ctx.lang,
            baseUrl: nativeBase,
            status: 'error',
            results: [],
            testedQueries: testedNative,
            error: timeoutMsg,
            runtime: 'native',
          };
        }
      } else {
        console.log('[Extension] Search method: JS SCRAPER (No native APK for source)', {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          pkg: params.pkg,
        });
      }
    } catch (bridgeErr) {
      if (isAbortError(bridgeErr)) throw bridgeErr;
      if (isBridgeCloudflareError(bridgeErr)) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          status: 'cloudflare',
          results: [],
          testedQueries: orderedBatch.slice(0, 1),
          requiresHeaders: true,
          error: `Cloudflare requiere verificación manual en ${ctx.name}. Pulsa "Resolver Cloudflare".`,
          runtime: 'native',
        };
      } else if (isTimeoutErrorLike(bridgeErr)) {
        const timeoutMsg = `Tiempo de espera agotado al consultar ${ctx.name} en nativo. Puedes reintentar.`;
        console.warn(`[BakalistBridge] Native search timed out for ${ctx.name}:`, bridgeErr);
        logSourceError({
          sourceId: ctx.sourceId,
          host: ctx.baseUrl,
          kind: 'timeout',
          error: timeoutMsg,
          mangaId: params.mangaId,
        });
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          status: 'error',
          results: [],
          testedQueries: orderedBatch.slice(0, 1),
          error: timeoutMsg,
          runtime: 'native',
        };
      }
      const bridgeMsg =
        bridgeErr instanceof Error
          ? bridgeErr.message
          : String(bridgeErr || `Error ejecutando APK nativo de ${ctx.name}`);

      console.debug(
        `[BakalistBridge] Native search unavailable for ${ctx.name} (${params.pkg || ctx.sourceId}), falling back to JS scraper:`,
        bridgeMsg,
      );
    }
  } else {
    console.log('[Extension] Search method: JS SCRAPER (Web/Non-native host)', {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
    });
  }

  activeRuntime = 'js';
  const runSearchLoop = async (viaCfFallback: boolean): Promise<SearchOut> => {
    const testedQueries: string[] = [];
    let bestFailure: SingleSearchOutcome | null = null;
    let cloudflareHits = 0;

    for (let i = 0; i < orderedBatch.length; i += 1) {
      if (effectiveSignal.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      const remainingMs = deadlineAt - Date.now();
      if (remainingMs <= 1200) {
        break;
      }
      const candidateQ = orderedBatch[i];
      params.onTitleAttempt?.(candidateQ);
      testedQueries.push(candidateQ);
      const maxVars =
        i === 0 ? (ctx.adapterId === 'mangasin' ? 2 : 4) : ctx.adapterId === 'zonatmo' ? 2 : 1;
      const outcome = await runSingleTitleSearch(
        ctx,
        candidateQ,
        maxVars,
        effectiveSignal,
        params.mangaId,
        orderedBatch,
        Math.min(12_000, Math.max(3_000, remainingMs)),
        viaCfFallback,
      );
      if (outcome.status === 'ok' && outcome.results.length > 0) {
        console.log(
          `[Extension] Response time: ${Date.now() - searchStartedAt} ms (JS SCRAPER${viaCfFallback ? ' CF fallback' : ''}) -> ${ctx.name} (${outcome.results.length} results)`,
        );
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          status: 'ok',
          results: outcome.results,
          matchedQuery: candidateQ,
          testedQueries,
          runtime: 'js',
          viaCloudflareFallback: viaCfFallback || undefined,
        };
      }
      if (!bestFailure || bestFailure.status === 'empty') {
        bestFailure = outcome;
      }
      if (outcome.status === 'dns') {
        bestFailure = outcome;
        break;
      }
      if (outcome.status === 'cloudflare') {
        cloudflareHits += 1;
        bestFailure = outcome;
        if (cloudflareHits >= 1) break;
      }
    }

    console.log(
      `[Extension] Response time: ${Date.now() - searchStartedAt} ms (JS SCRAPER${viaCfFallback ? ' CF fallback' : ''}) -> ${ctx.name} (${bestFailure?.status ?? 'empty'})`,
    );
    return {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      lang: ctx.lang,
      baseUrl: ctx.baseUrl,
      status: bestFailure?.status ?? (viaCfFallback ? 'cloudflare' : 'empty'),
      results: [],
      testedQueries,
      requiresHeaders: bestFailure?.requiresHeaders ?? (viaCfFallback ? true : undefined),
      error: bestFailure?.error,
      runtime: 'js',
      viaCloudflareFallback: viaCfFallback || undefined,
    };
  };

    return runSearchLoop(fellBackFromNativeCloudflare);
  };

  try {
    return await withHardTimeout<SearchOut>(executeSearch(), effectiveTimeoutMs, () => {
      timeoutController.abort();
      if (waitingForCloudflare) {
        const cfMsg = `Cloudflare tardó demasiado en responder en ${ctx.name}. Pulsa "Resolver Cloudflare".`;
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          status: 'cloudflare',
          results: [],
          testedQueries: orderedBatch.slice(0, 1),
          requiresHeaders: true,
          error: cfMsg,
          runtime: activeRuntime,
        };
      }
      const errMsg = `Tiempo de espera agotado (${Math.round(effectiveTimeoutMs / 1000)}s) al consultar ${ctx.name}. Puedes reintentar.`;
      console.warn(
        `[Extension] Response time: ${Date.now() - searchStartedAt} ms (TIMEOUT ${effectiveTimeoutMs}ms) -> ${ctx.name}`,
      );
      logSourceError({
        sourceId: ctx.sourceId,
        host: ctx.baseUrl,
        kind: 'timeout',
        error: errMsg,
        mangaId: params.mangaId,
      });
      return {
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
        status: 'error',
        results: [],
        testedQueries: orderedBatch,
        error: errMsg,
        runtime: activeRuntime,
      };
    });
  } catch (err) {
    if (params.signal?.aborted) {
      throw err;
    }
    if (isAbortError(err)) {
      if (waitingForCloudflare) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
          status: 'cloudflare',
          results: [],
          testedQueries: orderedBatch.slice(0, 1),
          requiresHeaders: true,
          error: `Cloudflare tardó demasiado en responder en ${ctx.name}. Pulsa "Resolver Cloudflare".`,
          runtime: activeRuntime,
        };
      }
      const errMsg = `Tiempo de espera agotado (${Math.round(effectiveTimeoutMs / 1000)}s) al consultar ${ctx.name}. Puedes reintentar.`;
      return {
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
        status: 'error',
        results: [],
        testedQueries: orderedBatch,
        error: errMsg,
        runtime: activeRuntime,
      };
    }
    throw err;
  } finally {
    clearTimeout(timeoutTimer);
    params.signal?.removeEventListener('abort', forwardAbort);
  }
}

export async function globalSearchSourcesDirect(params: {
  query: string;
  alternativeTitles?: string[];
  sources: CatalogSourceItem[];
  sourceHeaders?: Record<string, SourceCustomHeaders>;
  concurrency?: number;
  timeoutMs?: number;
  mangaId?: string;
}): Promise<GlobalSourceSearchResponse> {
  const startedAll = Date.now();
  const cleanQuery = params.query.trim();
  const titleBatch = buildTitleBatch(cleanQuery, params.alternativeTitles);
  if (titleBatch.length === 0 || !Array.isArray(params.sources) || params.sources.length === 0) {
    return { query: cleanQuery, testedQueries: titleBatch, groups: [], totalResults: 0 };
  }

  const ordered = [...params.sources].sort((a, b) => {
    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;
    const nativeDiff = Number(Boolean(b.hasNativeApk)) - Number(Boolean(a.hasNativeApk));
    if (nativeDiff !== 0) return nativeDiff;
    return getSourcePriorityScore(b.id) - getSourcePriorityScore(a.id);
  });

  const chunkSize = Math.min(6, Math.max(1, params.concurrency ?? 6));
  const timeoutMs = Math.max(1000, params.timeoutMs ?? JS_SEARCH_TIMEOUT_MS);
  const groupsById: Record<string, GlobalSourceSearchGroup> = {};

  for (let i = 0; i < ordered.length; i += chunkSize) {
    const chunk = ordered.slice(i, i + chunkSize);
    await Promise.all(
      chunk.map(async (src) => {
        const started = Date.now();
        const customHeaders = params.sourceHeaders?.[src.id];

        const searchOut = await withHardTimeout(
          searchSourceDirect({
            sourceId: src.id,
            pkg: src.pkg,
            apkPath: src.apkPath,
            sourceClassName: src.sourceClassName,
            nativeSourceId: src.nativeSourceId,
            sourceName: src.name,
            lang: src.lang,
            baseUrl: src.baseUrl,
            query: cleanQuery,
            alternativeTitles: params.alternativeTitles,
            customHeaders,
            mangaId: params.mangaId,
            timeoutMs,
          }),
          timeoutMs,
          () => {
            const errMsg = `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al consultar ${src.name}. Puedes reintentar.`;
            logSourceError({
              sourceId: src.id,
              host: src.baseUrl,
              kind: 'timeout',
              error: errMsg,
              mangaId: params.mangaId,
            });
            return {
              sourceId: src.id,
              sourceName: src.name,
              lang: src.lang,
              baseUrl: src.baseUrl,
              status: 'error' as GlobalSourceSearchStatus,
              results: [] as SourceMangaResult[],
              testedQueries: titleBatch,
              error: errMsg,
              runtime: 'js' as const,
            };
          },
        );

        const durationMs = Date.now() - started;
        if (
          searchOut.status === 'error' ||
          searchOut.status === 'cloudflare' ||
          searchOut.status === 'dns' ||
          searchOut.status === 'parse'
        ) {
          recordSourceFailure(src.id, searchOut.error, durationMs);
        } else {
          recordSourceSuccess(src.id, searchOut.results.length, durationMs);
        }

        groupsById[src.id] = {
          sourceId: src.id,
          sourceName: src.name || searchOut.sourceName,
          lang: src.lang || searchOut.lang,
          baseUrl: src.baseUrl || searchOut.baseUrl,
          iconUrl: src.iconUrl ?? null,
          status: searchOut.status,
          results: searchOut.results.map((r) => ({ ...r, sourceId: src.id, sourceName: src.name })),
          matchedQuery: searchOut.matchedQuery,
          testedQueries: searchOut.testedQueries,
          requiresHeaders: searchOut.requiresHeaders,
          error: searchOut.error,
          durationMs,
          runtime: searchOut.runtime,
        };
      }),
    );
  }

  const validGroups = ordered.map((src) => groupsById[src.id]).filter(Boolean);
  const totalResults = validGroups.reduce((acc, g) => acc + g.results.length, 0);
  console.log(
    `[Extension] Global search "${cleanQuery}" completada en ${Date.now() - startedAll}ms (${ordered.length} fuentes, ${totalResults} resultados)`,
  );

  return {
    query: cleanQuery,
    testedQueries: titleBatch,
    groups: validGroups,
    totalResults,
  };
}

const CHAPTERS_CACHE_TTL_MS = 60 * 60 * 1000;
const PAGES_CACHE_TTL_MS = 30 * 60 * 1000;

interface ClientChaptersCacheEntry {
  expiresAt: number;
  data: {
    sourceId: string;
    sourceName: string;
    baseUrl: string;
    matchedManga: SourceMangaResult | null;
    chapters: ChapterInfo[];
    requiresHeaders?: boolean;
    error?: string;
  };
}

interface ClientPagesCacheEntry {
  expiresAt: number;
  data: ReaderPagesResult;
}

const clientChaptersCache = new Map<string, ClientChaptersCacheEntry>();
const clientPagesCache = new Map<string, ClientPagesCacheEntry>();

export function clearClientSourceCaches(): void {
  clientChaptersCache.clear();
  clientPagesCache.clear();
}

export async function fetchSourceChaptersDirect(params: {
  sourceId: string;
  pkg?: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
  baseUrl?: string;
  seriesTitle: string;
  alternativeTitles?: string[];
  mangaUrl?: string;
  customHeaders?: SourceCustomHeaders;
  forceRefresh?: boolean;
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
  const cacheKey = `${ctx.sourceId}|${ctx.baseUrl}|${(params.mangaUrl || params.seriesTitle).toLowerCase().trim()}`;
  const canCache = !params.customHeaders?.cookie?.trim();

  if (canCache && !params.forceRefresh) {
    const cached = clientChaptersCache.get(cacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    if (cached) clientChaptersCache.delete(cacheKey);
  }

  const returnChapters = (out: ClientChaptersCacheEntry['data']): ClientChaptersCacheEntry['data'] => {
    if (canCache && out.chapters.length > 0 && !out.requiresHeaders) {
      if (clientChaptersCache.size >= 250) {
        const oldest = clientChaptersCache.keys().next().value;
        if (oldest) clientChaptersCache.delete(oldest);
      }
      clientChaptersCache.set(cacheKey, {
        expiresAt: Date.now() + CHAPTERS_CACHE_TTL_MS,
        data: out,
      });
    }
    return out;
  };

  const chapStart = Date.now();
  if (isNativeExtensionRuntimeAvailable()) {
    try {
      const loaded = await ensureNativeRuntimeSourceLoaded({
        sourceId: ctx.sourceId,
        pkg: params.pkg,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
        apkPath: params.apkPath,
        sourceClassName: params.sourceClassName,
        nativeSourceId: params.nativeSourceId,
      });

      if (loaded) {
        console.log('[Extension] Chapters method: NATIVE (DexClassLoader)', {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          packageName: loaded.resolved.packageName,
        });
        const nativeBase = loaded.source.baseUrl || ctx.baseUrl;
        let nativeTargetUrl = params.mangaUrl;
        let matchedManga: SourceMangaResult | null = null;

        if (!nativeTargetUrl) {
          const allQueries = buildTitleBatch(params.seriesTitle, params.alternativeTitles);
          const candidateMangas: SourceMangaResult[] = [];
          for (const candidateQ of allQueries.slice(0, 3)) {
            const pageRes = await searchInNativeExtension(
              loaded.source.sourceId,
              candidateQ,
              1,
              {
                packageName: loaded.resolved.packageName,
                apkPath: loaded.resolved.apkPath,
                className: loaded.resolved.sourceClassName,
              },
            );
            for (const m of pageRes.mangas ?? []) {
              if (!m?.title || (!m.fullUrl && !m.url)) continue;
              const abs = m.fullUrl || toAbsoluteUrl(m.url, nativeBase);
              candidateMangas.push({
                id: m.url || abs,
                title: m.title.trim(),
                url: abs,
                coverUrl: m.thumbnailUrl ? toAbsoluteUrl(m.thumbnailUrl, nativeBase) : null,
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                lang: loaded.source.lang || ctx.lang,
                baseUrl: nativeBase,
              });
            }
            if (candidateMangas.length > 0) break;
          }

          let best: { item: SourceMangaResult; score: number } | null = null;
          for (const item of candidateMangas) {
            let sc = scoreTitleMatch(params.seriesTitle, item.title);
            for (const q of allQueries) {
              sc = Math.max(sc, scoreTitleMatch(q, item.title));
            }
            if (!best || sc > best.score) {
              best = { item, score: sc };
            }
          }
          if (!best || best.score < 20) {
            return {
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              baseUrl: nativeBase,
              matchedManga: null,
              chapters: [],
              error: `No se encontró "${params.seriesTitle}" automáticamente en ${ctx.name}. Usa el buscador manual de fuente.`,
            };
          }
          matchedManga = best.item;
          nativeTargetUrl = best.item.url;
        }

        const nativeChapters = await getChaptersFromNativeExtension(
          loaded.source.sourceId,
          nativeTargetUrl,
          params.seriesTitle,
          {
            packageName: loaded.resolved.packageName,
            apkPath: loaded.resolved.apkPath,
            className: loaded.resolved.sourceClassName,
          },
        );
        const mappedChapters: ChapterInfo[] = nativeChapters
          .filter((ch) => Boolean(ch?.url || ch?.fullUrl))
          .map((ch) => {
            const chUrl = ch.fullUrl || toAbsoluteUrl(ch.url, nativeBase);
            const num =
              typeof ch.chapterNumber === 'number' && Number.isFinite(ch.chapterNumber) && ch.chapterNumber >= 0
                ? ch.chapterNumber
                : parseChapterNumber(ch.name || '');
            const dateStr =
              typeof ch.dateUpload === 'number' && ch.dateUpload > 0
                ? new Date(ch.dateUpload).toISOString().slice(0, 10)
                : 'Disponible';
            return {
              id: `${ctx.sourceId}:${ch.url || chUrl}`,
              number: num,
              title: ch.name || (num > 0 ? `Capítulo ${num}` : 'Capítulo'),
              url: chUrl,
              date: dateStr,
              group: ch.scanlator || loaded.source.name || ctx.name,
              lang: loaded.source.lang || ctx.lang,
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              baseUrl: nativeBase,
            };
          });

        console.log(
          `[Extension] Response time: ${Date.now() - chapStart} ms (NATIVE chapters) -> ${ctx.name} (${mappedChapters.length})`,
        );
        return returnChapters({
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: nativeBase,
          matchedManga,
          chapters: mappedChapters,
          error:
            mappedChapters.length === 0
              ? `La serie se encontró en ${ctx.name}, pero no se detectaron capítulos públicos.`
              : undefined,
        });
      }
      console.log('[Extension] Chapters method: JS SCRAPER (No APK installed)', ctx.name);
    } catch (nativeErr) {
      const errMsg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr || '');
      markNativeRuntimeFailed(params.pkg || ctx.sourceId, errMsg, params.pkg, ctx.name);
      console.debug(`[Native] Native chapters unavailable for ${ctx.name}, falling back to JS scraper:`, errMsg);
    }
  } else if (isBakalistBridgeAvailable()) {
    try {
      const bridgeSource = await findMatchingBridgeSource({
        sourceId: ctx.sourceId,
        nativeSourceId: params.nativeSourceId,
        pkg: params.pkg,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
      });

      if (bridgeSource) {
        const nativeBase = bridgeSource.baseUrl || ctx.baseUrl;
        const bridgeId = bridgeSource.id || bridgeSource.sourceId;
        let nativeTargetUrl = params.mangaUrl;
        let matchedManga: SourceMangaResult | null = null;

        if (!nativeTargetUrl) {
          const allQueries = buildTitleBatch(params.seriesTitle, params.alternativeTitles);
          const candidateMangas: SourceMangaResult[] = [];
          for (const candidateQ of allQueries.slice(0, 3)) {
            const pageRes = await searchBridgeSource({
              sourceId: bridgeId,
              packageName: bridgeSource.packageName,
              query: candidateQ,
              page: 1,
            });
            for (const m of pageRes.mangas ?? []) {
              if (!m?.title || (!m.fullUrl && !m.url)) continue;
              const abs = m.fullUrl || toAbsoluteUrl(m.url, nativeBase);
              candidateMangas.push({
                id: m.url || abs,
                title: m.title.trim(),
                url: abs,
                coverUrl: m.thumbnailUrl ? toAbsoluteUrl(m.thumbnailUrl, nativeBase) : null,
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                lang: bridgeSource.lang || ctx.lang,
                baseUrl: nativeBase,
              });
            }
            if (candidateMangas.length > 0) break;
          }

          let best: { item: SourceMangaResult; score: number } | null = null;
          for (const item of candidateMangas) {
            let sc = scoreTitleMatch(params.seriesTitle, item.title);
            for (const q of allQueries) {
              sc = Math.max(sc, scoreTitleMatch(q, item.title));
            }
            if (!best || sc > best.score) {
              best = { item, score: sc };
            }
          }
          if (best && best.score >= 20) {
            matchedManga = best.item;
            nativeTargetUrl = best.item.url;
          }
        }

        if (nativeTargetUrl) {
          const nativeRes = await getBridgeChapterList({
            sourceId: bridgeId,
            packageName: bridgeSource.packageName,
            mangaUrl: nativeTargetUrl,
            mangaTitle: params.seriesTitle,
          });
          const mappedChapters: ChapterInfo[] = (nativeRes.chapters ?? [])
            .filter((ch) => Boolean(ch?.url || ch?.fullUrl))
            .map((ch) => {
              const chUrl = ch.fullUrl || toAbsoluteUrl(ch.url, nativeBase);
              const num =
                typeof ch.chapterNumber === 'number' && Number.isFinite(ch.chapterNumber) && ch.chapterNumber >= 0
                  ? ch.chapterNumber
                  : parseChapterNumber(ch.name || '');
              const dateStr =
                typeof ch.dateUpload === 'number' && ch.dateUpload > 0
                  ? new Date(ch.dateUpload).toISOString().slice(0, 10)
                  : 'Disponible';
              return {
                id: `${ctx.sourceId}:${ch.url || chUrl}`,
                number: num,
                title: ch.name || (num > 0 ? `Capítulo ${num}` : 'Capítulo'),
                url: chUrl,
                date: dateStr,
                group: ch.scanlator || bridgeSource.name || ctx.name,
                lang: bridgeSource.lang || ctx.lang,
                sourceId: ctx.sourceId,
                sourceName: ctx.name,
                baseUrl: nativeBase,
              };
            });

          if (mappedChapters.length > 0) {
            console.log(
              `[Extension] Response time: ${Date.now() - chapStart} ms (BakalistBridge chapters) -> ${ctx.name} (${mappedChapters.length})`,
            );
            return returnChapters({
              sourceId: ctx.sourceId,
              sourceName: ctx.name,
              baseUrl: nativeBase,
              matchedManga,
              chapters: mappedChapters,
            });
          }
        }
      }
    } catch (bridgeErr) {
      const errMsg = bridgeErr instanceof Error ? bridgeErr.message : String(bridgeErr || '');
      console.debug(`[BakalistBridge] Native chapters unavailable for ${ctx.name}, falling back to JS scraper:`, errMsg);
    }
  }

  try {
    const normalizeZonaTmoTarget = (rawUrl: string): string => {
      if (ctx.adapterId !== 'zonatmo') return rawUrl;
      try {
        const parsed = new URL(rawUrl);
        if (DEAD_ZONATMO_HOSTS.has(parsed.hostname.toLowerCase())) {
          const liveBase = new URL(ctx.baseUrl.startsWith('http') ? ctx.baseUrl : ZONATMO_DOMAINS[0]);
          parsed.protocol = liveBase.protocol;
          parsed.hostname = liveBase.hostname;
          parsed.port = liveBase.port;
          return parsed.toString();
        }
      } catch {
        // Keep rawUrl
      }
      return rawUrl;
    };

    let targetMangaUrl = params.mangaUrl ? normalizeZonaTmoTarget(params.mangaUrl) : undefined;
    let matchedManga: SourceMangaResult | null = null;

    if (!targetMangaUrl) {
      const searchRes = await searchSourceDirect({
        sourceId: ctx.sourceId,
        baseUrl: ctx.baseUrl,
        query: params.seriesTitle,
        alternativeTitles: params.alternativeTitles,
        customHeaders: ctx.headers,
      });
      if (
        searchRes.results.length === 0 &&
        searchRes.error &&
        (searchRes.requiresHeaders ||
          searchRes.status === 'dns' ||
          searchRes.status === 'error')
      ) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga: null,
          chapters: [],
          requiresHeaders: Boolean(searchRes.requiresHeaders),
          error: searchRes.error,
        };
      }
      const allQueries = buildTitleBatch(params.seriesTitle, params.alternativeTitles);
      let best: { item: SourceMangaResult; score: number } | null = null;
      for (const item of searchRes.results) {
        let sc = scoreTitleMatch(params.seriesTitle, item.title);
        for (const q of allQueries) {
          sc = Math.max(sc, scoreTitleMatch(q, item.title));
        }
        if (!best || sc > best.score) {
          best = { item, score: sc };
        }
      }

      if (!best || best.score < 20) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga: null,
          chapters: [],
          error: `No se encontró "${params.seriesTitle}" automáticamente en ${ctx.name}. Usa el buscador manual de fuente.`,
        };
      }
      matchedManga = best.item;
      targetMangaUrl = normalizeZonaTmoTarget(best.item.url);
    }

    if (ctx.adapterId === 'mangadex') {
      const uuidMatch = targetMangaUrl.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      const mangaUuid = uuidMatch?.[1] || matchedManga?.id;
      if (!mangaUuid) {
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga,
          chapters: [],
          error: 'No se pudo resolver el UUID de MangaDex.',
        };
      }
      const feedUrl =
        `https://api.mangadex.org/manga/${encodeURIComponent(mangaUuid)}/feed` +
        `?limit=500&order[chapter]=desc&includes[]=scanlation_group&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`;
      const res = await fetchMangaDexApiDirect(feedUrl, ctx.headers, 30000);
      const text = res.text;
      if (looksLikeChallenge(res.status, text)) {
        const blocked = buildBlockedHttpOutcome(res.status, ctx);
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga,
          chapters: [],
          requiresHeaders: blocked.requiresHeaders,
          error: blocked.error,
        };
      }
      type MdFeedEntry = {
        id: string;
        attributes?: {
          chapter?: string | null;
          volume?: string | null;
          title?: string | null;
          translatedLanguage?: string | null;
          publishAt?: string | null;
          readableAt?: string | null;
          pages?: number;
        };
        relationships?: Array<{ type?: string; attributes?: { name?: string } }>;
      };
      const json = JSON.parse(text) as {
        total?: number;
        data?: MdFeedEntry[];
      };

      const feedMap = new Map<string, MdFeedEntry>();
      for (const item of json.data ?? []) {
        if (item?.id) feedMap.set(item.id, item);
      }

      if ((json.total ?? 0) > 500) {
        try {
          const esRes = await fetchMangaDexApiDirect(
            `https://api.mangadex.org/manga/${encodeURIComponent(mangaUuid)}/feed` +
              `?limit=500&translatedLanguage[]=es&translatedLanguage[]=es-la&order[chapter]=desc&includes[]=scanlation_group` +
              `&contentRating[]=safe&contentRating[]=suggestive&contentRating[]=erotica&contentRating[]=pornographic`,
            ctx.headers,
            20000,
          );
          if (esRes.ok) {
            const esJson = JSON.parse(esRes.text) as { data?: MdFeedEntry[] };
            for (const item of esJson.data ?? []) {
              if (item?.id) feedMap.set(item.id, item);
            }
          }
        } catch {
          // Optional extra Spanish page fetch
        }
      }

      const chapters: ChapterInfo[] = Array.from(feedMap.values())
        .filter((ch) => Boolean(ch?.id) && (ch.attributes?.pages ?? 1) > 0)
        .map((ch) => {
          const attr = ch.attributes ?? {};
          const chNumStr = attr.chapter || '0';
          const num = parseChapterNumber(chNumStr);
          const groupName =
            ch.relationships?.find((r) => r.type === 'scanlation_group')?.attributes?.name || 'MangaDex';
          const chLang = (attr.translatedLanguage || 'en').toLowerCase();
          const titleSuffix = attr.title ? ` · ${attr.title}` : '';
          return {
            id: ch.id,
            number: num,
            title: `Cap. ${chNumStr}${titleSuffix} [${chLang.toUpperCase()}]`,
            url: `https://mangadex.org/chapter/${ch.id}`,
            date: (attr.readableAt || attr.publishAt || '').slice(0, 10) || 'Disponible',
            group: groupName,
            lang: chLang,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: ctx.baseUrl,
          };
        });
      chapters.sort((a, b) => {
        if (b.number !== a.number) return b.number - a.number;
        const aEs = a.lang?.startsWith('es') ? 1 : 0;
        const bEs = b.lang?.startsWith('es') ? 1 : 0;
        return bEs - aEs;
      });
      return returnChapters({
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        matchedManga,
        chapters,
        error: chapters.length === 0 ? 'MangaDex no devolvió capítulos alojados directamente para esta serie.' : undefined,
      });
    }

    if (ctx.adapterId === 'weebcentral') {
      const idMatch = targetMangaUrl.match(/\/series\/([^/?#]+)/);
      const seriesSlugId = idMatch?.[1];
      const listUrl = seriesSlugId ? `${ctx.baseUrl}/series/${seriesSlugId}/full-chapter-list` : targetMangaUrl;
      const res = await fetchWithRealisticRetryDirect(listUrl, ctx.baseUrl, ctx.headers, 30000);
      const html = res.text;
      if (looksLikeChallenge(res.status, html)) {
        const blocked = buildBlockedHttpOutcome(res.status, ctx);
        return {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          matchedManga,
          chapters: [],
          requiresHeaders: blocked.requiresHeaders,
          error: blocked.error,
        };
      }
      const chapters: ChapterInfo[] = [];
      const seen = new Set<string>();
      const chRegex =
        /<a[^>]+href="((?:https:\/\/weebcentral\.com)?\/chapters\/([^"/?#]+))"[^>]*>([\s\S]*?)<\/a>/gi;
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
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      return returnChapters({ sourceId: ctx.sourceId, sourceName: ctx.name, baseUrl: ctx.baseUrl, matchedManga, chapters });
    }

    const chapterSpaOptions: DirectSpaOptions | undefined =
      ctx.adapterId === 'zonatmo'
        ? {
            waitForSelector:
              '.upload-link, .chapter-list, .chapter-item, [class*="chapter"], a[href*="view_uploads"], a[href*="/leer/"]',
            waitForTimeoutMs: 5000,
            preferWebView: true,
          }
        : undefined;
    const res = await fetchWithRealisticRetryDirect(
      targetMangaUrl,
      ctx.baseUrl,
      ctx.headers,
      30000,
      undefined,
      'GET',
      undefined,
      undefined,
      chapterSpaOptions,
    );
    const html = res.text;
    if (looksLikeChallenge(res.status, html)) {
      const blocked = buildBlockedHttpOutcome(res.status, ctx);
      return {
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        matchedManga,
        chapters: [],
        requiresHeaders: blocked.requiresHeaders,
        error: blocked.error,
      };
    }

    const chapters: ChapterInfo[] = [];
    const seen = new Set<string>();

    if (ctx.adapterId === 'mangasin') {
      const usaMatch = html.match(/(?:const|var|let)\s+UsaPoncho\s*=\s*("(?:[^"\\]|\\.)*"|'(?:[^'\\]|\\.)*')\s*;/);
      if (usaMatch?.[1]) {
        const rawLiteral = usaMatch[1];
        let encryptedStr = rawLiteral;
        try {
          encryptedStr = JSON.parse(
            rawLiteral.startsWith("'") ? `"${rawLiteral.slice(1, -1).replace(/"/g, '\\"')}"` : rawLiteral,
          );
        } catch {
          encryptedStr = rawLiteral.slice(1, -1);
        }

        let key = await fetchMangasInKeyDirect(ctx.baseUrl, ctx.headers, false);
        let decodedItems: Awaited<ReturnType<typeof decryptMangasInPayloadDirect>> = [];
        if (key) {
          try {
            decodedItems = await decryptMangasInPayloadDirect(encryptedStr, key);
          } catch {
            key = await fetchMangasInKeyDirect(ctx.baseUrl, ctx.headers, true);
            if (key) {
              try {
                decodedItems = await decryptMangasInPayloadDirect(encryptedStr, key);
              } catch {
                decodedItems = [];
              }
            }
          }
        }

        const cleanBaseSeries = targetMangaUrl.replace(/\/+$/, '');
        for (const item of decodedItems) {
          const slug = String(item.slug ?? item.number ?? item.id ?? '').trim();
          if (!slug) continue;
          const chUrl = `${cleanBaseSeries}/${slug}`;
          if (seen.has(chUrl)) continue;
          seen.add(chUrl);
          const rawNum = item.number != null ? String(item.number) : slug;
          const num = parseChapterNumber(rawNum);
          const subName = typeof item.name === 'string' ? item.name.trim() : '';
          const title = subName ? `Cap. ${rawNum} · ${subName}` : `Capítulo ${rawNum}`;
          chapters.push({
            id: String(item.id ?? slug),
            number: num,
            title,
            url: chUrl,
            date: item.created_at ? String(item.created_at).slice(0, 10) : 'Disponible',
            group: 'Mangas.in',
            lang: 'es',
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: ctx.baseUrl,
          });
        }
      }

      if (chapters.length === 0) {
        const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
        const escapedPath = seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
        const chRegex = new RegExp(`href="(https?:\\/\\/[^"]*${escapedPath}\\/([^"?#]+))"`, 'gi');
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
            group: 'Mangas.in',
            lang: 'es',
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: ctx.baseUrl,
          });
        }
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'eternalmangas') {
      const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
      const chRegex = new RegExp(
        `href="(https:\\/\\/eternalmangas\\.org${seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/([^"?#]+))"`,
        'gi',
      );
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
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'anzmanga') {
      const seriesPath = new URL(targetMangaUrl).pathname.replace(/\/+$/, '');
      const chRegex = new RegExp(
        `href="(https?:\\/\\/[^"]*${seriesPath.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}\\/([^"?#]+))"`,
        'gi',
      );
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
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'visormanga') {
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
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
      chapters.sort((a, b) => b.number - a.number);
    } else if (ctx.adapterId === 'mangapill') {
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
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
        });
      }
    } else {
      const spaCfg = ctx.adapterId === 'zonatmo' ? extractSpaSiteConfig(html) : null;
      if (spaCfg?.apiUrl) {
        try {
          const slug = new URL(targetMangaUrl).pathname.split('/').filter(Boolean).pop() || '';
          if (slug) {
            const originDomain = new URL(targetMangaUrl).origin;
            const chApiUrl = `${spaCfg.apiUrl}/single/manga/${encodeURIComponent(slug)}/chapters?page=1&postsPerPage=300&order=desc`;
            const chRes = await fetchWithRealisticRetryDirect(
              chApiUrl,
              originDomain,
              ctx.headers,
              20000,
              { 'X-App': 'manga', Accept: 'application/json', Referer: targetMangaUrl },
            );
            if (chRes.ok) {
              const chJson = JSON.parse(chRes.text) as {
                data?: {
                  items?: Array<{
                    _id?: string | number;
                    id?: string | number;
                    slug?: string;
                    number?: string | number;
                    chapter_number?: string | number;
                    title?: string;
                    name?: string;
                    created_at?: string;
                    url?: string;
                  }>;
                };
              };
              for (const item of chJson.data?.items ?? []) {
                const chSlug = String(item.slug || item._id || item.id || '').trim();
                const rawUrl = item.url || (chSlug ? `${originDomain}/leer/${slug}/${chSlug}` : '');
                if (!rawUrl || seen.has(rawUrl)) continue;
                seen.add(rawUrl);
                const rawNum = String(item.number ?? item.chapter_number ?? chSlug);
                const num = parseChapterNumber(rawNum);
                const label =
                  (item.title || item.name || '').trim() ||
                  (num > 0 ? `Capítulo ${num}` : `Capítulo ${rawNum}`);
                chapters.push({
                  id: String(item._id ?? item.id ?? rawUrl),
                  number: num,
                  title: label,
                  url: rawUrl.startsWith('http') ? rawUrl : toAbsoluteUrl(rawUrl, originDomain),
                  date: item.created_at ? String(item.created_at).slice(0, 10) : 'Disponible',
                  group: ctx.name,
                  lang: ctx.lang,
                  sourceId: ctx.sourceId,
                  sourceName: ctx.name,
                  baseUrl: ctx.baseUrl,
                });
              }
            }
          }
        } catch {
          // Fall back to HTML chapter extraction
        }
      }

      if (chapters.length === 0) {
        const extracted = extractChaptersFromHtml(html, targetMangaUrl, {
          sourceId: ctx.sourceId,
          name: ctx.name,
          lang: ctx.lang,
          baseUrl: ctx.baseUrl,
        });
        chapters.push(...extracted);
      }

      if (chapters.length === 0) {
        const madara = detectMadaraAjaxCandidates(html, targetMangaUrl, ctx.baseUrl);
        try {
          const ajaxRes = await fetchWithRealisticRetryDirect(
            madara.ajaxChaptersUrl,
            ctx.baseUrl,
            ctx.headers,
            30000,
            { 'X-Requested-With': 'XMLHttpRequest', Referer: targetMangaUrl },
            'POST',
          );
          if (ajaxRes.ok && ajaxRes.text && !looksLikeChallenge(ajaxRes.status, ajaxRes.text)) {
            chapters.push(
              ...extractChaptersFromHtml(ajaxRes.text, targetMangaUrl, {
                sourceId: ctx.sourceId,
                name: ctx.name,
                lang: ctx.lang,
                baseUrl: ctx.baseUrl,
              }),
            );
          }
        } catch {
          // Optional WP-Madara /ajax/chapters/ fallback
        }

        if (chapters.length === 0 && madara.mangaPostId) {
          try {
            const adminRes = await fetchWithRealisticRetryDirect(
              madara.adminAjaxUrl,
              ctx.baseUrl,
              ctx.headers,
              30000,
              {
                'X-Requested-With': 'XMLHttpRequest',
                'Content-Type': 'application/x-www-form-urlencoded; charset=UTF-8',
                Referer: targetMangaUrl,
              },
              'POST',
              `action=manga_get_chapters&manga=${encodeURIComponent(madara.mangaPostId)}`,
            );
            if (adminRes.ok && adminRes.text && !looksLikeChallenge(adminRes.status, adminRes.text)) {
              chapters.push(
                ...extractChaptersFromHtml(adminRes.text, targetMangaUrl, {
                  sourceId: ctx.sourceId,
                  name: ctx.name,
                  lang: ctx.lang,
                  baseUrl: ctx.baseUrl,
                }),
              );
            }
          } catch {
            // Optional WP-Madara admin-ajax.php fallback
          }
        }
      }
    }

    return returnChapters({
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      matchedManga,
      chapters,
      error:
        chapters.length === 0
          ? `La serie se encontró en ${ctx.name}, pero no se detectaron capítulos públicos.`
          : undefined,
    });
  } catch (err) {
    const classified = classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl);
    return {
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      matchedManga: null,
      chapters: [],
      error: classified.error,
    };
  }
}

function hasInvalidMangaDexPageUrls(
  sourceId: string,
  sourceName: string,
  urls: string[],
): boolean {
  const isMd =
    sourceId.toLowerCase().includes('mangadex') ||
    sourceName.toLowerCase().includes('mangadex');
  if (!isMd) return false;
  return urls.some((u) => {
    const lower = u.toLowerCase();
    return (
      (!lower.startsWith('http://') && !lower.startsWith('https://')) ||
      lower.includes('api.mangadex.org/') ||
      lower.includes('mangadex.org/chapter/') ||
      lower.includes('mangadex.org/title/') ||
      lower.includes('mangadex.org/data/') ||
      lower.includes('mangadex.org/data-saver/')
    );
  });
}

export async function fetchReaderPagesDirect(params: {
  sourceId: string;
  pkg?: string;
  apkPath?: string;
  sourceClassName?: string;
  nativeSourceId?: string;
  chapterUrl?: string;
  seriesId?: number;
  chapter?: number;
  baseUrl?: string;
  customHeaders?: SourceCustomHeaders;
  forceRefresh?: boolean;
}): Promise<ReaderPagesResult> {
  const ctx = resolveAdapterContext(params.sourceId, params.baseUrl, params.customHeaders);

  if (!params.chapterUrl || (!params.chapterUrl.startsWith('http') && !params.chapterUrl.startsWith('/'))) {
    return {
      pages: [],
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      error: 'Este capítulo no tiene URL de fuente real. Selecciona una fuente en Fuentes.',
    };
  }

  const pageCacheKey = `${ctx.sourceId}|${params.chapterUrl}`;
  const canCachePages = !params.customHeaders?.cookie?.trim();
  if (canCachePages && !params.forceRefresh) {
    const cached = clientPagesCache.get(pageCacheKey);
    if (cached && cached.expiresAt > Date.now()) {
      return cached.data;
    }
    if (cached) clientPagesCache.delete(pageCacheKey);
  }

  const storePages = (result: ReaderPagesResult): ReaderPagesResult => {
    if (canCachePages && result.pages.length > 0 && !result.requiresHeaders) {
      if (clientPagesCache.size >= 300) {
        const oldest = clientPagesCache.keys().next().value;
        if (oldest) clientPagesCache.delete(oldest);
      }
      clientPagesCache.set(pageCacheKey, {
        expiresAt: Date.now() + PAGES_CACHE_TTL_MS,
        data: result,
      });
    }
    return result;
  };

  const pagesStart = Date.now();
  if (isNativeExtensionRuntimeAvailable()) {
    try {
      const loaded = await ensureNativeRuntimeSourceLoaded({
        sourceId: ctx.sourceId,
        pkg: params.pkg,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
        apkPath: params.apkPath,
        sourceClassName: params.sourceClassName,
        nativeSourceId: params.nativeSourceId,
      });
      if (loaded) {
        console.log('[Extension] Pages method: NATIVE (DexClassLoader)', {
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          packageName: loaded.resolved.packageName,
        });
        const pagesRes = await getPagesFromNativeExtension(
          loaded.source.sourceId,
          params.chapterUrl,
          undefined,
          {
            packageName: loaded.resolved.packageName,
            apkPath: loaded.resolved.apkPath,
            className: loaded.resolved.sourceClassName,
          },
        );
        const nativeBase = pagesRes.baseUrl || loaded.source.baseUrl || ctx.baseUrl;
        const pageUrls = (pagesRes.pages ?? [])
          .map((p) => (p.imageUrl || p.pageUrl || '').trim())
          .filter(Boolean)
          .map((u) => (u.startsWith('http') ? u : toAbsoluteUrl(u, nativeBase)));

        if (pageUrls.length > 0 && !hasInvalidMangaDexPageUrls(ctx.sourceId, ctx.name, pageUrls)) {
          console.log(
            `[Extension] Response time: ${Date.now() - pagesStart} ms (NATIVE pages) -> ${ctx.name} (${pageUrls.length} pages)`,
          );
          return storePages({
            pages: pageUrls,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: nativeBase,
            headers: pagesRes.headers,
            runtime: 'native',
            isFallback: false,
          });
        }
      }
      console.log('[Extension] Pages method: JS SCRAPER (No APK installed or 0 native pages)', ctx.name);
    } catch (nativeErr) {
      const errMsg = nativeErr instanceof Error ? nativeErr.message : String(nativeErr || '');
      markNativeRuntimeFailed(params.pkg || ctx.sourceId, errMsg, params.pkg, ctx.name);
      console.debug(`[Native] Native pages unavailable for ${ctx.name}, falling back to JS scraper:`, errMsg);
    }
  } else if (isBakalistBridgeAvailable()) {
    try {
      const bridgeSource = await findMatchingBridgeSource({
        sourceId: ctx.sourceId,
        nativeSourceId: params.nativeSourceId,
        pkg: params.pkg,
        sourceName: ctx.name,
        lang: ctx.lang,
        baseUrl: ctx.baseUrl,
      });

      if (bridgeSource) {
        const pagesRes = await getBridgePageList({
          sourceId: bridgeSource.id || bridgeSource.sourceId,
          packageName: bridgeSource.packageName,
          chapterUrl: params.chapterUrl,
        });
        const nativeBase = pagesRes.baseUrl || bridgeSource.baseUrl || ctx.baseUrl;
        const pageUrls = (pagesRes.pages ?? [])
          .map((p) => (p.imageUrl || p.pageUrl || p.url || '').trim())
          .filter(Boolean)
          .map((u) => (u.startsWith('http') ? u : toAbsoluteUrl(u, nativeBase)));

        if (pageUrls.length > 0 && !hasInvalidMangaDexPageUrls(ctx.sourceId, ctx.name, pageUrls)) {
          console.log(
            `[Extension] Response time: ${Date.now() - pagesStart} ms (BakalistBridge pages) -> ${ctx.name} (${pageUrls.length} pages)`,
          );
          return storePages({
            pages: pageUrls,
            sourceId: ctx.sourceId,
            sourceName: ctx.name,
            baseUrl: nativeBase,
            headers: pagesRes.headers,
            runtime: 'native',
            isFallback: false,
          });
        }
      }
    } catch (bridgeErr) {
      const errMsg = bridgeErr instanceof Error ? bridgeErr.message : String(bridgeErr || '');
      console.debug(`[BakalistBridge] Native pages unavailable for ${ctx.name}, falling back to JS scraper:`, errMsg);
    }
  }

  try {
    if (ctx.adapterId === 'mangadex') {
      const uuidMatch = params.chapterUrl.match(/([0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12})/i);
      const chapterUuid = uuidMatch?.[1];
      if (!chapterUuid) {
        return {
          pages: [],
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          error: 'UUID de capítulo de MangaDex inválido.',
        };
      }
      const atHomeRes = await fetchMangaDexApiDirect(
        `https://api.mangadex.org/at-home/server/${encodeURIComponent(chapterUuid)}`,
        ctx.headers,
        30000,
      );
      const bodyText = atHomeRes.text;
      if (!atHomeRes.ok || looksLikeChallenge(atHomeRes.status, bodyText)) {
        const blocked = buildBlockedHttpOutcome(atHomeRes.status, ctx);
        return {
          pages: [],
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          requiresHeaders: atHomeRes.status === 429 ? false : atHomeRes.status === 403 || atHomeRes.status === 503,
          error: blocked.error,
        };
      }
      const json = JSON.parse(bodyText) as {
        baseUrl?: string;
        chapter?: { hash?: string; data?: string[]; dataSaver?: string[] };
      };
      const baseHost = (json.baseUrl || '').replace(/\/+$/, '');
      const hash = json.chapter?.hash || '';
      const files =
        json.chapter?.data && json.chapter.data.length > 0
          ? json.chapter.data.map((f) => `${baseHost}/data/${hash}/${f}`)
          : (json.chapter?.dataSaver ?? []).map((f) => `${baseHost}/data-saver/${hash}/${f}`);
      if (!baseHost || !hash || files.length === 0) {
        return {
          pages: [],
          sourceId: ctx.sourceId,
          sourceName: ctx.name,
          baseUrl: ctx.baseUrl,
          error: 'El capítulo de MangaDex no tiene páginas disponibles o es un enlace externo.',
        };
      }
      return storePages({
        pages: files,
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        isFallback: false,
      });
    }

    let targetUrl = params.chapterUrl;
    if (ctx.adapterId === 'zonatmo') {
      try {
        const parsed = new URL(targetUrl);
        if (DEAD_ZONATMO_HOSTS.has(parsed.hostname.toLowerCase())) {
          const liveBase = new URL(ctx.baseUrl.startsWith('http') ? ctx.baseUrl : ZONATMO_DOMAINS[0]);
          parsed.protocol = liveBase.protocol;
          parsed.hostname = liveBase.hostname;
          parsed.port = liveBase.port;
          targetUrl = parsed.toString();
        }
      } catch {
        // Keep targetUrl
      }
    }
    if (ctx.adapterId === 'weebcentral' && !targetUrl.includes('/images')) {
      targetUrl = `${targetUrl.replace(/\/+$/, '')}/images?is_prev=False&current_page=1&reading_style=long_strip`;
    }

    const readerSpaOptions: DirectSpaOptions | undefined =
      ctx.adapterId === 'zonatmo'
        ? {
            waitForSelector: 'img.viewer-image, #main-container img, .reading-content img',
            waitForTimeoutMs: 4000,
            preferWebView: true,
          }
        : undefined;
    const res = await fetchWithRealisticRetryDirect(
      targetUrl,
      ctx.baseUrl,
      ctx.headers,
      30000,
      undefined,
      'GET',
      undefined,
      undefined,
      readerSpaOptions,
    );
    const html = res.text;
    if (looksLikeChallenge(res.status, html)) {
      const blocked = buildBlockedHttpOutcome(res.status, ctx);
      return {
        pages: [],
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        requiresHeaders: blocked.requiresHeaders,
        error: blocked.error,
      };
    }

    const rawImages = extractReaderImagesFromHtml(html, {
      adapterId: ctx.adapterId,
      baseUrl: ctx.baseUrl,
    });

    if (rawImages.length === 0) {
      return {
        pages: [],
        sourceId: ctx.sourceId,
        sourceName: ctx.name,
        baseUrl: ctx.baseUrl,
        error: `No se encontraron imágenes de páginas en ${ctx.name} (puede usar visor protegido o requerir otra fuente).`,
      };
    }

    return storePages({
      pages: rawImages,
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      isFallback: false,
    });
  } catch (err) {
    const classified = classifyNetworkOrParseError(err, ctx.name, ctx.baseUrl);
    return {
      pages: [],
      sourceId: ctx.sourceId,
      sourceName: ctx.name,
      baseUrl: ctx.baseUrl,
      error: classified.error,
    };
  }
}
