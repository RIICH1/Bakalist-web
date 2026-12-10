import type { AccountSettings, SensitiveLevel, UserProfile } from './types';

function normalizeMuMediaUrl(raw: string): string | null {
  const trimmed = raw.trim();
  if (!trimmed || trimmed === 'null' || trimmed === 'undefined') return null;
  if (trimmed.startsWith('//')) return `https:${trimmed}`;
  if (/^https?:\/\//i.test(trimmed)) return trimmed;
  if (trimmed.startsWith('/image/') || trimmed.startsWith('image/')) {
    return `https://cdn.mangaupdates.com/${trimmed.replace(/^\/+/, '')}`;
  }
  if (trimmed.startsWith('/avatar/') || trimmed.startsWith('avatar/')) {
    return `https://cdn.mangaupdates.com/${trimmed.replace(/^\/+/, '')}`;
  }
  if (trimmed.startsWith('/')) {
    return `https://www.mangaupdates.com${trimmed}`;
  }
  if (trimmed.startsWith('images/')) {
    return `https://www.mangaupdates.com/${trimmed}`;
  }
  return null;
}

export function extractMuAvatarUrl(raw: unknown, depth = 0): string | null {
  if (!raw || depth > 4) return null;
  if (typeof raw === 'string') {
    return normalizeMuMediaUrl(raw);
  }
  if (typeof raw !== 'object') return null;

  const obj = raw as Record<string, unknown>;

  // If a full profile/user object was passed, inspect known avatar containers first
  for (const key of ['avatar', 'avatar_url', 'avatarUrl', 'image']) {
    if (obj[key] !== undefined && obj[key] !== null) {
      const nested = extractMuAvatarUrl(obj[key], depth + 1);
      if (nested) return nested;
    }
  }

  // MangaUpdates AvatarModel / ImageModel variants: { url: string | { original, thumb } } or { original, thumb }
  if (obj.url !== undefined && obj.url !== null) {
    const fromUrl = extractMuAvatarUrl(obj.url, depth + 1);
    if (fromUrl) return fromUrl;
  }
  for (const key of ['original', 'thumb', 'large', 'medium', 'small']) {
    if (typeof obj[key] === 'string') {
      const normalized = normalizeMuMediaUrl(obj[key] as string);
      if (normalized) return normalized;
    }
  }

  // Fallback nested containers
  for (const key of ['profile', 'user', 'record']) {
    if (obj[key] && typeof obj[key] === 'object') {
      const nested = extractMuAvatarUrl(obj[key], depth + 1);
      if (nested) return nested;
    }
  }

  return null;
}

export interface MuAgeVerification {
  birthDate: string | null;
  muAge: number | null;
  ageVerifiedFromMu: boolean;
}

export interface EffectiveSensitivePolicy {
  muAdultVerified: boolean;
  mustBlockAllSensitive: boolean;
  effectiveEnabled: boolean;
  effectiveLevel: SensitiveLevel;
}

export interface SensitiveSeriesCandidate {
  type?: string | null;
  genres?: string[];
  categories?: string[];
  tags?: string[];
  categoryDetails?: Array<{ name: string }>;
}

const EXPLICIT_EXACT_LABELS = new Set([
  'adult',
  'adult only',
  'adults only',
  'hentai',
  'smut',
  'pornographic',
  'pornography',
  'porn',
  'erotica',
  'erotic',
  'explicit',
  'explicit sex',
  'sexual content',
  'sexual abuse',
  'sexual violence',
  'non consensual',
  'non-consensual',
  'borderline h',
  'nsfw',
  '18+',
  'r18',
  'r-18',
  'xxx',
  'bdsm',
  'incest',
  'netorare',
  'ntr',
  'lolicon',
  'shotacon',
  'futanari',
  'rape',
  'uncensored',
  'doujinshi 18+',
  'ero',
]);

const SENSITIVE_EXACT_LABELS = new Set([
  'mature',
  'mature content',
  'mature themes',
  'ecchi',
  'doujinshi',
  'gore',
  'gory',
  'excessive gore',
  'extreme gore',
  'nudity',
  'female nudity',
  'male nudity',
  'partial nudity',
  'prostitution',
]);

const SAFE_ADULT_MATURE_PHRASES = new Set([
  'adult cast',
  'adult life',
  'adult protagonist',
  'adult protagonists',
  'young adult',
  'mature protagonist',
  'mature protagonists',
]);

const EXPLICIT_REGEX =
  /\b(hentai|smut|pornographic|pornography|porn|erotica|erotic|nsfw|bdsm|netorare|lolicon|shotacon|futanari|borderline h|explicit sex|sexual content|sexual abuse|sexual violence|non[-\s]?consensual|incest|18\+|r-?18|uncensored)\b/i;

const SENSITIVE_REGEX = /\b(ecchi|doujinshi|gore|gory|nudity)\b/i;

function normalizeLabel(raw: string): string {
  return raw
    .toLowerCase()
    .normalize('NFD')
    .replace(/[\u0300-\u036f]/g, '')
    .replace(/[_/]+/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function classifySensitiveLabel(rawLabel: string): 'EXPLICIT' | 'SENSITIVE' | null {
  const norm = normalizeLabel(rawLabel);
  if (!norm) return null;
  if (SAFE_ADULT_MATURE_PHRASES.has(norm)) return null;

  if (EXPLICIT_EXACT_LABELS.has(norm)) return 'EXPLICIT';
  if (SENSITIVE_EXACT_LABELS.has(norm)) return 'SENSITIVE';

  if (EXPLICIT_REGEX.test(norm)) return 'EXPLICIT';
  if (SENSITIVE_REGEX.test(norm)) return 'SENSITIVE';

  // Exact word "adult" when not part of benign character/demographic phrases above
  if (/\badult\b/i.test(norm) && !/\b(cast|life|protagonist|protagonists|young)\b/i.test(norm)) {
    return 'EXPLICIT';
  }
  // Exact word "mature" when not describing character age
  if (/\bmature\b/i.test(norm) && !/\b(protagonist|protagonists|cast)\b/i.test(norm)) {
    return 'SENSITIVE';
  }

  return null;
}

function collectSeriesLabels(series?: SensitiveSeriesCandidate | null): string[] {
  if (!series) return [];
  const out: string[] = [];
  if (series.type) out.push(series.type);
  if (Array.isArray(series.genres)) out.push(...series.genres);
  if (Array.isArray(series.categories)) out.push(...series.categories);
  if (Array.isArray(series.tags)) out.push(...series.tags);
  if (Array.isArray(series.categoryDetails)) {
    for (const c of series.categoryDetails) {
      if (c?.name) out.push(c.name);
    }
  }
  return out;
}

export function isExplicitSeries(series?: SensitiveSeriesCandidate | null): boolean {
  const labels = collectSeriesLabels(series);
  return labels.some((label) => classifySensitiveLabel(label) === 'EXPLICIT');
}

export function isSensitiveSeries(series?: SensitiveSeriesCandidate | null): boolean {
  const labels = collectSeriesLabels(series);
  return labels.some((label) => classifySensitiveLabel(label) !== null);
}

export function calculateAgeYears(
  year: number,
  month: number,
  day: number,
  now = new Date(),
): number | null {
  if (!Number.isInteger(year) || !Number.isInteger(month) || !Number.isInteger(day)) {
    return null;
  }
  const currentYear = now.getFullYear();
  if (year < 1900 || year > currentYear) return null;
  if (month < 1 || month > 12 || day < 1 || day > 31) return null;

  const checkDate = new Date(year, month - 1, day);
  if (
    checkDate.getFullYear() !== year ||
    checkDate.getMonth() !== month - 1 ||
    checkDate.getDate() !== day
  ) {
    return null;
  }

  let age = currentYear - year;
  const currentMonth = now.getMonth() + 1;
  const currentDay = now.getDate();
  if (currentMonth < month || (currentMonth === month && currentDay < day)) {
    age -= 1;
  }
  if (age < 0 || age > 125) return null;
  return age;
}

function parseBirthObjectOrString(
  raw: unknown,
  now = new Date(),
): { birthDate: string | null; age: number | null } {
  if (!raw) return { birthDate: null, age: null };

  if (typeof raw === 'object') {
    const obj = raw as {
      year?: unknown;
      month?: unknown;
      day?: unknown;
      as_string?: unknown;
    };
    const year = Number(obj.year);
    const month = Number(obj.month);
    const day = Number(obj.day);
    if (Number.isInteger(year) && Number.isInteger(month) && Number.isInteger(day) && year > 0) {
      const age = calculateAgeYears(year, month, day, now);
      if (age !== null) {
        const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return { birthDate: iso, age };
      }
    }
    if (typeof obj.as_string === 'string') {
      return parseBirthObjectOrString(obj.as_string, now);
    }
    return { birthDate: null, age: null };
  }

  if (typeof raw === 'string') {
    const trimmed = raw.trim();
    if (!trimmed) return { birthDate: null, age: null };

    const isoMatch = trimmed.match(/^(\d{4})[-/](\d{1,2})[-/](\d{1,2})(?:[T\s].*)?$/);
    if (isoMatch) {
      const year = Number(isoMatch[1]);
      const month = Number(isoMatch[2]);
      const day = Number(isoMatch[3]);
      const age = calculateAgeYears(year, month, day, now);
      if (age !== null) {
        const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return { birthDate: iso, age };
      }
    }

    const dmyMatch = trimmed.match(/^(\d{1,2})[-/](\d{1,2})[-/](\d{4})$/);
    if (dmyMatch) {
      const a = Number(dmyMatch[1]);
      const b = Number(dmyMatch[2]);
      const year = Number(dmyMatch[3]);
      // Prefer DD-MM-YYYY when unambiguous, fail-closed otherwise
      const day = a > 12 ? a : b > 12 ? b : a;
      const month = a > 12 ? b : b > 12 ? a : b;
      const age = calculateAgeYears(year, month, day, now);
      if (age !== null) {
        const iso = `${String(year).padStart(4, '0')}-${String(month).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
        return { birthDate: iso, age };
      }
    }
  }

  return { birthDate: null, age: null };
}

export function extractMuAgeVerification(
  rawProfile: unknown,
  now = new Date(),
  depth = 0,
): MuAgeVerification {
  if (!rawProfile || typeof rawProfile !== 'object' || depth > 3) {
    return { birthDate: null, muAge: null, ageVerifiedFromMu: false };
  }

  const record = rawProfile as Record<string, unknown>;
  const dobCandidates = [
    record.birthday,
    record.birth_date,
    record.birthdate,
    record.dob,
    record.date_of_birth,
  ];

  for (const candidate of dobCandidates) {
    const parsed = parseBirthObjectOrString(candidate, now);
    if (parsed.age !== null) {
      return {
        birthDate: parsed.birthDate,
        muAge: parsed.age,
        ageVerifiedFromMu: parsed.age >= 18,
      };
    }
  }

  // Fallback: explicit numeric age returned by MangaUpdates profile
  const rawAge = record.age ?? record.mu_age ?? record.muAge;
  const parsedNumAge =
    typeof rawAge === 'number'
      ? rawAge
      : typeof rawAge === 'string' && /^\d{1,3}$/.test(rawAge.trim())
        ? Number(rawAge.trim())
        : NaN;
  if (Number.isFinite(parsedNumAge)) {
    const floored = Math.floor(parsedNumAge);
    if (floored >= 1 && floored <= 125) {
      return {
        birthDate: null,
        muAge: floored,
        ageVerifiedFromMu: floored >= 18,
      };
    }
  }

  // Fallback: birth year only -> conservative fail-closed check (yearDiff > 18 guarantees 18+ regardless of month/day)
  const rawBirthYear = record.birth_year ?? record.birthYear;
  const parsedBirthYear =
    typeof rawBirthYear === 'number'
      ? rawBirthYear
      : typeof rawBirthYear === 'string' && /^\d{4}$/.test(rawBirthYear.trim())
        ? Number(rawBirthYear.trim())
        : NaN;
  if (Number.isInteger(parsedBirthYear)) {
    const currentYear = now.getFullYear();
    if (parsedBirthYear >= 1900 && parsedBirthYear <= currentYear) {
      const yearDiff = currentYear - parsedBirthYear;
      const conservativeAge = yearDiff > 0 ? yearDiff - 1 : 0;
      return {
        birthDate: null,
        muAge: conservativeAge,
        ageVerifiedFromMu: yearDiff > 18,
      };
    }
  }

  // Check nested profile sub-objects if present
  for (const nestedKey of ['profile', 'user', 'personal', 'stats']) {
    const nested = record[nestedKey];
    if (nested && typeof nested === 'object') {
      const res = extractMuAgeVerification(nested, now, depth + 1);
      if (res.muAge !== null) return res;
    }
  }

  return { birthDate: null, muAge: null, ageVerifiedFromMu: false };
}

export function resolveEffectiveSensitivePolicy(
  user?: UserProfile | null,
  _settings?: Pick<AccountSettings, 'sensitiveEnabled' | 'sensitiveLevel'> | null,
): EffectiveSensitivePolicy {
  const muAdultVerified = Boolean(
    user?.ageVerifiedFromMu &&
      typeof user.muAge === 'number' &&
      Number.isFinite(user.muAge) &&
      user.muAge >= 18,
  );

  // Silent fail-closed rule driven strictly by verified MangaUpdates account age
  if (!muAdultVerified) {
    return {
      muAdultVerified: false,
      mustBlockAllSensitive: true,
      effectiveEnabled: true,
      effectiveLevel: 'HIDE_ALL',
    };
  }

  return {
    muAdultVerified: true,
    mustBlockAllSensitive: false,
    effectiveEnabled: false,
    effectiveLevel: 'SHOW_ALL',
  };
}

export function isSeriesBlockedByPolicy(
  series: SensitiveSeriesCandidate | null | undefined,
  policy: EffectiveSensitivePolicy,
): boolean {
  if (!series) return false;
  if (policy.mustBlockAllSensitive || policy.effectiveLevel === 'HIDE_ALL') {
    return isSensitiveSeries(series);
  }
  if (policy.effectiveLevel === 'HIDE_EXPLICIT') {
    return isExplicitSeries(series);
  }
  return false;
}
