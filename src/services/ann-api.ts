import { resolveApiUrl } from '../api';
import { isNativeRuntime, requestText } from '../nativeHttp';

const ANN_API_BASE = 'https://cdn.animenewsnetwork.com/encyclopedia/api.xml';
const ANN_REPORTS_BASE = 'https://www.animenewsnetwork.com/encyclopedia/reports.xml';
const UPCOMING_CACHE_KEY = 'bakalist_ann_upcoming_v1';
const DETAILS_CACHE_PREFIX = 'bakalist_ann_detail_v1_';
const UPCOMING_CACHE_TTL_MS = 6 * 60 * 60 * 1000;
const DETAILS_CACHE_TTL_MS = 24 * 60 * 60 * 1000;

export interface AnnAnime {
  id: string;
  title: string;
  type: string;
  precision: string;
  country?: string;
  vintage?: string;
  coverUrl?: string | null;
  rating?: number | null;
  genres?: string[];
  synopsis?: string;
  episodes?: number | null;
}

export interface AnnEpisode {
  season: number;
  number: number;
  title: string;
  airdate: string;
}

export interface AiringState {
  remaining: number;
  currentKey: string;
  currentEpisode: string;
  episodeDate: string;
  episodeIsoDate: string;
  nextEpisode: AnnEpisode | null;
  recentEpisodes: AnnEpisode[];
  upcomingEpisodes: AnnEpisode[];
}

export type AnimeTypeCategory = 'TV' | 'OAV' | 'Movie';

export function normalizeAnimeType(raw?: string): AnimeTypeCategory {
  const t = (raw || '').trim().toLowerCase();
  if (t.includes('movie') || t.includes('film')) return 'Movie';
  if (t.includes('oav') || t.includes('ova')) return 'OAV';
  return 'TV';
}

export function animeTypeBadgeClass(raw?: string): string {
  const cat = normalizeAnimeType(raw);
  if (cat === 'Movie') return 'bg-red-600 text-white';
  if (cat === 'OAV') return 'bg-amber-400 text-[#0B0F1A]';
  return 'bg-blue-600 text-white';
}

export interface AnnAnimeDetails extends AnnAnime {
  synopsis?: string;
  genres: string[];
  episodes: number | null;
  releaseDate?: string;
  rating: number | null;
  votes?: number | null;
  coverUrl: string | null;
  posterUrl: string | null;
  altTitles?: string[];
}

export interface AnnUpcomingResult {
  items: AnnAnime[];
  fromCache: boolean;
  error?: string;
}

export function getCurrentSeasonKey(date = new Date()): string {
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  if (month >= 1 && month <= 3) return `winter ${year}`;
  if (month >= 4 && month <= 6) return `spring ${year}`;
  if (month >= 7 && month <= 9) return `summer ${year}`;
  return `fall ${year}`;
}

export function getCurrentSeasonLabel(date = new Date()): string {
  const month = date.getMonth() + 1;
  const year = date.getFullYear();
  if (month >= 1 && month <= 3) return `Invierno ${year}`;
  if (month >= 4 && month <= 6) return `Primavera ${year}`;
  if (month >= 7 && month <= 9) return `Verano ${year}`;
  return `Otoño ${year}`;
}

function buildAnnFetchUrl(directUrl: string): string {
  if (isNativeRuntime()) {
    return directUrl;
  }
  return resolveApiUrl(`/api/ann/xml?url=${encodeURIComponent(directUrl)}`);
}

async function fetchAnnXml(directUrl: string, timeoutMs = 15000): Promise<string> {
  const targetUrl = buildAnnFetchUrl(directUrl);
  const res = await requestText(targetUrl, {
    method: 'GET',
    headers: { Accept: 'application/xml, text/xml, */*' },
    timeoutMs,
  });
  if (!res.ok) {
    throw new Error(`Anime News Network respondió HTTP ${res.status}`);
  }
  const text = (res.text || '').trim();
  if (!text) {
    throw new Error('Respuesta vacía de Anime News Network');
  }
  if (/<!doctype html|<html/i.test(text.slice(0, 200))) {
    throw new Error('Anime News Network devolvió HTML en lugar de XML');
  }
  return text;
}

function parseXmlDocument(xml: string): Document | null {
  if (typeof DOMParser === 'undefined') return null;
  const parser = new DOMParser();
  const doc = parser.parseFromString(xml, 'text/xml');
  if (doc.querySelector('parsererror')) {
    return null;
  }
  return doc;
}

function parseAnimeNode(el: Element): AnnAnimeDetails {
  const id = el.getAttribute('id') || '';
  const title = el.getAttribute('name') || el.querySelector('name')?.textContent?.trim() || 'Sin título';
  const type = el.getAttribute('type') || el.querySelector('type')?.textContent?.trim() || 'Anime';
  const precision =
    el.getAttribute('precision') || el.querySelector('precision')?.textContent?.trim() || '';

  const genres: string[] = [];
  const altTitles: string[] = [];
  let synopsis: string | undefined;
  let episodes: number | null = null;
  let releaseDate: string | undefined;
  let coverUrl: string | null = null;

  const infoNodes = Array.from(el.querySelectorAll('info'));
  for (const info of infoNodes) {
    const infoType = info.getAttribute('type') || '';
    const text = info.textContent?.trim() || '';
    if (infoType === 'Plot Summary' && text && !synopsis) {
      synopsis = text;
    } else if (infoType === 'Genres' && text) {
      genres.push(text);
    } else if (infoType === 'Number of episodes' && text) {
      const parsed = Number.parseInt(text, 10);
      if (Number.isFinite(parsed) && parsed > 0) episodes = parsed;
    } else if (infoType === 'Vintage' && text && !releaseDate) {
      releaseDate = text;
    } else if (infoType === 'Alternative title' && text) {
      altTitles.push(text);
    } else if (infoType === 'Picture') {
      const imgNodes = Array.from(info.querySelectorAll('img'));
      const bestImg = imgNodes.sort((a, b) => {
        const aw = Number(a.getAttribute('width') || 0);
        const bw = Number(b.getAttribute('width') || 0);
        return bw - aw;
      })[0];
      const rawCandidate = (bestImg?.getAttribute('src') || info.getAttribute('src') || '').trim();
      let candidate = rawCandidate;
      if (candidate.startsWith('//')) {
        candidate = `https:${candidate}`;
      } else if (candidate.startsWith('http://cdn.animenewsnetwork.com')) {
        candidate = candidate.replace('http://', 'https://');
      }
      if (candidate && (candidate.startsWith('https://') || candidate.startsWith('http://'))) {
        coverUrl = candidate;
      }
    }
  }

  const ratingsEl = el.querySelector('ratings');
  const rawScore =
    ratingsEl?.getAttribute('weighted_score') || ratingsEl?.getAttribute('bayesian_score');
  const parsedScore = rawScore ? Number.parseFloat(rawScore) : NaN;
  const rating = Number.isFinite(parsedScore) ? Math.round(parsedScore * 100) / 100 : null;
  const rawVotes = ratingsEl?.getAttribute('nb_votes');
  const parsedVotes = rawVotes ? Number.parseInt(rawVotes, 10) : NaN;
  const votes = Number.isFinite(parsedVotes) ? parsedVotes : null;

  return {
    id,
    title,
    type,
    precision,
    country: 'JP',
    vintage: releaseDate,
    releaseDate,
    synopsis,
    genres: Array.from(new Set(genres)),
    episodes,
    rating,
    votes,
    coverUrl,
    posterUrl: coverUrl,
    altTitles: altTitles.slice(0, 5),
  };
}

function parseAnnListXml(xml: string): AnnAnime[] {
  const doc = parseXmlDocument(xml);
  if (!doc) return [];

  const animeNodes = Array.from(doc.querySelectorAll('ann > anime'));
  if (animeNodes.length > 0) {
    return animeNodes
      .map((node) => parseAnimeNode(node))
      .filter((item) => Boolean(item.id && item.title));
  }

  const items = Array.from(doc.querySelectorAll('report > item, item'));
  return items
    .map((item): AnnAnime => ({
      id: item.querySelector('id')?.textContent?.trim() || item.getAttribute('id') || '',
      title: item.querySelector('name')?.textContent?.trim() || '',
      type: item.querySelector('type')?.textContent?.trim() || 'Anime',
      precision: item.querySelector('precision')?.textContent?.trim() || '',
      vintage: item.querySelector('vintage')?.textContent?.trim() || undefined,
    }))
    .filter((item) => Boolean(item.id && item.title));
}

function parseAnnDetailsXml(xml: string): AnnAnimeDetails | null {
  const doc = parseXmlDocument(xml);
  if (!doc) return null;
  const animeEl = doc.querySelector('ann > anime') || doc.querySelector('anime');
  if (!animeEl) return null;
  return parseAnimeNode(animeEl);
}

export async function searchAnime(query: string): Promise<AnnAnime[]> {
  const clean = query.trim();
  if (!clean) return [];

  const apiUrl = `${ANN_API_BASE}?title=~${encodeURIComponent(clean)}`;
  try {
    const xml = await fetchAnnXml(apiUrl);
    const parsed = parseAnnListXml(xml);
    if (parsed.length > 0) return parsed;
  } catch (err) {
    console.warn('[ANN] api.xml search failed, trying reports.xml:', err);
  }

  const reportUrl = `${ANN_REPORTS_BASE}?id=155&type=anime&nlist=50&name=~${encodeURIComponent(clean)}`;
  const fallbackXml = await fetchAnnXml(reportUrl);
  return parseAnnListXml(fallbackXml);
}

export async function getAnimeDetails(id: string): Promise<AnnAnimeDetails | null> {
  const cleanId = id.trim();
  if (!cleanId) return null;

  try {
    if (typeof localStorage !== 'undefined') {
      const cachedRaw = localStorage.getItem(`${DETAILS_CACHE_PREFIX}${cleanId}`);
      if (cachedRaw) {
        const cached = JSON.parse(cachedRaw) as { savedAt: number; data: AnnAnimeDetails };
        if (cached?.data && Date.now() - cached.savedAt < DETAILS_CACHE_TTL_MS) {
          return cached.data;
        }
      }
    }
  } catch {
    // Ignore malformed cache
  }

  const xml = await fetchAnnXml(`${ANN_API_BASE}?anime=${encodeURIComponent(cleanId)}`);
  const parsed = parseAnnDetailsXml(xml);
  if (parsed) {
    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(
          `${DETAILS_CACHE_PREFIX}${cleanId}`,
          JSON.stringify({ savedAt: Date.now(), data: parsed }),
        );
      }
    } catch {
      // Ignore quota errors
    }
  }
  return parsed;
}

function readCachedDetails(id: string): AnnAnimeDetails | null {
  try {
    if (typeof localStorage === 'undefined') return null;
    const cachedRaw = localStorage.getItem(`${DETAILS_CACHE_PREFIX}${id}`);
    if (!cachedRaw) return null;
    const cached = JSON.parse(cachedRaw) as { savedAt: number; data: AnnAnimeDetails };
    if (cached?.data && Date.now() - cached.savedAt < DETAILS_CACHE_TTL_MS) {
      return {
        ...cached.data,
        posterUrl: cached.data.posterUrl ?? cached.data.coverUrl ?? null,
      };
    }
  } catch {
    // Ignore malformed cache
  }
  return null;
}

function writeCachedDetails(details: AnnAnimeDetails): void {
  try {
    if (typeof localStorage !== 'undefined' && details.id) {
      localStorage.setItem(
        `${DETAILS_CACHE_PREFIX}${details.id}`,
        JSON.stringify({ savedAt: Date.now(), data: details }),
      );
    }
  } catch {
    // Ignore quota errors
  }
}

export async function getAnimeDetailsBatch(
  ids: string[],
  maxChunk = 10,
): Promise<Record<string, AnnAnimeDetails>> {
  const result: Record<string, AnnAnimeDetails> = {};
  const missing: string[] = [];

  for (const rawId of ids) {
    const id = rawId.trim();
    if (!id || id in result || missing.includes(id)) continue;
    const cached = readCachedDetails(id);
    if (cached) {
      result[id] = cached;
    } else {
      missing.push(id);
    }
  }

  for (let i = 0; i < missing.length; i += maxChunk) {
    const chunk = missing.slice(i, i + maxChunk);
    if (chunk.length === 0) continue;
    try {
      const xml = await fetchAnnXml(`${ANN_API_BASE}?anime=${chunk.map(encodeURIComponent).join('/')}`);
      const doc = parseXmlDocument(xml);
      if (!doc) continue;
      const nodes = Array.from(doc.querySelectorAll('ann > anime, anime'));
      for (const node of nodes) {
        const parsed = parseAnimeNode(node);
        if (parsed.id) {
          result[parsed.id] = parsed;
          writeCachedDetails(parsed);
        }
      }
    } catch {
      // Fail gracefully per chunk so partial covers still display
    }
  }

  return result;
}

export async function getUpcomingAnime(forceRefresh = false): Promise<AnnUpcomingResult> {
  let cachedItems: AnnAnime[] = [];
  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(UPCOMING_CACHE_KEY);
      if (raw) {
        const parsed = JSON.parse(raw) as { savedAt: number; items: AnnAnime[] };
        if (Array.isArray(parsed?.items)) {
          cachedItems = parsed.items;
          if (!forceRefresh && Date.now() - parsed.savedAt < UPCOMING_CACHE_TTL_MS && parsed.items.length > 0) {
            return { items: parsed.items, fromCache: true };
          }
        }
      }
    }
  } catch {
    // Ignore malformed cache
  }

  try {
    const url = `${ANN_REPORTS_BASE}?id=155&type=anime&nlist=50`;
    const xml = await fetchAnnXml(url);
    const items = parseAnnListXml(xml);
    if (items.length > 0) {
      try {
        if (typeof localStorage !== 'undefined') {
          localStorage.setItem(
            UPCOMING_CACHE_KEY,
            JSON.stringify({ savedAt: Date.now(), items }),
          );
        }
      } catch {
        // Ignore quota errors
      }
      return { items, fromCache: false };
    }
    throw new Error('No se encontraron títulos de anime en la respuesta de ANN.');
  } catch (err) {
    const message =
      err instanceof Error ? err.message : 'No se pudo conectar con Anime News Network.';
    return {
      items: cachedItems,
      fromCache: cachedItems.length > 0,
      error: message,
    };
  }
}

export function formatEpisodeKey(season: number, number: number): string {
  return `S${String(season).padStart(2, '0')}E${String(number).padStart(2, '0')}`;
}

function formatIsoDateEs(iso: string): string {
  if (!iso) return '—';
  const parsed = new Date(iso);
  if (Number.isNaN(parsed.getTime())) return iso;
  return parsed.toLocaleDateString('es-ES', {
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

const EPISODES_CACHE_PREFIX = 'bakalist_ann_eps_v1_';
const EPISODES_CACHE_TTL_MS = 6 * 60 * 60 * 1000;

export async function getAnimeEpisodes(id: string): Promise<AnnEpisode[]> {
  const cleanId = id.trim();
  if (!cleanId) return [];

  try {
    if (typeof localStorage !== 'undefined') {
      const raw = localStorage.getItem(`${EPISODES_CACHE_PREFIX}${cleanId}`);
      if (raw) {
        const cached = JSON.parse(raw) as { savedAt: number; episodes: AnnEpisode[] };
        if (Array.isArray(cached?.episodes) && Date.now() - cached.savedAt < EPISODES_CACHE_TTL_MS) {
          return cached.episodes;
        }
      }
    }
  } catch {
    // Ignore malformed cache
  }

  try {
    const xml = await fetchAnnXml(`${ANN_API_BASE}?anime=${encodeURIComponent(cleanId)}`);
    const doc = parseXmlDocument(xml);
    if (!doc) return [];

    const epNodes = Array.from(doc.querySelectorAll('episode'));
    const episodes: AnnEpisode[] = epNodes
      .map((ep, idx) => {
        const rawSeason = ep.getAttribute('season') || '1';
        const rawNum = ep.getAttribute('num') || ep.getAttribute('episode') || String(idx + 1);
        const season = Number.parseInt(rawSeason, 10);
        const number = Number.parseFloat(rawNum);
        const titleEl =
          ep.querySelector('title[lang="EN"]') ||
          ep.querySelector('title') ||
          null;
        const airdate = ep.getAttribute('airdate') || '';
        return {
          season: Number.isFinite(season) && season > 0 ? season : 1,
          number: Number.isFinite(number) && number > 0 ? number : idx + 1,
          title: titleEl?.textContent?.trim() || '',
          airdate,
        };
      })
      .sort((a, b) => (a.season !== b.season ? a.season - b.season : a.number - b.number));

    try {
      if (typeof localStorage !== 'undefined') {
        localStorage.setItem(
          `${EPISODES_CACHE_PREFIX}${cleanId}`,
          JSON.stringify({ savedAt: Date.now(), episodes }),
        );
      }
    } catch {
      // Ignore quota errors
    }
    return episodes;
  } catch {
    return [];
  }
}

export function computeAiringState(
  episodes: AnnEpisode[],
  fallbackVintage?: string,
  watchedEpisodes: string[] = [],
): AiringState {
  const today = new Date();
  today.setHours(0, 0, 0, 0);

  const hasAnyDate = episodes.some((e) => Boolean(e.airdate));
  if (episodes.length === 0) {
    return {
      remaining: 0,
      currentKey: 'current',
      currentEpisode: 'Sin episodios listados',
      episodeDate: fallbackVintage || '—',
      episodeIsoDate: '',
      nextEpisode: null,
      recentEpisodes: [],
      upcomingEpisodes: [],
    };
  }

  const aired = hasAnyDate
    ? episodes.filter((e) => {
        if (!e.airdate) return true;
        const d = new Date(e.airdate);
        return !Number.isNaN(d.getTime()) && d <= today;
      })
    : episodes;

  const upcoming = hasAnyDate
    ? episodes.filter((e) => {
        if (!e.airdate) return false;
        const d = new Date(e.airdate);
        return !Number.isNaN(d.getTime()) && d > today;
      })
    : [];

  const unwatchedAired = aired.filter(
    (e) => !watchedEpisodes.includes(formatEpisodeKey(e.season, e.number)),
  );
  const current = unwatchedAired[0] ?? aired[aired.length - 1] ?? episodes[0];
  const currentKey = formatEpisodeKey(current.season, current.number);
  const epNumStr = String(current.number).padStart(2, '0');
  const currentEpisode = `${current.season}x${epNumStr}${current.title ? ` ${current.title}` : ''}`;

  return {
    remaining: unwatchedAired.length + upcoming.length,
    currentKey,
    currentEpisode,
    episodeDate: current.airdate ? formatIsoDateEs(current.airdate) : fallbackVintage || '—',
    episodeIsoDate: current.airdate || '',
    nextEpisode: upcoming[0] ?? null,
    recentEpisodes: [...aired].reverse().slice(0, 5),
    upcomingEpisodes: upcoming.slice(0, 5),
  };
}

