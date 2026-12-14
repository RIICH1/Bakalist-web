import { fetchSourceChapters, loadSettings, saveSettings, type SourceChaptersResponse } from '../api';
import type {
  AccountSettings,
  CatalogSourceItem,
  SourceCustomHeaders,
  SourceMangaResult,
} from '../types';
import { getSourcePriorityScore, isSourceAutoDisabled } from './source-reliability';

export interface MangaKeyInput {
  seriesId?: number;
  directSourceManga?: SourceMangaResult | null;
  title?: string;
}

export function getMangaKey(input: MangaKeyInput): string {
  if (input.seriesId && input.seriesId > 0) {
    return String(input.seriesId);
  }
  if (input.directSourceManga) {
    const idOrUrl = input.directSourceManga.id || input.directSourceManga.url;
    return `direct:${input.directSourceManga.sourceId}:${idOrUrl}`;
  }
  const cleanTitle = (input.title || '').trim().toLowerCase();
  if (cleanTitle) {
    return `title:${cleanTitle}`;
  }
  return 'workspace:global';
}

export function getFavoriteSource(
  mangaId: string,
  settingsOverride?: AccountSettings,
): string | null {
  if (!mangaId) return null;
  const settings = settingsOverride ?? loadSettings();
  const value = settings.favoriteSources?.[mangaId];
  return typeof value === 'string' && value.trim() ? value.trim() : null;
}

export function setFavoriteSource(
  mangaId: string,
  sourceId: string | null,
  settingsOverride?: AccountSettings,
): AccountSettings {
  const current = settingsOverride ?? loadSettings();
  const nextFavorites: Record<string, string | null> = {
    ...(current.favoriteSources ?? {}),
  };

  if (sourceId && sourceId.trim()) {
    nextFavorites[mangaId] = sourceId.trim();
  } else {
    delete nextFavorites[mangaId];
  }

  const nextSettings: AccountSettings = {
    ...current,
    favoriteSources: nextFavorites,
  };
  saveSettings(nextSettings);
  return nextSettings;
}

export function removeSourceFromFavorites(
  sourceId: string,
  settingsOverride?: AccountSettings,
): AccountSettings | null {
  const current = settingsOverride ?? loadSettings();
  const existing = current.favoriteSources;
  if (!existing) return null;

  let changed = false;
  const nextFavorites: Record<string, string | null> = {};
  for (const [mangaKey, favId] of Object.entries(existing)) {
    if (favId === sourceId) {
      changed = true;
    } else if (favId) {
      nextFavorites[mangaKey] = favId;
    }
  }
  if (!changed) return null;

  const nextSettings: AccountSettings = {
    ...current,
    favoriteSources: nextFavorites,
  };
  saveSettings(nextSettings);
  return nextSettings;
}

export function sortSourcesForManga(
  sources: CatalogSourceItem[],
  mangaId: string,
  settingsOverride?: AccountSettings,
  preferredLangCode?: string,
): CatalogSourceItem[] {
  const favoriteId = getFavoriteSource(mangaId, settingsOverride);
  return [...sources].sort((a, b) => {
    if (favoriteId) {
      const aFav = a.id === favoriteId ? 1 : 0;
      const bFav = b.id === favoriteId ? 1 : 0;
      if (bFav !== aFav) return bFav - aFav;
    }
    const aDisabled = isSourceAutoDisabled(a.id) ? 1 : 0;
    const bDisabled = isSourceAutoDisabled(b.id) ? 1 : 0;
    if (aDisabled !== bDisabled) return aDisabled - bDisabled;

    const pinDiff = Number(Boolean(b.pinned)) - Number(Boolean(a.pinned));
    if (pinDiff !== 0) return pinDiff;

    if (preferredLangCode && preferredLangCode !== 'ALL') {
      const aLang = (a.lang || '').toLowerCase().startsWith(preferredLangCode) ? 1 : 0;
      const bLang = (b.lang || '').toLowerCase().startsWith(preferredLangCode) ? 1 : 0;
      if (bLang !== aLang) return bLang - aLang;
    }

    const reliabilityDiff = getSourcePriorityScore(b.id) - getSourcePriorityScore(a.id);
    if (reliabilityDiff !== 0) return reliabilityDiff;

    return a.name.localeCompare(b.name);
  });
}

export interface ChapterFallbackAttempt {
  sourceId: string;
  sourceName: string;
  chaptersCount: number;
  error?: string;
}

export interface ChapterFallbackResult {
  chosenSourceId: string;
  result: SourceChaptersResponse;
  triedSources: ChapterFallbackAttempt[];
}

export type FetchChaptersFn = (params: {
  seriesId: number;
  seriesTitle: string;
  alternativeTitles?: string[];
  sourceId: string;
  baseUrl?: string;
  mangaUrl?: string;
  customHeaders?: SourceCustomHeaders;
  forceRefresh?: boolean;
  mangaId?: string;
  signal?: AbortSignal;
}) => Promise<SourceChaptersResponse>;

export async function searchChaptersWithFavoriteFallback(params: {
  mangaId: string;
  seriesId: number;
  seriesTitle: string;
  alternativeTitles?: string[];
  sources: CatalogSourceItem[];
  sourceHeaders?: Record<string, SourceCustomHeaders>;
  favoriteSourceId?: string | null;
  preferredFirstSourceId?: string | null;
  mangaUrlForFirst?: string;
  forceRefresh?: boolean;
  signal?: AbortSignal;
  fetchChaptersFn?: FetchChaptersFn;
  onAttemptSource?: (source: CatalogSourceItem) => void;
}): Promise<ChapterFallbackResult | null> {
  if (params.sources.length === 0) return null;

  const fetchFn = params.fetchChaptersFn ?? fetchSourceChapters;
  const seen = new Set<string>();
  const orderedQueue: CatalogSourceItem[] = [];

  const pushIfNew = (src: CatalogSourceItem | undefined) => {
    if (!src || seen.has(src.id)) return;
    seen.add(src.id);
    orderedQueue.push(src);
  };

  if (params.favoriteSourceId) {
    pushIfNew(params.sources.find((s) => s.id === params.favoriteSourceId));
  }
  if (params.preferredFirstSourceId) {
    pushIfNew(params.sources.find((s) => s.id === params.preferredFirstSourceId));
  }
  for (const src of params.sources) {
    pushIfNew(src);
  }

  const triedSources: ChapterFallbackAttempt[] = [];
  let firstAttemptResult: { sourceId: string; res: SourceChaptersResponse } | null = null;
  let lastErrorResult: { sourceId: string; res: SourceChaptersResponse } | null = null;

  for (let i = 0; i < orderedQueue.length; i += 1) {
    if (params.signal?.aborted) {
      throw new DOMException('Aborted', 'AbortError');
    }
    const src = orderedQueue[i];
    params.onAttemptSource?.(src);

    let res: SourceChaptersResponse;
    try {
      res = await fetchFn({
        seriesId: params.seriesId,
        seriesTitle: params.seriesTitle,
        alternativeTitles: params.alternativeTitles,
        sourceId: src.id,
        baseUrl: src.baseUrl,
        mangaUrl: i === 0 ? params.mangaUrlForFirst : undefined,
        customHeaders: params.sourceHeaders?.[src.id],
        forceRefresh: params.forceRefresh,
        mangaId: params.mangaId,
        signal: params.signal,
      });
    } catch (err) {
      if (params.signal?.aborted || (err instanceof Error && err.name === 'AbortError')) {
        throw err;
      }
      res = {
        sourceId: src.id,
        sourceName: src.name,
        baseUrl: src.baseUrl,
        matchedManga: null,
        chapters: [],
        error: err instanceof Error ? err.message : `Error al consultar ${src.name}`,
      };
    }

    triedSources.push({
      sourceId: src.id,
      sourceName: src.name,
      chaptersCount: res.chapters.length,
      error: res.error,
    });

    if (!firstAttemptResult) {
      firstAttemptResult = { sourceId: src.id, res };
    }
    if (res.error || res.requiresHeaders) {
      lastErrorResult = { sourceId: src.id, res };
    }

    if (res.chapters.length > 0) {
      return {
        chosenSourceId: src.id,
        result: res,
        triedSources,
      };
    }
  }

  const fallbackOut = lastErrorResult ?? firstAttemptResult;
  if (!fallbackOut) return null;
  return {
    chosenSourceId: fallbackOut.sourceId,
    result: fallbackOut.res,
    triedSources,
  };
}

export {
  searchMangaWithFallback,
  type PartialSourceSearchEvent,
  type SearchMangaWithFallbackParams,
  type SearchMangaWithFallbackResult,
} from './search-orchestrator';

