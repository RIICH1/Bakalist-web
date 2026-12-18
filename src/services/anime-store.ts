const STORAGE_KEY = 'bakalist-anime-tracker';

export interface WatchedEpisodeEntry {
  animeId: string;
  animeTitle: string;
  posterUrl: string | null;
  epKey: string;
  epLabel: string;
  watchedAt: number;
}

export interface TrackedAnime {
  id: string;
  title: string;
  posterUrl: string | null;
  country: string;
  type?: string;
  addedAt: number;
  watchedEpisodes: string[];
  watchedHistory?: WatchedEpisodeEntry[];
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
    if (list.some((x) => x.id === input.id)) return false;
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
