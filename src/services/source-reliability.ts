import { useSyncExternalStore } from 'react';
import { safeRemoveItem, safeSetItem } from '../utils/safeStorage';

const SOURCE_RELIABILITY_STORAGE_KEY = 'bakalist_source_reliability_v1';

export interface SourceReliabilityRecord {
  sourceId: string;
  attempts: number;
  successCount: number;
  resultHitCount: number;
  failCount: number;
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
  safeSetItem(SOURCE_RELIABILITY_STORAGE_KEY, JSON.stringify(cachedSnapshot));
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
    avgDurationMs: 0,
  };
}

export function getSourceReliability(sourceId: string): SourceReliabilityRecord | undefined {
  return reliabilityMap.get(sourceId);
}

export function getAllSourceReliabilities(): Record<string, SourceReliabilityRecord> {
  return cachedSnapshot;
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
  const cleanDuration = Math.max(0, Math.round(durationMs));
  const nextAvg =
    prev.attempts > 0
      ? Math.round((prev.avgDurationMs * prev.attempts + cleanDuration) / nextAttempts)
      : cleanDuration;

  const updated: SourceReliabilityRecord = {
    ...prev,
    attempts: nextAttempts,
    failCount: prev.failCount + 1,
    avgDurationMs: nextAvg,
    lastDurationMs: cleanDuration,
    lastErrorAt: Date.now(),
    lastError: error || prev.lastError,
  };
  reliabilityMap.set(sourceId, updated);
  notify();
  return updated;
}

export function resetAllSourceReliabilities(): void {
  reliabilityMap.clear();
  safeRemoveItem(SOURCE_RELIABILITY_STORAGE_KEY);
  notify();
}

/**
 * Higher score = higher priority when ordering sources before search.
 * Sources are never disabled; every source is always attempted on every search.
 */
export function getSourcePriorityScore(sourceId: string): number {
  const rec = reliabilityMap.get(sourceId);
  if (!rec) return 10; // Untested sources rank politely in the middle

  const attempts = Math.max(1, rec.attempts);
  const hitRate = rec.resultHitCount / attempts;
  const successRate = rec.successCount / attempts;
  const latencyBonus =
    rec.avgDurationMs > 0 ? Math.max(0, 15 - Math.min(15, rec.avgDurationMs / 1000)) : 5;
  const failurePenalty = (rec.failCount / attempts) * 40;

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
