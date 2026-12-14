import React from 'react';
import {
  AlertTriangle,
  Ban,
  BookOpen,
  CheckCircle2,
  FileWarning,
  Heart,
  KeyRound,
  Pin,
  RefreshCw,
  RotateCcw,
  ShieldAlert,
  WifiOff,
} from 'lucide-react';
import type { SourceReliabilityRecord } from '../services/source-reliability';
import type {
  CatalogSourceItem,
  GlobalSourceSearchGroup,
  SourceMangaResult,
} from '../types';
import { ExtensionIcon, MangaCover } from './Common';

export type SourceCardStatus = 'idle' | 'searching' | 'found' | 'not-found' | 'error';

export function SourceCard({
  source,
  status,
  group,
  submittedQuery,
  linkedMangaUrl,
  isFavorite,
  isNativeLoaded,
  reliability,
  isSolvingCf,
  cfProgress,
  canUseNativeCfSolver,
  onToggleFavorite,
  onTogglePin,
  onSelectManga,
  onRetry,
  onReactivate,
  onSolveCloudflare,
  onOpenSourcesManager,
}: {
  source: CatalogSourceItem;
  status: SourceCardStatus;
  group?: GlobalSourceSearchGroup;
  submittedQuery?: string;
  linkedMangaUrl?: string;
  isFavorite: boolean;
  isNativeLoaded?: boolean;
  reliability?: SourceReliabilityRecord;
  isSolvingCf: boolean;
  cfProgress: { elapsed: number; total: number } | null;
  canUseNativeCfSolver: boolean;
  onToggleFavorite: (sourceId: string) => void;
  onTogglePin?: (sourceId: string) => void;
  onSelectManga: (manga: SourceMangaResult) => void;
  onRetry: (source: CatalogSourceItem) => void;
  onReactivate?: (source: CatalogSourceItem) => void;
  onSolveCloudflare: (source: CatalogSourceItem) => void;
  onOpenSourcesManager?: (tab?: 'installed' | 'catalog') => void;
}) {
  const results = group?.results ?? [];
  const resultCount = results.length;
  const isAutoDisabled = Boolean(reliability?.disabled);

  function renderDiagnostic() {
    if (isAutoDisabled && status !== 'searching' && status !== 'found') {
      return (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#F97316]/35 bg-[#F97316]/10 px-3 py-2 text-[11px] text-[#FDBA74]">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <Ban className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <div className="min-w-0 flex-1">
              <p className="font-bold">Fuente desactivada (3 fallos)</p>
              {reliability?.lastError && (
                <p className="mt-0.5 truncate text-[10px] text-[#FDBA74]/80">
                  Último error: {reliability.lastError}
                </p>
              )}
            </div>
          </div>
          <button
            type="button"
            onClick={() => (onReactivate ? onReactivate(source) : onRetry(source))}
            className="inline-flex min-h-[36px] shrink-0 items-center gap-1 rounded-lg bg-[#2D5BFF] px-3 text-[11px] font-bold text-white hover:bg-[#254CE0]"
          >
            <RotateCcw className="h-3 w-3" />
            Reactivar
          </button>
        </div>
      );
    }

    if (!group) return null;

    if (group.status === 'cloudflare') {
      return (
        <div className="mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border border-[#FFB800]/25 bg-[#FFB800]/10 px-3 py-2 text-[11px] text-[#FFB800]">
          <div className="flex min-w-0 flex-1 items-start gap-2">
            <ShieldAlert className="mt-0.5 h-3.5 w-3.5 shrink-0" />
            <span className="min-w-0 flex-1">
              {group.error || 'Bloqueo Cloudflare / HTTP 403. Configura Cookie/User-Agent.'}
            </span>
          </div>
          <div className="flex shrink-0 flex-wrap items-center gap-1.5">
            {canUseNativeCfSolver && (
              <button
                type="button"
                disabled={isSolvingCf}
                onClick={() => onSolveCloudflare(source)}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#FFB800] px-2.5 text-[11px] font-bold text-[#0B0F1A] disabled:opacity-60"
              >
                <ShieldAlert className="h-3.5 w-3.5" />
                {isSolvingCf
                  ? `Cloudflare ${cfProgress?.elapsed ?? 0}s/${cfProgress?.total ?? 60}s`
                  : 'Resolver Cloudflare'}
              </button>
            )}
            {onOpenSourcesManager && (
              <button
                type="button"
                onClick={() => onOpenSourcesManager('installed')}
                className="inline-flex min-h-[36px] items-center gap-1 rounded-lg bg-[#0B0F1A] px-2.5 text-[11px] font-semibold text-white"
              >
                <KeyRound className="h-3 w-3 text-[#FFB800]" />
                Cabeceras
              </button>
            )}
            <button
              type="button"
              onClick={() => onRetry(source)}
              className="min-h-[36px] rounded-lg bg-[#2D5BFF] px-2.5 text-[11px] font-semibold text-white"
            >
              Reintentar
            </button>
          </div>
        </div>
      );
    }

    const icon =
      group.status === 'dns' ? (
        <WifiOff className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      ) : group.status === 'parse' ? (
        <FileWarning className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      ) : (
        <AlertTriangle className="mt-0.5 h-3.5 w-3.5 shrink-0" />
      );

    const toneClass =
      group.status === 'dns'
        ? 'border-[#F97316]/30 bg-[#F97316]/10 text-[#FDBA74]'
        : group.status === 'parse'
          ? 'border-[#EC4899]/30 bg-[#EC4899]/10 text-[#F9A8D4]'
          : 'border-[#EF4444]/25 bg-[#EF4444]/10 text-[#FCA5A5]';

    const fallbackMsg =
      group.status === 'dns'
        ? 'Error: host no disponible / DNS.'
        : group.status === 'parse'
          ? 'Error: no se pudo interpretar la respuesta.'
          : 'Error o tiempo agotado al consultar.';

    return (
      <div className={`mt-2 flex flex-wrap items-center justify-between gap-2 rounded-lg border px-3 py-2 text-[11px] ${toneClass}`}>
        <div className="flex min-w-0 flex-1 items-start gap-2">
          {icon}
          <span className="min-w-0 flex-1">{group.error || fallbackMsg}</span>
        </div>
        <button
          type="button"
          onClick={() => onRetry(source)}
          className="min-h-[36px] shrink-0 rounded-lg bg-[#0B0F1A] px-2.5 text-[11px] font-semibold text-white hover:bg-[#2D5BFF]"
        >
          Reintentar
        </button>
      </div>
    );
  }

  return (
    <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-3">
      <div className="flex items-center justify-between gap-2">
        <div className="flex min-w-0 flex-1 items-center gap-2.5">
          <ExtensionIcon
            iconUrl={source.iconUrl}
            name={source.name}
            sourceId={source.id}
            size="sm"
          />
          <div className="min-w-0 flex-1">
            <div className="flex flex-wrap items-center gap-x-1.5 gap-y-0.5">
              <span className="truncate text-xs font-bold text-white sm:text-sm">
                {source.name}
              </span>
              <span className="text-[11px] font-medium uppercase text-[#8A93A6]">
                · {source.lang || 'ALL'}
              </span>
              {isAutoDisabled ? (
                <span className="inline-flex items-center gap-1 rounded bg-[#F97316]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#FDBA74]">
                  Fuente desactivada (3 fallos)
                </span>
              ) : status === 'error' ? (
                <span className="inline-flex items-center rounded bg-[#EF4444]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#FCA5A5]">
                  ❌ Error{group?.durationMs ? ` · ${group.durationMs}ms` : ''}
                </span>
              ) : group?.runtime === 'native' || (!group && isNativeLoaded) ? (
                <span className="inline-flex items-center rounded bg-[#00D68F]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#34D399]">
                  ⚡ Nativo{group?.durationMs ? ` · ${group.durationMs}ms` : ''}
                </span>
              ) : (
                <span className="inline-flex items-center rounded bg-[#2D5BFF]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#6EA8FF]">
                  🌐 Web{group?.durationMs ? ` · ${group.durationMs}ms` : ''}
                </span>
              )}
              {isFavorite && (
                <span className="text-[11px] font-semibold text-[#FCA5A5]">
                  · Favorita
                </span>
              )}
              {group?.matchedQuery &&
                submittedQuery &&
                group.matchedQuery.toLowerCase() !== submittedQuery.toLowerCase() && (
                  <span className="max-w-[160px] truncate text-[11px] text-[#6EA8FF]">
                    · Vía: {group.matchedQuery}
                  </span>
                )}
            </div>
            {group?.nativeError && (
              <p className="mt-0.5 truncate text-[10px] text-[#FCA5A5]">
                Runtime nativo falló: {group.nativeError}
              </p>
            )}
          </div>
        </div>

        <div className="flex shrink-0 items-center gap-1">
          {status === 'searching' && (
            <span className="inline-flex items-center gap-1 pr-1 text-[11px] font-semibold text-[#6EA8FF]">
              <RefreshCw className="h-3 w-3 animate-spin" />
              Buscando...
            </span>
          )}

          {status === 'found' && (
            <span className="inline-flex items-center gap-1 rounded-md bg-[#00D68F]/15 px-2 py-1 text-[11px] font-bold tabular-nums text-[#34D399]">
              <CheckCircle2 className="h-3 w-3" />
              {resultCount} {resultCount === 1 ? 'resultado' : 'resultados'}
            </span>
          )}

          {status === 'not-found' && (
            <div className="flex items-center gap-1.5">
              <span className="text-[11px] tabular-nums text-[#8A93A6]">0 resultados</span>
              <button
                type="button"
                onClick={() => onRetry(source)}
                className="min-h-[36px] rounded-lg bg-[#0B0F1A] px-2 text-[11px] font-semibold text-[#B8C0D2] hover:bg-[#2D5BFF] hover:text-white"
              >
                Reintentar
              </button>
            </div>
          )}

          <button
            type="button"
            onClick={() => onToggleFavorite(source.id)}
            title={
              isFavorite
                ? 'Quitar fuente favorita de este manga'
                : 'Marcar como fuente favorita para este manga'
            }
            aria-label={
              isFavorite
                ? `Quitar ${source.name} como favorita`
                : `Marcar ${source.name} como favorita`
            }
            className={`inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg transition ${
              isFavorite
                ? 'bg-[#EF4444]/15 text-[#EF4444]'
                : 'text-[#8A93A6] hover:bg-[#0B0F1A] hover:text-[#FCA5A5]'
            }`}
          >
            <Heart className={`h-3.5 w-3.5 ${isFavorite ? 'fill-[#EF4444] text-[#EF4444]' : ''}`} />
          </button>

          {onTogglePin && (
            <button
              type="button"
              onClick={() => onTogglePin(source.id)}
              title={source.pinned ? 'Quitar de ancladas' : 'Anclar fuente'}
              aria-label={source.pinned ? `Desanclar ${source.name}` : `Anclar ${source.name}`}
              className={`inline-flex min-h-[38px] min-w-[38px] items-center justify-center rounded-lg transition ${
                source.pinned
                  ? 'bg-[#2D5BFF]/20 text-[#6EA8FF]'
                  : 'text-[#8A93A6] hover:bg-[#0B0F1A] hover:text-white'
              }`}
            >
              <Pin className={`h-3.5 w-3.5 ${source.pinned ? 'fill-[#6EA8FF]' : ''}`} />
            </button>
          )}
        </div>
      </div>

      {status === 'found' && results.length > 0 && (
        <div className="mt-3 space-y-2.5 border-t border-white/[0.06] pt-2.5">
          <div className="flex gap-3 overflow-x-auto pb-1 no-scrollbar">
            {results.map((item) => {
              const isSelected = linkedMangaUrl === item.url;
              return (
                <button
                  key={item.url}
                  type="button"
                  onClick={() => onSelectManga(item)}
                  className={`group w-20 shrink-0 text-left sm:w-24 ${
                    isSelected
                      ? 'rounded-xl ring-2 ring-[#2D5BFF] ring-offset-2 ring-offset-[#1A2233]'
                      : ''
                  }`}
                >
                  <MangaCover
                    url={item.coverUrl}
                    title={item.title}
                    className="h-28 w-20 transition group-hover:ring-2 group-hover:ring-[#2D5BFF] sm:h-32 sm:w-24"
                  />
                  <p className="mt-1 line-clamp-2 text-[11px] font-semibold leading-tight text-white group-hover:text-[#6EA8FF]">
                    {item.title}
                  </p>
                </button>
              );
            })}
          </div>

          <button
            type="button"
            onClick={() => onSelectManga(results[0])}
            className="inline-flex min-h-[44px] w-full items-center justify-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-bold text-white transition hover:bg-[#254CE0]"
          >
            <BookOpen className="h-4 w-4" />
            Ver capítulos en {source.name}
          </button>
        </div>
      )}

      {(status === 'error' || (isAutoDisabled && status === 'idle')) && renderDiagnostic()}
    </div>
  );
}
