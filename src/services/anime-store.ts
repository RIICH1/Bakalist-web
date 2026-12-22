const STORAGE_KEY = 'bakalist-anime-tracker';

export interface WatchedEpisodeEntry {
  animeId: string;
  animeTitle: string;
  posterUrl: string | null;
  epKey: string;
  epLabel: string;
  watchedAt: number;
}

export interface StoredEpisode {
  number: number;
  title: string;
  airDate: string; // YYYY-MM-DD
}

export type LocalTrackerStatus =
  | 'watching'
  | 'plan_to_watch'
  | 'completed'
  | 'on_hold'
  | 'dropped';

export interface TrackedAnime {
  id: string;
  aniListId?: number;
  malId?: number;
  anidbId?: number;
  title: string;
  posterUrl: string | null;
  country: string;
  type?: string;
  progress?: number;
  status?: LocalTrackerStatus;
  episodes?: number;
  episodeList?: StoredEpisode[];
  sequelId?: number;
  sequelTitle?: string;
  startDate?: string;
  addedAt: number;
  watchedEpisodes: string[];
  watchedHistory?: WatchedEpisodeEntry[];
}

export interface LocalTrackerEntryInput {
  id?: string;
  aniListId: number;
  malId?: number;
  anidbId?: number;
  title: string;
  progress: number;
  status: LocalTrackerStatus;
  cover?: string | null;
  country?: string;
  type?: string;
  episodes?: number;
  episodeList?: StoredEpisode[];
  startDate?: string;
}

type Listener = () => void;
const listeners = new Set<Listener>();

function emit(): void {
  for (const listener of listeners) {
    try {
      listener();
    } catch {
      // Ignore subscriber error
    }
  }
}

function load(): TrackedAnime[] {
  try {
    if (typeof localStorage === 'undefined') return [];
    const raw = localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw);
    return Array.isArray(parsed) ? (parsed as TrackedAnime[]) : [];
  } catch {
    return [];
  }
}

function save(list: TrackedAnime[]): void {
  try {
    if (typeof localStorage !== 'undefined') {
      localStorage.setItem(STORAGE_KEY, JSON.stringify(list));
    }
  } catch {
    // Ignore quota errors
  }
  emit();
}

export const animeStore = {
  getAll: load,

  subscribe(listener: Listener): () => void {
    listeners.add(listener);
    return () => {
      listeners.delete(listener);
    };
  },

  has(id: string): boolean {
    return load().some((x) => x.id === id);
  },

  add(input: Omit<TrackedAnime, 'addedAt' | 'watchedEpisodes' | 'watchedHistory'>): boolean {
    const list = load();
    const existing = list.find(
      (x) =>
        x.id === input.id ||
        (input.aniListId && input.aniListId > 0 && x.aniListId === input.aniListId) ||
        (input.malId && input.malId > 0 && x.malId === input.malId),
    );
    if (existing) {
      if (!existing.aniListId && input.aniListId) existing.aniListId = input.aniListId;
      if (!existing.malId && input.malId) existing.malId = input.malId;
      if (!existing.anidbId && input.anidbId) existing.anidbId = input.anidbId;
      if (typeof input.progress === 'number') {
        existing.progress = Math.max(existing.progress ?? 0, input.progress);
      }
      if (input.status) existing.status = input.status;
      if (!existing.episodes && input.episodes) existing.episodes = input.episodes;
      if (input.episodeList && input.episodeList.length > 0) {
        existing.episodeList = input.episodeList;
      }
      if (!existing.posterUrl && input.posterUrl) existing.posterUrl = input.posterUrl;
      if (!existing.type && input.type) existing.type = input.type;
      save(list);
      return false;
    }
    list.unshift({
      ...input,
      country: input.country || 'JP',
      addedAt: Date.now(),
      watchedEpisodes: [],
      watchedHistory: [],
    });
    save(list);
    return true;
  },

  updateMeta(
    id: string,
    patch: Partial<
      Pick<
        TrackedAnime,
        | 'aniListId'
        | 'malId'
        | 'anidbId'
        | 'progress'
        | 'status'
        | 'episodes'
        | 'episodeList'
        | 'sequelId'
        | 'sequelTitle'
        | 'posterUrl'
        | 'type'
      >
    >,
  ): void {
    const list = load();
    const item = list.find((x) => x.id === id);
    if (!item) return;
    let changed = false;
    if (patch.aniListId && patch.aniListId > 0 && item.aniListId !== patch.aniListId) {
      item.aniListId = patch.aniListId;
      changed = true;
    }
    if (patch.malId && patch.malId > 0 && item.malId !== patch.malId) {
      item.malId = patch.malId;
      changed = true;
    }
    if (patch.anidbId && patch.anidbId > 0 && item.anidbId !== patch.anidbId) {
      item.anidbId = patch.anidbId;
      changed = true;
    }
    if (typeof patch.progress === 'number' && item.progress !== patch.progress) {
      item.progress = patch.progress;
      changed = true;
    }
    if (patch.status && item.status !== patch.status) {
      item.status = patch.status;
      changed = true;
    }
    if (patch.episodes && patch.episodes > 0 && item.episodes !== patch.episodes) {
      item.episodes = patch.episodes;
      changed = true;
    }
    if (patch.episodeList && patch.episodeList.length > 0) {
      item.episodeList = patch.episodeList;
      changed = true;
    }
    if (patch.sequelId && patch.sequelId > 0 && item.sequelId !== patch.sequelId) {
      item.sequelId = patch.sequelId;
      changed = true;
    }
    if (patch.sequelTitle && item.sequelTitle !== patch.sequelTitle) {
      item.sequelTitle = patch.sequelTitle;
      changed = true;
    }
    if (patch.posterUrl && !item.posterUrl) {
      item.posterUrl = patch.posterUrl;
      changed = true;
    }
    if (patch.type && !item.type) {
      item.type = patch.type;
      changed = true;
    }
    if (changed) save(list);
  },

  updatePoster(id: string, posterUrl: string | null): void {
    if (!posterUrl) return;
    const list = load();
    const item = list.find((x) => x.id === id);
    if (!item || item.posterUrl === posterUrl) return;
    item.posterUrl = posterUrl;
    save(list);
  },

  updateType(id: string, type?: string): void {
    if (!type) return;
    const list = load();
    const item = list.find((x) => x.id === id);
    if (!item || item.type === type) return;
    item.type = type;
    save(list);
  },

  remove(id: string): void {
    save(load().filter((x) => x.id !== id));
  },

  toggleWatched(id: string, epKey: string, epLabel?: string): boolean {
    const list = load();
    const anime = list.find((x) => x.id === id);
    if (!anime) return false;

    const alreadyWatched = anime.watchedEpisodes.includes(epKey);
    if (alreadyWatched) {
      anime.watchedEpisodes = anime.watchedEpisodes.filter((k) => k !== epKey);
      anime.watchedHistory = (anime.watchedHistory ?? []).filter((h) => h.epKey !== epKey);
    } else {
      anime.watchedEpisodes = [...anime.watchedEpisodes, epKey];
      const nextHistory: WatchedEpisodeEntry[] = [
        {
          animeId: anime.id,
          animeTitle: anime.title,
          posterUrl: anime.posterUrl,
          epKey,
          epLabel: epLabel || epKey,
          watchedAt: Date.now(),
        },
        ...(anime.watchedHistory ?? []).filter((h) => h.epKey !== epKey),
      ];
      anime.watchedHistory = nextHistory.slice(0, 200);
    }

    save(list);
    return !alreadyWatched;
  },

  isWatched(id: string, epKey: string): boolean {
    return load().find((x) => x.id === id)?.watchedEpisodes.includes(epKey) ?? false;
  },

  getAllHistory(): WatchedEpisodeEntry[] {
    const all: WatchedEpisodeEntry[] = [];
    for (const anime of load()) {
      for (const entry of anime.watchedHistory ?? []) {
        all.push(entry);
      }
    }
    return all.sort((a, b) => b.watchedAt - a.watchedAt);
  },
};

export function addToLocalTracker(entry: LocalTrackerEntryInput): TrackedAnime {
  const id =
    entry.id ||
    (entry.aniListId > 0 ? String(entry.aniListId) : entry.malId ? `mal-${entry.malId}` : entry.title);
  animeStore.add({
    id,
    aniListId: entry.aniListId > 0 ? entry.aniListId : undefined,
    malId: entry.malId && entry.malId > 0 ? entry.malId : undefined,
    anidbId: entry.anidbId && entry.anidbId > 0 ? entry.anidbId : undefined,
    title: entry.title,
    posterUrl: entry.cover ?? null,
    country: entry.country || 'JP',
    type: entry.type,
    progress: Math.max(0, Math.floor(entry.progress || 0)),
    status: entry.status,
    episodes: entry.episodes && entry.episodes > 0 ? entry.episodes : undefined,
    episodeList: entry.episodeList,
    startDate: entry.startDate,
  });
  return (
    animeStore.getAll().find((x) => x.id === id) ?? {
      id,
      aniListId: entry.aniListId > 0 ? entry.aniListId : undefined,
      malId: entry.malId,
      anidbId: entry.anidbId,
      title: entry.title,
      posterUrl: entry.cover ?? null,
      country: entry.country || 'JP',
      type: entry.type,
      progress: entry.progress,
      status: entry.status,
      episodes: entry.episodes,
      episodeList: entry.episodeList,
      startDate: entry.startDate,
      addedAt: Date.now(),
      watchedEpisodes: [],
      watchedHistory: [],
    }
  );
}

export function getLocalTracker(): TrackedAnime[] {
  return animeStore.getAll();
}
