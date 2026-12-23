import { useEffect, useMemo, useRef } from 'react';
import type { AppMode } from './useMode';

export type BackLayerType = 'reader' | 'modal' | 'settings';
export type BackLayerScope = AppMode | 'global';

interface BackStackEntry {
  id: string;
  type: BackLayerType;
  scope: BackLayerScope;
}

interface BackEventDetail {
  id?: string;
  scope?: BackLayerScope;
}

let entrySeq = 0;

function nextEntryId(type: BackLayerType): string {
  entrySeq += 1;
  return `${type}-${entrySeq}`;
}

function isVisibleInMode(entry: BackStackEntry, activeMode?: AppMode): boolean {
  if (!activeMode) return true;
  return entry.scope === 'global' || entry.scope === activeMode;
}

export function useBackButton() {
  const stackRef = useRef<BackStackEntry[]>([]);

  useEffect(() => {
    const pushEntry = (type: BackLayerType, detail?: BackEventDetail) => {
      const id = detail?.id || `${type}-legacy`;
      const scope: BackLayerScope = detail?.scope ?? 'global';
      // Evita duplicados si el mismo id se vuelve a abrir
      stackRef.current = stackRef.current.filter((e) => e.id !== id);
      stackRef.current.push({ id, type, scope });
      console.log('[BackStack] push:', type, id, scope, 'stack:', stackRef.current.length);
    };

    const popEntry = (type: BackLayerType, detail?: BackEventDetail) => {
      const id = detail?.id;
      if (id) {
        stackRef.current = stackRef.current.filter((e) => e.id !== id);
      } else {
        const idx = stackRef.current.map((e) => e.type).lastIndexOf(type);
        if (idx >= 0) {
          stackRef.current = stackRef.current.filter((_, i) => i !== idx);
        }
      }
      console.log('[BackStack] pop:', type, id ?? 'legacy', 'stack:', stackRef.current.length);
    };

    const onReaderOpen = (ev: Event) =>
      pushEntry('reader', (ev as CustomEvent<BackEventDetail>).detail);
    const onReaderClose = (ev: Event) =>
      popEntry('reader', (ev as CustomEvent<BackEventDetail>).detail);
    const onModalOpen = (ev: Event) =>
      pushEntry('modal', (ev as CustomEvent<BackEventDetail>).detail);
    const onModalClose = (ev: Event) =>
      popEntry('modal', (ev as CustomEvent<BackEventDetail>).detail);
    const onSettingsOpen = (ev: Event) =>
      pushEntry('settings', (ev as CustomEvent<BackEventDetail>).detail);
    const onSettingsClose = (ev: Event) =>
      popEntry('settings', (ev as CustomEvent<BackEventDetail>).detail);

    window.addEventListener('reader-opened', onReaderOpen);
    window.addEventListener('reader-closed', onReaderClose);
    window.addEventListener('modal-opened', onModalOpen);
    window.addEventListener('modal-closed', onModalClose);
    window.addEventListener('settings-opened', onSettingsOpen);
    window.addEventListener('settings-closed', onSettingsClose);

    return () => {
      window.removeEventListener('reader-opened', onReaderOpen);
      window.removeEventListener('reader-closed', onReaderClose);
      window.removeEventListener('modal-opened', onModalOpen);
      window.removeEventListener('modal-closed', onModalClose);
      window.removeEventListener('settings-opened', onSettingsOpen);
      window.removeEventListener('settings-closed', onSettingsClose);
    };
  }, []);

  return useMemo(() => {
    const getTopVisible = (activeMode?: AppMode): BackStackEntry | null => {
      const visible = stackRef.current.filter((e) => isVisibleInMode(e, activeMode));
      if (visible.length === 0) return null;

      // Prioridad estricta: reader -> modal -> settings (LIFO dentro de cada tipo)
      const readers = visible.filter((e) => e.type === 'reader');
      if (readers.length > 0) return readers[readers.length - 1];

      const modals = visible.filter((e) => e.type === 'modal');
      if (modals.length > 0) return modals[modals.length - 1];

      const settings = visible.filter((e) => e.type === 'settings');
      if (settings.length > 0) return settings[settings.length - 1];

      return visible[visible.length - 1];
    };

    return {
      isAnythingOpen: (activeMode?: AppMode) => Boolean(getTopVisible(activeMode)),
      closeTop: (activeMode?: AppMode): BackLayerType | null => {
        const top = getTopVisible(activeMode);
        if (!top) return null;
        const detail: BackEventDetail = { id: top.id, scope: top.scope };
        if (top.type === 'reader') {
          console.log('[Back] Cerrando lector', top.id);
          window.dispatchEvent(new CustomEvent('close-reader', { detail }));
        } else if (top.type === 'modal') {
          console.log('[Back] Cerrando modal', top.id);
          window.dispatchEvent(new CustomEvent('close-modal', { detail }));
        } else if (top.type === 'settings') {
          console.log('[Back] Cerrando settings', top.id);
          window.dispatchEvent(new CustomEvent('close-settings', { detail }));
        }
        return top.type;
      },
    };
  }, []);
}

export function useBackButtonLayer(
  type: BackLayerType,
  isOpen: boolean,
  onClose: () => void,
  scope: BackLayerScope = 'global',
) {
  const onCloseRef = useRef(onClose);
  useEffect(() => {
    onCloseRef.current = onClose;
  }, [onClose]);

  const idRef = useRef<string | null>(null);

  useEffect(() => {
    if (!isOpen || typeof window === 'undefined') return;
    const id = idRef.current ?? nextEntryId(type);
    idRef.current = id;

    const openEvent =
      type === 'reader'
        ? 'reader-opened'
        : type === 'modal'
          ? 'modal-opened'
          : 'settings-opened';
    const closeNotifyEvent =
      type === 'reader'
        ? 'reader-closed'
        : type === 'modal'
          ? 'modal-closed'
          : 'settings-closed';
    const closeRequestEvent =
      type === 'reader'
        ? 'close-reader'
        : type === 'modal'
          ? 'close-modal'
          : 'close-settings';

    const detail: BackEventDetail = { id, scope };
    window.dispatchEvent(new CustomEvent(openEvent, { detail }));

    const handleCloseRequest = (ev: Event) => {
      const targetDetail = (ev as CustomEvent<BackEventDetail>).detail;
      if (targetDetail?.id && targetDetail.id !== id) return;
      onCloseRef.current();
    };

    window.addEventListener(closeRequestEvent, handleCloseRequest);

    return () => {
      window.removeEventListener(closeRequestEvent, handleCloseRequest);
      window.dispatchEvent(new CustomEvent(closeNotifyEvent, { detail }));
    };
  }, [isOpen, scope, type]);
}
