import { useCallback, useEffect, useState } from 'react';
import {
  BookOpen,
  HardDrive,
  RefreshCw,
  Trash2,
  Wifi,
} from 'lucide-react';
import {
  chapterDownloader,
  formatBytesMb,
  type DownloadedChapterMetadata,
} from '../services/chapter-downloader';
import type { AccountSettings, ReaderOpenPayload } from '../types';

const STORAGE_LIMIT_OPTIONS: { label: string; valueMb: number }[] = [
  { label: '500 MB', valueMb: 500 },
  { label: '1 GB', valueMb: 1024 },
  { label: '2 GB', valueMb: 2048 },
  { label: 'Sin límite', valueMb: 0 },
];

export function DownloadManager({
  settings,
  onUpdateSettings,
  onOpenReader,
}: {
  settings: AccountSettings;
  onUpdateSettings: (next: AccountSettings) => void;
  onOpenReader: (payload: ReaderOpenPayload) => void;
}) {
  const [chapters, setChapters] = useState<DownloadedChapterMetadata[]>([]);
  const [totalBytes, setTotalBytes] = useState(0);
  const [loading, setLoading] = useState(true);
  const [confirmClearAll, setConfirmClearAll] = useState(false);
  const [busyKey, setBusyKey] = useState<string | null>(null);

  const loadDownloads = useCallback(async (forceRefresh = false) => {
    setLoading(true);
    try {
      const list = await chapterDownloader.listDownloadedChapters(forceRefresh);
      const total = list.reduce((sum, item) => sum + (item.sizeBytes || 0), 0);
      setChapters(list);
      setTotalBytes(total);
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    void loadDownloads(true);
    const unsubscribe = chapterDownloader.subscribe(() => {
      void loadDownloads(false);
    });
    return unsubscribe;
  }, [loadDownloads]);

  const currentMaxMb = settings.offlineMaxMb ?? 500;
  const maxBytes = currentMaxMb > 0 ? currentMaxMb * 1024 * 1024 : 0;
  const usedRatio =
    maxBytes > 0 ? Math.min(100, Math.round((totalBytes / maxBytes) * 100)) : 0;

  async function handleDeleteSingle(item: DownloadedChapterMetadata) {
    const key = `${item.mangaId}::${item.chapterId}`;
    setBusyKey(key);
    try {
      await chapterDownloader.deleteChapter(item.mangaId, item.chapterId);
      await loadDownloads(false);
    } finally {
      setBusyKey(null);
    }
  }

  async function handleClearAll() {
    setBusyKey('ALL');
    try {
      await chapterDownloader.clearAllDownloads();
      setConfirmClearAll(false);
      await loadDownloads(false);
    } finally {
      setBusyKey(null);
    }
  }

  return (
    <div className="space-y-2">
      <div className="flex items-center justify-between gap-2">
        <div>
          <h2 className="text-sm font-bold text-white">Descargas (Lectura Offline)</h2>
          <p className="text-xs text-[#8A93A6] tabular-nums">
            {chapters.length} {chapters.length === 1 ? 'capítulo guardado' : 'capítulos guardados'} ·{' '}
            {formatBytesMb(totalBytes)} usados
            {currentMaxMb > 0 ? ` de ${currentMaxMb >= 1024 ? `${currentMaxMb / 1024} GB` : `${currentMaxMb} MB`}` : ''}
          </p>
        </div>
        <button
          type="button"
          onClick={() => void loadDownloads(true)}
          disabled={loading}
          aria-label="Actualizar lista offline"
          className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl bg-[#1A2233] text-[#8A93A6] hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin' : ''}`} />
        </button>
      </div>

      <div className="space-y-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
        <div className="flex items-center justify-between gap-3">
          <div className="min-w-0">
            <p className="flex items-center gap-1.5 text-xs font-semibold text-white">
              <Wifi className="h-3.5 w-3.5 text-[#6EA8FF]" />
              Solo descargar con Wi-Fi
            </p>
            <p className="text-[11px] text-[#8A93A6]">
              Evita consumir datos móviles al descargar capítulos
            </p>
          </div>
          <button
            type="button"
            role="switch"
            aria-checked={settings.wifiOnly}
            onClick={() =>
              onUpdateSettings({
                ...settings,
                wifiOnly: !settings.wifiOnly,
              })
            }
            className={`relative inline-flex h-7 w-12 shrink-0 items-center rounded-full transition ${
              settings.wifiOnly ? 'bg-[#2D5BFF]' : 'bg-[#0B0F1A]'
            }`}
          >
            <span
              className={`inline-block h-5 w-5 transform rounded-full bg-white transition ${
                settings.wifiOnly ? 'translate-x-6' : 'translate-x-1'
              }`}
            />
          </button>
        </div>

        <div className="border-t border-white/[0.06] pt-3">
          <p className="mb-2 text-xs font-semibold text-white">Límite de espacio offline</p>
          <div className="grid grid-cols-4 gap-1.5">
            {STORAGE_LIMIT_OPTIONS.map((opt) => {
              const active = currentMaxMb === opt.valueMb;
              return (
                <button
                  key={opt.valueMb}
                  type="button"
                  onClick={() =>
                    onUpdateSettings({
                      ...settings,
                      offlineMaxMb: opt.valueMb,
                    })
                  }
                  className={`min-h-[44px] rounded-lg px-2 text-[11px] font-semibold tabular-nums transition ${
                    active
                      ? 'bg-[#2D5BFF] text-white'
                      : 'bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
                  }`}
                >
                  {opt.label}
                </button>
              );
            })}
          </div>

          {maxBytes > 0 && (
            <div className="mt-2.5">
              <div className="h-1.5 w-full overflow-hidden rounded-full bg-[#0B0F1A]">
                <div
                  className={`h-full rounded-full transition-all ${
                    usedRatio >= 90 ? 'bg-[#EF4444]' : 'bg-[#2D5BFF]'
                  }`}
                  style={{ width: `${Math.max(totalBytes > 0 ? 3 : 0, usedRatio)}%` }}
                />
              </div>
            </div>
          )}
        </div>

        <div className="border-t border-white/[0.06] pt-3">
          {loading && chapters.length === 0 ? (
            <p className="py-3 text-center text-xs text-[#8A93A6]">
              Cargando capítulos descargados...
            </p>
          ) : chapters.length === 0 ? (
            <div className="flex flex-col items-center gap-1.5 rounded-xl bg-[#0B0F1A] p-4 text-center">
              <HardDrive className="h-5 w-5 text-[#5F6B80]" />
              <p className="text-xs font-semibold text-white">Sin capítulos descargados</p>
              <p className="text-[11px] text-[#8A93A6]">
                Pulsa el icono de descarga junto a cualquier capítulo para leerlo sin conexión.
              </p>
            </div>
          ) : (
            <div className="space-y-2">
              <div className="flex items-center justify-between gap-2">
                <p className="text-xs font-semibold text-white">Descargas guardadas</p>
                {confirmClearAll ? (
                  <div className="flex items-center gap-1.5">
                    <button
                      type="button"
                      disabled={busyKey === 'ALL'}
                      onClick={() => void handleClearAll()}
                      className="min-h-[36px] rounded-lg bg-[#EF4444] px-2.5 text-[11px] font-bold text-white disabled:opacity-50"
                    >
                      Confirmar borrar todo
                    </button>
                    <button
                      type="button"
                      onClick={() => setConfirmClearAll(false)}
                      className="min-h-[36px] rounded-lg bg-[#0B0F1A] px-2.5 text-[11px] font-semibold text-[#8A93A6] hover:text-white"
                    >
                      Cancelar
                    </button>
                  </div>
                ) : (
                  <button
                    type="button"
                    onClick={() => setConfirmClearAll(true)}
                    className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#0B0F1A] px-2.5 text-[11px] font-semibold text-[#FCA5A5] hover:bg-[#EF4444]/15"
                  >
                    <Trash2 className="h-3.5 w-3.5" />
                    Borrar todo
                  </button>
                )}
              </div>

              <div className="max-h-72 space-y-1.5 overflow-y-auto pr-0.5">
                {chapters.map((item) => {
                  const key = `${item.mangaId}::${item.chapterId}`;
                  const isBusy = busyKey === key || busyKey === 'ALL';
                  return (
                    <div
                      key={key}
                      className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-[#0B0F1A] pl-3 pr-1.5 py-1.5"
                    >
                      <button
                        type="button"
                        onClick={() => {
                          const seriesChapters = chapters
                            .filter((c) => c.mangaId === item.mangaId)
                            .sort((a, b) => a.chapterNumber - b.chapterNumber)
                            .map((c) => ({
                              chapterId: c.chapterId,
                              chapter: c.chapterNumber,
                              title: c.chapterTitle,
                              sourceId: c.sourceId,
                              sourceName: c.sourceName,
                              chapterUrl: c.chapterUrl,
                              baseUrl: c.baseUrl,
                            }));
                          onOpenReader({
                            seriesId: item.seriesId,
                            mangaKey: item.mangaId,
                            chapterId: item.chapterId,
                            title: item.mangaTitle,
                            chapter: item.chapterNumber,
                            sourceId: item.sourceId,
                            sourceName: item.sourceName,
                            chapterUrl: item.chapterUrl,
                            baseUrl: item.baseUrl,
                            chapters: seriesChapters,
                          });
                        }}
                        className="flex min-h-[44px] min-w-0 flex-1 items-center justify-between gap-2 text-left"
                      >
                        <div className="min-w-0 flex-1">
                          <p className="truncate text-xs font-bold text-white">
                            {item.mangaTitle}
                          </p>
                          <p className="truncate text-[11px] text-[#8A93A6] tabular-nums">
                            {item.chapterTitle} · {item.sourceName} · {item.totalPages} págs ·{' '}
                            {formatBytesMb(item.sizeBytes)}
                          </p>
                        </div>
                        <BookOpen className="h-4 w-4 shrink-0 text-[#00D68F]" />
                      </button>

                      <button
                        type="button"
                        disabled={isBusy}
                        onClick={() => void handleDeleteSingle(item)}
                        aria-label={`Eliminar ${item.mangaTitle} ${item.chapterTitle}`}
                        title="Eliminar capítulo descargado"
                        className="inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-lg text-[#8A93A6] transition hover:bg-[#1A2233] hover:text-[#EF4444] disabled:opacity-40"
                      >
                        <Trash2 className="h-4 w-4" />
                      </button>
                    </div>
                  );
                })}
              </div>
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
