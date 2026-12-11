import React from 'react';
import { ArrowRight, Download, Loader2 } from 'lucide-react';
import type { ExtensionUpdate } from '../types';
import { ExtensionIcon } from './Common';

export function ExtensionUpdateCard({
  update,
  updating = false,
  disabled = false,
  onUpdate,
}: {
  update: ExtensionUpdate;
  updating?: boolean;
  disabled?: boolean;
  onUpdate: (update: ExtensionUpdate) => void;
}) {
  return (
    <div className="flex items-center gap-3 rounded-xl border border-[#2D5BFF]/30 bg-[#0B0F1A] p-3">
      <ExtensionIcon
        iconUrl={update.iconUrl}
        name={update.sourceName}
        sourceId={update.packageName}
        size="md"
      />
      <div className="min-w-0 flex-1">
        <p className="truncate text-xs font-bold text-white sm:text-sm">{update.sourceName}</p>
        <p className="mt-0.5 flex flex-wrap items-center gap-1 text-[11px] tabular-nums text-[#8A93A6]">
          <span className="uppercase">{update.lang}</span>
          <span>·</span>
          <span>v{update.installedVersion}</span>
          <ArrowRight className="h-3 w-3 shrink-0 text-[#6EA8FF]" />
          <span className="font-semibold text-[#6EA8FF]">v{update.latestVersion}</span>
        </p>
      </div>
      <button
        type="button"
        disabled={disabled || updating}
        onClick={() => onUpdate(update)}
        className="inline-flex min-h-[44px] shrink-0 items-center justify-center gap-1.5 whitespace-nowrap rounded-xl bg-[#2D5BFF] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#1E46D9] disabled:opacity-50"
      >
        {updating ? (
          <>
            <Loader2 className="h-3.5 w-3.5 animate-spin" />
            Actualizando...
          </>
        ) : (
          <>
            <Download className="h-3.5 w-3.5" />
            Actualizar
          </>
        )}
      </button>
    </div>
  );
}
