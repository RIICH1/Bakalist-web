import React, { useEffect, useState } from 'react';
import { Check, ChevronLeft, ChevronRight, Columns2, Rows3, X } from 'lucide-react';
import { fetchReaderPages } from '../api';

export function ReaderModal({
  seriesId,
  title,
  chapter,
  onClose,
  onMarkRead,
}: {
  seriesId: number;
  title: string;
  chapter: number;
  onClose: () => void;
  onMarkRead: (seriesId: number, chapter: number) => void;
}) {
  const [pages, setPages] = useState<string[]>([]);
  const [mode, setMode] = useState<'LONG_STRIP' | 'PAGED_RTL'>('LONG_STRIP');
  const [currentPage, setCurrentPage] = useState(0);
  const [marked, setMarked] = useState(false);

  useEffect(() => {
    fetchReaderPages(seriesId, chapter).then(setPages);
  }, [seriesId, chapter]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0B0F1A]">
      <header className="flex items-center justify-between border-b border-white/[0.06] bg-[#0B0F1A] px-3 py-2.5">
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white hover:bg-[#1A2233]">
          <X className="h-5 w-5" />
        </button>
        <h2 className="truncate px-2 text-sm font-bold text-white">
          {title} - Cap {chapter}
        </h2>
        <div className="flex items-center gap-1.5">
          <button
            type="button"
            onClick={() => {
              onMarkRead(seriesId, chapter);
              setMarked(true);
            }}
            className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-xs font-semibold ${
              marked ? 'bg-[#00D68F]/20 text-[#00D68F]' : 'bg-[#2D5BFF] text-white'
            }`}
          >
            <Check className="h-3.5 w-3.5" />
            {marked ? 'Leído' : 'Marcar leído'}
          </button>
          <button
            type="button"
            onClick={() => setMode((m) => (m === 'LONG_STRIP' ? 'PAGED_RTL' : 'LONG_STRIP'))}
            aria-label="Cambiar modo"
            className="rounded-lg bg-[#1A2233] p-1.5 text-white"
          >
            {mode === 'LONG_STRIP' ? <Columns2 className="h-4 w-4" /> : <Rows3 className="h-4 w-4" />}
          </button>
        </div>
      </header>

      <div className="flex-1 overflow-y-auto">
        {pages.length === 0 ? (
          <div className="py-16 text-center text-sm text-[#8A93A6]">Cargando páginas...</div>
        ) : mode === 'LONG_STRIP' ? (
          <div className="mx-auto max-w-2xl space-y-1 py-2">
            {pages.map((src, idx) => (
              <img key={src} src={src} alt={`Página ${idx + 1}`} className="w-full rounded-sm" />
            ))}
          </div>
        ) : (
          <div className="flex h-full flex-col items-center justify-center p-4">
            <img
              src={pages[currentPage]}
              alt={`Página ${currentPage + 1}`}
              className="max-h-[78vh] w-auto rounded-lg object-contain"
            />
            <div className="mt-4 flex items-center gap-4">
              <button
                type="button"
                disabled={currentPage >= pages.length - 1}
                onClick={() => setCurrentPage((p) => Math.min(pages.length - 1, p + 1))}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-3 py-1.5 text-xs text-white disabled:opacity-40"
              >
                <ChevronLeft className="h-4 w-4" />
                Siguiente (RTL)
              </button>
              <span className="text-xs text-[#8A93A6]">
                Página {currentPage + 1} de {pages.length}
              </span>
              <button
                type="button"
                disabled={currentPage <= 0}
                onClick={() => setCurrentPage((p) => Math.max(0, p - 1))}
                className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-3 py-1.5 text-xs text-white disabled:opacity-40"
              >
                Anterior
                <ChevronRight className="h-4 w-4" />
              </button>
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
