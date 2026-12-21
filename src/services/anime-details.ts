import { requestJson } from '../nativeHttp';
import { stripHtml } from '../utils/text';

const ANILIST_GRAPHQL_URL = 'https://graphql.anilist.co';

export interface RichAnimeDetails {
  id: number;
  idMal: number | null;
  title: {
    romaji: string;
    english: string | null;
    native: string | null;
  };
  synonyms: string[];
  format: string | null;
  status: string | null;
  episodes: number | null;
  duration: number | null;
  source: string | null;
  countryOfOrigin: string | null;
  season: string | null;
  seasonYear: number | null;
  startDate: string | null;
  endDate: string | null;
  startYear: number | null;
  averageScore: number | null;
  meanScore: number | null;
  popularity: number | null;
  favourites: number | null;
  updatedAt: number | null;
  genres: string[];
  tags: Array<{ name: string; rank: number; isMediaSpoiler?: boolean }>;
  description: string | null;
  coverImage: { large: string | null; medium: string | null };
  bannerImage: string | null;
  studios: string[];
  producers: string[];
  rankings: Array<{
    rank: number;
    type: string;
    context: string;
    allTime: boolean;
    year: number | null;
    season: string | null;
  }>;
  nextAiringEpisode: { episode: number; airingAt: number } | null;
  recentEpisodes: Array<{ number: number; airingAt: number }>;
  statusDistribution: Array<{ status: string; amount: number }>;
  scoreDistribution: Array<{ score: number; amount: number }>;
  related: Array<{
    id: number;
    idMal: number | null;
    title: string;
    relation: string;
    format: string | null;
    coverUrl: string | null;
    type: string;
  }>;
  recommendations: Array<{
    id: number;
    idMal: number | null;
    title: string;
    coverUrl: string | null;
    averageScore: number | null;
    format: string | null;
  }>;
  externalLinks: Array<{ site: string; url: string }>;
}

const RICH_ANIME_QUERY = `
query ($id: Int, $idMal: Int, $search: String) {
  Media(id: $id, idMal: $idMal, search: $search, type: ANIME) {
    id
    idMal
    title { romaji english native }
    synonyms
    format
    status
    episodes
    duration
    source
    countryOfOrigin
    season
    seasonYear
    startDate { year month day }
    endDate { year month day }
    averageScore
    meanScore
    popularity
    favourites
    updatedAt
    genres
    tags { name rank isMediaSpoiler }
    description(asHtml: false)
    coverImage { large medium }
    bannerImage
    studios {
      edges {
        isMain
        node { name isAnimationStudio }
      }
    }
    rankings {
      rank
      type
      context
      allTime
      year
      season
    }
    nextAiringEpisode { episode airingAt }
    airingSchedule(notYetAired: false, perPage: 10) {
      nodes { episode airingAt }
    }
    stats {
      scoreDistribution { score amount }
      statusDistribution { status amount }
    }
    relations {
      edges {
        relationType(version: 2)
        node {
          id
          idMal
          type
          format
          title { romaji english }
          coverImage { medium }
        }
      }
    }
    recommendations(perPage: 12, sort: RATING_DESC) {
      nodes {
        mediaRecommendation {
          id
          idMal
          format
          averageScore
          title { romaji english }
          coverImage { medium large }
        }
      }
    }
    externalLinks { site url }
  }
}
`;

interface RichAniListResponse {
  data?: {
    Media?: {
      id: number;
      idMal?: number | null;
      title?: { romaji?: string | null; english?: string | null; native?: string | null } | null;
      synonyms?: string[] | null;
      format?: string | null;
      status?: string | null;
      episodes?: number | null;
      duration?: number | null;
      source?: string | null;
      countryOfOrigin?: string | null;
      season?: string | null;
      seasonYear?: number | null;
      startDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
      endDate?: { year?: number | null; month?: number | null; day?: number | null } | null;
      averageScore?: number | null;
      meanScore?: number | null;
      popularity?: number | null;
      favourites?: number | null;
      updatedAt?: number | null;
      genres?: string[] | null;
      tags?: Array<{ name?: string; rank?: number; isMediaSpoiler?: boolean }> | null;
      description?: string | null;
      coverImage?: { large?: string | null; medium?: string | null } | null;
      bannerImage?: string | null;
      studios?: {
        edges?: Array<{
          isMain?: boolean;
          node?: { name?: string; isAnimationStudio?: boolean } | null;
        }>;
      } | null;
      rankings?: Array<{
        rank?: number;
        type?: string;
        context?: string;
        allTime?: boolean;
        year?: number | null;
        season?: string | null;
      }> | null;
      nextAiringEpisode?: { episode?: number; airingAt?: number } | null;
      airingSchedule?: {
        nodes?: Array<{ episode?: number; airingAt?: number }>;
      } | null;
      stats?: {
        scoreDistribution?: Array<{ score?: number; amount?: number }>;
        statusDistribution?: Array<{ status?: string; amount?: number }>;
      } | null;
      relations?: {
        edges?: Array<{
          relationType?: string;
          node?: {
            id?: number;
            idMal?: number | null;
            type?: string;
            format?: string | null;
            title?: { romaji?: string | null; english?: string | null } | null;
            coverImage?: { medium?: string | null } | null;
          } | null;
        }>;
      } | null;
      recommendations?: {
        nodes?: Array<{
          mediaRecommendation?: {
            id?: number;
            idMal?: number | null;
            format?: string | null;
            averageScore?: number | null;
            title?: { romaji?: string | null; english?: string | null } | null;
            coverImage?: { medium?: string | null; large?: string | null } | null;
          } | null;
        }>;
      } | null;
      externalLinks?: Array<{ site?: string; url?: string }> | null;
    } | null;
  };
  errors?: Array<{ message?: string }>;
}

function formatFuzzyDate(d?: { year?: number | null; month?: number | null; day?: number | null } | null): string | null {
  if (!d?.year) return null;
  if (!d.month) return String(d.year);
  if (!d.day) return `${d.year}-${String(d.month).padStart(2, '0')}`;
  return `${d.year}-${String(d.month).padStart(2, '0')}-${String(d.day).padStart(2, '0')}`;
}

const detailsCache = new Map<string, { ts: number; data: RichAnimeDetails | null }>();
const DETAILS_TTL_MS = 60 * 60 * 1000;

export async function getRichAnimeDetails(params: {
  aniListId?: number | null;
  malId?: number | null;
  title?: string | null;
}): Promise<RichAnimeDetails | null> {
  const alId = params.aniListId && params.aniListId > 0 ? Math.floor(params.aniListId) : undefined;
  const mId = !alId && params.malId && params.malId > 0 ? Math.floor(params.malId) : undefined;
  const search = !alId && !mId ? params.title?.trim() || undefined : undefined;

  if (!alId && !mId && !search) return null;

  const cacheKey = alId ? `al:${alId}` : mId ? `mal:${mId}` : `q:${search!.toLowerCase()}`;
  const hit = detailsCache.get(cacheKey);
  if (hit && Date.now() - hit.ts < DETAILS_TTL_MS) {
    return hit.data;
  }

  const variables: Record<string, number | string> = {};
  if (alId) variables.id = alId;
  else if (mId) variables.idMal = mId;
  else if (search) variables.search = search;

  try {
    const res = await requestJson<RichAniListResponse>(ANILIST_GRAPHQL_URL, {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
        Accept: 'application/json',
      },
      body: {
        query: RICH_ANIME_QUERY,
        variables,
      },
      timeoutMs: 12000,
    });

    const m = res?.data?.Media;
    if (!m?.id) {
      detailsCache.set(cacheKey, { ts: Date.now(), data: null });
      return null;
    }

    const studioEdges = m.studios?.edges ?? [];
    const studios = Array.from(
      new Set(
        studioEdges
          .filter((e) => e.node?.isAnimationStudio && e.node?.name)
          .map((e) => e.node!.name!),
      ),
    );
    const producers = Array.from(
      new Set(
        studioEdges
          .filter((e) => e.node && !e.node.isAnimationStudio && e.node.name)
          .map((e) => e.node!.name!),
      ),
    );

    const recentEpisodes = (m.airingSchedule?.nodes ?? [])
      .filter((n): n is { episode: number; airingAt: number } =>
        Boolean(typeof n?.episode === 'number' && typeof n?.airingAt === 'number'),
      )
      .sort((a, b) => b.episode - a.episode)
      .slice(0, 8)
      .map((n) => ({ number: n.episode, airingAt: n.airingAt }));

    const result: RichAnimeDetails = {
      id: m.id,
      idMal: m.idMal ?? null,
      title: {
        romaji: m.title?.romaji?.trim() || m.title?.english?.trim() || `Anime #${m.id}`,
        english: m.title?.english?.trim() || null,
        native: m.title?.native?.trim() || null,
      },
      synonyms: Array.isArray(m.synonyms)
        ? m.synonyms.map((s) => s.trim()).filter(Boolean)
        : [],
      format: m.format ?? null,
      status: m.status ?? null,
      episodes: typeof m.episodes === 'number' && m.episodes > 0 ? m.episodes : null,
      duration: typeof m.duration === 'number' && m.duration > 0 ? m.duration : null,
      source: m.source ? m.source.replace(/_/g, ' ') : null,
      countryOfOrigin: m.countryOfOrigin ?? 'JP',
      season: m.season ?? null,
      seasonYear: m.seasonYear ?? null,
      startDate: formatFuzzyDate(m.startDate),
      endDate: formatFuzzyDate(m.endDate),
      startYear: m.startDate?.year ?? m.seasonYear ?? null,
      averageScore: typeof m.averageScore === 'number' ? m.averageScore : null,
      meanScore: typeof m.meanScore === 'number' ? m.meanScore : null,
      popularity: typeof m.popularity === 'number' ? m.popularity : null,
      favourites: typeof m.favourites === 'number' ? m.favourites : null,
      updatedAt: typeof m.updatedAt === 'number' ? m.updatedAt : null,
      genres: Array.isArray(m.genres) ? m.genres.filter(Boolean) : [],
      tags: (m.tags ?? [])
        .filter((t): t is { name: string; rank: number; isMediaSpoiler?: boolean } =>
          Boolean(t?.name && !t.isMediaSpoiler),
        )
        .map((t) => ({ name: t.name, rank: Number(t.rank ?? 0) })),
      description: stripHtml(m.description) ?? null,
      coverImage: {
        large: m.coverImage?.large || m.coverImage?.medium || null,
        medium: m.coverImage?.medium || m.coverImage?.large || null,
      },
      bannerImage: m.bannerImage || null,
      studios,
      producers,
      rankings: (m.rankings ?? [])
        .filter((r) => typeof r?.rank === 'number')
        .map((r) => ({
          rank: r.rank!,
          type: r.type || 'RATED',
          context: r.context || '',
          allTime: Boolean(r.allTime),
          year: r.year ?? null,
          season: r.season ?? null,
        })),
      nextAiringEpisode:
        typeof m.nextAiringEpisode?.episode === 'number' &&
        typeof m.nextAiringEpisode?.airingAt === 'number'
          ? { episode: m.nextAiringEpisode.episode, airingAt: m.nextAiringEpisode.airingAt }
          : null,
      recentEpisodes,
      statusDistribution: (m.stats?.statusDistribution ?? [])
        .filter((s) => s?.status && typeof s.amount === 'number')
        .map((s) => ({ status: s.status!, amount: s.amount! })),
      scoreDistribution: (m.stats?.scoreDistribution ?? [])
        .filter((s) => typeof s?.score === 'number' && typeof s.amount === 'number')
        .map((s) => ({ score: s.score!, amount: s.amount! })),
      related: (m.relations?.edges ?? [])
        .filter((e) => e?.node?.id && e.node.type === 'ANIME')
        .map((e) => ({
          id: e.node!.id!,
          idMal: e.node!.idMal ?? null,
          title:
            e.node!.title?.english?.trim() ||
            e.node!.title?.romaji?.trim() ||
            `Anime #${e.node!.id}`,
          relation: (e.relationType || 'RELATED').replace(/_/g, ' '),
          format: e.node!.format ?? null,
          coverUrl: e.node!.coverImage?.medium ?? null,
          type: e.node!.type || 'ANIME',
        })),
      recommendations: (m.recommendations?.nodes ?? [])
        .map((n) => n?.mediaRecommendation)
        .filter((r): r is NonNullable<typeof r> & { id: number } => Boolean(r?.id))
        .map((r) => ({
          id: r.id,
          idMal: r.idMal ?? null,
          title: r.title?.english?.trim() || r.title?.romaji?.trim() || `Anime #${r.id}`,
          coverUrl: r.coverImage?.medium || r.coverImage?.large || null,
          averageScore: typeof r.averageScore === 'number' ? r.averageScore : null,
          format: r.format ?? null,
        })),
      externalLinks: (m.externalLinks ?? [])
        .filter((l): l is { site: string; url: string } => Boolean(l?.site && l?.url))
        .map((l) => ({ site: l.site, url: l.url })),
    };

    detailsCache.set(cacheKey, { ts: Date.now(), data: result });
    detailsCache.set(`al:${m.id}`, { ts: Date.now(), data: result });
    return result;
  } catch (err) {
    console.warn('[AnimeDetails] AniList fetch failed:', err);
    return null;
  }
}
