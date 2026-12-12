export type SourceErrorKind =
  | 'rate_limit'
  | 'timeout'
  | 'cold_start'
  | 'cloudflare'
  | 'dns'
  | 'network';

export interface SourceErrorLogEntry {
  sourceId: string;
  host: string;
  kind: SourceErrorKind;
  error: string;
  mangaId?: string;
  timestamp: number;
}

const DOMAIN_MIN_GAP_MS = 1500;
const MAX_ERROR_LOG_ENTRIES = 100;
export const DEFAULT_RETRY_BACKOFF_MS = [3000, 6000, 12000] as const;

interface DomainQueueState {
  tail: Promise<void>;
  lastFinishedAt: number;
}

const domainQueues = new Map<string, DomainQueueState>();
const sourceErrorLogs: SourceErrorLogEntry[] = [];

export function extractDomainKey(rawUrlOrHost: string): string {
  const trimmed = (rawUrlOrHost || '').trim();
  if (!trimmed) return 'unknown';
  try {
    const parsed = trimmed.includes('://') ? new URL(trimmed) : new URL(`https://${trimmed}`);
    return parsed.hostname.toLowerCase();
  } catch {
    return trimmed.toLowerCase();
  }
}

export function sleepMs(ms: number, signal?: AbortSignal): Promise<void> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  const wait = Math.max(0, ms);
  if (wait === 0) return Promise.resolve();
  return new Promise((resolve, reject) => {
    const onAbort = () => {
      clearTimeout(timer);
      reject(new DOMException('Aborted', 'AbortError'));
    };
    const timer = setTimeout(() => {
      signal?.removeEventListener('abort', onAbort);
      resolve();
    }, wait);
    signal?.addEventListener('abort', onAbort, { once: true });
  });
}

export function enqueueDomainRequest<T>(
  rawUrlOrHost: string,
  task: () => Promise<T>,
  minGapMs = DOMAIN_MIN_GAP_MS,
  signal?: AbortSignal,
): Promise<T> {
  if (signal?.aborted) {
    return Promise.reject(new DOMException('Aborted', 'AbortError'));
  }
  const host = extractDomainKey(rawUrlOrHost);
  let state = domainQueues.get(host);
  if (!state) {
    state = { tail: Promise.resolve(), lastFinishedAt: 0 };
    domainQueues.set(host, state);
  }

  const run = state.tail.then(async () => {
    if (signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const elapsed = Date.now() - state!.lastFinishedAt;
    if (state!.lastFinishedAt > 0 && elapsed < minGapMs) {
      await sleepMs(minGapMs - elapsed, signal);
    }
    try {
      return await task();
    } finally {
      state!.lastFinishedAt = Date.now();
    }
  });

  state.tail = run.then(
    () => undefined,
    () => undefined,
  );

  return run;
}

/**
 * Records a non-blocking informational error log for diagnostics.
 * Never blocks future requests or retries on the source or domain.
 */
export function logSourceError(entry: Omit<SourceErrorLogEntry, 'timestamp'>): SourceErrorLogEntry {
  const full: SourceErrorLogEntry = {
    ...entry,
    host: extractDomainKey(entry.host),
    timestamp: Date.now(),
  };
  sourceErrorLogs.push(full);
  if (sourceErrorLogs.length > MAX_ERROR_LOG_ENTRIES) {
    sourceErrorLogs.splice(0, sourceErrorLogs.length - MAX_ERROR_LOG_ENTRIES);
  }
  return full;
}

export function getSourceErrorLogs(sourceId?: string): SourceErrorLogEntry[] {
  if (!sourceId) return [...sourceErrorLogs];
  return sourceErrorLogs.filter((entry) => entry.sourceId === sourceId);
}

export function clearSourceErrorLogs(): void {
  sourceErrorLogs.length = 0;
}

export function parseRetryAfterMs(retryAfterHeader?: string | null): number | null {
  if (!retryAfterHeader) return null;
  const trimmed = retryAfterHeader.trim();
  if (!trimmed) return null;
  const secs = Number(trimmed);
  if (Number.isFinite(secs) && secs >= 0) {
    return Math.round(secs * 1000);
  }
  const dateMs = Date.parse(trimmed);
  if (Number.isFinite(dateMs)) {
    return Math.max(0, dateMs - Date.now());
  }
  return null;
}

export function isAbortError(err: unknown): boolean {
  const anyErr = err as { name?: string; message?: string };
  if (anyErr?.name === 'AbortError') return true;
  const msg = String(anyErr?.message || '').toLowerCase();
  return msg === 'aborted' || msg.includes('the user aborted a request');
}

export function isTimeoutErrorLike(err: unknown): boolean {
  const anyErr = err as { name?: string; message?: string; status?: number; cause?: { message?: string } };
  if (anyErr?.status === 408) return true;
  if (anyErr?.name === 'AbortError') return true;
  const msg = String(anyErr?.cause?.message || anyErr?.message || '').toLowerCase();
  return msg.includes('timeout') || msg.includes('timed out') || msg.includes('abort') || msg.includes('agotado');
}

export async function runWithBackoffRetry<T extends { status: number; headers?: Record<string, string> | Headers }>(
  attemptFn: (attempt: number) => Promise<T>,
  options: {
    maxRetries?: number;
    backoffDelaysMs?: readonly number[];
    shouldAbortError?: (err: unknown) => boolean;
    maxRetryAfterMs?: number;
    signal?: AbortSignal;
  } = {},
): Promise<T> {
  const backoffDelaysMs = options.backoffDelaysMs ?? DEFAULT_RETRY_BACKOFF_MS;
  const maxRetries = options.maxRetries ?? backoffDelaysMs.length + 1;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 12000;

  let lastResponse: T | null = null;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
    if (options.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const defaultDelay =
      backoffDelaysMs[Math.min(attempt, backoffDelaysMs.length - 1)] ?? 3000 * Math.pow(2, attempt);

    try {
      const res = await attemptFn(attempt);
      lastResponse = res;
      if (res.status === 429) {
        let retryAfterVal: string | null = null;
        if (res.headers instanceof Headers) {
          retryAfterVal = res.headers.get('Retry-After');
        } else if (res.headers && typeof res.headers === 'object') {
          const foundKey = Object.keys(res.headers).find((k) => k.toLowerCase() === 'retry-after');
          if (foundKey) retryAfterVal = res.headers[foundKey];
        }
        const parsedWait = parseRetryAfterMs(retryAfterVal);
        if (attempt < maxRetries - 1) {
          const waitMs =
            parsedWait !== null
              ? Math.min(maxRetryAfterMs, Math.max(defaultDelay, parsedWait))
              : defaultDelay;
          await sleepMs(waitMs, options.signal);
          continue;
        }
        return res;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (options.signal?.aborted || options.shouldAbortError?.(err) || attempt >= maxRetries - 1) {
        throw err;
      }
      await sleepMs(defaultDelay, options.signal);
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error('Error en petición con reintentos');
}
