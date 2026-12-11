export type CooldownKind = 'rate_limit' | 'timeout' | 'cold_start';

export interface DomainCooldownEntry {
  kind: CooldownKind;
  message: string;
  expiresAt: number;
}

const ERROR_COOLDOWN_TTL_MS = 5 * 60 * 1000;
const DOMAIN_MIN_GAP_MS = 1500;

interface DomainQueueState {
  tail: Promise<void>;
  lastFinishedAt: number;
}

const domainQueues = new Map<string, DomainQueueState>();
const errorCooldowns = new Map<string, DomainCooldownEntry>();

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

export function sleepMs(ms: number): Promise<void> {
  return new Promise((resolve) => setTimeout(resolve, Math.max(0, ms)));
}

export function enqueueDomainRequest<T>(
  rawUrlOrHost: string,
  task: () => Promise<T>,
  minGapMs = DOMAIN_MIN_GAP_MS,
): Promise<T> {
  const host = extractDomainKey(rawUrlOrHost);
  let state = domainQueues.get(host);
  if (!state) {
    state = { tail: Promise.resolve(), lastFinishedAt: 0 };
    domainQueues.set(host, state);
  }

  const run = state.tail.then(async () => {
    const elapsed = Date.now() - state!.lastFinishedAt;
    if (state!.lastFinishedAt > 0 && elapsed < minGapMs) {
      await sleepMs(minGapMs - elapsed);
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

export function formatCooldownMessage(
  kind: CooldownKind,
  sourceName: string,
  remainingMs = ERROR_COOLDOWN_TTL_MS,
): string {
  const mins = Math.max(1, Math.ceil(remainingMs / 60000));
  if (kind === 'rate_limit') {
    return `Demasiadas peticiones en ${sourceName} (HTTP 429). Fuente bloqueada temporalmente, intenta en ${mins} min.`;
  }
  if (kind === 'cold_start') {
    return `Servidor iniciando, espera 30s e intenta de nuevo en ${sourceName}.`;
  }
  return `Fuente no disponible en ${sourceName} (bloqueo temporal de ${mins} min), reintenta más tarde.`;
}

export function getDomainCooldown(rawUrlOrHost: string): DomainCooldownEntry | null {
  const host = extractDomainKey(rawUrlOrHost);
  const entry = errorCooldowns.get(host);
  if (!entry) return null;
  if (entry.expiresAt <= Date.now()) {
    errorCooldowns.delete(host);
    return null;
  }
  return entry;
}

export function setDomainCooldown(
  rawUrlOrHost: string,
  kind: CooldownKind,
  sourceName: string,
  ttlMs = ERROR_COOLDOWN_TTL_MS,
): DomainCooldownEntry {
  const host = extractDomainKey(rawUrlOrHost);
  const entry: DomainCooldownEntry = {
    kind,
    message: formatCooldownMessage(kind, sourceName, ttlMs),
    expiresAt: Date.now() + ttlMs,
  };
  errorCooldowns.set(host, entry);
  return entry;
}

export function clearDomainCooldown(rawUrlOrHost: string): void {
  const host = extractDomainKey(rawUrlOrHost);
  errorCooldowns.delete(host);
}

export function clearAllDomainCooldowns(): void {
  errorCooldowns.clear();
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
    shouldAbortError?: (err: unknown) => boolean;
    maxRetryAfterMs?: number;
  } = {},
): Promise<T> {
  const maxRetries = options.maxRetries ?? 3;
  const maxRetryAfterMs = options.maxRetryAfterMs ?? 12000;

  let lastResponse: T | null = null;
  let lastError: unknown;

  for (let attempt = 0; attempt < maxRetries; attempt += 1) {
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
        if (parsedWait !== null && parsedWait > maxRetryAfterMs) {
          return res;
        }
        if (attempt < maxRetries - 1) {
          const waitMs = parsedWait !== null ? Math.min(maxRetryAfterMs, Math.max(1000, parsedWait)) : Math.pow(2, attempt) * 1000;
          await sleepMs(waitMs);
          continue;
        }
        return res;
      }
      return res;
    } catch (err) {
      lastError = err;
      if (options.shouldAbortError?.(err) || attempt >= maxRetries - 1) {
        throw err;
      }
      await sleepMs(Math.pow(2, attempt) * 1000);
    }
  }

  if (lastResponse) return lastResponse;
  throw lastError instanceof Error ? lastError : new Error('Error en petición con reintentos');
}
