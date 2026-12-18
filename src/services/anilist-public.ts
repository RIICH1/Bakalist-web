import { requestJson } from '../nativeHttp';

export interface AniListEntry {
  mediaId: number;
  title: string;
  status: string;
  listStatus: string;
  progress: number;
  episodes: number | null;
  score: number;
  posterUrl: string | null;
  type: string;
}

export interface AniListPublicListGroup {
  name: string;
  status: string;
  entries: AniListEntry[];
}

export interface AniListPublicProfile {
  id: number;
  name: string;
  avatarUrl: string | null;
  totalCount: number;
  episodesWatched: number;
  lists: AniListPublicListGroup[];
  entries: AniListEntry[];
}

interface GraphQlErrorItem {
  message?: string;
  status?: number;
}

interface PublicUserResponse {
  data?: {
    User?: {
      id: number;
      name: string;
      avatar?: { medium?: string | null } | null;
      statistics?: {
        anime?: {
          count?: number;
          episodesWatched?: number;
        } | null;
      } | null;
    } | null;
  };
  errors?: GraphQlErrorItem[];
}

interface PublicCollectionResponse {
  data?: {
    MediaListCollection?: {
      lists?: Array<{
        name?: string;
        status?: string;
        entries?: Array<{
          mediaId: number;
          progress?: number | null;
          score?: number | null;
          status?: string | null;
          media?: {
            id: number;
            format?: string | null;
            type?: string | null;
            episodes?: number | null;
            title?: {
              romaji?: string | null;
              english?: string | null;
              native?: string | null;
            } | null;
            coverImage?: { large?: string | null; medium?: string | null } | null;
          } | null;
        }>;
      }>;
    } | null;
  };
  errors?: GraphQlErrorItem[];
}

const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

const PUBLIC_USER_QUERY = `
query ($name: String!) {
  User(name: $name) {
    id
    name
    avatar { medium }
    statistics {
      anime {
        count
        episodesWatched
      }
    }
  }
}
`;

const PUBLIC_COLLECTION_QUERY = `
query ($userId: Int!) {
  MediaListCollection(userId: $userId, type: ANIME) {
    lists {
      name
      status
      entries {
        mediaId
        progress
        score
        status
        media {
          id
          format
          type
          episodes
          title { romaji english native }
          coverImage { large medium }
        }
      }
    }
  }
}
`;

export async function getPublicAnimeProfile(username: string): Promise<AniListPublicProfile> {
  const cleanName = username.trim();
  if (!cleanName) {
    throw new Error('Ingresa un nombre de usuario de AniList.');
  }

  const headers = {
    'Content-Type': 'application/json',
    Accept: 'application/json',
  };

  let userRes: PublicUserResponse;
  try {
    userRes = await requestJson<PublicUserResponse>(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers,
      body: {
        query: PUBLIC_USER_QUERY,
        variables: { name: cleanName },
      },
      timeoutMs: 12000,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/404|not found/i.test(msg)) {
      throw new Error(`Usuario "${cleanName}" no existe en AniList.`);
    }
    throw new Error(`No se pudo consultar AniList: ${msg}`);
  }

  if (userRes.errors?.length) {
    const combined = userRes.errors.map((e) => e.message || '').join(' ');
    if (/not found/i.test(combined)) {
      throw new Error(`Usuario "${cleanName}" no existe en AniList.`);
    }
    if (/private/i.test(combined)) {
      throw new Error(
        'La lista de este usuario es privada. Desactiva "Hide my anime list" en AniList → Settings → Profile.',
      );
    }
    throw new Error(combined || 'Error al buscar usuario en AniList.');
  }

  const user = userRes.data?.User;
  if (!user?.id) {
    throw new Error(`Usuario "${cleanName}" no existe en AniList.`);
  }

  let colRes: PublicCollectionResponse;
  try {
    colRes = await requestJson<PublicCollectionResponse>(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers,
      body: {
        query: PUBLIC_COLLECTION_QUERY,
        variables: { userId: user.id },
      },
      timeoutMs: 15000,
    });
  } catch (err) {
    const msg = err instanceof Error ? err.message : String(err);
    if (/403|private/i.test(msg)) {
      throw new Error(
        'La lista de este usuario es privada. Desactiva "Hide my anime list" en AniList → Settings → Profile.',
      );
    }
    throw new Error(`No se pudo cargar la lista de AniList: ${msg}`);
  }

  if (colRes.errors?.length) {
    const combined = colRes.errors.map((e) => e.message || '').join(' ');
    if (/private|403/i.test(combined)) {
      throw new Error(
        'La lista de este usuario es privada. Desactiva "Hide my anime list" en AniList → Settings → Profile.',
      );
    }
    throw new Error(combined || 'Error al cargar la lista pública de AniList.');
  }

  const collection = colRes.data?.MediaListCollection;
  if (!collection) {
    throw new Error(
      'La lista de este usuario es privada o no está disponible. Verifica que "Hide my anime list" esté desactivado en AniList.',
    );
  }

  const rawLists = collection.lists ?? [];
  const lists: AniListPublicListGroup[] = [];
  const allEntries: AniListEntry[] = [];

  for (const list of rawLists) {
    const groupEntries: AniListEntry[] = (list.entries ?? []).map((e) => ({
      mediaId: e.mediaId,
      title:
        e.media?.title?.english?.trim() ||
        e.media?.title?.romaji?.trim() ||
        e.media?.title?.native?.trim() ||
        `Anime #${e.mediaId}`,
      status: list.name || e.status || 'Lista',
      listStatus: list.status || e.status || 'OTHER',
      progress: e.progress ?? 0,
      episodes: e.media?.episodes ?? null,
      score: e.score ?? 0,
      posterUrl: e.media?.coverImage?.large || e.media?.coverImage?.medium || null,
      type: e.media?.format || e.media?.type || 'TV',
    }));

    lists.push({
      name: list.name || list.status || 'Lista',
      status: list.status || 'OTHER',
      entries: groupEntries,
    });
    allEntries.push(...groupEntries);
  }

  return {
    id: user.id,
    name: user.name,
    avatarUrl: user.avatar?.medium || null,
    totalCount: user.statistics?.anime?.count ?? allEntries.length,
    episodesWatched: user.statistics?.anime?.episodesWatched ?? 0,
    lists,
    entries: allEntries,
  };
}

export async function getPublicAnimeList(username: string): Promise<AniListEntry[]> {
  const profile = await getPublicAnimeProfile(username);
  return profile.entries;
}
