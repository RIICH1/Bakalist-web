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
}

export async function requestJson<T>(url: string, options: NativeRequestOptions = {}): Promise<T> {
  const method = options.method || 'GET';
  const timeoutMs = options.timeoutMs ?? 15000;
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

  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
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
    if (err instanceof DOMException && err.name === 'AbortError') {
      throw new HttpStatusError(`Tiempo de espera agotado (${Math.round(timeoutMs / 1000)}s) en ${url}.`, 408);
    }
    throw err;
  } finally {
    clearTimeout(timer);
  }
}
