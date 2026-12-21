import { extractBakaUpdatesId, findBakaUpdatesId } from './baka-updates';

// Permanent user preference key — explicitly protected in safeStorage.ts
const FAVORITE_KEY = 'bakalist-favorite-sources';

export interface FavoriteSource {
  seriesId: string; // Internal Bakalist series key (mangaKey)
  sourceId: string; // Source ID (e.g. 'mangas-in', 'mangadex')
  sourceName?: string; // Display name (e.g. 'Mangas.in')
  sourceSeriesId: string; // ID or URL of the manga inside that specific source
  sourceUrl?: string; // Canonical URL inside that source (for loading chapters directly)
  sourceTitle?: string; // Title inside that source
  coverUrl?: string;
  baseUrl?: string;
  bakaUpdatesId?: string; // MangaUpdates numeric ID for automatic chapter sync
  favoritedAt: string; // ISO date
}

type Listener = () => void;
const listeners = new Set<Listener>();

function emitChange(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber errors
    }
  }
}

export function subscribeFavoriteSource(listener: Listener): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

function readAll(): Record<string, FavoriteSource> {
  try {
    if (typeof localStorage === 'undefined') return {};
    const parsed = JSON.parse(localStorage.getItem(FAVORITE_KEY) || '{}');
    return parsed && typeof parsed === 'object' ? (parsed as Record<string, FavoriteSource>) : {};
  } catch {
    return {};
  }
}

function writeAll(map: Record<string, FavoriteSource>): void {
  try {
    if (typeof localStorage === 'undefined') return;
    localStorage.setItem(FAVORITE_KEY, JSON.stringify(map));
    emitChange();
  } catch {
    // Ignore storage quota errors
  }
}

export interface SaveFavoriteSourceInput {
  seriesId: string;
  sourceId: string;
  sourceSeriesId: string;
  sourceName?: string;
  sourceUrl?: string;
  sourceTitle?: string;
  coverUrl?: string;
  baseUrl?: string;
  bakaUpdatesId?: string;
  resolveTitle?: string;
}

/**
 * Saves the single official favorite source for a series.
 * If no `bakaUpdatesId` is supplied, resolves it asynchronously via MangaUpdates search
 * using the series title and stores it back onto the favorite record.
 */
export function favoriteSource(
  inputOrSeriesId: SaveFavoriteSourceInput | string,
  sourceIdArg?: string,
  sourceSeriesIdArg?: string,
  bakaUpdatesIdArg?: string,
): FavoriteSource {
  const input: SaveFavoriteSourceInput =
    typeof inputOrSeriesId === 'string'
      ? {
          seriesId: inputOrSeriesId,
          sourceId: sourceIdArg || '',
          sourceSeriesId: sourceSeriesIdArg || '',
          bakaUpdatesId: bakaUpdatesIdArg,
        }
      : inputOrSeriesId;

  const normalizedBuId =
    extractBakaUpdatesId(input.bakaUpdatesId) ??
    extractBakaUpdatesId(input.seriesId) ??
    extractBakaUpdatesId(input.sourceUrl) ??
    undefined;

  const record: FavoriteSource = {
    seriesId: input.seriesId,
    sourceId: input.sourceId,
    sourceName: input.sourceName,
    sourceSeriesId: input.sourceSeriesId,
    sourceUrl: input.sourceUrl,
    sourceTitle: input.sourceTitle,
    coverUrl: input.coverUrl,
    baseUrl: input.baseUrl,
    bakaUpdatesId: normalizedBuId,
    favoritedAt: new Date().toISOString(),
  };

  const map = readAll();
  map[input.seriesId] = record;
  writeAll(map);
  console.log('[FavoriteSource] Guardada:', record);

  if (!normalizedBuId) {
    const titleToSearch = (input.resolveTitle || input.sourceTitle || '').trim();
    if (titleToSearch) {
      void findBakaUpdatesId(titleToSearch).then((buId) => {
        if (!buId) return;
        const latestMap = readAll();
        const current = latestMap[input.seriesId];
        if (current && current.sourceId === input.sourceId && !current.bakaUpdatesId) {
          latestMap[input.seriesId] = { ...current, bakaUpdatesId: buId };
          writeAll(latestMap);
          console.log('[FavoriteSource] bakaUpdatesId resuelto:', buId);
        }
      });
    }
  }

  return record;
}

export function getFavoriteSource(seriesId: string): FavoriteSource | null {
  if (!seriesId) return null;
  const map = readAll();
  return map[seriesId] ?? null;
}

export function isFavorite(seriesId: string, sourceId: string): boolean {
  const fav = getFavoriteSource(seriesId);
  return fav?.sourceId === sourceId;
}

export function removeFavoriteSource(seriesId: string): void {
  if (!seriesId) return;
  const map = readAll();
  if (!(seriesId in map)) return;
  delete map[seriesId];
  writeAll(map);
}
