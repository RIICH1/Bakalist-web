import { Capacitor, CapacitorHttp } from '@capacitor/core';

export class HttpStatusError extends Error {
  status: number;
  constructor(message: string, status: number) {
    super(message);
    this.name = 'HttpStatusError';
    this.status = status;
  }
}

export function isNativeRuntime(): boolean {
  if (typeof window === 'undefined') return false;
  try {
    if (Capacitor.isNativePlatform()) return true;
  } catch {
    // Fallback heuristic below
  }
  const proto = window.location.protocol;
  if (proto === 'capacitor:' || proto === 'ionic:' || proto === 'file:') return true;
  if (
    (window.location.hostname === 'localhost' || window.location.hostname === '127.0.0.1') &&
    !window.location.port
  ) {
    return true;
  }
  return false;
}

function extractMessageFromBody(raw: unknown, status: number, url: string): string {
  if (raw && typeof raw === 'object') {
    const obj = raw as { error?: string; reason?: string; message?: string };
    const msg = obj.error || obj.reason || obj.message;
    if (msg) return msg;
  }
  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return `HTTP ${status}`;
    if (/<!doctype|<html/i.test(trimmed)) {
      return `El servidor devolvió HTML (HTTP ${status}) en lugar de JSON (${url}).`;
    }
    try {
      const parsed = JSON.parse(trimmed) as { error?: string; reason?: string; message?: string };
      if (parsed.error || parsed.reason || parsed.message) {
        return parsed.error || parsed.reason || parsed.message || `HTTP ${status}`;
      }
    } catch {
      // Plain text error
    }
    return trimmed.slice(0, 220);
  }
  return `HTTP ${status}`;
}

export interface NativeRequestOptions {
  method?: 'GET' | 'POST' | 'PUT' | 'PATCH' | 'DELETE';
  headers?: Record<string, string>;
  body?: unknown;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function requestJson<T>(url: string, options: NativeRequestOptions = {}): Promise<T> {
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs ?? 30000;
  const headers: Record<string, string> = {
    Accept: 'application/json',
    ...options.headers,
  };
  if (options.body !== undefined && !headers['Content-Type']) {
    headers['Content-Type'] = 'application/json';
  }

  if (isNativeRuntime()) {
    let dataToSend = options.body;
    if (typeof dataToSend === 'string' && headers['Content-Type']?.includes('application/json')) {
      try {
        dataToSend = JSON.parse(dataToSend);
      } catch {
        // Keep raw string
      }
    }

    const res = await CapacitorHttp.request({
      url,
      method,
      headers,
      data: dataToSend,
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });

    if (res.status < 200 || res.status >= 300) {
      throw new HttpStatusError(extractMessageFromBody(res.data, res.status, url), res.status);
    }

    if (typeof res.data === 'string') {
      const trimmed = res.data.trim();
      if (!trimmed || /<!doctype|<html/i.test(trimmed)) {
        throw new HttpStatusError(
          `El servidor devolvió HTML en lugar de JSON (${url}).`,
          res.status,
        );
      }
      try {
        return JSON.parse(trimmed) as T;
      } catch {
        throw new HttpStatusError(`Respuesta JSON inválida desde ${url}.`, res.status);
      }
    }

    return res.data as T;
  }

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const bodyString =
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body);

    const res = await fetch(url, {
      method,
      headers,
      body: bodyString,
      signal: controller.signal,
    });

    const contentType = (res.headers.get('content-type') || '').toLowerCase();
    const isJson = contentType.includes('application/json') || contentType.includes('+json');

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new HttpStatusError(extractMessageFromBody(text, res.status, url), res.status);
    }

    if (!isJson) {
      const text = await res.text().catch(() => '');
      if (!text.trim() || /<!doctype|<html/i.test(text)) {
        throw new HttpStatusError(
          `El servidor devolvió HTML en lugar de JSON (${url}).`,
          res.status,
        );
      }
      try {
        return JSON.parse(text) as T;
      } catch {
        throw new HttpStatusError(
          `El servidor no devolvió JSON válido (${contentType || 'sin content-type'}).`,
          res.status,
        );
      }
    }

    return (await res.json()) as T;
  } catch (err) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (timedOut || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new HttpStatusError(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) en ${url}.`, 408);
    }
    throw err;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

function decodeBase64ToBytes(b64: string): Uint8Array {
  const clean = b64.replace(/\s+/g, '');
  const binary = atob(clean);
  const out = new Uint8Array(binary.length);
  for (let i = 0; i < binary.length; i++) {
    out[i] = binary.charCodeAt(i);
  }
  return out;
}

function rawResponseToBytes(data: unknown): Uint8Array {
  if (data instanceof Uint8Array) return data;
  if (data instanceof ArrayBuffer) return new Uint8Array(data);
  if (ArrayBuffer.isView(data)) {
    return new Uint8Array(data.buffer, data.byteOffset, data.byteLength);
  }
  if (data && typeof data === 'object') {
    return new TextEncoder().encode(JSON.stringify(data));
  }
  if (typeof data === 'string') {
    const trimmed = data.trimStart();
    if (trimmed.startsWith('{') || trimmed.startsWith('[') || trimmed.startsWith('<')) {
      return new TextEncoder().encode(data);
    }
    try {
      const clean = data.replace(/\s+/g, '');
      if (clean.length > 0 && clean.length % 4 === 0 && /^[A-Za-z0-9+/]+={0,2}$/.test(clean)) {
        return decodeBase64ToBytes(clean);
      }
    } catch {
      // Fall through to UTF-8 text encoding
    }
    return new TextEncoder().encode(data);
  }
  return new Uint8Array(0);
}

export async function requestBytes(
  url: string,
  options: NativeRequestOptions = {},
): Promise<Uint8Array> {
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs ?? 30000;
  const headers: Record<string, string> = {
    Accept: 'application/x-protobuf, application/octet-stream, application/json, text/plain, */*',
    ...options.headers,
  };

  if (isNativeRuntime()) {
    const nativeHeaders: Record<string, string> = {
      'User-Agent':
        'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36',
      ...headers,
    };
    const res = await CapacitorHttp.request({
      url,
      method,
      headers: nativeHeaders,
      responseType: 'arraybuffer',
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
    });

    if (res.status < 200 || res.status >= 300) {
      throw new HttpStatusError(extractMessageFromBody(res.data, res.status, url), res.status);
    }

    const bytes = rawResponseToBytes(res.data);
    if (bytes.length === 0) {
      throw new HttpStatusError(`Respuesta vacía desde ${url}.`, res.status);
    }
    const head = new TextDecoder().decode(bytes.subarray(0, 120));
    if (/<!doctype|<html/i.test(head)) {
      throw new HttpStatusError(
        `El repositorio devolvió HTML (HTTP ${res.status}) en lugar de índice (${url}).`,
        res.status,
      );
    }
    return bytes;
  }

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    const res = await fetch(url, {
      method,
      headers,
      signal: controller.signal,
    });

    if (!res.ok) {
      const text = await res.text().catch(() => '');
      throw new HttpStatusError(extractMessageFromBody(text, res.status, url), res.status);
    }

    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) {
      throw new HttpStatusError(`Respuesta vacía desde ${url}.`, res.status);
    }
    const head = new TextDecoder().decode(bytes.subarray(0, 120));
    if (/<!doctype|<html/i.test(head)) {
      throw new HttpStatusError(
        `El repositorio devolvió HTML (HTTP ${res.status}) en lugar de índice (${url}).`,
        res.status,
      );
    }
    return bytes;
  } catch (err) {
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new HttpStatusError(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al descargar ${url}.`,
        408,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}

export interface NativeTextResponse {
  status: number;
  ok: boolean;
  url: string;
  text: string;
  headers: Record<string, string>;
}

const FORBIDDEN_BROWSER_FETCH_HEADERS = new Set([
  'user-agent',
  'referer',
  'cookie',
  'origin',
  'host',
  'sec-fetch-dest',
  'sec-fetch-mode',
  'sec-fetch-site',
  'upgrade-insecure-requests',
]);

function filterFetchHeadersForWeb(headers: Record<string, string>): Record<string, string> {
  if (typeof window === 'undefined') {
    return headers;
  }
  const clean: Record<string, string> = {};
  for (const [k, v] of Object.entries(headers)) {
    if (!FORBIDDEN_BROWSER_FETCH_HEADERS.has(k.toLowerCase())) {
      clean[k] = v;
    }
  }
  return clean;
}

export async function requestText(
  url: string,
  options: NativeRequestOptions = {},
): Promise<NativeTextResponse> {
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs ?? 30000;
  const headers: Record<string, string> = {
    ...options.headers,
  };

  if (isNativeRuntime()) {
    let dataToSend = options.body;
    if (typeof dataToSend === 'string' && headers['Content-Type']?.includes('application/json')) {
      try {
        dataToSend = JSON.parse(dataToSend);
      } catch {
        // Keep raw string
      }
    }

    const res = await CapacitorHttp.request({
      url,
      method,
      headers,
      data: dataToSend,
      responseType: 'text',
      connectTimeout: timeoutMs,
      readTimeout: timeoutMs,
      disableRedirects: false,
    });

    const lowerHeaders: Record<string, string> = {};
    for (const [k, v] of Object.entries(res.headers || {})) {
      if (typeof v === 'string') lowerHeaders[k.toLowerCase()] = v;
    }

    const text =
      typeof res.data === 'string'
        ? res.data
        : res.data == null
          ? ''
          : JSON.stringify(res.data);

    return {
      status: res.status,
      ok: res.status >= 200 && res.status < 300,
      url: res.url || url,
      text,
      headers: lowerHeaders,
    };
  }

  if (options.signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }
  const controller = new AbortController();
  let timedOut = false;
  const onExternalAbort = () => controller.abort();
  options.signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => {
    timedOut = true;
    controller.abort();
  }, timeoutMs);
  try {
    const bodyString =
      options.body === undefined
        ? undefined
        : typeof options.body === 'string'
          ? options.body
          : JSON.stringify(options.body);

    const res = await fetch(url, {
      method,
      headers: filterFetchHeadersForWeb(headers),
      body: bodyString,
      redirect: 'follow',
      signal: controller.signal,
    });

    const lowerHeaders: Record<string, string> = {};
    res.headers.forEach((v, k) => {
      lowerHeaders[k.toLowerCase()] = v;
    });

    const text = await res.text();
    return {
      status: res.status,
      ok: res.ok,
      url: res.url || url,
      text,
      headers: lowerHeaders,
    };
  } catch (err) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    if (timedOut || (err instanceof DOMException && err.name === 'AbortError')) {
      throw new HttpStatusError(
        `Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) al conectar con ${url}.`,
        408,
      );
    }
    throw err;
  } finally {
    clearTimeout(timer);
    options.signal?.removeEventListener('abort', onExternalAbort);
  }
}

export interface DownloadedImageBytes {
  bytes: Uint8Array;
  mimeType: string;
}

export async function fetchImageBytes(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 20000,
  signal?: AbortSignal,
): Promise<DownloadedImageBytes | null> {
  if (!url) return null;
  if (signal?.aborted) {
    throw new DOMException('Aborted', 'AbortError');
  }

  let isMangaDexCdn = false;
  let isMangaUpdatesCdn = false;
  try {
    const parsedHost = new URL(url, typeof window !== 'undefined' ? window.location.origin : 'http://localhost').hostname.toLowerCase();
    isMangaDexCdn = parsedHost.includes('mangadex.org') || parsedHost.includes('mangadex.network');
    isMangaUpdatesCdn = parsedHost.includes('mangaupdates.com') || parsedHost.includes('s3.amazonaws.com');
  } catch {
    // Ignore parse error
  }

  if (isNativeRuntime()) {
    if (!url.startsWith('http://') && !url.startsWith('https://')) return null;
    try {
      const lowerIncoming = new Set(Object.keys(headers).map((k) => k.toLowerCase()));
      const nativeHeaders: Record<string, string> = {};
      if (!lowerIncoming.has('user-agent')) {
        nativeHeaders['User-Agent'] = isMangaDexCdn
          ? 'BakaList/1.0 (+https://github.com/RIICH1/Bakalist-web)'
          : 'Mozilla/5.0 (Linux; Android 14) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/131.0.0.0 Mobile Safari/537.36';
      }
      if (!lowerIncoming.has('accept')) {
        nativeHeaders.Accept = 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8';
      }
      if (!lowerIncoming.has('referer') && isMangaUpdatesCdn) {
        nativeHeaders.Referer = 'https://www.mangaupdates.com/';
      }
      for (const [k, v] of Object.entries(headers)) {
        if (isMangaDexCdn && k.toLowerCase() === 'referer') continue;
        if (k && v) nativeHeaders[k] = v;
      }
      const res = await CapacitorHttp.request({
        url,
        method: 'GET',
        headers: nativeHeaders,
        responseType: 'arraybuffer',
        connectTimeout: timeoutMs,
        readTimeout: timeoutMs,
        disableRedirects: false,
      });

      if (signal?.aborted) {
        throw new DOMException('Aborted', 'AbortError');
      }
      if (res.status < 200 || res.status >= 300) return null;

      let contentType = 'image/jpeg';
      for (const [k, v] of Object.entries(res.headers || {})) {
        if (k.toLowerCase() === 'content-type' && typeof v === 'string' && v.trim()) {
          contentType = v.split(';')[0].trim().toLowerCase();
          break;
        }
      }
      if (contentType.includes('text/html')) return null;

      const bytes = rawResponseToBytes(res.data);
      if (bytes.length === 0) return null;

      const head = new TextDecoder().decode(bytes.subarray(0, 80));
      if (/<!doctype|<html/i.test(head)) return null;

      return { bytes, mimeType: contentType || 'image/jpeg' };
    } catch (err) {
      if (signal?.aborted || (err instanceof DOMException && err.name === 'AbortError')) {
        throw new DOMException('Aborted', 'AbortError');
      }
      return null;
    }
  }

  const controller = new AbortController();
  const onExternalAbort = () => controller.abort();
  signal?.addEventListener('abort', onExternalAbort, { once: true });
  const timer = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const fetchHeaders = url.startsWith('/') ? {} : filterFetchHeadersForWeb({
      Accept: 'image/avif,image/webp,image/apng,image/*,*/*;q=0.8',
      ...headers,
    });
    const res = await fetch(url, {
      method: 'GET',
      headers: fetchHeaders,
      signal: controller.signal,
    });
    if (!res.ok) return null;

    const rawCt = res.headers.get('content-type') || 'image/jpeg';
    const contentType = rawCt.split(';')[0].trim().toLowerCase() || 'image/jpeg';
    if (contentType.includes('text/html')) return null;

    const bytes = new Uint8Array(await res.arrayBuffer());
    if (bytes.length === 0) return null;

    const head = new TextDecoder().decode(bytes.subarray(0, 80));
    if (/<!doctype|<html/i.test(head)) return null;

    return { bytes, mimeType: contentType };
  } catch (err) {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    return null;
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', onExternalAbort);
  }
}

let nativeImgInFlight = 0;
const nativeImgQueue: Array<() => void> = [];

function acquireNativeImgSlot(): Promise<void> {
  if (nativeImgInFlight < 6) {
    nativeImgInFlight += 1;
    return Promise.resolve();
  }
  return new Promise((resolve) => {
    nativeImgQueue.push(() => {
      nativeImgInFlight += 1;
      resolve();
    });
  });
}

function releaseNativeImgSlot(): void {
  nativeImgInFlight = Math.max(0, nativeImgInFlight - 1);
  const next = nativeImgQueue.shift();
  if (next) next();
}

export async function fetchNativeImageObjectUrl(
  url: string,
  headers: Record<string, string> = {},
  timeoutMs = 20000,
): Promise<string | null> {
  if (!isNativeRuntime()) return null;
  await acquireNativeImgSlot();
  try {
    const result = await fetchImageBytes(url, headers, timeoutMs);
    if (!result) return null;
    const safeBytes = new Uint8Array(result.bytes.byteLength);
    safeBytes.set(result.bytes);
    const blob = new Blob([safeBytes.buffer], { type: result.mimeType });
    return URL.createObjectURL(blob);
  } finally {
    releaseNativeImgSlot();
  }
}


