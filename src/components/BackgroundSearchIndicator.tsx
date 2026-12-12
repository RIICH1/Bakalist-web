import React from 'react';
import { Loader2, Search, X } from 'lucide-react';
import { useActiveBackgroundSearches } from '../hooks/useBackgroundSearch';
import type { SearchJob } from '../services/background-search';

export function BackgroundSearchIndicator({
  onOpenJob,
  hasToastAbove = false,
}: {
  onOpenJob: (job: SearchJob) => void;
  hasToastAbove?: boolean;
}) {
  const { activeJobs, cancelJob } = useActiveBackgroundSearches();

  if (activeJobs.length === 0) return null;

  const primary = activeJobs[0];
  const extraCount = activeJobs.length - 1;
  const pct =
    primary.progress.total > 0
      ? Math.min(100, Math.round((primary.progress.completed / primary.progress.total) * 100))
      : 0;

  return (
    <div
      className={`fixed right-3 left-3 z-45 mx-auto max-w-md transition-all ${
        hasToastAbove ? 'bottom-[136px]' : 'bottom-[80px]'
      }`}
    >
      <div className="rounded-xl border border-white/10 bg-[#1A2233]/95 p-3 shadow-2xl backdrop-blur-md">
        <div className="flex items-center gap-2.5">
          <button
            type="button"
            onClick={() => onOpenJob(primary)}
            className="flex min-w-0 flex-1 items-center gap-2.5 text-left"
          >
            <div className="flex h-9 w-9 shrink-0 items-center justify-center rounded-lg bg-[#2D5BFF]/20 text-[#6EA8FF]">
              {primary.resolvingAlts ? (
                <Search className="h-4 w-4" />
              ) : (
                <Loader2 className="h-4 w-4 animate-spin" />
              )}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex items-center justify-between gap-2">
                <p className="truncate text-xs font-bold text-white">
                  {primary.mangaTitle}
                  {extraCount > 0 ? ` (+${extraCount})` : ''}
                </p>
                <span className="shrink-0 text-[11px] font-semibold tabular-nums text-[#6EA8FF]">
                  {primary.progress.completed}/{primary.progress.total}
                </span>
              </div>
              <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                {primary.resolvingAlts
                  ? 'Buscando títulos alternativos...'
                  : primary.progress.currentSource
                    ? `Consultando ${primary.progress.currentSource} · ${primary.totalResults} resultados`
                    : `${primary.totalResults} resultados encontrados`}
              </p>
            </div>
          </button>

          <button
            type="button"
            onClick={() => cancelJob(primary.id)}
            aria-label={`Cancelar búsqueda de ${primary.mangaTitle}`}
            className="inline-flex min-h-[38px] shrink-0 items-center gap-1 whitespace-nowrap rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[11px] font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/20"
          >
            <X className="h-3.5 w-3.5" />
            Cancelar
          </button>
        </div>

        <div className="mt-2 h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F1A]">
          <div
            className="h-full rounded-full bg-[#2D5BFF] transition-all duration-300"
            style={{ width: `${Math.max(6, pct)}%` }}
          />
        </div>
      </div>
    </div>
  );
}
