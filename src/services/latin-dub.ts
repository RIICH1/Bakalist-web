import type { StreamProvider } from './tmdb-api';

const LATAM_DUB_PLATFORMS = [
  'crunchyroll',
  'netflix',
  'funimation',
  'prime video',
  'amazon prime video',
  'discovery+',
  'max',
  'hbo max',
  'disney plus',
  'disney+',
  'star+',
  'hidive',
];

export function latinDubSignal(providers: StreamProvider[]): 'likely' | 'unknown' {
  return providers.some((p) => {
    const lower = p.name.toLowerCase();
    return LATAM_DUB_PLATFORMS.some((platform) => lower.includes(platform));
  })
    ? 'likely'
    : 'unknown';
}
