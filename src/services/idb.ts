const DB_NAME = 'bakalist-anime-index';
const DB_VERSION = 1;
const STORE_NAME = 'seasons';

let dbPromise: Promise<IDBDatabase> | null = null;

function openDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB no está disponible en este entorno.'));
  }
  if (!dbPromise) {
    dbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(DB_NAME, DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(STORE_NAME)) {
          db.createObjectStore(STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        dbPromise = null;
        reject(req.error || new Error('No se pudo abrir IndexedDB.'));
      };
    });
  }
  return dbPromise;
}

export async function idbGet<T = unknown>(key: string): Promise<T | undefined> {
  try {
    const db = await openDB();
    return await new Promise<T | undefined>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).get(key);
      req.onsuccess = () => resolve(req.result as T | undefined);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return undefined;
  }
}

export async function idbSet(key: string, value: unknown): Promise<void> {
  const db = await openDB();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).put(value, key);
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

export async function idbGetAllKeys(): Promise<string[]> {
  try {
    const db = await openDB();
    return await new Promise<string[]>((resolve, reject) => {
      const tx = db.transaction(STORE_NAME, 'readonly');
      const req = tx.objectStore(STORE_NAME).getAllKeys();
      req.onsuccess = () => resolve((req.result || []).map(String));
      req.onerror = () => reject(req.error);
    });
  } catch {
    return [];
  }
}

export async function idbClear(): Promise<void> {
  const db = await openDB();
  return new Promise<void>((resolve, reject) => {
    const tx = db.transaction(STORE_NAME, 'readwrite');
    tx.objectStore(STORE_NAME).clear();
    tx.oncomplete = () => resolve();
    tx.onerror = () => reject(tx.error);
  });
}

// --- Permanent reading position backup (online + offline) ---
const READ_POS_DB_NAME = 'bakalist-read-position-offline';
const READ_POS_DB_VERSION = 1;
const READ_POS_STORE_NAME = 'positions';

export interface IdbReadPos {
  page: number;
  mode: string;
  ts: number;
}

let readPosDbPromise: Promise<IDBDatabase> | null = null;

function openReadPosDB(): Promise<IDBDatabase> {
  if (typeof indexedDB === 'undefined') {
    return Promise.reject(new Error('IndexedDB no está disponible en este entorno.'));
  }
  if (!readPosDbPromise) {
    readPosDbPromise = new Promise<IDBDatabase>((resolve, reject) => {
      const req = indexedDB.open(READ_POS_DB_NAME, READ_POS_DB_VERSION);
      req.onupgradeneeded = () => {
        const db = req.result;
        if (!db.objectStoreNames.contains(READ_POS_STORE_NAME)) {
          db.createObjectStore(READ_POS_STORE_NAME);
        }
      };
      req.onsuccess = () => resolve(req.result);
      req.onerror = () => {
        readPosDbPromise = null;
        reject(req.error || new Error('No se pudo abrir IndexedDB de posiciones.'));
      };
    });
  }
  return readPosDbPromise;
}

const makePosKey = (seriesId: string, chapterId: string) => `${seriesId}::${chapterId}`;

export async function idbSavePos(
  seriesId: string,
  chapterId: string,
  page: number,
  mode: string,
): Promise<void> {
  if (!seriesId || !chapterId) return;
  try {
    const db = await openReadPosDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(READ_POS_STORE_NAME, 'readwrite');
      const value: IdbReadPos = { page, mode, ts: Date.now() };
      tx.objectStore(READ_POS_STORE_NAME).put(value, makePosKey(seriesId, chapterId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB errors on restricted environments
  }
}

export async function idbGetPos(
  seriesId: string,
  chapterId: string,
): Promise<IdbReadPos | null> {
  if (!seriesId || !chapterId) return null;
  try {
    const db = await openReadPosDB();
    return await new Promise<IdbReadPos | null>((resolve, reject) => {
      const tx = db.transaction(READ_POS_STORE_NAME, 'readonly');
      const req = tx.objectStore(READ_POS_STORE_NAME).get(makePosKey(seriesId, chapterId));
      req.onsuccess = () => resolve((req.result as IdbReadPos | undefined) ?? null);
      req.onerror = () => reject(req.error);
    });
  } catch {
    return null;
  }
}

export async function idbClearPos(seriesId: string, chapterId: string): Promise<void> {
  if (!seriesId || !chapterId) return;
  try {
    const db = await openReadPosDB();
    await new Promise<void>((resolve, reject) => {
      const tx = db.transaction(READ_POS_STORE_NAME, 'readwrite');
      tx.objectStore(READ_POS_STORE_NAME).delete(makePosKey(seriesId, chapterId));
      tx.oncomplete = () => resolve();
      tx.onerror = () => reject(tx.error);
    });
  } catch {
    // Ignore IndexedDB errors
  }
}

