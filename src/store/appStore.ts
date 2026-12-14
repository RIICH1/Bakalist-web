import { create } from 'zustand';
import { createJSONStorage, persist } from 'zustand/middleware';
import type {
  ChapterInfo,
  SeriesPreview,
  SourceMangaResult,
  TopDestination,
} from '../types';
import { cleanupDisposableCaches, createSafeStorage } from '../utils/safeStorage';

export interface WorkspaceSelectionSnapshot {
  selectedSourceId: string;
  linkedManga: SourceMangaResult | null;
  chapters: ChapterInfo[];
  showSearchResults: boolean;
  query: string;
  updatedAt: number;
}

interface AppPersistedState {
  activeDest: TopDestination;
  accountSection: 'main' | 'fuentes';
  rankingMode: string;
  exploreQuery: string;
  detailSeriesId: number | null;
  detailInitialTab: 'info' | 'sources' | undefined;
  detailSkipInfo: boolean;
  clickedReleasePreview: SeriesPreview | null;
  directSourceManga: SourceMangaResult | null;
  scrollPositions: Record<string, number>;
  lastLoadedReleasesAt: number;
  lastLoadedExploreAt: number;
  lastLoadedRankingAt: Record<string, number>;
  lastSyncedMyListAt: number;
  workspaceByManga: Record<string, WorkspaceSelectionSnapshot>;
}

interface AppStoreActions {
  setActiveDest: (dest: TopDestination) => void;
  setAccountSection: (section: 'main' | 'fuentes') => void;
  setRankingMode: (mode: string) => void;
  setExploreQuery: (query: string) => void;
  setDetailState: (patch: {
    detailSeriesId?: number | null;
    detailInitialTab?: 'info' | 'sources' | undefined;
    detailSkipInfo?: boolean;
    clickedReleasePreview?: SeriesPreview | null;
    directSourceManga?: SourceMangaResult | null;
  }) => void;
  clearDetailState: () => void;
  setScrollPosition: (key: string, y: number) => void;
  markFeedLoaded: (
    feed: 'releases' | 'explore' | 'mylist' | 'ranking',
    rankingMode?: string,
  ) => void;
  saveWorkspaceSnapshot: (
    mangaKey: string,
    snapshot: Omit<WorkspaceSelectionSnapshot, 'updatedAt'>,
  ) => void;
  resetNavigationState: () => void;
}

export type AppStore = AppPersistedState & AppStoreActions;

const MAX_WORKSPACE_SNAPSHOTS = 4;
const MAX_CHAPTERS_PER_SNAPSHOT = 50;
const MAX_SCROLL_POSITIONS = 25;
const MAX_RANKING_TIMESTAMPS = 10;

function compactSnapshot(snapshot: Omit<WorkspaceSelectionSnapshot, 'updatedAt'>): WorkspaceSelectionSnapshot {
  return {
    selectedSourceId: snapshot.selectedSourceId,
    linkedManga: snapshot.linkedManga
      ? {
          id: snapshot.linkedManga.id,
          title: snapshot.linkedManga.title,
          url: snapshot.linkedManga.url,
          coverUrl:
            snapshot.linkedManga.coverUrl &&
            snapshot.linkedManga.coverUrl.startsWith('data:') &&
            snapshot.linkedManga.coverUrl.length > 2048
              ? null
              : snapshot.linkedManga.coverUrl,
          sourceId: snapshot.linkedManga.sourceId,
          sourceName: snapshot.linkedManga.sourceName,
          lang: snapshot.linkedManga.lang,
          baseUrl: snapshot.linkedManga.baseUrl,
        }
      : null,
    chapters: snapshot.chapters.slice(0, MAX_CHAPTERS_PER_SNAPSHOT).map((ch) => ({
      id: ch.id,
      number: ch.number,
      title: ch.title,
      url: ch.url,
      date: ch.date,
      group: ch.group,
      lang: ch.lang,
      sourceId: ch.sourceId,
      sourceName: ch.sourceName,
      baseUrl: ch.baseUrl,
    })),
    showSearchResults: snapshot.showSearchResults,
    query: snapshot.query,
    updatedAt: Date.now(),
  };
}

export const useAppStore = create<AppStore>()(
  persist(
    (set) => ({
      activeDest: 'releases',
      accountSection: 'main',
      rankingMode: 'weekly',
      exploreQuery: '',
      detailSeriesId: null,
      detailInitialTab: undefined,
      detailSkipInfo: false,
      clickedReleasePreview: null,
      directSourceManga: null,
      scrollPositions: {},
      lastLoadedReleasesAt: 0,
      lastLoadedExploreAt: 0,
      lastLoadedRankingAt: {},
      lastSyncedMyListAt: 0,
      workspaceByManga: {},

      setActiveDest: (activeDest) => set({ activeDest }),
      setAccountSection: (accountSection) => set({ accountSection }),
      setRankingMode: (rankingMode) => set({ rankingMode }),
      setExploreQuery: (exploreQuery) => set({ exploreQuery }),

      setDetailState: (patch) =>
        set((state) => ({
          ...state,
          ...patch,
        })),

      clearDetailState: () =>
        set({
          detailSeriesId: null,
          detailInitialTab: undefined,
          detailSkipInfo: false,
          clickedReleasePreview: null,
          directSourceManga: null,
        }),

      setScrollPosition: (key, y) =>
        set((state) => {
          const cleanY = Math.max(0, Math.round(y));
          if (state.scrollPositions[key] === cleanY) return state;
          const nextEntries = Object.entries({
            ...state.scrollPositions,
            [key]: cleanY,
          }).slice(-MAX_SCROLL_POSITIONS);
          return {
            scrollPositions: Object.fromEntries(nextEntries),
          };
        }),

      markFeedLoaded: (feed, rankingMode) =>
        set((state) => {
          const now = Date.now();
          if (feed === 'releases') return { lastLoadedReleasesAt: now };
          if (feed === 'explore') return { lastLoadedExploreAt: now };
          if (feed === 'mylist') return { lastSyncedMyListAt: now };
          const nextRanking = Object.entries({
            ...state.lastLoadedRankingAt,
            [rankingMode || state.rankingMode || 'weekly']: now,
          }).slice(-MAX_RANKING_TIMESTAMPS);
          return {
            lastLoadedRankingAt: Object.fromEntries(nextRanking),
          };
        }),

      saveWorkspaceSnapshot: (mangaKey, snapshot) =>
        set((state) => {
          if (!mangaKey) return state;
          const nextMap: Record<string, WorkspaceSelectionSnapshot> = {
            ...state.workspaceByManga,
            [mangaKey]: compactSnapshot(snapshot),
          };
          const entries = Object.entries(nextMap).sort(
            (a, b) => b[1].updatedAt - a[1].updatedAt,
          );
          const trimmed: Record<string, WorkspaceSelectionSnapshot> = {};
          for (const [k, v] of entries.slice(0, MAX_WORKSPACE_SNAPSHOTS)) {
            trimmed[k] = v;
          }
          return { workspaceByManga: trimmed };
        }),

      resetNavigationState: () =>
        set({
          activeDest: 'releases',
          accountSection: 'main',
          detailSeriesId: null,
          detailInitialTab: undefined,
          detailSkipInfo: false,
          clickedReleasePreview: null,
          directSourceManga: null,
        }),
    }),
    {
      name: 'bakalist-app-store-v1',
      storage: createJSONStorage(() => createSafeStorage()),
      partialize: (state) => ({
        activeDest: state.activeDest,
        accountSection: state.accountSection,
        rankingMode: state.rankingMode,
        exploreQuery: state.exploreQuery,
        detailSeriesId: state.detailSeriesId,
        detailInitialTab: state.detailInitialTab,
        detailSkipInfo: state.detailSkipInfo,
        clickedReleasePreview: state.clickedReleasePreview,
        directSourceManga: state.directSourceManga,
        scrollPositions: state.scrollPositions,
        lastLoadedReleasesAt: state.lastLoadedReleasesAt,
        lastLoadedExploreAt: state.lastLoadedExploreAt,
        lastLoadedRankingAt: state.lastLoadedRankingAt,
        lastSyncedMyListAt: state.lastSyncedMyListAt,
        workspaceByManga: state.workspaceByManga,
      }),
      onRehydrateStorage: () => (state) => {
        if (!state) return;
        cleanupDisposableCaches('bakalist-app-store-v1');
        const wsEntries = Object.entries(state.workspaceByManga ?? {});
        if (wsEntries.length > MAX_WORKSPACE_SNAPSHOTS) {
          const trimmed: Record<string, WorkspaceSelectionSnapshot> = {};
          for (const [k, v] of wsEntries
            .sort((a, b) => (b[1]?.updatedAt ?? 0) - (a[1]?.updatedAt ?? 0))
            .slice(0, MAX_WORKSPACE_SNAPSHOTS)) {
            trimmed[k] = {
              ...v,
              chapters: (v.chapters ?? []).slice(0, MAX_CHAPTERS_PER_SNAPSHOT),
            };
          }
          state.workspaceByManga = trimmed;
        }
        const hasValidSeriesId =
          state.detailSeriesId === null ||
          (typeof state.detailSeriesId === 'number' &&
            Number.isFinite(state.detailSeriesId) &&
            state.detailSeriesId >= 0);
        const hasBrokenDirectManga =
          Boolean(state.directSourceManga) &&
          (!state.directSourceManga?.sourceId ||
            !state.directSourceManga?.url ||
            !state.directSourceManga?.title);
        if (!hasValidSeriesId || hasBrokenDirectManga) {
          state.clearDetailState();
        }
      },
    },
  ),
);
