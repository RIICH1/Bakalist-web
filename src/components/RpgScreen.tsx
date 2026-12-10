import React, { useMemo, useState } from 'react';
import { Award, Coins, Flame, ShieldAlert, Swords, Trophy, X } from 'lucide-react';
import {
  ACHIEVEMENTS,
  EMERGENT_CLASSES,
  calculatePlayerDamage,
  evaluateUnlockedAchievements,
  evaluateUnlockedClasses,
  genreLevelFromChapters,
  genreStage,
  stageColor,
} from '../rpg';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import type { AccountSettings, MyListItem, RpgState, UserProfile } from '../types';
import { AppHeader, MangaCover } from './Common';

export function RpgScreen({
  rpg,
  myList,
  settings,
  user,
  username,
  onStartCombat,
  onAttackMonster,
  onRetreatCombat,
}: {
  rpg: RpgState;
  myList: MyListItem[];
  settings?: AccountSettings;
  user?: UserProfile | null;
  username: string;
  onStartCombat: (item: MyListItem) => void;
  onAttackMonster: () => { damage: number; defeated: boolean; rewardXp: number; rewardGold: number };
  onRetreatCombat: () => void;
}) {
  const [tab, setTab] = useState<'radar' | 'classes' | 'achievements'>('radar');
  const [showDungeonModal, setShowDungeonModal] = useState(false);
  const [dungeonQuery, setDungeonQuery] = useState('');
  const [inCombatView, setInCombatView] = useState(false);
  const [lastHit, setLastHit] = useState<string | null>(null);
  const [victoryInfo, setVictoryInfo] = useState<{ xp: number; gold: number } | null>(null);

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const activeMonster = useMemo(() => {
    if (!rpg.activeMonster) return null;
    if (isSeriesBlockedByPolicy({ genres: rpg.activeMonster.genres }, sensitivePolicy)) {
      return null;
    }
    return rpg.activeMonster;
  }, [rpg.activeMonster, sensitivePolicy]);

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
      .filter((m) => !dungeonQuery.trim() || m.title.toLowerCase().includes(dungeonQuery.toLowerCase()));
  }, [myList, dungeonQuery, sensitivePolicy]);

  if (inCombatView && (activeMonster || victoryInfo)) {
    const monster = activeMonster;
    const hpPct = monster && monster.maxHp > 0 ? Math.max(0, Math.round((monster.hp / monster.maxHp) * 100)) : 0;

    return (
      <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
        <div className="flex items-center justify-between">
          <h1 className="text-xl font-bold text-white">Combate</h1>
          <button
            type="button"
            onClick={() => {
              setVictoryInfo(null);
              setLastHit(null);
              setInCombatView(false);
            }}
            className="rounded-lg border border-white/10 bg-[#1A2233] px-3 py-1.5 text-xs text-white"
          >
            Volver al RPG
          </button>
        </div>

        {victoryInfo ? (
          <div className="mt-8 rounded-2xl border border-[#8B5CF6]/40 bg-[#1A2233] p-8 text-center">
            <Trophy className="mx-auto h-12 w-12 text-[#FFB800]" />
            <h2 className="mt-3 text-2xl font-extrabold text-[#8B5CF6]">¡Victoria!</h2>
            <p className="mt-2 text-sm text-white">
              +{victoryInfo.xp} XP · +{victoryInfo.gold} Oro
            </p>
            <button
              type="button"
              onClick={() => {
                setVictoryInfo(null);
                setInCombatView(false);
              }}
              className="mt-6 rounded-xl bg-[#2D5BFF] px-6 py-2.5 text-sm font-semibold text-white"
            >
              Continuar
            </button>
          </div>
        ) : monster ? (
          <div className="mt-4 space-y-4 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-5">
            <div className="flex items-center gap-2">
              <Swords className="h-5 w-5 text-[#8B5CF6]" />
              <h2 className="text-lg font-bold text-white">{monster.title}</h2>
            </div>

            <div>
              <div className="mb-1 flex justify-between text-xs text-[#8A93A6]">
                <span>HP del Monstruo</span>
                <span className="font-semibold text-white">
                  {monster.hp} / {monster.maxHp}
                </span>
              </div>
              <div className="h-3 w-full overflow-hidden rounded-full bg-[#0B0F1A]">
                <div
                  className="h-full rounded-full bg-[#EF4444] transition-all duration-300"
                  style={{ width: `${hpPct}%` }}
                />
              </div>
            </div>

            <div className="flex flex-col items-center py-4">
              <MangaCover url={monster.coverUrl} title={monster.title} className="h-52 w-36 shadow-xl" />
              {lastHit && (
                <span className="mt-3 rounded-full bg-[#EF4444]/20 px-4 py-1 text-sm font-bold text-[#EF4444]">
                  {lastHit}
                </span>
              )}
              <p className="mt-2 text-xs text-[#8A93A6]">
                Daño estimado por capítulo: {calculatePlayerDamage(rpg.genreChapters, monster.genres)} HP
              </p>
            </div>

            <div className="grid grid-cols-2 gap-3">
              <button
                type="button"
                onClick={() => {
                  const res = onAttackMonster();
                  setLastHit(`¡-${res.damage} HP!`);
                  if (res.defeated) {
                    setVictoryInfo({ xp: res.rewardXp, gold: res.rewardGold });
                  }
                }}
                className="rounded-xl bg-[#2D5BFF] py-3 text-sm font-bold text-white transition hover:bg-[#254CE0]"
              >
                Leer Capítulo y Atacar
              </button>
              <button
                type="button"
                onClick={() => {
                  onRetreatCombat();
                  setLastHit(null);
                  setInCombatView(false);
                }}
                className="rounded-xl border border-white/10 bg-[#0B0F1A] py-3 text-sm font-semibold text-[#8A93A6] hover:text-white"
              >
                Retirada
              </button>
            </div>
          </div>
        ) : null}
      </div>
    );
  }

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="Modo RPG"
        subtitle="Progresión por lectura, radar de géneros, clases emergentes y combates"
        username={username}
      />

      <div className="mx-4 mt-2 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
        <div className="flex items-center justify-between">
          <div>
            <p className="text-xl font-extrabold text-[#8B5CF6]">Nivel {rpg.level}</p>
            <p className="text-xs text-[#8A93A6]">
              XP: {rpg.xp} / {rpg.maxXp}
            </p>
          </div>
          <div className="h-2.5 w-36 overflow-hidden rounded-full bg-[#0B0F1A]">
            <div
              className="h-full rounded-full bg-[#8B5CF6]"
              style={{ width: `${Math.min(100, Math.round((rpg.xp / rpg.maxXp) * 100))}%` }}
            />
          </div>
        </div>
        <div className="mt-4 grid grid-cols-3 gap-2 border-t border-white/[0.06] pt-3 text-xs">
          <div className="flex items-center gap-1.5 text-white">
            <Coins className="h-4 w-4 text-[#FFB800]" />
            <span>Oro: {rpg.gold}</span>
          </div>
          <div className="flex items-center gap-1.5 text-white">
            <Flame className="h-4 w-4 text-[#EF4444]" />
            <span>Energía: {rpg.energy}</span>
          </div>
          <div className="flex items-center gap-1.5 text-white">
            <Trophy className="h-4 w-4 text-[#8B5CF6]" />
            <span>Logros: {unlockedAchievements.size}</span>
          </div>
        </div>
      </div>

      <div className="mx-4 mt-3 grid grid-cols-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-1">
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
                    unlocked ? 'border-[#8B5CF6]/60 bg-[#1A2233]' : 'border-white/[0.06] bg-[#1A2233]/50 opacity-70'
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
                    unlocked ? 'border-[#FFB800]/50 bg-[#1A2233]' : 'border-white/[0.06] bg-[#1A2233]/60 opacity-70'
                  }`}
                >
                  <Award className={`h-6 w-6 shrink-0 ${unlocked ? 'text-[#FFB800]' : 'text-[#5F6B80]'}`} />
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

      <div className="mx-4 mt-4">
        {activeMonster ? (
          <div className="rounded-2xl border border-[#8B5CF6]/40 bg-[#1A2233] p-4">
            <div className="flex items-center gap-2">
              <ShieldAlert className="h-5 w-5 text-[#8B5CF6]" />
              <h3 className="text-sm font-bold text-white">{activeMonster.title}</h3>
            </div>
            <p className="mt-1 text-xs text-[#8A93A6]">
              HP: {activeMonster.hp} / {activeMonster.maxHp}
            </p>
            <button
              type="button"
              onClick={() => setInCombatView(true)}
              className="mt-3 w-full rounded-xl bg-[#8B5CF6] py-2.5 text-sm font-bold text-white transition hover:bg-[#7C3AED]"
            >
              Ir a Combatir
            </button>
          </div>
        ) : (
          <button
            type="button"
            onClick={() => setShowDungeonModal(true)}
            className="w-full rounded-xl bg-[#8B5CF6] py-3 text-sm font-bold text-white transition hover:bg-[#7C3AED]"
          >
            Buscar Mazmorra
          </button>
        )}
      </div>

      {showDungeonModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl border border-white/10 bg-[#1A2233] p-5 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Elige tu mazmorra</h3>
              <button type="button" onClick={() => setShowDungeonModal(false)} className="text-[#8A93A6] hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>
            <input
              type="text"
              value={dungeonQuery}
              onChange={(e) => setDungeonQuery(e.target.value)}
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
                      onStartCombat(item);
                      setShowDungeonModal(false);
                      setInCombatView(true);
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
