export const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

export const VIEWER_QUERY = `
query {
  Viewer {
    id
    name
    avatar { large medium }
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

export const VIEWER_LIST_QUERY = `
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
          nextAiringEpisode { airingAt episode }
        }
      }
    }
  }
}
`;

export const SAVE_PROGRESS_MUTATION = `
mutation ($mediaId: Int!, $progress: Int!, $status: MediaListStatus) {
  SaveMediaListEntry(mediaId: $mediaId, progress: $progress, status: $status) {
    id
    progress
    status
  }
}
`;
