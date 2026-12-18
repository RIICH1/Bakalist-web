import React, { useEffect, useState } from 'react';
import { Film, History, RotateCcw } from 'lucide-react';
import { animeStore, type WatchedEpisodeEntry } from '../services/anime-store';
import { AnimeModeHeader } from './AnimeModeHeader';

export function AnimeHistory({
  onSwitchToManga,
  onOpenSettings,
}: {
  onSwitchToManga: () => void;
  onOpenSettings?: () => void;
}) {
  const [history, setHistory] = useState<WatchedEpisodeEntry[]>(() =>
    animeStore.getAllHistory(),
  );

  useEffect(() => {
    return animeStore.subscribe(() => {
      setHistory(animeStore.getAllHistory());
    });
  }, []);

  return (
    <div className="mx-auto max-w-4xl px-4 pt-4 pb-24">
      <AnimeModeHeader
        title="History"
        subtitle={`${history.length} ${history.length === 1 ? 'episodio visto' : 'episodios vistos'}`}
        onSwitchToManga={onSwitchToManga}
        onOpenSettings={onOpenSettings}
      />

      {history.length === 0 ? (
        <div className="rounded-2xl border border-dashed border-white/10 bg-[#1A2233]/60 px-4 py-12 text-center">
          <History className="mx-auto mb-2.5 h-8 w-8 text-[#8B5CF6]/70" />
          <p className="text-sm font-semibold text-white">Sin historial todavía</p>
          <p className="mt-1 text-xs text-[#8A93A6]">
            Marca episodios como vistos en Added para registrarlos aquí.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {history.map((entry) => (
            <div
              key={`${entry.animeId}-${entry.epKey}`}
              className="flex items-center gap-3 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3"
            >
              {entry.posterUrl ? (
                <img
                  src={entry.posterUrl}
                  alt={entry.animeTitle}
                  referrerPolicy="no-referrer"
                  className="h-16 w-11 shrink-0 rounded-lg bg-[#0B0F1A] object-cover"
                />
              ) : (
                <div className="flex h-16 w-11 shrink-0 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#8B5CF6]">
                  <Film className="h-4 w-4 opacity-70" />
                </div>
              )}

              <div className="min-w-0 flex-1">
                <h3 className="truncate text-sm font-bold text-white">{entry.animeTitle}</h3>
                <p className="truncate text-xs text-[#A78BFA]">{entry.epLabel}</p>
                <p className="mt-0.5 text-[11px] text-[#8A93A6]">
                  {new Date(entry.watchedAt).toLocaleString('es-ES', {
                    day: 'numeric',
                    month: 'short',
                    hour: '2-digit',
                    minute: '2-digit',
                  })}
                </p>
              </div>

              <button
                type="button"
                onClick={() => animeStore.toggleWatched(entry.animeId, entry.epKey, entry.epLabel)}
                aria-label="Desmarcar como visto"
                className="flex h-9 w-9 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#8A93A6] hover:text-white"
              >
                <RotateCcw className="h-4 w-4" />
              </button>
            </div>
          ))}
        </div>
      )}
    </div>
  );
}
