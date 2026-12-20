import type { AnimeFormat } from '../types/anime';

export function normalizeAnimeType(raw?: string | null): AnimeFormat {
  const u = (raw || '').trim().toUpperCase();
  if (u.includes('MOVIE') || u.includes('FILM')) return 'MOVIE';
  if (u.includes('OVA') || u.includes('OAV')) return 'OVA';
  if (u.includes('ONA') || u.includes('WEB')) return 'ONA';
  if (u.includes('SPECIAL')) return 'SPECIAL';
  if (u.includes('SHORT')) return 'TV_SHORT';
  return 'TV';
}
