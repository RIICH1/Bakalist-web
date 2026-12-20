import React, { useCallback, useEffect, useMemo, useRef, useState } from 'react';
import { resolveApiUrl } from '../api';
import { fetchNativeImageObjectUrl, isNativeRuntime } from '../nativeHttp';
import { getOriginFlag, getOriginLabel, type OriginSeriesInput } from '../origin';
import {
  buildMangaUpdatesCoverVariants,
  isMangaUpdatesCoverUrl,
  toAbsoluteMuCoverUrl,
} from '../services/bakaupdates-covers';
import { getCoverFromMangaDex } from '../services/cover-fallback';
import { getCachedMangaInfo, updateCachedMangaCover } from '../services/manga-info-cache';
import type { MangaOrigin, ViewMode } from '../types';

export function OriginFlag({
  origin,
  series,
  className = '',
}: {
  origin?: MangaOrigin;
  series?: OriginSeriesInput;
  className?: string;
}) {
  const resolved: MangaOrigin = series ? getOriginFlag(series) : origin ?? 'UNKNOWN';
  const label = getOriginLabel(resolved);

  return (
    <svg
      viewBox="0 0 24 16"
      className={`inline-block h-3.5 w-[21px] shrink-0 rounded-[2px] border border-white/15 ${className}`}
      aria-label={label}
      role="img"
    >
      <title>{label}</title>
      {resolved === 'JP' && (
        <>
          <rect width="24" height="16" fill="#FFFFFF" />
          <circle cx="12" cy="8" r="4.6" fill="#BC002D" />
        </>
      )}

      {resolved === 'KR' && (
        <>
          <rect width="24" height="16" fill="#FFFFFF" />
          <g stroke="#111827" strokeWidth="0.9" strokeLinecap="butt">
            <line x1="3.2" y1="4.4" x2="6.2" y2="2.4" />
            <line x1="3.9" y1="5.4" x2="6.9" y2="3.4" />
            <line x1="4.6" y1="6.4" x2="7.6" y2="4.4" />

            <line x1="17.8" y1="2.4" x2="20.8" y2="4.4" />
            <line x1="17.1" y1="3.4" x2="20.1" y2="5.4" />
            <line x1="16.4" y1="4.4" x2="19.4" y2="6.4" />

            <line x1="3.2" y1="11.6" x2="6.2" y2="13.6" />
            <line x1="3.9" y1="10.6" x2="6.9" y2="12.6" />
            <line x1="4.6" y1="9.6" x2="7.6" y2="11.6" />

            <line x1="17.8" y1="13.6" x2="20.8" y2="11.6" />
            <line x1="17.1" y1="12.6" x2="20.1" y2="10.6" />
            <line x1="16.4" y1="11.6" x2="19.4" y2="9.6" />
          </g>
          <g transform="rotate(-34 12 8)">
            <path d="M8,8 A4,4 0 0,1 16,8 A2,2 0 0,1 12,8 A2,2 0 0,0 8,8 Z" fill="#CD2E3A" />
            <path d="M16,8 A4,4 0 0,1 8,8 A2,2 0 0,1 12,8 A2,2 0 0,0 16,8 Z" fill="#0047A0" />
          </g>
        </>
      )}

      {resolved === 'CN' && (
        <>
          <rect width="24" height="16" fill="#DE2910" />
          <polygon points="5.2,2.2 5.9,4.2 8,4.2 6.3,5.4 6.9,7.4 5.2,6.2 3.5,7.4 4.1,5.4 2.4,4.2 4.5,4.2" fill="#FFDE00" />
          <circle cx="9.6" cy="2.5" r="0.7" fill="#FFDE00" />
          <circle cx="10.8" cy="4.2" r="0.7" fill="#FFDE00" />
          <circle cx="10.8" cy="6.4" r="0.7" fill="#FFDE00" />
          <circle cx="9.4" cy="7.9" r="0.7" fill="#FFDE00" />
        </>
      )}

      {resolved === 'TW' && (
        <>
          <rect width="24" height="16" fill="#FE0000" />
          <rect width="12" height="8.5" fill="#000095" />
          <circle cx="6" cy="4.25" r="2.1" fill="#FFFFFF" />
        </>
      )}

      {resolved === 'US' && (
        <>
          <rect width="24" height="16" fill="#FFFFFF" />
          <rect y="0" width="24" height="2.3" fill="#B22234" />
          <rect y="4.6" width="24" height="2.3" fill="#B22234" />
          <rect y="9.2" width="24" height="2.3" fill="#B22234" />
          <rect y="13.7" width="24" height="2.3" fill="#B22234" />
          <rect width="11" height="9.2" fill="#3C3B6E" />
          <circle cx="2.8" cy="2.3" r="0.7" fill="#FFFFFF" />
          <circle cx="5.5" cy="2.3" r="0.7" fill="#FFFFFF" />
          <circle cx="8.2" cy="2.3" r="0.7" fill="#FFFFFF" />
          <circle cx="4.1" cy="4.6" r="0.7" fill="#FFFFFF" />
          <circle cx="6.9" cy="4.6" r="0.7" fill="#FFFFFF" />
          <circle cx="2.8" cy="6.9" r="0.7" fill="#FFFFFF" />
          <circle cx="5.5" cy="6.9" r="0.7" fill="#FFFFFF" />
          <circle cx="8.2" cy="6.9" r="0.7" fill="#FFFFFF" />
        </>
      )}

      {resolved === 'ES' && (
        <>
          <rect width="24" height="16" fill="#AA151B" />
          <rect y="4" width="24" height="8" fill="#F1BF00" />
          <rect x="6" y="5.6" width="2.6" height="4.8" rx="0.8" fill="#AA151B" />
        </>
      )}

      {resolved === 'FR' && (
        <>
          <rect x="0" width="8" height="16" fill="#002395" />
          <rect x="8" width="8" height="16" fill="#FFFFFF" />
          <rect x="16" width="8" height="16" fill="#ED2939" />
        </>
      )}

      {resolved === 'ID' && (
        <>
          <rect width="24" height="8" fill="#CE1126" />
          <rect y="8" width="24" height="8" fill="#FFFFFF" />
        </>
      )}

      {resolved === 'TH' && (
        <>
          <rect width="24" height="16" fill="#A51931" />
          <rect y="2.7" width="24" height="10.6" fill="#F4F5F8" />
          <rect y="5.3" width="24" height="5.4" fill="#2D2A4A" />
        </>
      )}

      {resolved === 'PH' && (
        <>
          <rect width="24" height="8" fill="#0038A8" />
          <rect y="8" width="24" height="8" fill="#CE1126" />
          <polygon points="0,0 10.5,8 0,16" fill="#FFFFFF" />
          <circle cx="4" cy="8" r="1.9" fill="#FCD116" />
        </>
      )}

      {resolved === 'UNKNOWN' && (
        <>
          <rect width="24" height="16" fill="#1A2233" />
          <circle cx="12" cy="8" r="5.2" fill="none" stroke="#6EA8FF" strokeWidth="1.2" />
          <ellipse cx="12" cy="8" rx="2.5" ry="5.2" fill="none" stroke="#6EA8FF" strokeWidth="1" />
          <line x1="6.8" y1="8" x2="17.2" y2="8" stroke="#6EA8FF" strokeWidth="1" />
        </>
      )}
    </svg>
  );
}

function isMangaDexCoverUrl(url: string): boolean {
  return (
    url.includes('uploads.mangadex.org/covers/') ||
    url.includes('uploads.mangadex.org%2Fcovers%2F') ||
    url.includes('mangadex.network')
  );
}

export function buildMangaDexCoverCandidates(rawUrl: string | null): string[] {
  if (!rawUrl) return [];
  const trimmed = rawUrl.trim();
  if (!trimmed) return [];

  const mdCoverSizedPattern = /^https:\/\/uploads\.mangadex\.org\/covers\/[^/]+\/[^/]+?\.(?:256|512)\.jpg$/i;
  const mdCoverRawPattern = /^https:\/\/uploads\.mangadex\.org\/covers\/[^/]+\/[^/?#]+\.(?:jpg|jpeg|png|webp)$/i;
  const out: string[] = [];
  const pushUnique = (u: string) => {
    if (u && !out.includes(u)) out.push(u);
  };

  const buildAlts = (target: string): string[] => {
    if (mdCoverSizedPattern.test(target)) {
      const baseCover = target.replace(/\.(?:256|512)\.jpg$/i, '');
      if (target.toLowerCase().endsWith('.512.jpg')) {
        return [target, `${baseCover}.256.jpg`, baseCover];
      }
      return [target, `${baseCover}.512.jpg`, baseCover];
    }
    if (mdCoverRawPattern.test(target)) {
      return [`${target}.512.jpg`, `${target}.256.jpg`, target];
    }
    return buildMangaUpdatesCoverVariants(target);
  };

  try {
    if (
      trimmed.startsWith('/api/image-proxy') ||
      trimmed.includes('/api/image-proxy?') ||
      trimmed.startsWith('/api/proxy/cover') ||
      trimmed.includes('/api/proxy/cover?') ||
      trimmed.startsWith('/api/cover?')
    ) {
      const parsed = new URL(trimmed, 'http://localhost');
      const target = parsed.searchParams.get('url') || '';
      const resolvedTarget = toAbsoluteMuCoverUrl(target) ?? target;
      const alts = buildAlts(resolvedTarget);
      if (!isNativeRuntime()) {
        pushUnique(resolveApiUrl(trimmed));
        for (const alt of alts) {
          const nextParams = new URLSearchParams(parsed.searchParams);
          nextParams.set('url', alt);
          pushUnique(resolveApiUrl(`${parsed.pathname}?${nextParams.toString()}`));
          if (parsed.pathname !== '/api/image-proxy') {
            pushUnique(resolveApiUrl(`/api/image-proxy?url=${encodeURIComponent(alt)}`));
          }
        }
      }
      // Direct URL candidates (primary on native Android, fallback on Web)
      for (const alt of alts) {
        if (/^https?:\/\//i.test(alt)) {
          pushUnique(alt);
        }
      }
      return out;
    }

    const resolvedBase = toAbsoluteMuCoverUrl(trimmed) ?? trimmed;
    const alts = buildAlts(resolvedBase);
    for (const alt of alts) {
      pushUnique(alt);
    }

    // Level 2 proxy fallback on Web for any remote http(s) cover URL
    if (!isNativeRuntime()) {
      for (const alt of alts) {
        if (/^https?:\/\//i.test(alt)) {
          if (isMangaUpdatesCoverUrl(alt)) {
            pushUnique(
              resolveApiUrl(
                `/api/image-proxy?url=${encodeURIComponent(alt)}&referer=${encodeURIComponent('https://www.mangaupdates.com/')}`,
              ),
            );
          }
          pushUnique(resolveApiUrl(`/api/image-proxy?url=${encodeURIComponent(alt)}`));
        }
      }
    }
  } catch {
    return [trimmed];
  }

  return out.length > 0 ? out : [trimmed];
}

export function CoverPlaceholder({
  title,
  className = '',
}: {
  title: string;
  className?: string;
}) {
  return (
    <div
      className={`flex h-full w-full items-center justify-center bg-gradient-to-br from-[#1A2233] to-[#0B0F1A] p-2 text-center ${className}`}
    >
      <span className="line-clamp-3 text-[10px] font-medium leading-tight text-[#8A93A6]">
        {title || 'Sin portada'}
      </span>
    </div>
  );
}

export function MangaCover({
  url,
  title,
  seriesId,
  className = 'h-24 w-16',
}: {
  url: string | null;
  title: string;
  seriesId?: number | string;
  className?: string;
}) {
  const cachedMangaCover = useMemo(() => {
    if (url || !seriesId) return null;
    return getCachedMangaInfo(seriesId)?.coverUrl ?? null;
  }, [url, seriesId]);

  const initialUrl = url ?? cachedMangaCover;
  const [fallbackUrl, setFallbackUrl] = useState<string | null>(null);
  const [resolvingFallback, setResolvingFallback] = useState(false);
  const [candidateIdx, setCandidateIdx] = useState(0);
  const [nativeObjectUrl, setNativeObjectUrl] = useState<string | null>(null);
  const [resolvingNative, setResolvingNative] = useState(false);
  const [failed, setFailed] = useState(false);
  const [isVisible, setIsVisible] = useState(() => typeof IntersectionObserver === 'undefined');

  const containerRef = useRef<HTMLDivElement | null>(null);
  const nativeAttemptedRef = useRef(false);
  const mdLookedUpRef = useRef(false);
  const mountedRef = useRef(true);
  const activeKeyRef = useRef('');

  const effectiveUrl = fallbackUrl ?? initialUrl;
  const candidates = useMemo(() => buildMangaDexCoverCandidates(effectiveUrl), [effectiveUrl]);

  useEffect(() => {
    mountedRef.current = true;
    return () => {
      mountedRef.current = false;
    };
  }, []);

  useEffect(() => {
    if (typeof IntersectionObserver === 'undefined') {
      setIsVisible(true);
      return;
    }
    const el = containerRef.current;
    if (!el) return;
    const observer = new IntersectionObserver(
      (entries) => {
        if (entries.some((e) => e.isIntersecting)) {
          setIsVisible(true);
          observer.disconnect();
        }
      },
      { rootMargin: '250px' },
    );
    observer.observe(el);
    return () => observer.disconnect();
  }, [url]);

  // Reset cascading state whenever source `url` or `title` prop changes
  useEffect(() => {
    activeKeyRef.current = `${initialUrl ?? ''}::${title}`;
    mdLookedUpRef.current = false;
    nativeAttemptedRef.current = false;
    setFallbackUrl(null);
    setResolvingFallback(false);
    setCandidateIdx(0);
    setFailed(false);
    setResolvingNative(false);
    setNativeObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });
  }, [initialUrl, title]);

  const triggerMangaDexFallback = useCallback(() => {
    if (mdLookedUpRef.current || (initialUrl && isMangaDexCoverUrl(initialUrl))) {
      setFailed(true);
      return;
    }
    mdLookedUpRef.current = true;
    const snapshotKey = `${initialUrl ?? ''}::${title}`;
    setResolvingFallback(true);

    void getCoverFromMangaDex(title)
      .then((mdUrl) => {
        if (!mountedRef.current || activeKeyRef.current !== snapshotKey) return;
        setResolvingFallback(false);
        if (mdUrl) {
          updateCachedMangaCover(seriesId, title, mdUrl);
          nativeAttemptedRef.current = false;
          setCandidateIdx(0);
          setFailed(false);
          setFallbackUrl(mdUrl);
        } else {
          setFailed(true);
        }
      })
      .catch(() => {
        if (!mountedRef.current || activeKeyRef.current !== snapshotKey) return;
        setResolvingFallback(false);
        setFailed(true);
      });
  }, [initialUrl, seriesId, title]);

  // Level 3 automatic trigger when MangaUpdates returned null cover
  useEffect(() => {
    if (effectiveUrl) return;
    if (!isVisible) return;
    if (mdLookedUpRef.current) return;
    triggerMangaDexFallback();
  }, [effectiveUrl, isVisible, triggerMangaDexFallback]);

  // Native HTTP image loader (Android Capacitor) + automatic MangaDex fallback
  useEffect(() => {
    const snapshotKey = `${initialUrl ?? ''}::${title}`;
    nativeAttemptedRef.current = false;
    setCandidateIdx(0);
    setNativeObjectUrl((prev) => {
      if (prev) URL.revokeObjectURL(prev);
      return null;
    });

    if (!effectiveUrl) {
      setResolvingNative(false);
      return;
    }

    const shouldResolveNative =
      isNativeRuntime() &&
      (isMangaDexCoverUrl(effectiveUrl) || isMangaUpdatesCoverUrl(effectiveUrl));

    if (!shouldResolveNative) {
      setResolvingNative(false);
      return;
    }

    if (!isVisible) {
      setResolvingNative(true);
      return;
    }

    nativeAttemptedRef.current = true;
    setResolvingNative(true);

    void (async () => {
      for (const cand of candidates) {
        if (!mountedRef.current || activeKeyRef.current !== snapshotKey) return;
        if (!cand.startsWith('http://') && !cand.startsWith('https://')) continue;
        const nativeHdrs: Record<string, string> = isMangaUpdatesCoverUrl(cand)
          ? { Referer: 'https://www.mangaupdates.com/' }
          : {};
        const objUrl = await fetchNativeImageObjectUrl(cand, nativeHdrs);
        if (!mountedRef.current || activeKeyRef.current !== snapshotKey) {
          if (objUrl) URL.revokeObjectURL(objUrl);
          return;
        }
        if (objUrl) {
          updateCachedMangaCover(seriesId, title, cand);
          setNativeObjectUrl(objUrl);
          setResolvingNative(false);
          return;
        }
      }
      if (mountedRef.current && activeKeyRef.current === snapshotKey) {
        setResolvingNative(false);
        triggerMangaDexFallback();
      }
    })();
  }, [effectiveUrl, candidates, isVisible, initialUrl, seriesId, title, triggerMangaDexFallback]);

  useEffect(() => {
    return () => {
      if (nativeObjectUrl) {
        URL.revokeObjectURL(nativeObjectUrl);
      }
    };
  }, [nativeObjectUrl]);

  const activeSrc = nativeObjectUrl || (resolvingNative ? null : candidates[candidateIdx] || null);

  const handleImgError = () => {
    if (nativeObjectUrl) {
      setNativeObjectUrl((prev) => {
        if (prev) URL.revokeObjectURL(prev);
        return null;
      });
      triggerMangaDexFallback();
      return;
    }
    if (candidateIdx + 1 < candidates.length) {
      setCandidateIdx((idx) => idx + 1);
      return;
    }
    if (isNativeRuntime() && !nativeAttemptedRef.current && candidates.length > 0) {
      nativeAttemptedRef.current = true;
      setResolvingNative(true);
      const snapshotKey = `${initialUrl ?? ''}::${title}`;
      void (async () => {
        for (const cand of candidates) {
          if (!mountedRef.current || activeKeyRef.current !== snapshotKey) return;
          if (!cand.startsWith('http://') && !cand.startsWith('https://')) continue;
          const nativeHdrs: Record<string, string> = isMangaUpdatesCoverUrl(cand)
            ? { Referer: 'https://www.mangaupdates.com/' }
            : {};
          const objUrl = await fetchNativeImageObjectUrl(cand, nativeHdrs);
          if (!mountedRef.current || activeKeyRef.current !== snapshotKey) {
            if (objUrl) URL.revokeObjectURL(objUrl);
            return;
          }
          if (objUrl) {
            updateCachedMangaCover(seriesId, title, cand);
            setNativeObjectUrl(objUrl);
            setResolvingNative(false);
            return;
          }
        }
        if (mountedRef.current && activeKeyRef.current === snapshotKey) {
          setResolvingNative(false);
          triggerMangaDexFallback();
        }
      })();
      return;
    }
    triggerMangaDexFallback();
  };

  return (
    <div
      ref={containerRef}
      className={`relative shrink-0 overflow-hidden rounded-[10px] border border-white/[0.06] bg-[#1A2233] ${className}`}
    >
      {(resolvingNative && !nativeObjectUrl) || resolvingFallback ? (
        <div className="h-full w-full animate-pulse bg-[#1A2233]" />
      ) : activeSrc && !failed ? (
        <img
          src={activeSrc}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={handleImgError}
          className="h-full w-full object-cover"
        />
      ) : (
        <CoverPlaceholder title={title} />
      )}
    </div>
  );
}

export const ReleaseCover = MangaCover;
export const SeriesCover = MangaCover;

export function ExtensionIcon({
  iconUrl,
  name,
  sourceId,
  size = 'md',
}: {
  iconUrl?: string | null;
  name: string;
  sourceId?: string;
  size?: 'sm' | 'md';
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [iconUrl, sourceId]);

  const initials = name
    .trim()
    .split(/\s+/)
    .slice(0, 2)
    .map((w) => w[0]?.toUpperCase() ?? '')
    .join('') || 'EX';

  const dim = size === 'sm' ? 'h-7 w-7 rounded-lg text-[10px]' : 'h-10 w-10 rounded-xl text-xs';

  return (
    <div
      className={`relative flex shrink-0 items-center justify-center overflow-hidden border border-white/10 bg-[#1A2233] font-bold text-[#6EA8FF] ${dim}`}
    >
      {iconUrl && !failed ? (
        <img
          src={iconUrl}
          alt={name}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <span>{initials}</span>
      )}
    </div>
  );
}

export function AppHeader({
  title,
  subtitle,
  username = '',
  icon,
}: {
  title: string;
  subtitle: string;
  username?: string;
  icon?: React.ReactNode;
}) {
  return (
    <header className="px-4 pt-4 pb-2">
      <div className="flex items-center justify-between">
        <span className="text-xl font-bold tracking-tight text-[#2D5BFF]">BakaList</span>
        {username && (
          <span className="rounded-lg border border-white/[0.06] bg-[#1A2233] px-2.5 py-1 text-xs font-medium text-white">
            @{username}
          </span>
        )}
      </div>
      <div className="mt-2 flex items-center gap-2">
        {icon}
        <h1 className="text-2xl font-bold tracking-tight text-white">{title}</h1>
      </div>
      <p className="mt-0.5 text-xs text-[#8A93A6]">{subtitle}</p>
    </header>
  );
}

export function ViewToggle({
  viewMode,
  onChange,
}: {
  viewMode: ViewMode;
  onChange: (mode: ViewMode) => void;
}) {
  return (
    <div className="inline-flex rounded-[10px] border border-white/[0.06] bg-[#1A2233] p-0.5">
      <button
        type="button"
        onClick={() => onChange('LIST')}
        className={`rounded-[8px] px-3.5 py-1.5 text-xs font-medium transition ${
          viewMode === 'LIST' ? 'bg-[#2D5BFF] text-white' : 'text-[#8A93A6] hover:text-white'
        }`}
      >
        Lista
      </button>
      <button
        type="button"
        onClick={() => onChange('GRID')}
        className={`rounded-[8px] px-3.5 py-1.5 text-xs font-medium transition ${
          viewMode === 'GRID' ? 'bg-[#2D5BFF] text-white' : 'text-[#8A93A6] hover:text-white'
        }`}
      >
        Portadas
      </button>
    </div>
  );
}

export function FilterChip({
  label,
  selected,
  excluded = false,
  onClick,
}: {
  label: string;
  selected: boolean;
  excluded?: boolean;
  onClick: () => void;
}) {
  const classes =
    excluded && selected
      ? 'border-[#7F1D1D] bg-[#7F1D1D] text-white'
      : selected
        ? 'border-[#2D5BFF] bg-[#2D5BFF] text-white'
        : 'border-white/[0.06] bg-[#1A2233] text-[#8A93A6] hover:text-white';

  return (
    <button
      type="button"
      onClick={onClick}
      className={`shrink-0 rounded-full border px-3.5 py-1.5 text-xs font-medium transition ${classes}`}
    >
      {label}
    </button>
  );
}
