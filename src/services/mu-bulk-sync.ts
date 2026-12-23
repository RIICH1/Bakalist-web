import type { MyListItem } from '../types';
import {
  extractBakaUpdatesId,
  findBakaUpdatesId,
  getSavedBakaUpdatesId,
  saveBakaUpdatesId,
  updateBakaUpdatesProgress,
} from './baka-updates';
import { getFavoriteSource } from './favorite-source';
import { getActiveBakaUpdatesToken } from './mu-sync-queue';

const PROGRESS_KEY = 'bakalist-chapter-progress';

export interface BulkSyncResult {
  synced: number;
  failed: number;
  skipped: number;
  authError: boolean;
}

interface StoredChapterEntry {
  chapterNumber?: string;
}

/**
 * Bulk-pushes the highest locally read chapter for every series in `bakalist-chapter-progress`
 * (and MyList entries with readChapters > 0) to MangaUpdates, with a 500ms delay between requests.
 */
export async function bulkSyncMangaUpdates(
  myListItems: MyListItem[],
  onNotify?: (msg: string) => void,
): Promise<BulkSyncResult> {
  const token = getActiveBakaUpdatesToken();
  if (!token) {
    console.error('[BulkSync] ❌ Sin token de MangaUpdates');
    onNotify?.('⚠️ Conectá tu cuenta de MangaUpdates en Ajustes');
    return { synced: 0, failed: 0, skipped: 0, authError: true };
  }

  let allProgress: Record<string, Record<string, StoredChapterEntry>> = {};
  try {
    if (typeof localStorage !== 'undefined') {
      allProgress = JSON.parse(localStorage.getItem(PROGRESS_KEY) || '{}') as Record<
        string,
        Record<string, StoredChapterEntry>
      >;
    }
  } catch {
    allProgress = {};
  }

  const bySeriesId = new Map<string, MyListItem>();
  for (const item of myListItems) {
    bySeriesId.set(String(item.seriesId), item);
  }

  const targets = new Map<
    string,
    { seriesKey: string; title: string; maxChapter: number; listId?: number; buId: string | null }
  >();

  for (const [seriesKey, chapters] of Object.entries(allProgress)) {
    const entries = Object.values(chapters || {});
    if (entries.length === 0) continue;
    let maxCh = 0;
    for (const c of entries) {
      const n = Number.parseFloat(String(c?.chapterNumber ?? '0'));
      if (Number.isFinite(n) && n > maxCh) maxCh = n;
    }
    if (maxCh <= 0) continue;

    const listMatch = bySeriesId.get(seriesKey);
    const fav = getFavoriteSource(seriesKey);
    const directBuId =
      extractBakaUpdatesId(fav?.bakaUpdatesId) ??
      extractBakaUpdatesId(listMatch?.seriesId ?? seriesKey) ??
      getSavedBakaUpdatesId(seriesKey);
    const title = listMatch?.title || fav?.sourceTitle || seriesKey;

    targets.set(seriesKey, {
      seriesKey,
      title,
      maxChapter: Math.floor(maxCh),
      listId: listMatch?.listId,
      buId: directBuId,
    });
  }

  // Also ensure any MyList item with readChapters > 0 higher than chapter-progress is included
  for (const item of myListItems) {
    if (item.readChapters <= 0) continue;
    const key = String(item.seriesId);
    const existing = targets.get(key);
    if (existing) {
      if (item.readChapters > existing.maxChapter) {
        existing.maxChapter = Math.floor(item.readChapters);
      }
      if (existing.listId === undefined) existing.listId = item.listId;
      if (!existing.buId) {
        existing.buId = extractBakaUpdatesId(item.seriesId);
      }
      continue;
    }
    const fav = getFavoriteSource(key);
    const directBuId =
      extractBakaUpdatesId(fav?.bakaUpdatesId) ??
      extractBakaUpdatesId(item.seriesId) ??
      getSavedBakaUpdatesId(key);
    targets.set(key, {
      seriesKey: key,
      title: item.title,
      maxChapter: Math.floor(item.readChapters),
      listId: item.listId,
      buId: directBuId,
    });
  }

  const list = Array.from(targets.values());
  console.log('[BulkSync] Series a sincronizar:', list.length);

  let synced = 0;
  let failed = 0;
  let skipped = 0;
  let authError = false;

  for (let i = 0; i < list.length; i += 1) {
    const item = list[i];
    let buId = item.buId;
    if (!buId) {
      buId = await findBakaUpdatesId(item.title);
      if (buId) {
        saveBakaUpdatesId(item.seriesKey, buId);
      }
    }

    if (!buId) {
      console.warn('[BulkSync] Sin bakaUpdatesId para:', item.title);
      skipped += 1;
      continue;
    }

    try {
      const res = await updateBakaUpdatesProgress(
        token,
        buId,
        item.maxChapter,
        item.listId,
      );
      if (res.ok) {
        console.log('[BulkSync] ✅', item.title, '→ cap', item.maxChapter);
        synced += 1;
      } else {
        console.warn('[BulkSync] ❌', item.title, 'status:', res.status, res.error);
        failed += 1;
        if (res.authError) {
          authError = true;
          break;
        }
      }
    } catch (e) {
      console.error('[BulkSync] Excepción:', item.title, e);
      failed += 1;
    }

    // Rate limit: 1 req every 500ms
    if (i < list.length - 1) {
      await new Promise((r) => setTimeout(r, 500));
    }
  }

  if (authError) {
    onNotify?.('⚠️ Token de MangaUpdates inválido. Reconectá en Ajustes.');
  } else {
    onNotify?.(
      `Sync MU: ${synced} actualizadas${failed > 0 ? `, ${failed} fallaron` : ''}${
        skipped > 0 ? `, ${skipped} sin ID` : ''
      }`,
    );
  }

  return { synced, failed, skipped, authError };
}
