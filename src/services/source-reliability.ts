import { useSyncExternalStore } from 'react';

export const AUTO_DISABLE_FAILURE_THRESHOLD = 3;
export const AUTO_DISABLED_MESSAGE = 'Fuente desactivada (3 fallos)';
const SOURCE_RELIABILITY_STORAGE_KEY = 'bakalist_source_reliability_v1';

export interface SourceReliabilityRecord {
  sourceId: string;
  attempts: number;
  successCount: number;
  resultHitCount: number;
  failCount: number;
  consecutiveFailures: number;
  disabled: boolean;
  disabledAt?: number;
  disabledReason?: string;
  avgDurationMs: number;
  lastDurationMs?: number;
  lastSuccessAt?: number;
  lastErrorAt?: number;
  lastError?: string;
}

type Listener = () => void;

const reliabilityMap = new Map<string, SourceReliabilityRecord>();
const listeners = new Set<Listener>();
let snapshotVersion = 0;
let cachedSnapshot: Record<string, SourceReliabilityRecord> = {};

function rebuildSnapshot(): void {
  const next: Record<string, SourceReliabilityRecord> = {};
  for (const [id, rec] of reliabilityMap.entries()) {
    next[id] = { ...rec };
  }
  cachedSnapshot = next;
}

function hydrateFromStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    const raw = localStorage.getItem(SOURCE_RELIABILITY_STORAGE_KEY);
    if (!raw) return;
    const parsed = JSON.parse(raw) as Record<string, SourceReliabilityRecord>;
    if (!parsed || typeof parsed !== 'object') return;
    for (const [sourceId, rec] of Object.entries(parsed)) {
      if (!rec || typeof rec !== 'object') continue;
      reliabilityMap.set(sourceId, {
        sourceId,
        attempts: Number(rec.attempts) || 0,
        successCount: Number(rec.successCount) || 0,
        resultHitCount: Number(rec.resultHitCount) || 0,
        failCount: Number(rec.failCount) || 0,
        consecutiveFailures: Number(rec.consecutiveFailures) || 0,
        disabled: Boolean(rec.disabled),
        disabledAt: typeof rec.disabledAt === 'number' ? rec.disabledAt : undefined,
        disabledReason: rec.disabledReason,
        avgDurationMs: Number(rec.avgDurationMs) || 0,
        lastDurationMs: typeof rec.lastDurationMs === 'number' ? rec.lastDurationMs : undefined,
        lastSuccessAt: typeof rec.lastSuccessAt === 'number' ? rec.lastSuccessAt : undefined,
        lastErrorAt: typeof rec.lastErrorAt === 'number' ? rec.lastErrorAt : undefined,
        lastError: typeof rec.lastError === 'string' ? rec.lastError : undefined,
      });
    }
    rebuildSnapshot();
  } catch {
    // Ignore malformed storage
  }
}

function persistToStorage(): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(SOURCE_RELIABILITY_STORAGE_KEY, JSON.stringify(cachedSnapshot));
  } catch {
    // Ignore quota errors
  }
}

function notify(): void {
  snapshotVersion += 1;
  rebuildSnapshot();
  persistToStorage();
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber error
    }
  }
}

hydrateFromStorage();

function getOrCreateRecord(sourceId: string): SourceReliabilityRecord {
  const existing = reliabilityMap.get(sourceId);
  if (existing) return existing;
  return {
    sourceId,
    attempts: 0,
    successCount: 0,
    resultHitCount: 0,
    failCount: 0,
    consecutiveFailures: 0,
    disabled: false,
    avgDurationMs: 0,
  };
}

export function getSourceReliability(sourceId: string): SourceReliabilityRecord | undefined {
  return reliabilityMap.get(sourceId);
}

export function getAllSourceReliabilities(): Record<string, SourceReliabilityRecord> {
  return cachedSnapshot;
}

export function isSourceAutoDisabled(sourceId: string): boolean {
  const rec = reliabilityMap.get(sourceId);
  return Boolean(rec?.disabled);
}

export function recordSourceSuccess(
  sourceId: string,
  resultsCount: number,
  durationMs: number,
): SourceReliabilityRecord {
  const prev = getOrCreateRecord(sourceId);
  const nextAttempts = prev.attempts + 1;
  const cleanDuration = Math.max(0, Math.round(durationMs));
  const nextAvg =
    prev.attempts > 0
      ? Math.round((prev.avgDurationMs * prev.attempts + cleanDuration) / nextAttempts)
      : cleanDuration;

  const updated: SourceReliabilityRecord = {
    ...prev,
    attempts: nextAttempts,
    successCount: prev.successCount + 1,
    resultHitCount: prev.resultHitCount + (resultsCount > 0 ? 1 : 0),
    consecutiveFailures: 0,
    disabled: false,
    disabledAt: undefined,
    disabledReason: undefined,
    avgDurationMs: nextAvg,
    lastDurationMs: cleanDuration,
    lastSuccessAt: Date.now(),
    lastError: undefined,
  };
  reliabilityMap.set(sourceId, updated);
  notify();
  return updated;
}

export function recordSourceFailure(
  sourceId: string,
  error?: string,
  durationMs = 0,
): SourceReliabilityRecord {
  const prev = getOrCreateRecord(sourceId);
  const nextAttempts = prev.attempts + 1;
  const nextConsecutive = prev.consecutiveFailures + 1;
  const shouldDisable = nextConsecutive >= AUTO_DISABLE_FAILURE_THRESHOLD;
  const cleanDuration = Math.max(0, Math.round(durationMs));
  const nextAvg =
    prev.attempts > 0
      ? Math.round((prev.avgDurationMs * prev.attempts + cleanDuration) / nextAttempts)
      : cleanDuration;

  const updated: SourceReliabilityRecord = {
    ...prev,
    attempts: nextAttempts,
    failCount: prev.failCount + 1,
    consecutiveFailures: nextConsecutive,
    disabled: shouldDisable,
    disabledAt: shouldDisable ? prev.disabledAt ?? Date.now() : undefined,
    disabledReason: shouldDisable ? AUTO_DISABLED_MESSAGE : undefined,
    avgDurationMs: nextAvg,
    lastDurationMs: cleanDuration,
    lastErrorAt: Date.now(),
    lastError: error || prev.lastError,
  };
  reliabilityMap.set(sourceId, updated);
  if (shouldDisable && !prev.disabled) {
    console.warn(`[SourceReliability] 🚫 ${sourceId} auto-desactivada tras ${nextConsecutive} fallos consecutivos`);
  }
  notify();
  return updated;
}

export function reactivateSource(sourceId: string): void {
  const prev = reliabilityMap.get(sourceId);
  if (!prev) return;
  const updated: SourceReliabilityRecord = {
    ...prev,
    consecutiveFailures: 0,
    disabled: false,
    disabledAt: undefined,
    disabledReason: undefined,
  };
  reliabilityMap.set(sourceId, updated);
  console.log(`[SourceReliability] ✅ ${sourceId} reactivada manualmente`);
  notify();
}

export function resetAllSourceReliabilities(): void {
  reliabilityMap.clear();
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.removeItem(SOURCE_RELIABILITY_STORAGE_KEY);
    }
  } catch {
    // Ignore storage error
  }
  notify();
}

/**
 * Higher score = higher priority when ordering sources before search.
 * - Proven sources with frequent results go first.
 * - Untested sources go above sources with recent/repeated failures.
 * - Auto-disabled sources sink to the bottom.
 */
export function getSourcePriorityScore(sourceId: string): number {
  const rec = reliabilityMap.get(sourceId);
  if (!rec) return 10; // Untested sources rank politely in the middle
  if (rec.disabled) return -1_000_000 - rec.consecutiveFailures;

  const attempts = Math.max(1, rec.attempts);
  const hitRate = rec.resultHitCount / attempts;
  const successRate = rec.successCount / attempts;
  const latencyBonus =
    rec.avgDurationMs > 0 ? Math.max(0, 15 - Math.min(15, rec.avgDurationMs / 1000)) : 5;
  const failurePenalty = rec.consecutiveFailures * 60 + (rec.failCount / attempts) * 40;

  return Math.round(
    hitRate * 200 +
      successRate * 100 +
      Math.min(20, rec.resultHitCount * 2) +
      latencyBonus -
      failurePenalty,
  );
}

export function subscribeSourceReliability(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function getSourceReliabilitySnapshot(): Record<string, SourceReliabilityRecord> {
  return cachedSnapshot;
}

export function getSourceReliabilityVersion(): number {
  return snapshotVersion;
}

export function useSourceReliability(): Record<string, SourceReliabilityRecord> {
  return useSyncExternalStore(
    subscribeSourceReliability,
    getSourceReliabilitySnapshot,
    getSourceReliabilitySnapshot,
  );
}
