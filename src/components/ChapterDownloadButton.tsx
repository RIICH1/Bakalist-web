import React, { useState } from 'react';
import {
  AlertTriangle,
  CheckCircle2,
  Download,
  RefreshCw,
  Trash2,
  X,
} from 'lucide-react';
import { useChapterDownload } from '../hooks/useChapterDownload';
import type { SourceCustomHeaders } from '../types';

export function ChapterDownloadButton({
  mangaId,
  seriesId,
  mangaTitle,
  chapterId,
  chapterTitle,
  chapterNumber,
  sourceId,
  sourceName,
  chapterUrl,
  baseUrl,
  customHeaders,
  imageUrls,
}: {
  mangaId?: string;
  seriesId?: number;
  mangaTitle: string;
  chapterId?: string;
  chapterTitle: string;
  chapterNumber: number;
  sourceId: string;
  sourceName?: string;
  chapterUrl?: string;
  baseUrl?: string;
  customHeaders?: SourceCustomHeaders;
  imageUrls?: string[];
}) {
  const {
    downloaded,
    metadata,
    progress,
    isDownloading,
    download,
    cancel,
    deleteDownload,
  } = useChapterDownload({
    mangaId,
    seriesId,
    mangaTitle,
    chapterId,
    chapterTitle,
    chapterNumber,
    sourceId,
    sourceName,
    chapterUrl,
    baseUrl,
    customHeaders,
  });

  const [confirmDelete, setConfirmDelete] = useState(false);
  const [localError, setLocalError] = useState<string | null>(null);

  async function handleStartDownload(e: React.MouseEvent) {
    e.stopPropagation();
    setLocalError(null);
    try {
      await download(imageUrls);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Error al descargar.';
      if (!msg.toLowerCase().includes('cancelad')) {
        setLocalError(msg);
      }
    }
  }

  if (isDownloading) {
    const total = progress?.total ?? 0;
    const done = progress?.downloaded ?? 0;
    const pct = total > 0 ? Math.round((done / total) * 100) : 0;

    return (
      <div
        className="flex shrink-0 items-center gap-1.5"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="flex min-w-[76px] flex-col items-end">
          <div className="flex items-center gap-1 text-[10px] font-bold tabular-nums text-[#6EA8FF]">
            <RefreshCw className="h-3 w-3 animate-spin" />
            <span>
              {progress?.status === 'resolving'
                ? 'Prep.'
                : `${done}/${total} · ${pct}%`}
            </span>
          </div>
          {total > 0 && (
            <div className="mt-1 h-1.5 w-20 overflow-hidden rounded-full bg-[#1A2233]">
              <div
                className="h-full rounded-full bg-[#2D5BFF] transition-all"
                style={{ width: `${Math.max(6, pct)}%` }}
              />
            </div>
          )}
        </div>
        <button
          type="button"
          onClick={(e) => {
            e.stopPropagation();
            cancel();
          }}
          aria-label="Cancelar descarga"
          title="Cancelar descarga"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#8A93A6] transition hover:bg-[#1A2233] hover:text-[#EF4444]"
        >
          <X className="h-4 w-4" />
        </button>
      </div>
    );
  }

  if (downloaded) {
    if (confirmDelete) {
      return (
        <div
          className="flex shrink-0 items-center gap-1"
          onClick={(e) => e.stopPropagation()}
        >
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setConfirmDelete(false);
              void deleteDownload();
            }}
            aria-label="Confirmar eliminar descarga"
            className="inline-flex min-h-[44px] items-center gap-1 rounded-lg bg-[#EF4444]/15 px-2.5 text-[11px] font-bold text-[#FCA5A5] transition hover:bg-[#EF4444]/25"
          >
            <Trash2 className="h-3.5 w-3.5" />
            Borrar
          </button>
          <button
            type="button"
            onClick={(e) => {
              e.stopPropagation();
              setConfirmDelete(false);
            }}
            aria-label="Cancelar borrado"
            className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-lg text-[#8A93A6] hover:bg-[#1A2233] hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      );
    }

    const skippedNote =
      metadata?.failedPages && metadata.failedPages > 0
        ? ` (${metadata.failedPages} págs omitidas)`
        : '';

    return (
      <button
        type="button"
        onClick={(e) => {
          e.stopPropagation();
          setConfirmDelete(true);
        }}
        aria-label="Capítulo guardado offline (toca para eliminar)"
        title={`Guardado offline${skippedNote} · Toca para eliminar`}
        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[#00D68F] transition hover:bg-[#1A2233]"
      >
        <CheckCircle2 className="h-4 w-4" />
      </button>
    );
  }

  const errorMessage = localError || (progress?.status === 'error' ? progress.error : null);

  return (
    <div
      className="flex shrink-0 items-center gap-1"
      onClick={(e) => e.stopPropagation()}
    >
      {errorMessage && (
        <span
          title={errorMessage}
          className="hidden max-w-[120px] truncate text-[10px] font-medium text-[#FFB800] sm:inline"
        >
          {errorMessage}
        </span>
      )}
      <button
        type="button"
        onClick={handleStartDownload}
        aria-label={errorMessage ? `Reintentar descarga: ${errorMessage}` : 'Descargar capítulo'}
        title={errorMessage ? `${errorMessage} · Toca para reintentar` : 'Descargar para leer offline'}
        className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg transition hover:bg-[#1A2233] ${
          errorMessage ? 'text-[#FFB800]' : 'text-[#8A93A6] hover:text-[#6EA8FF]'
        }`}
      >
        {errorMessage ? <AlertTriangle className="h-4 w-4" /> : <Download className="h-4 w-4" />}
      </button>
    </div>
  );
}
