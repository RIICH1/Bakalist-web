import {
  ArrowLeft,
  Check,
  Columns2,
  ExternalLink,
  HardDrive,
  Rows3,
  Settings,
} from 'lucide-react';
import { safeExternalUrl } from '../../api';

interface ReaderToolbarProps {
  visible: boolean;
  title: string;
  cleanChapter: string;
  sourceName: string;
  currentPage: number;
  totalPages: number;
  isOfflineMode: boolean;
  marked: boolean;
  isAtEnd: boolean;
  isPagedMode: boolean;
  chapterUrl?: string;
  onClose: () => void;
  onMarkRead: () => void;
  onQuickToggleMode: () => void;
  onOpenSettings: () => void;
}

export function ReaderToolbar({
  visible,
  title,
  cleanChapter,
  sourceName,
  currentPage,
  totalPages,
  isOfflineMode,
  marked,
  isAtEnd,
  isPagedMode,
  chapterUrl,
  onClose,
  onMarkRead,
  onQuickToggleMode,
  onOpenSettings,
}: ReaderToolbarProps) {
  const safeShareUrl = safeExternalUrl(chapterUrl);

  return (
    <header
      className={`fixed top-0 right-0 left-0 z-30 bg-gradient-to-b from-black/95 via-black/80 to-transparent px-3 pt-3 pb-6 transition-all duration-200 ${
        visible
          ? 'translate-y-0 opacity-100'
          : 'pointer-events-none -translate-y-full opacity-0'
      }`}
      onClick={(e) => e.stopPropagation()}
    >
      <div className="flex items-center justify-between gap-2">
        <button
          type="button"
          onClick={onClose}
          aria-label="Cerrar lector"
          className="flex h-9 w-9 shrink-0 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition hover:bg-white/15"
        >
          <ArrowLeft className="h-5 w-5" />
        </button>

        <div className="min-w-0 flex-1 text-center">
          <h2 className="truncate text-sm font-bold text-white">{title}</h2>
          <p className="truncate text-[11px] text-[#CBD5E1]/85">
            Cap. {cleanChapter}
            {totalPages > 0 ? ` · ${currentPage + 1}/${totalPages}` : ''}
            {sourceName ? ` · ${sourceName}` : ''}
            {isOfflineMode ? (
              <span className="ml-1 inline-flex items-center gap-0.5 text-[#34D399]">
                <HardDrive className="inline h-3 w-3" /> Offline
              </span>
            ) : null}
            {isAtEnd && totalPages > 0 ? (
              <span className="ml-1.5 font-semibold text-[#34D399]">✓ Final</span>
            ) : null}
          </p>
        </div>

        <div className="flex shrink-0 items-center gap-1.5">
          <button
            type="button"
            onClick={onMarkRead}
            aria-label={marked ? 'Capítulo leído' : 'Marcar como leído'}
            title={marked ? 'Capítulo leído' : 'Marcar como leído'}
            className={`flex h-9 w-9 items-center justify-center rounded-full backdrop-blur-sm transition ${
              marked
                ? 'bg-[#00D68F]/25 text-[#34D399]'
                : 'bg-black/50 text-white hover:bg-white/15'
            }`}
          >
            <Check className="h-4 w-4" />
          </button>

          <button
            type="button"
            onClick={onQuickToggleMode}
            aria-label="Cambiar modo de lectura"
            title={isPagedMode ? 'Cambiar a Tira continua' : 'Cambiar a Paginado RTL'}
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition hover:bg-white/15"
          >
            {isPagedMode ? <Rows3 className="h-4 w-4" /> : <Columns2 className="h-4 w-4" />}
          </button>

          <button
            type="button"
            onClick={onOpenSettings}
            aria-label="Configuración del lector"
            title="Configuración del lector"
            className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition hover:bg-white/15"
          >
            <Settings className="h-4 w-4" />
          </button>

          {safeShareUrl && (
            <a
              href={safeShareUrl}
              target="_blank"
              rel="noopener noreferrer"
              aria-label="Abrir capítulo en la fuente"
              title="Abrir capítulo en la fuente"
              className="flex h-9 w-9 items-center justify-center rounded-full bg-black/50 text-white backdrop-blur-sm transition hover:bg-white/15"
            >
              <ExternalLink className="h-4 w-4" />
            </a>
          )}
        </div>
      </div>
    </header>
  );
}
