import React from 'react';
import { BookOpen, RefreshCw, Settings } from 'lucide-react';

export function AnimeModeHeader({
  title,
  subtitle,
  onSwitchToManga,
  onOpenSettings,
  onRefresh,
  refreshing = false,
}: {
  title: string;
  subtitle: string;
  onSwitchToManga: () => void;
  onOpenSettings?: () => void;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold text-white sm:text-2xl">{title}</h1>
        <p className="truncate text-xs text-[#8A93A6]">{subtitle}</p>
      </div>
      <div className="flex shrink-0 items-center gap-1.5">
        {onRefresh && (
          <button
            type="button"
            disabled={refreshing}
            onClick={onRefresh}
            aria-label="Actualizar"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#A78BFA] transition hover:bg-[#243047] disabled:opacity-50"
          >
            <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
          </button>
        )}
        {onOpenSettings && (
          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Settings"
            className="flex h-9 w-9 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#CBD5E1] transition hover:bg-[#243047]"
          >
            <Settings className="h-4 w-4" />
          </button>
        )}
        <button
          type="button"
          onClick={onSwitchToManga}
          className="inline-flex h-9 shrink-0 items-center gap-1.5 rounded-xl border border-white/10 bg-[#1A2233] px-3 text-xs font-semibold text-[#6EA8FF] transition hover:bg-[#243047]"
        >
          <BookOpen className="h-3.5 w-3.5" />
          Manga
        </button>
      </div>
    </div>
  );
}
