import React, { useEffect, useState } from 'react';
import type { MangaOrigin, ViewMode } from '../types';

export function OriginFlag({ origin, className = '' }: { origin: MangaOrigin; className?: string }) {
  const titleMap: Record<MangaOrigin, string> = {
    JP: 'Japón (Manga)',
    KR: 'Corea del Sur (Manhwa)',
    CN: 'China (Manhua)',
    UNKNOWN: 'Origen desconocido',
  };
  return (
    <svg
      viewBox="0 0 20 14"
      className={`inline-block h-3.5 w-5 shrink-0 rounded-[2px] border border-white/10 ${className}`}
      aria-label={titleMap[origin]}
      role="img"
    >
      {origin === 'JP' && (
        <>
          <rect width="20" height="14" fill="#FFFFFF" />
          <circle cx="10" cy="7" r="4" fill="#BC002D" />
        </>
      )}
      {origin === 'KR' && (
        <>
          <rect width="20" height="14" fill="#FFFFFF" />
          <circle cx="8.2" cy="7" r="3.4" fill="#CD2E3A" />
          <circle cx="11.8" cy="7" r="3.4" fill="#0047A0" />
        </>
      )}
      {origin === 'CN' && (
        <>
          <rect width="20" height="14" fill="#DE2910" />
          <circle cx="5" cy="4.5" r="1.8" fill="#FFDE00" />
        </>
      )}
      {origin === 'UNKNOWN' && <rect width="20" height="14" fill="#5F6B80" />}
    </svg>
  );
}

export function MangaCover({
  url,
  title,
  className = 'h-24 w-16',
}: {
  url: string | null;
  title: string;
  className?: string;
}) {
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    setFailed(false);
  }, [url]);

  return (
    <div
      className={`relative shrink-0 overflow-hidden rounded-[10px] border border-white/[0.06] bg-[#1A2233] ${className}`}
    >
      {url && !failed ? (
        <img
          src={url}
          alt={title}
          loading="lazy"
          referrerPolicy="no-referrer"
          onError={() => setFailed(true)}
          className="h-full w-full object-cover"
        />
      ) : (
        <div className="flex h-full w-full flex-col items-center justify-center bg-gradient-to-br from-[#1A2233] to-[#0B0F1A] p-1.5 text-center">
          <span className="text-[10px] font-bold text-[#6EA8FF]">BL</span>
          <span className="mt-0.5 line-clamp-2 text-[9px] text-[#8A93A6]">{title}</span>
        </div>
      )}
    </div>
  );
}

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
