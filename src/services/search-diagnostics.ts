import { useSyncExternalStore } from 'react';
import { safeGetItem, safeRemoveItem, safeSetItem } from '../utils/safeStorage';

export type DiagnosticLogLevel = 'info' | 'warn' | 'error';

export interface DiagnosticLogEntry {
  id: string;
  timestamp: number;
  level: DiagnosticLogLevel;
  message: string;
}

const STORAGE_KEY = 'bakalist_search_diagnostics_v1';
const MAX_LOG_ENTRIES = 200;
const MAX_MESSAGE_CHARS = 500;

type Listener = () => void;

let entries: DiagnosticLogEntry[] = loadInitialEntries();
const listeners = new Set<Listener>();
let listenersAttached = false;

function loadInitialEntries(): DiagnosticLogEntry[] {
  try {
    const raw = safeGetItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(
        (item): item is DiagnosticLogEntry =>
          Boolean(item) &&
          typeof item === 'object' &&
          typeof (item as DiagnosticLogEntry).id === 'string' &&
          typeof (item as DiagnosticLogEntry).timestamp === 'number' &&
          ((item as DiagnosticLogEntry).level === 'info' ||
            (item as DiagnosticLogEntry).level === 'warn' ||
            (item as DiagnosticLogEntry).level === 'error') &&
          typeof (item as DiagnosticLogEntry).message === 'string',
      )
      .slice(-MAX_LOG_ENTRIES);
  } catch {
    return [];
  }
}

function persistEntries(next: DiagnosticLogEntry[]): void {
  try {
    if (next.length === 0) {
      safeRemoveItem(STORAGE_KEY);
      return;
    }
    safeSetItem(STORAGE_KEY, JSON.stringify(next.slice(-MAX_LOG_ENTRIES)));
  } catch {
    // Never throw from diagnostic persistence
  }
}

function notify(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber error
    }
  }
}

function attachGlobalCrashListeners(): void {
  if (listenersAttached || typeof window === 'undefined') return;
  listenersAttached = true;

  window.addEventListener('error', (event) => {
    const stack =
      event.error instanceof Error && event.error.stack
        ? ` | ${event.error.stack.split('\n').slice(0, 3).join(' <- ')}`
        : '';
    addSearchDiagnosticLog(
      'error',
      `CRASH (window.error): ${event.message || 'Error no controlado'}${stack}`,
    );
  });

  window.addEventListener('unhandledrejection', (event) => {
    const reason = event.reason;
    const msg =
      reason instanceof Error
        ? `${reason.message}${reason.stack ? ` | ${reason.stack.split('\n').slice(0, 3).join(' <- ')}` : ''}`
        : String(reason ?? 'Promesa rechazada sin manejar');
    addSearchDiagnosticLog('error', `CRASH (unhandledrejection): ${msg}`);
  });
}

attachGlobalCrashListeners();

export function addSearchDiagnosticLog(level: DiagnosticLogLevel, message: string): void {
  const cleanMsg = String(message || '')
    .replace(/\s+/g, ' ')
    .trim()
    .slice(0, MAX_MESSAGE_CHARS);
  if (!cleanMsg) return;

  const entry: DiagnosticLogEntry = {
    id: `${Date.now()}_${Math.random().toString(36).slice(2, 7)}`,
    timestamp: Date.now(),
    level,
    message: cleanMsg,
  };

  entries = [...entries, entry].slice(-MAX_LOG_ENTRIES);
  persistEntries(entries);
  notify();
}

export function clearSearchDiagnosticLogs(): void {
  entries = [];
  persistEntries(entries);
  notify();
}

export function getSearchDiagnosticLogs(): DiagnosticLogEntry[] {
  return entries;
}

export function formatSearchDiagnosticLogsForCopy(logs: DiagnosticLogEntry[]): string {
  return logs
    .map((log) => {
      const time = new Date(log.timestamp).toLocaleTimeString('es-ES', {
        hour12: false,
        hour: '2-digit',
        minute: '2-digit',
        second: '2-digit',
      });
      return `[${time}] [${log.level.toUpperCase()}] ${log.message}`;
    })
    .join('\n');
}

function subscribe(listener: Listener): () => void {
  attachGlobalCrashListeners();
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

export function useSearchDiagnosticLogs(): DiagnosticLogEntry[] {
  return useSyncExternalStore(subscribe, getSearchDiagnosticLogs, getSearchDiagnosticLogs);
}
