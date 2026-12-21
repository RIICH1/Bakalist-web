import { requestJson } from '../nativeHttp';
import {
  anilistAddToList,
  getUserAnimeList,
  updateAnimeProgress,
  type AniListMediaEntry,
  type AniListMediaListGroup,
  type AniListViewerStats,
  type AniListWriteStatus,
  type UserAnimeList,
} from './anilist-personal';
import { ANILIST_GRAPHQL_URL, VIEWER_QUERY } from './anilist-queries';

export type {
  AniListMediaEntry,
  AniListMediaListGroup,
  AniListViewerStats,
  AniListWriteStatus,
  UserAnimeList,
};

export interface AniListViewerProfile {
  id: number;
  name: string;
  avatarUrl: string | null;
  statistics: {
    anime: AniListViewerStats;
  };
}

interface ViewerOnlyResponse {
  data?: {
    Viewer?: {
      id: number;
      name: string;
      avatar?: { large?: string | null; medium?: string | null } | null;
      statistics?: {
        anime?: {
          count?: number;
          minutesWatched?: number;
          episodesWatched?: number;
        } | null;
      } | null;
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

export async function getViewerProfile(token: string): Promise<AniListViewerProfile> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('Ingresa tu token de AniList.');
  }

  const res = await requestJson<ViewerOnlyResponse>(ANILIST_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${cleanToken}`,
    },
    body: { query: VIEWER_QUERY },
    timeoutMs: 12000,
  });

  if (res.errors?.length) {
    const msg = res.errors.map((e) => e.message || 'Error').join(' · ');
    throw new Error(msg || 'Token inválido o expirado.');
  }

  const viewer = res.data?.Viewer;
  if (!viewer?.id) {
    throw new Error('Token inválido o expirado.');
  }

  return {
    id: viewer.id,
    name: viewer.name,
    avatarUrl: viewer.avatar?.large || viewer.avatar?.medium || null,
    statistics: {
      anime: {
        count: viewer.statistics?.anime?.count ?? 0,
        minutesWatched: viewer.statistics?.anime?.minutesWatched ?? 0,
        episodesWatched: viewer.statistics?.anime?.episodesWatched ?? 0,
      },
    },
  };
}

export { anilistAddToList, getUserAnimeList };

export async function updateMediaProgress(
  token: string,
  mediaId: number,
  episode: number,
  status?: AniListWriteStatus,
): Promise<{ id: number; progress: number; status?: string | null }> {
  return updateAnimeProgress(token, mediaId, episode, status);
}
