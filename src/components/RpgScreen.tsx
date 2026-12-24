import { useCallback, useEffect, useMemo, useState } from 'react';
import { Award, BookOpen, Flame, Loader2, Trophy, X } from 'lucide-react';
import { fetchSourceChapters } from '../api';
import {
  ACHIEVEMENTS,
  EMERGENT_CLASSES,
  evaluateUnlockedAchievements,
  evaluateUnlockedClasses,
  genreLevelFromChapters,
  genreStage,
  stageColor,
} from '../rpg';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import { getNextPendingChapter, subscribeChapterProgress } from '../services/chapter-progress';
import { getFavoriteSource, subscribeFavoriteSource } from '../services/favorite-source';
import { inferCountryCode } from '../services/reader-settings';
import {
  calculateChapterXP,
  getUserProfile,
  subscribeUserProfile,
  type UserRpgProfile,
} from '../services/user-profile';
import type { AppMode } from '../hooks/useMode';
import type {
  AccountSettings,
  MyListItem,
  ReaderChapterItem,
  ReaderOpenPayload,
  RpgState,
  UserProfile,
} from '../types';
import { AnimeCombatList } from './AnimeCombatList';
import { AppHeader, MangaCover } from './Common';

interface ResolvedPendingChapter {
  next: ReaderChapterItem | null;
  chapters: ReaderChapterItem[];
  sourceId: string;
  sourceName?: string;
  baseUrl?: string;
  allRead: boolean;
}

export function RpgScreen({
  mode = 'manga',
  rpg,
  myList,
  settings,
  user,
  username,
  onSelectSeries,
  onClearSeries,
  onOpenReader,
  onOpenSeries,
  onNotify,
}: {
  mode?: AppMode;
  rpg: RpgState;
  myList: MyListItem[];
  settings?: AccountSettings;
  user?: UserProfile | null;
  username: string;
  onSelectSeries: (item: MyListItem) => void;
  onClearSeries: () => void;
  onOpenReader: (payload: ReaderOpenPayload) => void;
  onOpenSeries: (seriesId: number) => void;
  onNotify: (msg: string) => void;
}) {
  const isAnimeMode = mode === 'anime';
  const [tab, setTab] = useState<'radar' | 'classes' | 'achievements'>('radar');
  const [showSeriesModal, setShowSeriesModal] = useState(false);
  const [seriesQuery, setSeriesQuery] = useState('');
  const [profile, setProfile] = useState<UserRpgProfile>(() => getUserProfile());
  const [openingReader, setOpeningReader] = useState(false);
  const [pendingState, setPendingState] = useState<ResolvedPendingChapter | null>(null);
  const [progressTick, setProgressTick] = useState(0);

  useEffect(() => subscribeUserProfile(() => setProfile(getUserProfile())), []);
  useEffect(
    () => subscribeChapterProgress(() => setProgressTick((t) => t + 1)),
    [],
  );
  useEffect(
    () => subscribeFavoriteSource(() => setProgressTick((t) => t + 1)),
    [],
  );

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const selectedSeriesItem = useMemo<MyListItem | null>(() => {
    const active = rpg.activeMonster;
    if (!active) return null;
    if (isSeriesBlockedByPolicy({ genres: active.genres }, sensitivePolicy)) {
      return null;
    }
    const fromList = myList.find((m) => m.seriesId === active.seriesId);
    if (fromList) return fromList;
    return {
      id: `rpg-${active.seriesId}`,
      listId: 1,
      seriesId: active.seriesId,
      title: active.title.replace(/\s*·\s*Guardián$/i, ''),
      coverUrl: active.coverUrl,
      origin: 'JP',
      type: 'Manga',
      genres: active.genres,
      ratingMangaUpdates: null,
      myRating: null,
      statusInMyList: 'READING',
      readChapters: 0,
      totalChapters: null,
      readVolumes: 0,
      updatedAt: 0,
    };
  }, [rpg.activeMonster, myList, sensitivePolicy]);

  const loadPendingChapterForSeries = useCallback(
    async (item: MyListItem): Promise<ResolvedPendingChapter | null> => {
      const seriesKey = String(item.seriesId);
      const fav = getFavoriteSource(seriesKey);
      if (!fav) return null;

      const res = await fetchSourceChapters({
        seriesId: item.seriesId,
        seriesTitle: item.title,
        sourceId: fav.sourceId,
        baseUrl: fav.baseUrl,
        mangaUrl: fav.sourceUrl || fav.sourceSeriesId,
        customHeaders: settings?.sourceHeaders?.[fav.sourceId],
      });

      const mapped: ReaderChapterItem[] = (res.chapters || []).map((ch) => ({
        chapterId: ch.id || ch.url || String(ch.number),
        chapter: ch.number,
        title: ch.title,
        sourceId: fav.sourceId,
        sourceName: fav.sourceName || res.sourceName,
        chapterUrl: ch.url,
        baseUrl: ch.baseUrl || fav.baseUrl,
      }));

      if (mapped.length === 0) {
        return {
          next: null,
          chapters: [],
          sourceId: fav.sourceId,
          sourceName: fav.sourceName || res.sourceName,
          baseUrl: fav.baseUrl,
          allRead: false,
        };
      }

      const next = getNextPendingChapter([seriesKey], mapped, item.readChapters);
      return {
        next,
        chapters: mapped,
        sourceId: fav.sourceId,
        sourceName: fav.sourceName || res.sourceName,
        baseUrl: fav.baseUrl,
        allRead: next === null,
      };
    },
    [settings?.sourceHeaders],
  );

  // Preload pending chapter info whenever the active series or read progress changes (manga mode only)
  useEffect(() => {
    if (isAnimeMode || !selectedSeriesItem) {
      setPendingState(null);
      return;
    }
    let cancelled = false;
    void loadPendingChapterForSeries(selectedSeriesItem)
      .then((res) => {
        if (!cancelled) setPendingState(res);
      })
      .catch(() => {
        if (!cancelled) setPendingState(null);
      });
    return () => {
      cancelled = true;
    };
  }, [isAnimeMode, selectedSeriesItem, loadPendingChapterForSeries, progressTick]);

  const handleReadPendingChapter = useCallback(async () => {
    if (!selectedSeriesItem || openingReader) return;
    setOpeningReader(true);
    try {
      const resolved =
        pendingState && pendingState.chapters.length > 0
          ? {
              ...pendingState,
              next: getNextPendingChapter(
                [String(selectedSeriesItem.seriesId)],
                pendingState.chapters,
                selectedSeriesItem.readChapters,
              ),
            }
          : await loadPendingChapterForSeries(selectedSeriesItem);

      if (!resolved) {
        onNotify('Elegí una fuente favorita para abrir el lector directo');
        onOpenSeries(selectedSeriesItem.seriesId);
        return;
      }

      if (resolved.chapters.length === 0) {
        onNotify('No se encontraron capítulos en la fuente favorita');
        onOpenSeries(selectedSeriesItem.seriesId);
        return;
      }

      if (!resolved.next) {
        onNotify('No hay capítulos pendientes');
        return;
      }

      const next = resolved.next;
      onOpenReader({
        seriesId: selectedSeriesItem.seriesId,
        mangaKey: String(selectedSeriesItem.seriesId),
        chapterId: next.chapterId,
        title: selectedSeriesItem.title,
        chapter: next.chapter,
        sourceId: next.sourceId,
        sourceName: next.sourceName || resolved.sourceName,
        chapterUrl: next.chapterUrl,
        baseUrl: next.baseUrl || resolved.baseUrl,
        countryCode: inferCountryCode({
          origin: selectedSeriesItem.origin,
          type: selectedSeriesItem.type,
        }),
        seriesType: selectedSeriesItem.type,
        chapters: resolved.chapters,
      });
    } catch {
      onNotify('No se pudo abrir el lector');
      onOpenSeries(selectedSeriesItem.seriesId);
    } finally {
      setOpeningReader(false);
    }
  }, [
    loadPendingChapterForSeries,
    onNotify,
    onOpenReader,
    onOpenSeries,
    openingReader,
    pendingState,
    selectedSeriesItem,
  ]);

  const unlockedClasses = useMemo(() => evaluateUnlockedClasses(rpg), [rpg]);
  const unlockedClassIds = useMemo(() => new Set(unlockedClasses.map((c) => c.id)), [unlockedClasses]);
  const unlockedAchievements = useMemo(() => evaluateUnlockedAchievements(rpg), [rpg]);

  const radarEntries = useMemo(() => {
    return Object.entries(rpg.genreChapters)
      .sort((a, b) => b[1] - a[1])
      .slice(0, 8)
      .map(([genre, chapters]) => {
        const level = genreLevelFromChapters(chapters);
        return {
          genre,
          chapters,
          level,
          stage: genreStage(level),
        };
      });
  }, [rpg.genreChapters]);

  const readingSeries = useMemo(() => {
    return myList
      .filter((m) => !isSeriesBlockedByPolicy(m, sensitivePolicy))
      .filter((m) => m.statusInMyList === 'READING')
      .filter((m) => !seriesQuery.trim() || m.title.toLowerCase().includes(seriesQuery.toLowerCase()));
  }, [myList, seriesQuery, sensitivePolicy]);

  const xpPercent = Math.min(
    100,
    profile.xpToNextLevel > 0 ? Math.round((profile.xp / profile.xpToNextLevel) * 100) : 0,
  );
  const xpRemaining = Math.max(0, profile.xpToNextLevel - profile.xp);
  const selectedXpPerChapter = selectedSeriesItem
    ? calculateChapterXP({
        seriesType: selectedSeriesItem.type,
        countryCode: inferCountryCode({
          origin: selectedSeriesItem.origin,
          type: selectedSeriesItem.type,
        }),
      })
    : 10;

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title={`Modo RPG · ${isAnimeMode ? 'Anime' : 'Manga'}`}
        subtitle={
          isAnimeMode
            ? 'Mirá episodios para ganar XP, subir de nivel y mantener tu racha diaria'
            : 'Leé capítulos para ganar XP, subir de nivel y mantener tu racha diaria'
        }
        username={username}
      />

      {/* Perfil RPG compartido: XP, Nivel, Capítulos, Episodios y Racha */}
      <div className="mx-4 mt-2 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
        <div className="mb-2 flex items-center justify-between">
          <span className="text-xs font-medium text-[#8A93A6]">Experiencia compartida</span>
          <span className="text-sm font-bold text-[#A78BFA]">
            {profile.xp} / {profile.xpToNextLevel} XP
          </span>
        </div>
        <div className="h-3 w-full overflow-hidden rounded-full bg-[#0B0F1A]">
          <div
            className="h-full rounded-full bg-[#8B5CF6] transition-all duration-300"
            style={{ width: `${xpPercent}%` }}
          />
        </div>
        <p className="mt-2 text-xs text-[#8A93A6]">
          Nivel {profile.level} · {xpRemaining} XP para el siguiente nivel
        </p>

        <div className="mt-4 grid grid-cols-4 gap-2">
          <div className="rounded-xl bg-[#0B0F1A] p-2.5 text-center">
            <p className="text-[10px] text-[#8A93A6]">Nivel</p>
            <p className="mt-0.5 text-lg font-extrabold text-[#A78BFA] sm:text-xl">
              {profile.level}
            </p>
          </div>
          <div className="rounded-xl bg-[#0B0F1A] p-2.5 text-center">
            <p className="text-[10px] text-[#8A93A6]">Caps</p>
            <p className="mt-0.5 text-lg font-extrabold text-[#60A5FA] sm:text-xl">
              {profile.chaptersRead}
            </p>
          </div>
          <div className="rounded-xl bg-[#0B0F1A] p-2.5 text-center">
            <p className="text-[10px] text-[#8A93A6]">Eps</p>
            <p className="mt-0.5 text-lg font-extrabold text-[#34D399] sm:text-xl">
              {profile.episodesWatched}
            </p>
          </div>
          <div className="rounded-xl bg-[#0B0F1A] p-2.5 text-center">
            <p className="text-[10px] text-[#8A93A6]">Racha</p>
            <p className="mt-0.5 inline-flex items-center justify-center gap-0.5 text-lg font-extrabold text-[#F97316] sm:text-xl">
              {profile.streak}
              <Flame className="h-4 w-4 shrink-0 text-[#F97316]" />
            </p>
          </div>
        </div>
      </div>

      {/* Lista adaptada por modo */}
      <div className="mx-4 mt-4">
        {isAnimeMode ? (
          <AnimeCombatList onNotify={onNotify} />
        ) : selectedSeriesItem ? (
          <div className="rounded-2xl border border-[#8B5CF6]/40 bg-[#1A2233] p-5">
            <div className="flex items-start justify-between gap-3">
              <h2 className="text-lg font-bold text-white">{selectedSeriesItem.title}</h2>
              <button
                type="button"
                onClick={() => setShowSeriesModal(true)}
                className="shrink-0 rounded-lg border border-white/10 bg-[#0B0F1A] px-2.5 py-1 text-[11px] font-semibold text-[#A3AFC4] hover:text-white"
              >
                Cambiar serie
              </button>
            </div>

            <div className="mt-4 flex justify-center">
              <MangaCover
                url={selectedSeriesItem.coverUrl}
                title={selectedSeriesItem.title}
                className="h-60 w-44 rounded-xl shadow-xl"
              />
            </div>

            <div className="mt-4 rounded-xl bg-[#0B0F1A] p-3.5">
              <p className="text-xs text-[#8A93A6]">Próximo capítulo:</p>
              {pendingState?.allRead ? (
                <p className="mt-1 text-base font-bold text-[#34D399]">
                  ✓ Estás al día · sin capítulos pendientes
                </p>
              ) : pendingState?.next ? (
                <>
                  <p className="mt-1 text-base font-bold text-white">
                    Capítulo {pendingState.next.chapter}
                    {pendingState.next.title ? `: ${pendingState.next.title}` : ''}
                  </p>
                  <p className="mt-1 text-xs text-[#A78BFA]">
                    +{selectedXpPerChapter} XP al terminar
                  </p>
                </>
              ) : (
                <>
                  <p className="mt-1 text-base font-bold text-white">
                    Capítulo {(selectedSeriesItem.readChapters || 0) + 1}
                  </p>
                  <p className="mt-1 text-xs text-[#8A93A6]">
                    +{selectedXpPerChapter} XP al terminar
                    {!getFavoriteSource(String(selectedSeriesItem.seriesId))
                      ? ' · elegí una fuente favorita para abrir directo'
                      : ''}
                  </p>
                </>
              )}
            </div>

            <div className="mt-4 flex gap-2.5">
              <button
                type="button"
                disabled={openingReader || Boolean(pendingState?.allRead)}
                onClick={() => void handleReadPendingChapter()}
                className="flex flex-1 items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] py-3.5 text-sm font-bold text-white transition hover:bg-[#7C3AED] disabled:opacity-60"
              >
                {openingReader ? (
                  <Loader2 className="h-4 w-4 animate-spin" />
                ) : (
                  <BookOpen className="h-4 w-4" />
                )}
                <span>
                  {openingReader
                    ? 'Abriendo lector...'
                    : pendingState?.allRead
                      ? 'Al día'
                      : 'Leer Capítulo'}
                </span>
              </button>
              <button
                type="button"
                onClick={onClearSeries}
                className="rounded-xl border border-white/10 bg-[#0B0F1A] px-3.5 py-3 text-xs font-semibold text-[#8A93A6] hover:text-white"
              >
                Quitar
              </button>
            </div>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowSeriesModal(true)}
            className="flex w-full items-center justify-center gap-2 rounded-xl bg-[#8B5CF6] py-3.5 text-sm font-bold text-white transition hover:bg-[#7C3AED]"
          >
            <BookOpen className="h-4 w-4" />
            <span>Elegir Serie para Leer</span>
          </button>
        )}
      </div>

      {/* Tabs: Radar, Clases, Logros */}
      <div className="mx-4 mt-4 grid grid-cols-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-1">
        {(
          [
            ['radar', 'Radar'],
            ['classes', `Clases (${unlockedClasses.length})`],
            ['achievements', `Logros (${unlockedAchievements.size})`],
          ] as const
        ).map(([id, label]) => (
          <button
            key={id}
            type="button"
            onClick={() => setTab(id)}
            className={`rounded-lg py-2 text-xs font-semibold transition ${
              tab === id ? 'bg-[#8B5CF6] text-white' : 'text-[#8A93A6] hover:text-white'
            }`}
          >
            {label}
          </button>
        ))}
      </div>

      <div className="mx-4 mt-3">
        {tab === 'radar' && (
          <div className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
            <GenreRadarSvg entries={radarEntries} />
            <div className="mt-3 grid grid-cols-2 gap-2 sm:grid-cols-4">
              {radarEntries.map((entry) => (
                <div key={entry.genre} className="rounded-lg bg-[#0B0F1A] p-2 text-xs">
                  <div className="flex items-center justify-between">
                    <span className="truncate font-semibold text-white">{entry.genre}</span>
                    <span
                      className="h-2 w-2 rounded-full"
                      style={{ backgroundColor: stageColor(entry.stage) }}
                    />
                  </div>
                  <p className="mt-0.5 text-[11px] text-[#8A93A6]">
                    Nv. {entry.level} · {entry.chapters} caps
                  </p>
                </div>
              ))}
            </div>
          </div>
        )}

        {tab === 'classes' && (
          <div className="space-y-2">
            {EMERGENT_CLASSES.map((cls) => {
              const unlocked = unlockedClassIds.has(cls.id);
              return (
                <div
                  key={cls.id}
                  className={`rounded-xl border p-3.5 ${
                    unlocked
                      ? 'border-[#8B5CF6]/60 bg-[#1A2233]'
                      : 'border-white/[0.06] bg-[#1A2233]/50 opacity-70'
                  }`}
                >
                  <div className="flex items-center justify-between">
                    <h3 className="text-sm font-bold text-white">{cls.title}</h3>
                    <span
                      className={`rounded-md px-2 py-0.5 text-[10px] font-semibold ${
                        unlocked ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]' : 'bg-[#0B0F1A] text-[#8A93A6]'
                      }`}
                    >
                      {unlocked ? 'Desbloqueada' : 'Bloqueada'}
                    </span>
                  </div>
                  <p className="mt-1 text-xs text-[#8A93A6]">{cls.description}</p>
                  <p className="mt-1.5 text-[11px] text-[#6EA8FF]">
                    Requisitos:{' '}
                    {Object.entries(cls.requiredGenres)
                      .map(([g, req]) => `${g} (${rpg.genreChapters[g] ?? 0}/${req})`)
                      .join(' · ')}
                  </p>
                </div>
              );
            })}
          </div>
        )}

        {tab === 'achievements' && (
          <div className="space-y-2">
            {ACHIEVEMENTS.map((ach) => {
              const unlocked = unlockedAchievements.has(ach.id);
              return (
                <div
                  key={ach.id}
                  className={`flex items-center gap-3 rounded-xl border p-3.5 ${
                    unlocked
                      ? 'border-[#FFB800]/50 bg-[#1A2233]'
                      : 'border-white/[0.06] bg-[#1A2233]/60 opacity-70'
                  }`}
                >
                  {unlocked ? (
                    <Trophy className="h-6 w-6 shrink-0 text-[#FFB800]" />
                  ) : (
                    <Award className="h-6 w-6 shrink-0 text-[#5F6B80]" />
                  )}
                  <div className="flex-1">
                    <h3 className="text-sm font-bold text-white">{ach.title}</h3>
                    <p className="text-xs text-[#8A93A6]">{ach.description}</p>
                  </div>
                  <span className="text-xs font-semibold text-[#8A93A6]">{unlocked ? '✓' : '—'}</span>
                </div>
              );
            })}
          </div>
        )}
      </div>

      {showSeriesModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl border border-white/10 bg-[#1A2233] p-5 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Elige una serie para leer</h3>
              <button
                type="button"
                onClick={() => setShowSeriesModal(false)}
                className="text-[#8A93A6] hover:text-white"
              >
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              type="text"
              value={seriesQuery}
              onChange={(e) => setSeriesQuery(e.target.value)}
              placeholder="Buscar en tu lista..."
              className="mt-3 w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2 text-sm text-white placeholder-[#5F6B80] outline-none"
            />
            <div className="mt-3 max-h-72 space-y-2 overflow-y-auto">
              {readingSeries.length === 0 ? (
                <p className="py-6 text-center text-xs text-[#8A93A6]">
                  No tienes series en Leyendo que coincidan.
                </p>
              ) : (
                readingSeries.map((item) => (
                  <button
                    key={item.id}
                    type="button"
                    onClick={() => {
                      onSelectSeries(item);
                      setShowSeriesModal(false);
                    }}
                    className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-2.5 text-left hover:border-[#8B5CF6]"
                  >
                    <MangaCover url={item.coverUrl} title={item.title} className="h-14 w-10" />
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-bold text-white">{item.title}</p>
                      <p className="text-xs text-[#8A93A6]">
                        Cap. {item.readChapters}
                        {item.totalChapters ? ` / ${item.totalChapters}` : ''}
                      </p>
                    </div>
                  </button>
                ))
              )}
            </div>
          </div>
        </div>
      )}
    </div>
  );
}

function GenreRadarSvg({
  entries,
}: {
  entries: Array<{ genre: string; level: number; stage: 'NOVICE' | 'MEDIUM' | 'HARD' | 'LEGENDARY' }>;
}) {
  const size = 280;
  const cx = size / 2;
  const cy = size / 2;
  const radius = 92;

  if (entries.length < 3) {
    return (
      <div className="flex h-48 items-center justify-center text-xs text-[#8A93A6]">
        Lee al menos 3 géneros diferentes para desplegar el radar
      </div>
    );
  }

  const maxVisual = Math.max(100, ...entries.map((e) => e.level));
  const step = (2 * Math.PI) / entries.length;
  const points = entries.map((e, i) => {
    const angle = -Math.PI / 2 + i * step;
    const ratio = Math.max(0.18, Math.min(1, e.level / maxVisual));
    return {
      x: cx + Math.cos(angle) * radius * ratio,
      y: cy + Math.sin(angle) * radius * ratio,
      lx: cx + Math.cos(angle) * (radius + 24),
      ly: cy + Math.sin(angle) * (radius + 24),
      entry: e,
    };
  });

  const polygonPoints = points.map((p) => `${p.x.toFixed(1)},${p.y.toFixed(1)}`).join(' ');

  return (
    <svg viewBox={`0 0 ${size} ${size}`} className="mx-auto h-64 w-64">
      {[0.33, 0.66, 1].map((ring) => (
        <circle
          key={ring}
          cx={cx}
          cy={cy}
          r={radius * ring}
          fill="none"
          stroke="rgba(255,255,255,0.08)"
          strokeWidth="1"
        />
      ))}
      <polygon points={polygonPoints} fill="rgba(139,92,246,0.22)" stroke="#8B5CF6" strokeWidth="2.5" />
      {points.map((p) => (
        <g key={p.entry.genre}>
          <circle cx={p.x} cy={p.y} r="4.5" fill={stageColor(p.entry.stage)} />
          <text
            x={p.lx}
            y={p.ly}
            textAnchor="middle"
            dominantBaseline="middle"
            fill="#FFFFFF"
            fontSize="9.5"
            fontWeight="600"
          >
            {p.entry.genre}
          </text>
        </g>
      ))}
    </svg>
  );
}
