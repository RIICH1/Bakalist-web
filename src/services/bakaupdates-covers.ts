const PLACEHOLDER_PATTERNS = [
  '/api/demo-cover/',
  'no-image',
  'no_image',
  'noimage',
  'placeholder',
];

const NON_IMAGE_PAGE_PATTERNS = [
  /mangaupdates\.com\/series(?:\/|\.html|\?|$)/i,
  /mangaupdates\.com\/releases(?:\.html|\/|$)/i,
  /mangaupdates\.com\/groups(?:\.html|\/|$)/i,
  /mangaupdates\.com\/authors(?:\.html|\/|$)/i,
  /mangaupdates\.com\/publishers(?:\.html|\/|$)/i,
  /\.(?:html?|php)(?:[?#].*)?$/i,
];

function isPlaceholderUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return PLACEHOLDER_PATTERNS.some((p) => lower.includes(p));
}

function isNonImagePageUrl(url: string): boolean {
  const trimmed = url.trim();
  if (!trimmed) return true;
  if (trimmed.startsWith('/api/') || trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return false;
  }
  return NON_IMAGE_PAGE_PATTERNS.some((re) => re.test(trimmed));
}

export function isMangaUpdatesCoverUrl(url: string | null | undefined): boolean {
  if (!url) return false;
  const lower = url.toLowerCase();
  return (
    lower.includes('mangaupdates.com') ||
    lower.includes('mangaupdates.com%2f') ||
    lower.includes('s3.amazonaws.com') ||
    lower.includes('/image/') ||
    lower.includes('/img/')
  );
}

function upgradeMuHttps(raw: string): string {
  try {
    const parsed = new URL(raw);
    const host = parsed.hostname.toLowerCase();
    if (
      parsed.protocol === 'http:' &&
      (host.endsWith('mangaupdates.com') || host.endsWith('s3.amazonaws.com'))
    ) {
      parsed.protocol = 'https:';
      return parsed.toString();
    }
  } catch {
    // Ignore parse errors
  }
  return raw;
}

export function toAbsoluteMuCoverUrl(raw: string | null | undefined): string | null {
  if (!raw || typeof raw !== 'string') return null;
  const trimmed = raw.trim();
  if (!trimmed || isPlaceholderUrl(trimmed) || isNonImagePageUrl(trimmed)) return null;

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  if (trimmed.startsWith('/api/')) {
    return trimmed;
  }

  if (trimmed.startsWith('//')) {
    const abs = `https:${trimmed}`;
    return isNonImagePageUrl(abs) ? null : abs;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    const upgraded = upgradeMuHttps(trimmed);
    return isNonImagePageUrl(upgraded) ? null : upgraded;
  }

  if (trimmed.startsWith('/image/') || trimmed.startsWith('image/')) {
    return `https://cdn.mangaupdates.com${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  }

  if (trimmed.startsWith('/img/') || trimmed.startsWith('img/')) {
    return `https://cdn.mangaupdates.com${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  }

  return null;
}

function isCoverUrlCandidate(trimmed: string): boolean {
  if (!trimmed || isPlaceholderUrl(trimmed) || isNonImagePageUrl(trimmed)) return false;
  return (
    /^https?:\/\//i.test(trimmed) ||
    trimmed.startsWith('//') ||
    trimmed.startsWith('/image/') ||
    trimmed.startsWith('image/') ||
    trimmed.startsWith('/img/') ||
    trimmed.startsWith('img/') ||
    trimmed.startsWith('/api/') ||
    trimmed.startsWith('data:') ||
    trimmed.startsWith('blob:')
  );
}

function readCandidateString(val: unknown, depth = 0, allowGenericUrlKey = false): string | null {
  if (!val || depth > 4) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    return isCoverUrlCandidate(trimmed) ? trimmed : null;
  }

  if (typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;

  // Priority 1: explicit cover / image fields
  const directKeys = [
    'coverUrl',
    'cover_url',
    'original',
    'thumb',
    'imageUrl',
    'image_url',
    'series_image',
    'thumbnailUrl',
    'thumbnail_url',
    'thumbnail',
  ];
  for (const key of directKeys) {
    const candidate = readCandidateString(obj[key], depth + 1, true);
    if (candidate) return candidate;
  }

  // Priority 2: nested image/cover containers (where .url is actually an image URL)
  const nestedImageContainers = ['image', 'cover', 'series_image', 'thumbnail'];
  for (const key of nestedImageContainers) {
    if (obj[key] !== undefined && obj[key] !== null) {
      const candidate = readCandidateString(obj[key], depth + 1, true);
      if (candidate) return candidate;
    }
  }

  // Priority 3: only inspect generic `url` when inside an image/cover object (or explicitly allowed),
  // avoiding series.url ("https://www.mangaupdates.com/series/...") at top level.
  if (allowGenericUrlKey && obj.url !== undefined && obj.url !== null) {
    const candidate = readCandidateString(obj.url, depth + 1, true);
    if (candidate) return candidate;
  }

  return null;
}

/**
 * Extracts a normalized MangaUpdates/BakaUpdates cover URL from any API/proxy shape.
 * Returns either an absolute http(s)/data/blob URL or a relative /api/* proxy URL, or null.
 */
export function extractCoverUrl(raw: unknown): string | null {
  const candidate = readCandidateString(raw, 0, false);
  if (!candidate) return null;
  return toAbsoluteMuCoverUrl(candidate);
}

/**
 * Builds fallback host variants for MangaUpdates CDN URLs (e.g. cdn <-> cdn2)
 * while keeping order deterministic and deduplicated.
 */
export function buildMangaUpdatesCoverVariants(rawUrl: string): string[] {
  const trimmed = rawUrl.trim();
  if (!trimmed) return [];
  const normalized = upgradeMuHttps(trimmed);
  const out: string[] = [];
  const pushUnique = (u: string) => {
    if (u && !out.includes(u)) out.push(u);
  };
  pushUnique(normalized);
  if (normalized !== trimmed) {
    pushUnique(trimmed);
  }
  try {
    const parsed = new URL(normalized);
    const host = parsed.hostname.toLowerCase();
    if (host === 'cdn.mangaupdates.com') {
      const alt = new URL(normalized);
      alt.hostname = 'cdn2.mangaupdates.com';
      pushUnique(alt.toString());
    } else if (host === 'cdn2.mangaupdates.com') {
      const alt = new URL(normalized);
      alt.hostname = 'cdn.mangaupdates.com';
      pushUnique(alt.toString());
    } else if (host === 'www.mangaupdates.com' && parsed.pathname.startsWith('/image/')) {
      const cdn1 = new URL(normalized);
      cdn1.hostname = 'cdn.mangaupdates.com';
      pushUnique(cdn1.toString());
      const cdn2 = new URL(normalized);
      cdn2.hostname = 'cdn2.mangaupdates.com';
      pushUnique(cdn2.toString());
    }
    if ((host === 'cdn.mangaupdates.com' || host === 'cdn2.mangaupdates.com') && parsed.pathname.startsWith('/image/')) {
      const www = new URL(normalized);
      www.hostname = 'www.mangaupdates.com';
      pushUnique(www.toString());
    }
  } catch {
    // Not a full URL
  }
  return out;
}
