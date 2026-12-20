export type ReaderMode =
  | 'original'
  | 'ltr'
  | 'rtl'
  | 'vertical'
  | 'webtoon'
  | 'webtoon-divided';

export type ReaderRotation =
  | 'original'
  | 'free'
  | 'portrait'
  | 'landscape'
  | 'lockedPortrait'
  | 'lockedLandscape'
  | 'reversePortrait';

export type ReaderTouchZones =
  | 'original'
  | 'l-shape'
  | 'kindle'
  | 'edge'
  | 'rightLeft'
  | 'disabled';

export type ReaderInvertTouchZones = 'none' | 'horizontal' | 'vertical' | 'both';

export interface ReaderSettings {
  readingMode: ReaderMode;
  rotation: ReaderRotation;
  touchZones: ReaderTouchZones;
  invertTouchZones: ReaderInvertTouchZones;
  sidePadding: number; // 0-100 (%)
  cropBorders: boolean;
  splitWidePages: boolean;
  rotateWidePages: boolean;
  doubleTapToZoom: boolean;
  disableZoom: boolean;
  autoAdvance: boolean;
}

export const DEFAULT_READER_SETTINGS: ReaderSettings = {
  readingMode: 'webtoon',
  rotation: 'original',
  touchZones: 'original',
  invertTouchZones: 'none',
  sidePadding: 0,
  cropBorders: false,
  splitWidePages: false,
  rotateWidePages: false,
  doubleTapToZoom: true,
  disableZoom: false,
  autoAdvance: false,
};

const READER_SETTINGS_KEY = 'bakalist-reader-settings-v1';

export function formatCleanChapterNumber(raw: string | number): string {
  const cleaned = String(raw ?? '')
    .trim()
    .replace(/^(?:cap(?:[íi]tulo)?\.?\s*)+/i, '')
    .trim();
  return cleaned || String(raw ?? '').trim();
}

export function getReaderSettings(seriesKey: string): ReaderSettings {
  if (!seriesKey) return { ...DEFAULT_READER_SETTINGS };
  try {
    if (typeof localStorage === 'undefined') return { ...DEFAULT_READER_SETTINGS };
    const all = JSON.parse(localStorage.getItem(READER_SETTINGS_KEY) || '{}') as Record<
      string,
      Partial<ReaderSettings>
    >;
    const saved = all[seriesKey];
    if (!saved || typeof saved !== 'object') {
      return { ...DEFAULT_READER_SETTINGS };
    }
    return {
      ...DEFAULT_READER_SETTINGS,
      ...saved,
      sidePadding: Math.max(0, Math.min(100, Number(saved.sidePadding ?? 0) || 0)),
    };
  } catch {
    return { ...DEFAULT_READER_SETTINGS };
  }
}

export function saveReaderSettings(seriesKey: string, settings: ReaderSettings): void {
  if (!seriesKey) return;
  try {
    if (typeof localStorage === 'undefined') return;
    const all = JSON.parse(localStorage.getItem(READER_SETTINGS_KEY) || '{}') as Record<
      string,
      ReaderSettings
    >;
    all[seriesKey] = {
      ...settings,
      sidePadding: Math.max(0, Math.min(100, Math.round(settings.sidePadding))),
    };
    localStorage.setItem(READER_SETTINGS_KEY, JSON.stringify(all));
  } catch {
    // Ignore storage quota errors
  }
}
