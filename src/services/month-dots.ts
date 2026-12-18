import { idbGet } from './idb';
import {
  DOTS_INDEX_KEY,
  getCachedSeasonMeta,
  getSeasonCodeForMonth,
  type DotsByMonthMap,
} from './season-index';

function matchesFormatFilter(format: string, filter: string): boolean {
  if (!filter || filter === 'all') return true;
  const f = (format || '').toUpperCase();
  switch (filter) {
    case 'TV':
      return f === 'TV';
    case 'TV Short':
      return f === 'TV_SHORT';
    case 'ONA':
      return f === 'ONA';
    case 'OVA':
      return f === 'OVA';
    case 'Movie':
      return f === 'MOVIE';
    case 'Special':
      return f === 'SPECIAL';
    default:
      return true;
  }
}

/**
 * Reads activity dots (premieres & finales) for ANY month directly from IndexedDB
 * without firing network requests or opening the month first.
 */
export async function getMonthActivityDots(
  year: number,
  monthIndex0: number,
  typeFilter = 'all',
): Promise<Set<string>> {
  const ym = `${year}-${String(monthIndex0 + 1).padStart(2, '0')}`;
  const days = new Set<string>();

  if (typeFilter === 'all') {
    const dotsMap = await idbGet<DotsByMonthMap>(DOTS_INDEX_KEY);
    const list = dotsMap?.[ym];
    if (Array.isArray(list) && list.length > 0) {
      for (const day of list) {
        days.add(`${ym}-${String(day).padStart(2, '0')}`);
      }
      return days;
    }
  }

  // Fallback / filtered read from cached season records (same year + current quarter)
  const first = `${ym}-01`;
  const lastDay = new Date(year, monthIndex0 + 1, 0).getDate();
  const last = `${ym}-${String(lastDay).padStart(2, '0')}`;
  const candidateCodes = Array.from(
    new Set([
      getSeasonCodeForMonth(year, monthIndex0),
      `${year}-01`,
      `${year}-04`,
      `${year}-07`,
      `${year}-10`,
    ]),
  );

  for (const code of candidateCodes) {
    const meta = await getCachedSeasonMeta(code);
    if (!meta) continue;
    for (const item of meta) {
      if (!matchesFormatFilter(item.format, typeFilter)) continue;
      if (item.start && item.start >= first && item.start <= last) {
        days.add(item.start);
      }
      if (item.end && item.end >= first && item.end <= last) {
        days.add(item.end);
      }
    }
  }

  return days;
}
