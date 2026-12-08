import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  clearSession,
  fetchExploreSeries,
  fetchRanking,
  fetchReleases,
  getStoredToken,
  getStoredUser,
  loadLocalMyList,
  loadRpgState,
  loadSettings,
  saveLocalMyList,
  saveRpgState,
  saveSettings,
  syncMyListFromServer,
  updateEntryRemote,
} from './api';
import { SEED_RANKING, SEED_RELEASES, SEED_SERIES } from './mockData';
import { calculatePlayerDamage } from './rpg';
import type {
  AccountSettings,
  MyListItem,
  RankingItem,
  ReleaseItem,
  RpgState,
  SeriesDetail,
  SeriesItem,
  TopDestination,
  UserProfile,
  ViewMode,
} from './types';
import { AccountScreen } from './components/AccountScreen';
import { AgendaScreen } from './components/AgendaScreen';
import { BottomNav } from './components/BottomNav';
import { ExploreScreen } from './components/ExploreScreen';
import { LoginScreen } from './components/LoginScreen';
import { MyListScreen } from './components/MyListScreen';
import { RankingScreen } from './components/RankingScreen';
import { ReaderModal } from './components/ReaderModal';
import { ReleasesScreen } from './components/ReleasesScreen';
import { RpgScreen } from './components/RpgScreen';
import { SeriesDetailModal } from './components/SeriesDetailModal';

export function App() {
  const [user, setUser] = useState<UserProfile | null>(() => {
    const token = getStoredToken();
    const u = getStoredUser();
    return token && u ? u : null;
  });

  const [dest, setDest] = useState<TopDestination>('releases');
  const [settings, setSettings] = useState<AccountSettings>(() => loadSettings());
  const [releases, setReleases] = useState<ReleaseItem[]>(SEED_RELEASES);
  const [exploreSeries, setExploreSeries] = useState<SeriesItem[]>(SEED_SERIES);
  const [ranking, setRanking] = useState<RankingItem[]>(SEED_RANKING);
  const [rankingMode, setRankingMode] = useState('weekly');
  const [myList, setMyList] = useState<MyListItem[]>(() => loadLocalMyList());
  const [rpg, setRpg] = useState<RpgState>(() => loadRpgState());

  const [loadingReleases, setLoadingReleases] = useState(false);
  const [loadingRanking, setLoadingRanking] = useState(false);
  const [syncingList, setSyncingList] = useState(false);
  const [sessionExpired, setSessionExpired] = useState(false);

  const [detailSeriesId, setDetailSeriesId] = useState<number | null>(null);
  const [readerState, setReaderState] = useState<{
    seriesId: number;
    title: string;
    chapter: number;
  } | null>(null);
  const [toast, setToast] = useState<string | null>(null);

  const showToast = useCallback((msg: string) => {
    setToast(msg);
    setTimeout(() => setToast((curr) => (curr === msg ? null : curr)), 2600);
  }, []);

  const refreshReleases = useCallback(async () => {
    setLoadingReleases(true);
    try {
      const data = await fetchReleases(0);
      setReleases(data);
    } finally {
      setLoadingReleases(false);
    }
  }, []);

  const refreshRanking = useCallback(async (mode: string) => {
    setLoadingRanking(true);
    try {
      const data = await fetchRanking(mode);
      setRanking(data);
    } finally {
      setLoadingRanking(false);
    }
  }, []);

  const syncList = useCallback(async () => {
    setSyncingList(true);
    try {
      const res = await syncMyListFromServer();
      setMyList(res.items);
      setSessionExpired(Boolean(res.sessionExpired));
    } finally {
      setSyncingList(false);
    }
  }, []);

  useEffect(() => {
    if (!user) return;
    refreshReleases();
    fetchExploreSeries('').then(setExploreSeries);
    refreshRanking(rankingMode);
    syncList();
  }, [user, refreshReleases, refreshRanking, rankingMode, syncList]);

  const myListSeriesIds = useMemo(() => new Set(myList.map((m) => m.seriesId)), [myList]);

  const applyReadingProgressToRpg = useCallback((genres: string[], chaptersDelta = 1) => {
    setRpg((prev) => {
      const nextGenres = { ...prev.genreChapters };
      for (const g of genres) {
        nextGenres[g] = (nextGenres[g] ?? 0) + chaptersDelta;
      }
      let nextXp = prev.xp + 25 * chaptersDelta;
      let nextLevel = prev.level;
      let nextMaxXp = prev.maxXp;
      while (nextXp >= nextMaxXp) {
        nextXp -= nextMaxXp;
        nextLevel += 1;
        nextMaxXp = Math.round(nextMaxXp * 1.15);
      }
      const next: RpgState = {
        ...prev,
        level: nextLevel,
        xp: nextXp,
        maxXp: nextMaxXp,
        gold: prev.gold + 15 * chaptersDelta,
        genreChapters: nextGenres,
      };
      saveRpgState(next);
      return next;
    });
  }, []);

  function handleIncrementChapter(item: MyListItem) {
    const nextCap = item.readChapters + 1;
    const updated = myList.map((m) =>
      m.id === item.id ? { ...m, readChapters: nextCap, updatedAt: Date.now() } : m,
    );
    setMyList(updated);
    saveLocalMyList(updated);
    updateEntryRemote(item.seriesId, item.listId, nextCap, item.statusInMyList);
    applyReadingProgressToRpg(item.genres, 1);
    showToast(`${item.title}: Cap. ${nextCap} (+25 XP)`);
  }

  function handleUpdateRating(itemId: string, rating: number | null) {
    const updated = myList.map((m) => (m.id === itemId ? { ...m, myRating: rating, updatedAt: Date.now() } : m));
    setMyList(updated);
    saveLocalMyList(updated);
    showToast('Nota guardada');
  }

  function handleQuickAddSeries(seriesId: number) {
    if (myListSeriesIds.has(seriesId)) {
      setDetailSeriesId(seriesId);
      return;
    }
    const foundRelease = releases.find((r) => r.seriesId === seriesId);
    const foundSeries = exploreSeries.find((s) => s.seriesId === seriesId);
    const newItem: MyListItem = {
      id: `1-${seriesId}`,
      listId: 1,
      seriesId,
      title: foundRelease?.seriesTitle ?? foundSeries?.title ?? `Serie #${seriesId}`,
      coverUrl: foundRelease?.coverUrl ?? foundSeries?.coverUrl ?? null,
      origin: foundRelease?.origin ?? foundSeries?.origin ?? 'UNKNOWN',
      type: foundRelease?.type ?? foundSeries?.type ?? 'Manga',
      genres: foundRelease?.genres ?? foundSeries?.genres ?? [],
      ratingMangaUpdates: foundRelease?.rating ?? foundSeries?.bayesianRating ?? null,
      myRating: null,
      statusInMyList: 'READING',
      readChapters: 0,
      totalChapters: Number.parseInt(foundRelease?.chapter ?? foundSeries?.latestChapter ?? '0', 10) || null,
      readVolumes: 0,
      updatedAt: Date.now(),
    };
    const next = [newItem, ...myList];
    setMyList(next);
    saveLocalMyList(next);
    showToast(`Añadido a Mi Lista: ${newItem.title}`);
  }

  function handleAddFromDetail(detail: SeriesDetail) {
    if (myListSeriesIds.has(detail.seriesId)) return;
    const newItem: MyListItem = {
      id: `1-${detail.seriesId}`,
      listId: 1,
      seriesId: detail.seriesId,
      title: detail.title,
      coverUrl: detail.coverUrl,
      origin: detail.origin,
      type: detail.type ?? 'Manga',
      genres: detail.genres,
      ratingMangaUpdates: detail.bayesianRating,
      myRating: null,
      statusInMyList: 'READING',
      readChapters: 0,
      totalChapters: Number.parseInt(detail.latestChapter ?? '0', 10) || null,
      readVolumes: 0,
      updatedAt: Date.now(),
    };
    const next = [newItem, ...myList];
    setMyList(next);
    saveLocalMyList(next);
    showToast(`Añadido a Mi Lista: ${detail.title}`);
  }

  function handleMarkReadFromReader(seriesId: number, chapter: number) {
    const existing = myList.find((m) => m.seriesId === seriesId);
    if (existing) {
      const updated = myList.map((m) =>
        m.seriesId === seriesId
          ? { ...m, readChapters: Math.max(m.readChapters, chapter), updatedAt: Date.now() }
          : m,
      );
      setMyList(updated);
      saveLocalMyList(updated);
      updateEntryRemote(seriesId, existing.listId, Math.max(existing.readChapters, chapter), existing.statusInMyList);
      applyReadingProgressToRpg(existing.genres, 1);
    } else {
      applyReadingProgressToRpg(['Action'], 1);
    }
    showToast(`Capítulo ${chapter} marcado como leído (+25 XP)`);
  }

  function handleStartCombat(item: MyListItem) {
    const next: RpgState = {
      ...rpg,
      activeMonster: {
        seriesId: item.seriesId,
        title: `${item.title} · Guardián`,
        coverUrl: item.coverUrl,
        hp: 160,
        maxHp: 160,
        difficulty: 2,
        genres: item.genres,
      },
    };
    setRpg(next);
    saveRpgState(next);
  }

  function handleAttackMonster() {
    const monster = rpg.activeMonster;
    if (!monster) return { damage: 0, defeated: false, rewardXp: 0, rewardGold: 0 };
    const damage = calculatePlayerDamage(rpg.genreChapters, monster.genres);
    const remainingHp = Math.max(0, monster.hp - damage);
    const defeated = remainingHp === 0;
    const rewardXp = defeated ? 120 : 20;
    const rewardGold = defeated ? 90 : 10;

    let nextXp = rpg.xp + rewardXp;
    let nextLevel = rpg.level;
    let nextMaxXp = rpg.maxXp;
    while (nextXp >= nextMaxXp) {
      nextXp -= nextMaxXp;
      nextLevel += 1;
      nextMaxXp = Math.round(nextMaxXp * 1.15);
    }

    const next: RpgState = {
      ...rpg,
      level: nextLevel,
      xp: nextXp,
      maxXp: nextMaxXp,
      gold: rpg.gold + rewardGold,
      monstersDefeated: defeated ? rpg.monstersDefeated + 1 : rpg.monstersDefeated,
      activeMonster: defeated ? null : { ...monster, hp: remainingHp },
    };
    setRpg(next);
    saveRpgState(next);
    return { damage, defeated, rewardXp, rewardGold };
  }

  function handleRetreatCombat() {
    const next: RpgState = { ...rpg, activeMonster: null };
    setRpg(next);
    saveRpgState(next);
  }

  function handleUpdateSettings(next: AccountSettings) {
    setSettings(next);
    saveSettings(next);
  }

  function handleViewModeChange(vm: ViewMode) {
    handleUpdateSettings({ ...settings, viewMode: vm });
  }

  function handleLogout() {
    clearSession();
    setUser(null);
  }

  if (!user) {
    return <LoginScreen onAuthenticated={(u) => setUser(u)} />;
  }

  return (
    <div className="min-h-screen bg-[#0B0F1A] text-white">
      {dest === 'releases' && (
        <ReleasesScreen
          releases={releases}
          myListSeriesIds={myListSeriesIds}
          loading={loadingReleases}
          settings={settings}
          username={user.username}
          onRefresh={refreshReleases}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={setDetailSeriesId}
          onQuickAdd={handleQuickAddSeries}
        />
      )}

      {dest === 'database' && (
        <ExploreScreen
          series={exploreSeries}
          settings={settings}
          username={user.username}
          onSearchRemote={(q) => fetchExploreSeries(q).then(setExploreSeries)}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={setDetailSeriesId}
        />
      )}

      {dest === 'mylist' && (
        <MyListScreen
          items={myList}
          syncing={syncingList}
          sessionExpired={sessionExpired}
          settings={settings}
          username={user.username}
          onSync={syncList}
          onRelogin={handleLogout}
          onViewModeChange={handleViewModeChange}
          onIncrement={handleIncrementChapter}
          onUpdateRating={handleUpdateRating}
          onOpenSeries={setDetailSeriesId}
        />
      )}

      {dest === 'rpg' && (
        <RpgScreen
          rpg={rpg}
          myList={myList}
          username={user.username}
          onStartCombat={handleStartCombat}
          onAttackMonster={handleAttackMonster}
          onRetreatCombat={handleRetreatCombat}
        />
      )}

      {dest === 'ranking' && (
        <RankingScreen
          items={ranking}
          loading={loadingRanking}
          mode={rankingMode}
          settings={settings}
          username={user.username}
          myListSeriesIds={myListSeriesIds}
          onSelectMode={(m) => {
            setRankingMode(m);
            refreshRanking(m);
          }}
          onRefresh={() => refreshRanking(rankingMode)}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={setDetailSeriesId}
        />
      )}

      {dest === 'calendar' && (
        <AgendaScreen
          releases={releases}
          myList={myList}
          loading={loadingReleases}
          settings={settings}
          username={user.username}
          onRefresh={refreshReleases}
          onViewModeChange={handleViewModeChange}
          onOpenSeries={setDetailSeriesId}
        />
      )}

      {dest === 'account' && (
        <AccountScreen
          user={user}
          settings={settings}
          syncing={syncingList}
          onSync={syncList}
          onLogout={handleLogout}
          onUpdateSettings={handleUpdateSettings}
        />
      )}

      <BottomNav current={dest} onSelect={setDest} />

      {detailSeriesId != null && (
        <SeriesDetailModal
          seriesId={detailSeriesId}
          myListItem={myList.find((m) => m.seriesId === detailSeriesId)}
          onClose={() => setDetailSeriesId(null)}
          onAddToList={handleAddFromDetail}
          onIncrementChapter={handleIncrementChapter}
          onOpenReader={(sid, title, ch) => setReaderState({ seriesId: sid, title, chapter: ch })}
          onSelectRelated={(id) => setDetailSeriesId(id)}
        />
      )}

      {readerState && (
        <ReaderModal
          seriesId={readerState.seriesId}
          title={readerState.title}
          chapter={readerState.chapter}
          onClose={() => setReaderState(null)}
          onMarkRead={handleMarkReadFromReader}
        />
      )}

      {toast && (
        <div className="fixed right-4 bottom-20 left-4 z-50 mx-auto max-w-sm rounded-xl border border-[#2D5BFF]/40 bg-[#1A2233] px-4 py-2.5 text-center text-xs font-semibold text-white shadow-xl">
          {toast}
        </div>
      )}
    </div>
  );
}

export default App;
