import type { RpgState } from './types';

export const GENRE_MAX_LEVEL = 10_000;
export const TAG_UNLOCK_CHAPTERS = 3;
export const TAG_MAX_LEVEL = 100;

export type GenreStage = 'NOVICE' | 'MEDIUM' | 'HARD' | 'LEGENDARY';

export function genreLevelFromChapters(chapters: number): number {
  if (chapters <= 0) return 0;
  if (chapters <= 50) return chapters;
  if (chapters <= 500) return 50 + Math.floor((chapters - 50) / 10);
  if (chapters <= 5_000) return 500 + Math.floor((chapters - 500) / 100);
  if (chapters <= 100_000) return 5_000 + Math.floor((chapters - 5_000) / 1_000);
  return GENRE_MAX_LEVEL;
}

export function genreStage(level: number): GenreStage {
  if (level >= 5_000) return 'LEGENDARY';
  if (level >= 500) return 'HARD';
  if (level >= 50) return 'MEDIUM';
  return 'NOVICE';
}

export function stageColor(stage: GenreStage): string {
  switch (stage) {
    case 'LEGENDARY':
      return '#F59E0B';
    case 'HARD':
      return '#EF4444';
    case 'MEDIUM':
      return '#3B82F6';
    case 'NOVICE':
    default:
      return '#8B5CF6';
  }
}

export function tagLevelFromChapters(chapters: number): number {
  return Math.min(TAG_MAX_LEVEL, Math.floor(chapters / TAG_UNLOCK_CHAPTERS));
}

export interface EmergentClassDef {
  id: string;
  title: string;
  description: string;
  requiredGenres: Record<string, number>;
  requiredTags?: string[];
  bonus: {
    xpMultiplier?: number;
    goldMultiplier?: number;
    energyRegen?: number;
  };
}

export const EMERGENT_CLASSES: EmergentClassDef[] = [
  {
    id: 'everyday_alchemist',
    title: 'Alquimista Cotidiano',
    description: 'Maestro de lo mundano.',
    requiredGenres: { 'Slice of Life': 500, Comedy: 200 },
    bonus: { xpMultiplier: 1.2, energyRegen: 1.5 },
  },
  {
    id: 'shadow_detective',
    title: 'Detective de las Sombras',
    description: 'Resuelve lo invisible.',
    requiredGenres: { Mystery: 600, Psychological: 400, Seinen: 300 },
    requiredTags: ['Detective', 'Crime'],
    bonus: { xpMultiplier: 1.3, goldMultiplier: 1.2 },
  },
  {
    id: 'isekai_hero',
    title: 'Héroe de Otro Mundo',
    description: 'Renaces más veces de las que recuerdas.',
    requiredGenres: { Fantasy: 500, Adventure: 400 },
    requiredTags: ['Isekai', 'Reincarnation'],
    bonus: { xpMultiplier: 1.5 },
  },
  {
    id: 'romance_scholar',
    title: 'Erudito del Amor',
    description: 'Todas las formas del corazón.',
    requiredGenres: { Romance: 800, Drama: 400, Josei: 300 },
    bonus: { energyRegen: 2.0 },
  },
  {
    id: 'abyss_walker',
    title: 'Caminante del Abismo',
    description: 'Bajas donde no llega la luz.',
    requiredGenres: { Horror: 400, Supernatural: 300, Psychological: 250 },
    requiredTags: ['Gore', 'Survival'],
    bonus: { xpMultiplier: 1.4, goldMultiplier: 1.3 },
  },
  {
    id: 'mecha_pilot',
    title: 'Piloto de Titanes',
    description: 'Toneladas de acero.',
    requiredGenres: { Mecha: 600, 'Sci-fi': 400, Action: 300 },
    requiredTags: ['Robot', 'War'],
    bonus: { xpMultiplier: 1.35, energyRegen: 1.2 },
  },
  {
    id: 'battle_maniac',
    title: 'Maníaco del Combate',
    description: 'Vivo al borde de la muerte.',
    requiredGenres: { Action: 900, 'Martial Arts': 500, Adventure: 300 },
    bonus: { xpMultiplier: 1.4, goldMultiplier: 1.1 },
  },
  {
    id: 'comedy_sovereign',
    title: 'Soberano de la Comedia',
    description: 'Tu risa es ley.',
    requiredGenres: { Comedy: 1000, 'Slice of Life': 400, Romance: 200 },
    bonus: { xpMultiplier: 1.3, goldMultiplier: 1.3 },
  },
];

export interface AchievementDef {
  id: string;
  title: string;
  description: string;
}

export const ACHIEVEMENTS: AchievementDef[] = [
  {
    id: 'first_blood',
    title: 'Primera Sangre',
    description: 'Derrota tu primer monstruo.',
  },
  {
    id: 'genre_master',
    title: 'Maestro de Género',
    description: 'Alcanza nivel 100 en cualquier género.',
  },
  {
    id: 'class_collector',
    title: 'Coleccionista de Clases',
    description: 'Desbloquea 3 clases emergentes.',
  },
  {
    id: 'dungeon_crawler',
    title: 'Explorador de Mazmorras',
    description: 'Completa 5 mazmorras temáticas.',
  },
];

export function evaluateUnlockedClasses(rpg: RpgState): EmergentClassDef[] {
  return EMERGENT_CLASSES.filter((cls) =>
    Object.entries(cls.requiredGenres).every(
      ([genre, minChapters]) => (rpg.genreChapters[genre] ?? 0) >= minChapters,
    ),
  );
}

export function evaluateUnlockedAchievements(rpg: RpgState): Set<string> {
  const unlocked = new Set<string>();
  if (rpg.monstersDefeated >= 1) unlocked.add('first_blood');
  const maxGenreLevel = Object.values(rpg.genreChapters).reduce(
    (max, ch) => Math.max(max, genreLevelFromChapters(ch)),
    0,
  );
  if (maxGenreLevel >= 100) unlocked.add('genre_master');
  if (evaluateUnlockedClasses(rpg).length >= 3) unlocked.add('class_collector');
  if (rpg.completedDungeons.length >= 5) unlocked.add('dungeon_crawler');
  return unlocked;
}

export function calculatePlayerDamage(genreChapters: Record<string, number>, monsterGenres: string[]): number {
  const genres = monsterGenres.slice(0, 3);
  if (genres.length === 0) return 10;
  const avg = genres.reduce((sum, g) => sum + (genreChapters[g] ?? 0), 0) / genres.length;
  return 10 + Math.floor(avg * 0.05);
}

export function calculateIncomingDamage(genreChapters: Record<string, number>, difficulty: number): number {
  const vals = Object.values(genreChapters);
  const avg = vals.length === 0 ? 0 : vals.reduce((a, b) => a + b, 0) / vals.length;
  return Math.max(1, difficulty * 4 - Math.floor(avg * 0.01));
}

export const ALL_GENRES: string[] = [
  'Action', 'Adult', 'Adventure', 'Comedy', 'Doujinshi', 'Drama', 'Ecchi', 'Fantasy',
  'Gender Bender', 'Harem', 'Hentai', 'Historical', 'Horror', 'Josei', 'Magic', 'Martial Arts',
  'Mature', 'Mecha', 'Mystery', 'Psychological', 'Romance', 'School Life', 'Sci-fi', 'Seinen',
  'Shoujo', 'Shounen', 'Slice of Life', 'Smut', 'Sports', 'Supernatural', 'Tragedy', 'Yaoi', 'Yuri',
];
