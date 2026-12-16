import React, { useEffect, useState } from 'react';
import {
  ArrowDown,
  ArrowUp,
  Check,
  ChevronDown,
  ChevronRight,
  RotateCcw,
  Star,
  Users,
  X,
} from 'lucide-react';
import type { ChapterFilterPrefs, ChapterSortBy } from '../types';

export type ChapterControlTab = 'filter' | 'sort' | 'display';

export interface ScanlatorOption {
  name: string;
  count: number;
}

interface ChapterControlSheetProps {
  open: boolean;
  prefs: ChapterFilterPrefs;
  selectedScanlator: string | null;
  scanlators: ScanlatorOption[];
  visibleCount: number;
  totalCount: number;
  onUpdatePrefs: (patch: Partial<ChapterFilterPrefs>) => void;
  onSelectScanlator: (scanlator: string | null) => void;
  onReset: () => void;
  onClose: () => void;
}

function CheckboxRow({
  label,
  hint,
  checked,
  icon,
  onToggle,
}: {
  label: string;
  hint?: string;
  checked: boolean;
  icon?: React.ReactNode;
  onToggle: () => void;
}) {
  return (
    <button
      type="button"
      role="checkbox"
      aria-checked={checked}
      onClick={onToggle}
      className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04] active:bg-white/[0.07]"
    >
      <div className="flex min-w-0 flex-1 items-center gap-3">
        <span
          aria-hidden="true"
          className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
            checked
              ? 'border-[#2D5BFF] bg-[#2D5BFF] text-white'
              : 'border-white/25 bg-[#0B0F1A] text-transparent'
          }`}
        >
          <Check className="h-3.5 w-3.5 stroke-[3]" />
        </span>
        <div className="min-w-0 flex-1">
          <div className="flex items-center gap-1.5">
            {icon}
            <span className="truncate text-sm font-medium text-white">{label}</span>
          </div>
          {hint && <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">{hint}</p>}
        </div>
      </div>
    </button>
  );
}

export function ChapterControlSheet({
  open,
  prefs,
  selectedScanlator,
  scanlators,
  visibleCount,
  totalCount,
  onUpdatePrefs,
  onSelectScanlator,
  onReset,
  onClose,
}: ChapterControlSheetProps) {
  const [activeTab, setActiveTab] = useState<ChapterControlTab>('filter');
  const [scanlatorMenuOpen, setScanlatorMenuOpen] = useState(false);

  useEffect(() => {
    if (!open) return;
    function handleKeyDown(e: KeyboardEvent) {
      if (e.key === 'Escape') {
        onClose();
      }
    }
    window.addEventListener('keydown', handleKeyDown);
    return () => window.removeEventListener('keydown', handleKeyDown);
  }, [open, onClose]);

  if (!open) return null;

  const sortOptions: Array<{
    key: ChapterSortBy;
    label: string;
    ascHint: string;
    descHint: string;
  }> = [
    {
      key: 'number',
      label: 'Por número de capítulo',
      ascHint: '1 → 59',
      descHint: '59 → 1',
    },
    {
      key: 'date',
      label: 'Por fecha de subida',
      ascHint: 'Antiguo → nuevo',
      descHint: 'Nuevo → antiguo',
    },
    {
      key: 'alpha',
      label: 'Alfabéticamente',
      ascHint: 'A → Z',
      descHint: 'Z → A',
    },
    {
      key: 'source',
      label: 'Por fuente',
      ascHint: 'Agrupado por scanlator (A → Z)',
      descHint: 'Agrupado por scanlator (Z → A)',
    },
  ];

  const hasActiveFilters =
    prefs.hideRead ||
    prefs.hideDownloaded ||
    prefs.hideReadAndDownloaded ||
    prefs.onlyBookmarked ||
    Boolean(selectedScanlator);

  return (
    <div
      className="fixed inset-0 z-[65] flex items-end justify-center bg-black/60 backdrop-blur-sm sm:items-center sm:p-4"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Opciones de capítulos"
    >
      <div
        className="w-full max-w-lg overflow-hidden rounded-t-3xl border border-white/[0.08] bg-[#1A2233] text-white shadow-2xl sm:rounded-3xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mx-auto my-2.5 h-1.5 w-10 rounded-full bg-white/20 sm:hidden" />

        <div className="flex items-center justify-between gap-3 border-b border-white/[0.06] px-4 py-3">
          <div className="min-w-0">
            <h3 className="truncate text-sm font-bold text-white">Control de capítulos</h3>
            <p className="text-[11px] tabular-nums text-[#8A93A6]">
              {visibleCount} visibles · {totalCount} totales
            </p>
          </div>
          <div className="flex shrink-0 items-center gap-1">
            {(hasActiveFilters ||
              prefs.sortBy !== 'number' ||
              prefs.sortDir !== 'desc' ||
              prefs.showChapterNumberOnly ||
              !prefs.showUploadDate ||
              !prefs.showScanlator) && (
              <button
                type="button"
                onClick={onReset}
                className="inline-flex min-h-[44px] items-center gap-1.5 rounded-xl px-2.5 text-xs font-semibold text-[#6EA8FF] hover:bg-white/[0.05]"
              >
                <RotateCcw className="h-3.5 w-3.5" />
                Restablecer
              </button>
            )}
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar menú"
              className="inline-flex min-h-[44px] min-w-[44px] items-center justify-center rounded-xl text-[#8A93A6] hover:bg-white/[0.05] hover:text-white"
            >
              <X className="h-4 w-4" />
            </button>
          </div>
        </div>

        {/* 3 Tabs: Filtrar · Ordenar · Apariencia */}
        <div className="grid grid-cols-3 border-b border-white/[0.06] bg-[#0B0F1A]/40">
          {(
            [
              ['filter', 'Filtrar'],
              ['sort', 'Ordenar'],
              ['display', 'Apariencia'],
            ] as Array<[ChapterControlTab, string]>
          ).map(([tabKey, label]) => {
            const isActive = activeTab === tabKey;
            return (
              <button
                key={tabKey}
                type="button"
                onClick={() => setActiveTab(tabKey)}
                className={`min-h-[44px] whitespace-nowrap border-b-2 px-3 text-xs font-bold transition-colors ${
                  isActive
                    ? 'border-[#2D5BFF] text-[#6EA8FF]'
                    : 'border-transparent text-[#8A93A6] hover:text-white'
                }`}
              >
                {label}
              </button>
            );
          })}
        </div>

        {/* Tab content */}
        <div className="max-h-[60vh] overflow-y-auto p-3 pb-6">
          {activeTab === 'filter' && (
            <div className="space-y-1">
              <CheckboxRow
                label="Ocultar leídos"
                hint="Si todos están leídos, la lista quedará en 0"
                checked={prefs.hideRead || prefs.hideReadAndDownloaded}
                onToggle={() => {
                  if (prefs.hideReadAndDownloaded) {
                    onUpdatePrefs({
                      hideRead: false,
                      hideDownloaded: true,
                      hideReadAndDownloaded: false,
                    });
                  } else {
                    onUpdatePrefs({ hideRead: !prefs.hideRead });
                  }
                }}
              />
              <CheckboxRow
                label="Ocultar descargados"
                hint="Esconde los capítulos guardados offline"
                checked={prefs.hideDownloaded || prefs.hideReadAndDownloaded}
                onToggle={() => {
                  if (prefs.hideReadAndDownloaded) {
                    onUpdatePrefs({
                      hideRead: true,
                      hideDownloaded: false,
                      hideReadAndDownloaded: false,
                    });
                  } else {
                    onUpdatePrefs({ hideDownloaded: !prefs.hideDownloaded });
                  }
                }}
              />
              <CheckboxRow
                label="Ocultar leídos y descargados"
                hint="Combina ambos filtros para mostrar solo pendientes online"
                checked={prefs.hideReadAndDownloaded}
                onToggle={() => {
                  const next = !prefs.hideReadAndDownloaded;
                  onUpdatePrefs({
                    hideReadAndDownloaded: next,
                    hideRead: next,
                    hideDownloaded: next,
                  });
                }}
              />
              <CheckboxRow
                label="Favoritos"
                hint="Solo capítulos marcados con estrella"
                checked={prefs.onlyBookmarked}
                icon={<Star className="h-3.5 w-3.5 shrink-0 text-[#FFB800]" />}
                onToggle={() => onUpdatePrefs({ onlyBookmarked: !prefs.onlyBookmarked })}
              />

              {/* Equipo de traducción submenu */}
              <div className="mt-1 border-t border-white/[0.06] pt-1">
                <button
                  type="button"
                  onClick={() => setScanlatorMenuOpen((v) => !v)}
                  className="flex min-h-[48px] w-full items-center justify-between gap-3 rounded-xl px-3 py-2.5 text-left transition-colors hover:bg-white/[0.04]"
                >
                  <div className="flex min-w-0 flex-1 items-center gap-3">
                    <span
                      aria-hidden="true"
                      className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border transition-colors ${
                        selectedScanlator
                          ? 'border-[#2D5BFF] bg-[#2D5BFF] text-white'
                          : 'border-white/25 bg-[#0B0F1A] text-[#8A93A6]'
                      }`}
                    >
                      {selectedScanlator ? (
                        <Check className="h-3.5 w-3.5 stroke-[3]" />
                      ) : (
                        <Users className="h-3 w-3" />
                      )}
                    </span>
                    <div className="min-w-0 flex-1">
                      <p className="truncate text-sm font-medium text-white">
                        Equipo de traducción
                      </p>
                      <p className="truncate text-[11px] text-[#8A93A6]">
                        {selectedScanlator ? selectedScanlator : 'Todos los equipos'}
                      </p>
                    </div>
                  </div>
                  {scanlatorMenuOpen ? (
                    <ChevronDown className="h-4 w-4 shrink-0 text-[#8A93A6]" />
                  ) : (
                    <ChevronRight className="h-4 w-4 shrink-0 text-[#8A93A6]" />
                  )}
                </button>

                {scanlatorMenuOpen && (
                  <div className="mt-1 ml-6 space-y-1 border-l border-white/10 pl-3">
                    <button
                      type="button"
                      onClick={() => onSelectScanlator(null)}
                      className={`flex min-h-[44px] w-full items-center justify-between rounded-xl px-3 text-left text-xs font-medium ${
                        !selectedScanlator
                          ? 'bg-[#2D5BFF]/20 text-[#6EA8FF]'
                          : 'text-[#B8C0D2] hover:bg-white/[0.04]'
                      }`}
                    >
                      <span>Todos los equipos</span>
                      <span className="tabular-nums text-[#8A93A6]">{totalCount}</span>
                    </button>
                    {scanlators.length === 0 ? (
                      <p className="px-3 py-2 text-[11px] text-[#8A93A6]">
                        Sin equipos registrados todavía.
                      </p>
                    ) : (
                      scanlators.map((sc) => {
                        const active = selectedScanlator === sc.name;
                        return (
                          <button
                            key={sc.name}
                            type="button"
                            onClick={() => onSelectScanlator(active ? null : sc.name)}
                            className={`flex min-h-[44px] w-full items-center justify-between gap-2 rounded-xl px-3 text-left text-xs font-medium ${
                              active
                                ? 'bg-[#2D5BFF]/20 text-[#6EA8FF]'
                                : 'text-[#B8C0D2] hover:bg-white/[0.04]'
                            }`}
                          >
                            <span className="truncate">{sc.name}</span>
                            <span className="shrink-0 tabular-nums text-[#8A93A6]">{sc.count}</span>
                          </button>
                        );
                      })
                    )}
                  </div>
                )}
              </div>
            </div>
          )}

          {activeTab === 'sort' && (
            <div className="space-y-1">
              {sortOptions.map((opt) => {
                const isActive = prefs.sortBy === opt.key;
                const activeHint =
                  prefs.sortDir === 'asc' ? opt.ascHint : opt.descHint;
                return (
                  <div
                    key={opt.key}
                    className={`flex min-h-[48px] items-center justify-between gap-2 rounded-xl px-2 transition-colors ${
                      isActive ? 'bg-[#2D5BFF]/15' : 'hover:bg-white/[0.04]'
                    }`}
                  >
                    <button
                      type="button"
                      onClick={() => {
                        if (isActive) {
                          onUpdatePrefs({
                            sortDir: prefs.sortDir === 'asc' ? 'desc' : 'asc',
                          });
                        } else {
                          onUpdatePrefs({ sortBy: opt.key });
                        }
                      }}
                      className="flex min-h-[48px] min-w-0 flex-1 items-center gap-3 px-1.5 text-left"
                    >
                      <span
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-full border ${
                          isActive
                            ? 'border-[#2D5BFF] bg-[#2D5BFF] text-white'
                            : 'border-white/25 bg-[#0B0F1A] text-transparent'
                        }`}
                      >
                        <Check className="h-3 w-3 stroke-[3]" />
                      </span>
                      <div className="min-w-0 flex-1">
                        <p
                          className={`truncate text-sm font-medium ${
                            isActive ? 'text-[#6EA8FF]' : 'text-white'
                          }`}
                        >
                          {opt.label}
                        </p>
                        {isActive && (
                          <p className="text-[11px] text-[#8A93A6]">{activeHint}</p>
                        )}
                      </div>
                    </button>

                    <button
                      type="button"
                      aria-label={`Invertir dirección de ${opt.label}`}
                      title={
                        prefs.sortDir === 'asc'
                          ? 'Ascendente · Toca para invertir'
                          : 'Descendente · Toca para invertir'
                      }
                      onClick={(e) => {
                        e.stopPropagation();
                        if (isActive) {
                          onUpdatePrefs({
                            sortDir: prefs.sortDir === 'asc' ? 'desc' : 'asc',
                          });
                        } else {
                          onUpdatePrefs({
                            sortBy: opt.key,
                            sortDir: prefs.sortDir === 'asc' ? 'desc' : 'asc',
                          });
                        }
                      }}
                      className={`inline-flex min-h-[44px] min-w-[44px] shrink-0 items-center justify-center rounded-xl transition-colors ${
                        isActive
                          ? 'text-[#6EA8FF] hover:bg-[#2D5BFF]/20'
                          : 'text-[#5F6B80] hover:bg-white/[0.06] hover:text-white'
                      }`}
                    >
                      {prefs.sortDir === 'asc' ? (
                        <ArrowUp className="h-4 w-4" />
                      ) : (
                        <ArrowDown className="h-4 w-4" />
                      )}
                    </button>
                  </div>
                );
              })}
            </div>
          )}

          {activeTab === 'display' && (
            <div className="space-y-1">
              <CheckboxRow
                label="Mostrar números de capítulo"
                hint='Ej. "Capítulo 59" se muestra como "59"'
                checked={prefs.showChapterNumberOnly}
                onToggle={() =>
                  onUpdatePrefs({ showChapterNumberOnly: !prefs.showChapterNumberOnly })
                }
              />
              <CheckboxRow
                label="Mostrar fecha de subida"
                hint="Muestra la fecha debajo del nombre del capítulo"
                checked={prefs.showUploadDate}
                onToggle={() =>
                  onUpdatePrefs({ showUploadDate: !prefs.showUploadDate })
                }
              />
              <CheckboxRow
                label="Mostrar scanlator"
                hint="Muestra el equipo o fuente del capítulo"
                checked={prefs.showScanlator}
                onToggle={() =>
                  onUpdatePrefs({ showScanlator: !prefs.showScanlator })
                }
              />
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
