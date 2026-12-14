const PLACEHOLDER_PATTERNS = [
  '/api/demo-cover/',
  'no-image',
  'no_image',
  'noimage',
  'placeholder',
];

function isPlaceholderUrl(url: string): boolean {
  const lower = url.toLowerCase();
  return PLACEHOLDER_PATTERNS.some((p) => lower.includes(p));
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
  if (!trimmed || isPlaceholderUrl(trimmed)) return null;

  if (trimmed.startsWith('data:') || trimmed.startsWith('blob:')) {
    return trimmed;
  }

  if (trimmed.startsWith('/api/')) {
    return trimmed;
  }

  if (trimmed.startsWith('//')) {
    return `https:${trimmed}`;
  }

  if (/^https?:\/\//i.test(trimmed)) {
    return upgradeMuHttps(trimmed);
  }

  if (trimmed.startsWith('/image/') || trimmed.startsWith('image/')) {
    return `https://cdn.mangaupdates.com${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  }

  if (trimmed.startsWith('/img/') || trimmed.startsWith('img/')) {
    return `https://cdn.mangaupdates.com${trimmed.startsWith('/') ? '' : '/'}${trimmed}`;
  }

  return null;
}

function readCandidateString(val: unknown, depth = 0): string | null {
  if (!val || depth > 3) return null;
  if (typeof val === 'string') {
    const trimmed = val.trim();
    if (!trimmed || isPlaceholderUrl(trimmed)) return null;
    if (
      /^https?:\/\//i.test(trimmed) ||
      trimmed.startsWith('//') ||
      trimmed.startsWith('/image/') ||
      trimmed.startsWith('image/') ||
      trimmed.startsWith('/img/') ||
      trimmed.startsWith('img/') ||
      trimmed.startsWith('/api/') ||
      trimmed.startsWith('data:') ||
      trimmed.startsWith('blob:')
    ) {
      return trimmed;
    }
    return null;
  }

  if (typeof val !== 'object') return null;
  const obj = val as Record<string, unknown>;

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
    const candidate = readCandidateString(obj[key], depth + 1);
    if (candidate) return candidate;
  }

  const nestedKeys = ['url', 'image', 'cover', 'series_image', 'thumbnail'];
  for (const key of nestedKeys) {
    if (obj[key] !== undefined && obj[key] !== null) {
      const candidate = readCandidateString(obj[key], depth + 1);
      if (candidate) return candidate;
    }
  }

  return null;
}

/**
 * Extracts a normalized MangaUpdates/BakaUpdates cover URL from any API/proxy shape.
 * Returns either an absolute http(s)/data/blob URL or a relative /api/* proxy URL, or null.
 */
export function extractCoverUrl(raw: unknown): string | null {
  const candidate = readCandidateString(raw, 0);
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
