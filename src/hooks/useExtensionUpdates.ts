import { useCallback, useEffect, useRef, useState } from 'react';
import { App as CapacitorApp } from '@capacitor/app';
import { invalidateNativeExtensionCache } from '../extensionDetector';
import { isNativeRuntime } from '../nativeHttp';
import {
  updateAllExtensions,
  updateExtension,
} from '../services/extension-installer';
import { checkExtensionUpdates } from '../services/extension-version-checker';
import type { CatalogSourceItem, ExtensionUpdate } from '../types';

const UPDATES_CACHE_KEY = 'bakalist_ext_updates_cache_v1';
const CACHE_TTL_MS = 60 * 60 * 1000; // 1 hour
const UPDATES_SYNC_EVENT = 'bakalist:ext-updates-sync';
const SOURCES_SYNC_EVENT = 'bakalist:installed-sources-sync';

interface StoredUpdatesCache {
  lastCheck: number;
  repoUrl: string;
  updates: ExtensionUpdate[];
}

function readUpdatesCache(expectedRepoUrl?: string): StoredUpdatesCache | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const raw = localStorage.getItem(UPDATES_CACHE_KEY);
    if (!raw) return null;
    const parsed = JSON.parse(raw) as Partial<StoredUpdatesCache>;
    if (typeof parsed.lastCheck !== 'number' || !Array.isArray(parsed.updates)) return null;
    if (expectedRepoUrl && parsed.repoUrl && parsed.repoUrl !== expectedRepoUrl) return null;
    return {
      lastCheck: parsed.lastCheck,
      repoUrl: parsed.repoUrl || '',
      updates: parsed.updates,
    };
  } catch {
    return null;
  }
}

function writeUpdatesCache(entry: StoredUpdatesCache): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(UPDATES_CACHE_KEY, JSON.stringify(entry));
    }
  } catch {
    // Ignore storage quota errors
  }
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(UPDATES_SYNC_EVENT, { detail: entry }));
  }
}

function notifyInstalledSourcesSynced(): void {
  if (typeof window !== 'undefined') {
    window.dispatchEvent(new CustomEvent(SOURCES_SYNC_EVENT));
  }
}

let inflightCheckPromise: Promise<ExtensionUpdate[]> | null = null;

export function useExtensionUpdates(options: {
  repoUrl?: string;
  installedSources?: CatalogSourceItem[];
  autoCheck?: boolean;
  onSourcesChanged?: () => void;
} = {}) {
  const { repoUrl, installedSources, autoCheck = true, onSourcesChanged } = options;

  const initialCache = readUpdatesCache(repoUrl);
  const [pendingUpdates, setPendingUpdates] = useState<ExtensionUpdate[]>(
    () => initialCache?.updates ?? [],
  );
  const [lastCheck, setLastCheck] = useState<number>(() => initialCache?.lastCheck ?? 0);
  const [checking, setChecking] = useState(false);
  const [updatingPkg, setUpdatingPkg] = useState<string | null>(null);
  const [updatingAll, setUpdatingAll] = useState(false);
  const [statusMessage, setStatusMessage] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [needsPermission, setNeedsPermission] = useState(false);

  const pendingResumeRescanRef = useRef(false);
  const lastCheckRef = useRef(lastCheck);
  lastCheckRef.current = lastCheck;
  const pendingUpdatesRef = useRef(pendingUpdates);
  pendingUpdatesRef.current = pendingUpdates;

  useEffect(() => {
    if (typeof window === 'undefined') return;
    const handleSync = (ev: Event) => {
      const detail = (ev as CustomEvent<StoredUpdatesCache>).detail;
      if (!detail) return;
      setPendingUpdates(detail.updates);
      setLastCheck(detail.lastCheck);
    };
    const handleSourcesSync = () => {
      onSourcesChanged?.();
    };
    window.addEventListener(UPDATES_SYNC_EVENT, handleSync);
    window.addEventListener(SOURCES_SYNC_EVENT, handleSourcesSync);
    return () => {
      window.removeEventListener(UPDATES_SYNC_EVENT, handleSync);
      window.removeEventListener(SOURCES_SYNC_EVENT, handleSourcesSync);
    };
  }, [onSourcesChanged]);

  const checkUpdates = useCallback(
    async (force = false): Promise<ExtensionUpdate[]> => {
      const cached = readUpdatesCache(repoUrl);
      const now = Date.now();
      const cacheFresh = cached && now - cached.lastCheck < CACHE_TTL_MS;

      if (!force && cacheFresh) {
        setPendingUpdates(cached.updates);
        setLastCheck(cached.lastCheck);
        return cached.updates;
      }

      if (inflightCheckPromise && !force) {
        return inflightCheckPromise;
      }

      setChecking(true);
      setError(null);

      const run = async (): Promise<ExtensionUpdate[]> => {
        try {
          const updates = await checkExtensionUpdates({
            repoUrl,
            forceRefresh: force,
            installedSources,
          });
          const checkedAt = Date.now();
          setPendingUpdates(updates);
          setLastCheck(checkedAt);
          writeUpdatesCache({
            lastCheck: checkedAt,
            repoUrl: repoUrl || '',
            updates,
          });
          return updates;
        } catch (err) {
          const msg =
            err instanceof Error
              ? err.message
              : 'No se pudieron comprobar actualizaciones de extensiones.';
          setError(msg);
          return pendingUpdatesRef.current;
        } finally {
          setChecking(false);
        }
      };

      const promise = run();
      inflightCheckPromise = promise;
      try {
        return await promise;
      } finally {
        if (inflightCheckPromise === promise) {
          inflightCheckPromise = null;
        }
      }
    },
    [repoUrl, installedSources],
  );

  useEffect(() => {
    if (!autoCheck) return;
    const now = Date.now();
    if (lastCheckRef.current === 0 || now - lastCheckRef.current >= CACHE_TTL_MS) {
      void checkUpdates(false);
    }
  }, [autoCheck, checkUpdates]);

  useEffect(() => {
    if (!isNativeRuntime()) return;
    let active = true;
    let removeListener: (() => void) | undefined;

    CapacitorApp.addListener('appStateChange', ({ isActive }) => {
      if (!active || !isActive || !pendingResumeRescanRef.current) return;
      pendingResumeRescanRef.current = false;
      invalidateNativeExtensionCache();
      void checkUpdates(true);
    })
      .then((handle) => {
        if (!active) {
          handle.remove().catch(() => undefined);
          return;
        }
        removeListener = () => {
          handle.remove().catch(() => undefined);
        };
      })
      .catch(() => undefined);

    return () => {
      active = false;
      removeListener?.();
    };
  }, [checkUpdates]);

  const removePackagesFromPending = useCallback(
    (packages: string[]) => {
      const removed = new Set(packages.map((p) => p.toLowerCase()));
      const next = pendingUpdatesRef.current.filter(
        (u) => !removed.has(u.packageName.toLowerCase()),
      );
      setPendingUpdates(next);
      writeUpdatesCache({
        lastCheck: lastCheckRef.current || Date.now(),
        repoUrl: repoUrl || '',
        updates: next,
      });
    },
    [repoUrl],
  );

  const updateSingle = useCallback(
    async (update: ExtensionUpdate): Promise<boolean> => {
      setUpdatingPkg(update.packageName);
      setError(null);
      setNeedsPermission(false);
      setStatusMessage(null);

      try {
        const res = await updateExtension(update, (stage) => setStatusMessage(stage));
        if (!res.ok) {
          setError(res.error || `No se pudo actualizar ${update.sourceName}.`);
          setNeedsPermission(Boolean(res.needsPermission));
          return false;
        }

        pendingResumeRescanRef.current = true;
        removePackagesFromPending([update.packageName]);
        notifyInstalledSourcesSynced();
        setStatusMessage(`Instalador abierto para ${update.sourceName} v${update.latestVersion}.`);
        return true;
      } finally {
        setUpdatingPkg(null);
      }
    },
    [removePackagesFromPending],
  );

  const updateAll = useCallback(async (): Promise<{
    updatedCount: number;
    failedCount: number;
  }> => {
    const queue = [...pendingUpdatesRef.current];
    if (queue.length === 0) return { updatedCount: 0, failedCount: 0 };

    setUpdatingAll(true);
    setError(null);
    setNeedsPermission(false);
    setStatusMessage(null);

    try {
      const result = await updateAllExtensions(queue, {
        delayMs: 2000,
        onItemStart: (ext, index, total) => {
          setUpdatingPkg(ext.packageName);
          setStatusMessage(
            `Actualizando ${index + 1}/${total}: ${ext.sourceName} v${ext.latestVersion}...`,
          );
        },
        onItemDone: (ext, itemRes) => {
          if (itemRes.ok) {
            removePackagesFromPending([ext.packageName]);
          }
        },
      });

      if (result.updatedPackages.length > 0) {
        pendingResumeRescanRef.current = true;
        notifyInstalledSourcesSynced();
      }

      if (result.failed.length > 0) {
        setNeedsPermission(result.needsPermission);
        const firstErr = result.failed[0];
        setError(
          result.failed.length === 1
            ? `${firstErr.sourceName}: ${firstErr.error}`
            : `${result.failed.length} extensiones no pudieron actualizarse (${firstErr.sourceName}: ${firstErr.error})`,
        );
      } else {
        setStatusMessage(
          `${result.updatedPackages.length} ${
            result.updatedPackages.length === 1 ? 'extensión actualizada' : 'extensiones actualizadas'
          }.`,
        );
      }

      return {
        updatedCount: result.updatedPackages.length,
        failedCount: result.failed.length,
      };
    } finally {
      setUpdatingPkg(null);
      setUpdatingAll(false);
    }
  }, [removePackagesFromPending]);

  const clearError = useCallback(() => {
    setError(null);
    setNeedsPermission(false);
  }, []);

  return {
    pendingUpdates,
    checking,
    updatingPkg,
    updatingAll,
    statusMessage,
    error,
    needsPermission,
    lastCheck,
    checkUpdates,
    updateSingle,
    updateAll,
    clearError,
  };
}
