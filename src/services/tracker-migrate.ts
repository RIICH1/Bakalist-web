import { safeGetItem, safeSetItem } from '../utils/safeStorage';
import { anilistAddToList, getUserAnimeList } from './anilist-token';
import { resolveAnime, resolveAnimeByTitle, resolveFribbIds } from './anime-resolver';
import { animeStore, getLocalTracker } from './anime-store';
import { clearCache } from './data-cache';
import { getMalAuthStatus } from './mal-auth';
import { getMalUserList, malAddToList, resolveMalIdByTitle } from './mal-list';
import { readStoredUserSettings } from './user-settings-storage';

const MIGRATED_AL_KEY = 'bakalist-anime-tracker-migrated-al-v1';
const MIGRATED_MAL_KEY = 'bakalist-anime-tracker-migrated-mal-v1';

let inFlightMigration: Promise<{ migratedCount: number }> | null = null;

function normTitle(raw: string): string {
  return raw
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, ' ')
    .trim();
}

/**
 * One-time migration of existing local tracker entries to AniList and/or MyAnimeList.
 * Checks each connected tracker list once to skip duplicates and backfills malId/anidbId locally.
 */
export async function migrateLocalTrackerToOnline(): Promise<{ migratedCount: number }> {
  if (inFlightMigration) return inFlightMigration;

  inFlightMigration = (async () => {
    const local = getLocalTracker();
    if (local.length === 0) return { migratedCount: 0 };

    const anilistToken = readStoredUserSettings().anilistToken?.trim() || '';
    const malStatus = await getMalAuthStatus().catch(() => ({
      configured: false,
      connected: false,
      username: null,
      mode: 'web' as const,
    }));

    const needAl = Boolean(anilistToken) && safeGetItem(MIGRATED_AL_KEY) !== '1';
    const needMal = Boolean(malStatus.connected) && safeGetItem(MIGRATED_MAL_KEY) !== '1';

    if (!needAl && !needMal) {
      return { migratedCount: 0 };
    }

    const existingAlIds = new Set<number>();
    const existingAlTitles = new Set<string>();
    const existingMalIds = new Set<number>();
    const existingMalTitles = new Set<string>();
    let alFetchOk = false;
    let malFetchOk = false;

    await Promise.all([
      needAl
        ? getUserAnimeList(anilistToken)
            .then((res) => {
              alFetchOk = true;
              for (const g of res.lists) {
                for (const e of g.entries) {
                  existingAlIds.add(e.mediaId);
                  if (e.idMal) existingMalIds.add(e.idMal);
                  const tk = normTitle(e.title);
                  if (tk) existingAlTitles.add(tk);
                }
              }
            })
            .catch((err) => {
              console.warn('[Migrate] No se pudo leer lista de AniList:', err);
            })
        : Promise.resolve(),
      needMal
        ? getMalUserList()
            .then((res) => {
              malFetchOk = true;
              for (const e of res.entries) {
                existingMalIds.add(e.malId);
                const tk = normTitle(e.title);
                if (tk) existingMalTitles.add(tk);
              }
            })
            .catch((err) => {
              console.warn('[Migrate] No se pudo leer lista de MAL:', err);
            })
        : Promise.resolve(),
    ]);

    let migratedCount = 0;

    for (const entry of local) {
      const numericId = /^\d+$/.test(entry.id) ? Number(entry.id) : 0;
      let aniListId =
        entry.aniListId && entry.aniListId > 0 ? entry.aniListId : numericId > 0 ? numericId : 0;
      let malId = entry.malId && entry.malId > 0 ? entry.malId : undefined;
      let anidbId = entry.anidbId && entry.anidbId > 0 ? entry.anidbId : undefined;
      let episodes = entry.episodes;

      // Resolve missing IDs so both trackers and local backup stay in sync
      if (!aniListId && entry.title) {
        const resolved = await resolveAnimeByTitle({ title: entry.title, type: entry.type }).catch(
          () => null,
        );
        if (resolved?.aniListId) aniListId = resolved.aniListId;
        if (!malId && resolved?.malId) malId = resolved.malId;
        if (!anidbId && resolved?.anidbId) anidbId = resolved.anidbId;
        if (!episodes && resolved?.episodes) episodes = resolved.episodes;
      } else if (aniListId > 0 && (!malId || !anidbId)) {
        const fribb = await resolveFribbIds(aniListId, malId);
        if (!malId && fribb.malId) malId = fribb.malId;
        if (!anidbId && fribb.anidbId) anidbId = fribb.anidbId;
        if (!malId) {
          const resolved = await resolveAnime(aniListId).catch(() => null);
          if (resolved?.malId) malId = resolved.malId;
          if (!anidbId && resolved?.anidbId) anidbId = resolved.anidbId;
          if (!episodes && resolved?.episodes) episodes = resolved.episodes;
        }
      }

      if (needMal && malFetchOk && !malId && entry.title) {
        const found = await resolveMalIdByTitle(entry.title).catch(() => null);
        if (found) malId = found;
      }

      // Persist resolved IDs back to local tracker
      animeStore.updateMeta(entry.id, {
        aniListId: aniListId > 0 ? aniListId : undefined,
        malId,
        anidbId,
        episodes,
      });

      const progress = Math.max(
        0,
        Math.floor(entry.progress ?? entry.watchedEpisodes?.length ?? 0),
      );
      const tk = normTitle(entry.title);

      // Migrate to AniList if missing
      if (
        needAl &&
        alFetchOk &&
        aniListId > 0 &&
        !existingAlIds.has(aniListId) &&
        !(tk && existingAlTitles.has(tk))
      ) {
        const ok = await anilistAddToList(anilistToken, aniListId, {
          status: entry.status === 'plan_to_watch' ? 'PLANNING' : 'CURRENT',
          progress,
        });
        if (ok) {
          existingAlIds.add(aniListId);
          migratedCount += 1;
          console.log('[Migrate] AniList: agregado', entry.title, 'alId=', aniListId);
        }
      }

      // Migrate to MAL if missing
      if (
        needMal &&
        malFetchOk &&
        malId &&
        malId > 0 &&
        !existingMalIds.has(malId) &&
        !(tk && existingMalTitles.has(tk))
      ) {
        const res = await malAddToList(malId, {
          status: entry.status === 'plan_to_watch' ? 'plan_to_watch' : 'watching',
          progress,
        });
        if (res.ok) {
          existingMalIds.add(malId);
          migratedCount += 1;
          console.log('[Migrate] MAL: agregado', entry.title, 'malId=', malId);
        }
      }
    }

    if (needAl && alFetchOk) safeSetItem(MIGRATED_AL_KEY, '1');
    if (needMal && malFetchOk) safeSetItem(MIGRATED_MAL_KEY, '1');
    if (migratedCount > 0) {
      clearCache('added-merged-v1:');
    }
    console.log('[Migrate] Tracker local sincronizado con AniList/MAL', { migratedCount });
    return { migratedCount };
  })().finally(() => {
    inFlightMigration = null;
  });

  return inFlightMigration;
}
