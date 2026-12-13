export interface UnregisteredReleaseCandidate {
  seriesId?: number | string | null;
  title?: string | null;
  seriesTitle?: string | null;
  seriesName?: string | null;
  seriesUrl?: string | null;
  hasSeriesPage?: boolean;
  isRegistered?: boolean;
}

const ADD_TAG_RE = /\[add\]/i;
const TRAILING_ADD_TAG_RE = /\s*\[add\]\s*$/i;

export function hasAddTag(raw?: string | null): boolean {
  if (!raw || typeof raw !== 'string') return false;
  return ADD_TAG_RE.test(raw);
}

export function stripAddTag(raw?: string | null): string {
  if (!raw || typeof raw !== 'string') return '';
  return raw.replace(TRAILING_ADD_TAG_RE, '').replace(/\s*\[add\]\s*/gi, ' ').trim();
}

export function isSeriesUnregistered(release: UnregisteredReleaseCandidate | null | undefined): boolean {
  if (!release) return true;

  if (release.hasSeriesPage === false) return true;
  if (release.isRegistered === false) return true;

  if (
    hasAddTag(release.seriesTitle) ||
    hasAddTag(release.title) ||
    hasAddTag(release.seriesName)
  ) {
    return true;
  }

  if (release.seriesUrl !== undefined) {
    if (!release.seriesUrl || !String(release.seriesUrl).trim()) {
      return true;
    }
  }

  const sid = typeof release.seriesId === 'number'
    ? release.seriesId
    : typeof release.seriesId === 'string'
      ? Number(release.seriesId)
      : 0;
  if (!Number.isFinite(sid) || sid <= 0) {
    return true;
  }

  return false;
}
