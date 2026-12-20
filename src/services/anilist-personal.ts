import { requestJson } from '../nativeHttp';

export interface AniListViewerStats {
  count: number;
  minutesWatched: number;
  episodesWatched: number;
}

export interface AniListMediaEntry {
  entryId: number;
  mediaId: number;
  idMal?: number;
  progress: number;
  score: number;
  status: string;
  title: string;
  format: string;
  episodes: number | null;
  coverUrl: string | null;
  startDate?: string;
}

export interface AniListMediaListGroup {
  name: string;
  status: string;
  entries: AniListMediaEntry[];
}

export interface UserAnimeList {
  id: number;
  name: string;
  avatarUrl: string | null;
  statistics: {
    anime: AniListViewerStats;
  };
  lists: AniListMediaListGroup[];
}

interface GraphQlErrorItem {
  message?: string;
}

interface ViewerResponse {
  data?: {
    Viewer?: {
      id: number;
      name: string;
      avatar?: { medium?: string | null } | null;
      statistics?: {
        anime?: {
          count?: number;
          minutesWatched?: number;
          episodesWatched?: number;
        } | null;
      } | null;
    } | null;
  };
  errors?: GraphQlErrorItem[];
}

interface CollectionResponse {
  data?: {
    MediaListCollection?: {
      lists?: Array<{
        name?: string;
        status?: string;
        entries?: Array<{
          id: number;
          mediaId: number;
          progress?: number | null;
          score?: number | null;
          status?: string | null;
          media?: {
            id: number;
            idMal?: number | null;
            title?: {
              romaji?: string | null;
              english?: string | null;
              native?: string | null;
            } | null;
            format?: string | null;
            episodes?: number | null;
            coverImage?: { large?: string | null; medium?: string | null } | null;
            startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
          } | null;
        }>;
      }>;
    } | null;
  };
  errors?: GraphQlErrorItem[];
}

interface SaveEntryResponse {
  data?: {
    SaveMediaListEntry?: {
      id: number;
      progress: number;
    } | null;
  };
  errors?: GraphQlErrorItem[];
}

const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

const VIEWER_QUERY = `
query {
  Viewer {
    id
    name
    avatar { medium }
    statistics {
      anime {
        count
        minutesWatched
        episodesWatched
      }
    }
  }
}
`;

const COLLECTION_QUERY = `
query ($userId: Int!) {
  MediaListCollection(userId: $userId, type: ANIME) {
    lists {
      name
      status
      entries {
        id
        mediaId
        progress
        score
        status
        media {
          id
          idMal
          title { romaji english native }
          format
          episodes
          coverImage { large medium }
          startDate { year month day }
        }
      }
    }
  }
}
`;

const SAVE_PROGRESS_MUTATION = `
mutation ($mediaId: Int!, $progress: Int!) {
  SaveMediaListEntry(mediaId: $mediaId, progress: $progress) {
    id
    progress
  }
}
`;

function formatGraphQlErrors(errors?: GraphQlErrorItem[]): string {
  if (!Array.isArray(errors) || errors.length === 0) return 'Error desconocido de AniList';
  return errors.map((e) => e.message || 'Error').join(' · ');
}

export async function getUserAnimeList(token: string): Promise<UserAnimeList> {
  const cleanToken = token.trim();
  if (!cleanToken) {
    throw new Error('Falta el token de AniList.');
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
    Authorization: `Bearer ${cleanToken}`,
  };

  console.log('[AniList] Loading Viewer profile...');
  const viewerRes = await requestJson<ViewerResponse>(ANILIST_GRAPHQL_URL, {
    method: 'POST',
    headers,
    body: { query: VIEWER_QUERY },
    timeoutMs: 12000,
  });

  if (viewerRes.errors?.length) {
    console.error('[AniList] Viewer errors:', viewerRes.errors);
    throw new Error(formatGraphQlErrors(viewerRes.errors));
  }

  const viewer = viewerRes.data?.Viewer;
  if (!viewer?.id) {
    throw new Error('Token de AniList inválido o expirado.');
  }

  console.log('[AniList] Loading MediaListCollection for userId:', viewer.id);
  const collectionRes = await requestJson<CollectionResponse>(ANILIST_GRAPHQL_URL, {
    method: 'POST',
    headers,
    body: {
      query: COLLECTION_QUERY,
      variables: { userId: viewer.id },
    },
    timeoutMs: 15000,
  });

  if (collectionRes.errors?.length) {
    console.error('[AniList] Collection errors:', collectionRes.errors);
    throw new Error(formatGraphQlErrors(collectionRes.errors));
  }

  const rawLists = collectionRes.data?.MediaListCollection?.lists ?? [];
  const lists: AniListMediaListGroup[] = rawLists.map((list) => ({
    name: list.name || list.status || 'Lista',
    status: list.status || 'OTHER',
    entries: (list.entries ?? []).map((entry) => ({
      entryId: entry.id,
      mediaId: entry.mediaId,
      idMal: entry.media?.idMal ?? undefined,
      progress: entry.progress ?? 0,
      score: entry.score ?? 0,
      status: entry.status || list.status || 'CURRENT',
      title:
        entry.media?.title?.english?.trim() ||
        entry.media?.title?.romaji?.trim() ||
        entry.media?.title?.native?.trim() ||
        `Anime #${entry.mediaId}`,
      format: entry.media?.format || 'TV',
      episodes: entry.media?.episodes ?? null,
      coverUrl: entry.media?.coverImage?.large || entry.media?.coverImage?.medium || null,
      startDate: (() => {
        const sd = entry.media?.startDate;
        if (!sd?.year) return undefined;
        if (!sd.month) return `${sd.year}`;
        if (!sd.day) return `${sd.year}-${String(sd.month).padStart(2, '0')}`;
        return `${sd.year}-${String(sd.month).padStart(2, '0')}-${String(sd.day).padStart(2, '0')}`;
      })(),
    })),
  }));

  console.log(
    '[AniList] Loaded personal lists:',
    lists.length,
    'lists,',
    lists.reduce((sum, l) => sum + l.entries.length, 0),
    'entries',
  );

  return {
    id: viewer.id,
    name: viewer.name,
    avatarUrl: viewer.avatar?.medium || null,
    statistics: {
      anime: {
        count: viewer.statistics?.anime?.count ?? lists.reduce((s, l) => s + l.entries.length, 0),
        minutesWatched: viewer.statistics?.anime?.minutesWatched ?? 0,
        episodesWatched: viewer.statistics?.anime?.episodesWatched ?? 0,
      },
    },
    lists,
  };
}

export async function updateAnimeProgress(
  token: string,
  mediaId: number,
  episode: number,
): Promise<{ id: number; progress: number }> {
  const cleanToken = token.trim();
  if (!cleanToken) throw new Error('Falta el token de AniList.');
  if (!Number.isFinite(mediaId) || mediaId <= 0) {
    throw new Error('mediaId de AniList inválido.');
  }

  const res = await requestJson<SaveEntryResponse>(ANILIST_GRAPHQL_URL, {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'application/json',
      Authorization: `Bearer ${cleanToken}`,
    },
    body: {
      query: SAVE_PROGRESS_MUTATION,
      variables: { mediaId, progress: Math.max(0, Math.floor(episode)) },
    },
    timeoutMs: 12000,
  });

  if (res.errors?.length) {
    console.error('[AniList] SaveMediaListEntry errors:', res.errors);
    throw new Error(formatGraphQlErrors(res.errors));
  }

  const saved = res.data?.SaveMediaListEntry;
  if (!saved) {
    throw new Error('AniList no confirmó el guardado de progreso.');
  }
  console.log('[AniList] Updated progress:', { mediaId, progress: saved.progress });
  return saved;
}
