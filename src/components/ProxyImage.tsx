import React, { useEffect, useMemo, useState } from 'react';
import { resolveApiUrl } from '../api';

// Hosts/sources that enforce hotlink or Referer protection and benefit from the backend proxy.
const PROXY_HOST_PATTERNS = [
  'mangadex.org',
  'uploads.mangadex.org',
  'mangadex.network',
];

const SOURCE_REFERERS: Record<string, string> = {
  mangadex: 'https://mangadex.org/',
  zonatmo: 'https://zonatmo.com/',
  lectortmo: 'https://lectortmo.com/',
};

function isAlreadyProxied(url: string): boolean {
  return (
    url.startsWith('/api/proxy/image') ||
    url.startsWith('/api/image-proxy') ||
    url.startsWith('/api/proxy/cover') ||
    url.startsWith('/api/cover') ||
    url.includes('/api/proxy/image?') ||
    url.includes('/api/image-proxy?') ||
    url.includes('/api/proxy/cover?')
  );
}

function isSafeImageSrc(url: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:image/') ||
    trimmed.startsWith('/api/')
  ) {
    return true;
  }
  try {
    const parsed = new URL(trimmed);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function getRefererForSource(
  sourceName?: string,
  baseUrl?: string,
  imageUrl?: string,
): string | undefined {
  const lowerUrl = (imageUrl || '').toLowerCase();
  const lowerName = (sourceName || '').toLowerCase();

  if (lowerUrl.includes('mangadex') || lowerName.includes('mangadex')) {
    return SOURCE_REFERERS.mangadex;
  }
  for (const [key, ref] of Object.entries(SOURCE_REFERERS)) {
    if (lowerName.includes(key)) {
      return ref;
    }
  }
  if (baseUrl) {
    try {
      const parsed = new URL(baseUrl.trim());
      if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
        return `${parsed.origin}/`;
      }
    } catch {
      // Ignore invalid baseUrl
    }
  }
  return undefined;
}

export function needsImageProxy(url: string, sourceName?: string): boolean {
  if (!url) return false;
  const trimmed = url.trim();
  if (
    trimmed.startsWith('blob:') ||
    trimmed.startsWith('data:') ||
    isAlreadyProxied(trimmed)
  ) {
    return false;
  }
  try {
    const parsed = new URL(trimmed);
    if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') {
      return false;
    }
    const host = parsed.hostname.toLowerCase();
    if (PROXY_HOST_PATTERNS.some((pattern) => host === pattern || host.endsWith(`.${pattern}`))) {
      return true;
    }
  } catch {
    return false;
  }
  return (sourceName || '').toLowerCase().includes('mangadex');
}

export function getProxyImageUrl(url: string, referer?: string): string {
  const params = new URLSearchParams({ url });
  if (referer) {
    params.set('referer', referer);
  }
  return resolveApiUrl(`/api/proxy/image?${params.toString()}`);
}

export interface ProxyImageProps {
  src: string;
  referer?: string;
  sourceName?: string;
  alt: string;
  className?: string;
  loading?: 'eager' | 'lazy';
  retryCount?: number;
  onError?: () => void;
}

export function ProxyImage({
  src,
  referer,
  sourceName,
  alt,
  className,
  loading = 'lazy',
  retryCount = 0,
  onError,
}: ProxyImageProps) {
  const shouldUseProxy = useMemo(
    () => needsImageProxy(src, sourceName),
    [src, sourceName],
  );
  const resolvedReferer = useMemo(
    () => referer || getRefererForSource(sourceName, undefined, src),
    [referer, sourceName, src],
  );
  const initialSrc = useMemo(() => {
    if (!isSafeImageSrc(src)) return '';
    if (shouldUseProxy) {
      const proxied = getProxyImageUrl(src, resolvedReferer);
      if (retryCount > 0) {
        return `${proxied}&_r=${retryCount}`;
      }
      return proxied;
    }
    if (
      retryCount > 0 &&
      !src.startsWith('blob:') &&
      !src.startsWith('data:')
    ) {
      const sep = src.includes('?') ? '&' : '?';
      return `${src}${sep}_r=${retryCount}`;
    }
    return src;
  }, [src, shouldUseProxy, resolvedReferer, retryCount]);

  const [imgSrc, setImgSrc] = useState<string>(initialSrc);
  const [triedDirectFallback, setTriedDirectFallback] = useState(false);

  useEffect(() => {
    setImgSrc(initialSrc);
    setTriedDirectFallback(false);
  }, [initialSrc]);

  if (!imgSrc) {
    return null;
  }

  return (
    <img
      src={imgSrc}
      alt={alt}
      className={className}
      loading={loading}
      referrerPolicy="no-referrer"
      onError={() => {
        if (shouldUseProxy && !triedDirectFallback && isSafeImageSrc(src)) {
          const direct =
            retryCount > 0
              ? `${src}${src.includes('?') ? '&' : '?'}_r=${retryCount}`
              : src;
          setTriedDirectFallback(true);
          setImgSrc(direct);
          return;
        }
        onError?.();
      }}
    />
  );
}
