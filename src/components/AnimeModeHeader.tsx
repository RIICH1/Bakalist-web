import React from 'react';
import { RefreshCw } from 'lucide-react';

export function AnimeModeHeader({
  title,
  subtitle,
  onRefresh,
  refreshing = false,
}: {
  title: string;
  subtitle: string;
  onRefresh?: () => void;
  refreshing?: boolean;
}) {
  return (
    <div className="mb-4 flex items-center justify-between gap-3">
      <div className="min-w-0">
        <h1 className="text-xl font-bold text-white sm:text-2xl">{title}</h1>
        <p className="truncate text-xs text-[#8A93A6]">{subtitle}</p>
      </div>
      {onRefresh && (
        <button
          type="button"
          disabled={refreshing}
          onClick={onRefresh}
          aria-label="Actualizar"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl border border-white/10 bg-[#1A2233] text-[#A78BFA] transition hover:bg-[#243047] disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${refreshing ? 'animate-spin' : ''}`} />
        </button>
      )}
    </div>
  );
}

