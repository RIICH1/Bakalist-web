import type { StreamProvider } from '../services/tmdb-api';

export type AnimeFormat = 'TV' | 'TV_SHORT' | 'OVA' | 'ONA' | 'MOVIE' | 'SPECIAL';

export interface AnimeRecord {
  aniListId: number;
  malId?: number;
  kitsuId?: string;
  annId?: string;
  anidbId?: number;
  title: string;
  titleEnglish?: string;
  type: AnimeFormat;
  country: string;
  cover: string | null;
  /** Score normalized on a 0–10 scale (0 if unavailable). */
  score: number;
  synopsis?: string;
  genres?: string[];
  /** YYYY-MM-DD */
  startDate?: string;
  /** YYYY-MM-DD */
  endDate?: string;
  episodes?: number;
  providers?: StreamProvider[];
  latinDub?: 'likely' | 'unknown';
  externalUrl?: string;
}

export type ReleaseConfidence = 'exact' | 'inferred';

export interface DayRelease {
  key: string;
  rec: AnimeRecord;
  date: string; // YYYY-MM-DD
  epNum?: number;
  epTitle?: string;
  label: string;
  kind: 'premiere' | 'episode' | 'finale';
  time?: string;
  confidence: ReleaseConfidence;
  conflict?: boolean;
  source: 'anilist' | 'kitsu' | 'jikan' | 'anidb' | 'ann';
}

export type { StreamProvider };
