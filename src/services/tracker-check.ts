import { requestJson } from '../nativeHttp';
import { getUserAnimeList } from './anilist-token';
import { getMalAuthStatus, getStoredMalToken } from './mal-auth';
import { getMalUserList } from './mal-list';
import { readStoredUserSettings } from './user-settings-storage';

const ANILIST_URL = 'https://graphql.anilist.co';

/**
 * Checks whether an AniList media entry is already present in the user's list.
 */
export async function isInUserList(
  aniListId: number,
  type: 'ANIME' | 'MANGA' = 'ANIME',
): Promise<boolean> {
  const token = readStoredUserSettings().anilistToken?.trim() || '';
  if (!token || !Number.isInteger(aniListId) || aniListId <= 0) return false;
  try {
    const res = await requestJson<{
      data?: { Media?: { mediaListEntry?: { id?: number } | null } | null };
    }>(ANILIST_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
        Authorization: `Bearer ${token}`,
      },
      body: {
        query: `query ($id: Int!, $type: MediaType!) { Media(id: $id, type: $type) { mediaListEntry { id } } }`,
        variables: { id: aniListId, type },
      },
      timeoutMs: 8000,
    });
    return Boolean(res?.data?.Media?.mediaListEntry?.id);
  } catch {
    return false;
  }
}

/**
 * Checks whether a MyAnimeList anime ID is already present in the user's list
 * (uses native Bearer token directly or server session proxy on web).
 */
export async function isMalInUserList(malId: number): Promise<boolean> {
  if (!Number.isInteger(malId) || malId <= 0) return false;
  const localToken = getStoredMalToken();
  if (localToken) {
    try {
      await requestJson(
        `https://api.myanimelist.net/v2/anime/${encodeURIComponent(String(malId))}/my_list_status`,
        {
          method: 'GET',
          headers: {
            Authorization: `Bearer ${localToken.access_token}`,
            Accept: 'application/json',
          },
          timeoutMs: 8000,
        },
      );
      return true;
    } catch {
      return false;
    }
  }

  try {
    const status = await getMalAuthStatus();
    if (!status.connected) return false;
    const list = await getMalUserList();
    return list.entries.some((e) => e.malId === malId);
  } catch {
    return false;
  }
}

export interface UserListIdSets {
  anilistConnected: boolean;
  malConnected: boolean;
  anilistLoaded: boolean;
  malLoaded: boolean;
  anilistIds: Set<number>;
  malIds: Set<number>;
}

/**
 * Loads AniList and MAL ID sets in one shot so smart franchise checks avoid N+1 API requests.
 */
export async function getUserListIdSets(): Promise<UserListIdSets> {
  const token = readStoredUserSettings().anilistToken?.trim() || '';
  const malStatus = await getMalAuthStatus().catch(() => ({
    configured: false,
    connected: false,
    username: null,
    mode: 'web' as const,
  }));

  const anilistIds = new Set<number>();
  const malIds = new Set<number>();
  let anilistLoaded = false;
  let malLoaded = false;

  await Promise.all([
    token
      ? getUserAnimeList(token)
          .then((res) => {
            anilistLoaded = true;
            for (const g of res.lists) {
              for (const e of g.entries) {
                anilistIds.add(e.mediaId);
                if (e.idMal) malIds.add(e.idMal);
              }
            }
          })
          .catch(() => {
            anilistLoaded = false;
          })
      : Promise.resolve(),
    malStatus.connected
      ? getMalUserList()
          .then((res) => {
            malLoaded = true;
            for (const e of res.entries) {
              malIds.add(e.malId);
            }
          })
          .catch(() => {
            malLoaded = false;
          })
      : Promise.resolve(),
  ]);

  return {
    anilistConnected: Boolean(token),
    malConnected: malStatus.connected,
    anilistLoaded,
    malLoaded,
    anilistIds,
    malIds,
  };
}
