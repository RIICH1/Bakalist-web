import { useEffect, useMemo, useRef } from 'react';
import { X } from 'lucide-react';

interface YearPickerProps {
  selectedYear: number;
  minYear: number;
  maxYear: number;
  yearCounts: Record<number, number>;
  onChange: (year: number) => void;
  onClose: () => void;
}

function volumeDotClass(count: number, isSelected: boolean): string {
  if (isSelected) return 'h-2 w-2 bg-white';
  if (count >= 250) return 'h-2.5 w-2.5 bg-[#34D399]';
  if (count >= 100) return 'h-2 w-2 bg-[#A78BFA]';
  if (count >= 30) return 'h-1.5 w-1.5 bg-[#8B5CF6]/80';
  return 'h-1.5 w-1.5 bg-[#64748B]';
}

export function YearPicker({
  selectedYear,
  minYear,
  maxYear,
  yearCounts,
  onChange,
  onClose,
}: YearPickerProps) {
  const selectedRef = useRef<HTMLButtonElement | null>(null);

  const years = useMemo(() => {
    const list: number[] = [];
    for (let y = maxYear; y >= minYear; y--) list.push(y);
    return list;
  }, [minYear, maxYear]);

  const hasAnyCounts = useMemo(
    () => Object.values(yearCounts).some((n) => n > 0),
    [yearCounts],
  );

  useEffect(() => {
    selectedRef.current?.scrollIntoView({ block: 'center' });
  }, []);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape') {
        e.stopPropagation();
        onClose();
      }
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose]);

  return (
    <div
      className="fixed inset-0 z-[60] flex items-center justify-center bg-black/75 p-4 backdrop-blur-sm"
      onClick={(e) => {
        e.stopPropagation();
        onClose();
      }}
      role="dialog"
      aria-modal="true"
      aria-label="Seleccionar año"
    >
      <div
        className="flex max-h-[80vh] w-full max-w-sm flex-col rounded-2xl border border-white/10 bg-[#121826] p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-3 flex items-center justify-between">
          <div>
            <h2 className="text-base font-bold text-white">Seleccionar año</h2>
            {!hasAnyCounts && (
              <p className="text-[11px] text-[#8A93A6]">
                Descarga el índice histórico en Settings para ver contadores.
              </p>
            )}
          </div>
          <button
            type="button"
            onClick={onClose}
            aria-label="Cerrar selector de año"
            className="flex h-8 w-8 items-center justify-center rounded-lg bg-[#1A2233] text-[#A3AFC4] transition hover:text-white"
          >
            <X className="h-4 w-4" />
          </button>
        </div>

        <div className="flex-1 space-y-1.5 overflow-y-auto pr-1">
          {years.map((year) => {
            const count = yearCounts[year] || 0;
            const isSelected = year === selectedYear;
            return (
              <button
                key={year}
                ref={isSelected ? selectedRef : null}
                type="button"
                onClick={() => {
                  onChange(year);
                  onClose();
                }}
                className={`flex w-full items-center justify-between rounded-xl px-3.5 py-2.5 text-left transition ${
                  isSelected
                    ? 'bg-[#8B5CF6] text-white'
                    : 'bg-[#1A2233] text-[#E2E8F0] hover:bg-[#243047]'
                }`}
              >
                <span className="flex items-center gap-2.5">
                  <span
                    className={`inline-block shrink-0 rounded-full ${
                      count > 0 ? volumeDotClass(count, isSelected) : 'h-1.5 w-1.5 bg-transparent'
                    }`}
                  />
                  <span className="text-sm font-bold">{year}</span>
                </span>

                {count > 0 && (
                  <span
                    className={`rounded-full px-2.5 py-0.5 text-[11px] font-semibold ${
                      isSelected
                        ? 'bg-white/20 text-white'
                        : count >= 250
                          ? 'bg-[#00D68F]/15 text-[#34D399]'
                          : count >= 100
                            ? 'bg-[#8B5CF6]/20 text-[#C4B5FD]'
                            : 'bg-white/[0.06] text-[#A3AFC4]'
                    }`}
                  >
                    {count} {count === 1 ? 'anime' : 'animes'}
                  </span>
                )}
              </button>
            );
          })}
        </div>

        <button
          type="button"
          onClick={onClose}
          className="mt-3 w-full rounded-xl border border-white/[0.06] py-2 text-xs font-semibold text-[#A3AFC4] transition hover:bg-white/5 hover:text-white"
        >
          Cerrar
        </button>
      </div>
    </div>
  );
}
