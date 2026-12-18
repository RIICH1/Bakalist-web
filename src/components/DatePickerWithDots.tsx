import { useEffect, useMemo, useState } from 'react';
import { ChevronDown, ChevronLeft, ChevronRight } from 'lucide-react';
import { getYearAnimeCounts, seasonIndexStore } from '../services/season-index';
import { YearPicker } from './YearPicker';

export const CALENDAR_MIN_YEAR = 1917;

export function getCalendarMaxYear(): number {
  return new Date().getFullYear() + 2;
}

interface DatePickerWithDotsProps {
  selectedDate: Date;
  onChange: (date: Date) => void;
  onClose: () => void;
  /** Fechas con eventos (YYYY-MM-DD) para pintar puntos indicadores */
  eventDates: Set<string>;
  /** Se llama al cambiar el mes/año visible en el selector */
  onViewMonthChange?: (year: number, monthIndex0: number) => void;
  minYear?: number;
  maxYear?: number;
}

const WEEK_DAYS = ['L', 'M', 'M', 'J', 'V', 'S', 'D'] as const;

export function DatePickerWithDots({
  selectedDate,
  onChange,
  onClose,
  eventDates,
  onViewMonthChange,
  minYear = CALENDAR_MIN_YEAR,
  maxYear = getCalendarMaxYear(),
}: DatePickerWithDotsProps) {
  const clampYear = (y: number) => Math.max(minYear, Math.min(maxYear, y));

  const [viewYear, setViewYear] = useState(() => clampYear(selectedDate.getFullYear()));
  const [viewMonth, setViewMonth] = useState(() => selectedDate.getMonth());
  const [showYearPicker, setShowYearPicker] = useState(false);
  const [yearCounts, setYearCounts] = useState<Record<number, number>>({});

  useEffect(() => {
    let cancelled = false;
    const load = () => {
      void getYearAnimeCounts().then((counts) => {
        if (!cancelled) setYearCounts(counts);
      });
    };
    load();
    const unsub = seasonIndexStore.subscribe(load);
    return () => {
      cancelled = true;
      unsub();
    };
  }, []);

  useEffect(() => {
    onViewMonthChange?.(viewYear, viewMonth);
  }, [viewYear, viewMonth, onViewMonthChange]);

  useEffect(() => {
    const onKeyDown = (e: KeyboardEvent) => {
      if (e.key === 'Escape' && !showYearPicker) onClose();
    };
    window.addEventListener('keydown', onKeyDown);
    return () => window.removeEventListener('keydown', onKeyDown);
  }, [onClose, showYearPicker]);

  const daysInMonth = new Date(viewYear, viewMonth + 1, 0).getDate();
  const firstDayOfWeek = new Date(viewYear, viewMonth, 1).getDay(); // 0=Dom
  const startOffset = (firstDayOfWeek + 6) % 7; // Lunes=0

  const cells = useMemo(() => {
    const list: Array<number | null> = [];
    for (let i = 0; i < startOffset; i++) list.push(null);
    for (let d = 1; d <= daysInMonth; d++) list.push(d);
    while (list.length < 42) list.push(null);
    return list;
  }, [startOffset, daysInMonth]);

  const monthName = new Date(viewYear, viewMonth, 1).toLocaleDateString('es-ES', {
    month: 'long',
  });

  const today = new Date();
  const todayY = today.getFullYear();
  const todayM = today.getMonth();
  const todayD = today.getDate();

  const isSelected = (day: number) =>
    viewYear === selectedDate.getFullYear() &&
    viewMonth === selectedDate.getMonth() &&
    day === selectedDate.getDate();

  const isToday = (day: number) =>
    viewYear === todayY && viewMonth === todayM && day === todayD;

  const hasEvent = (day: number) => {
    const ymd = `${viewYear}-${String(viewMonth + 1).padStart(2, '0')}-${String(day).padStart(2, '0')}`;
    return eventDates.has(ymd);
  };

  const atMin = viewYear === minYear && viewMonth === 0;
  const atMax = viewYear === maxYear && viewMonth === 11;

  const prevMonth = () => {
    if (viewMonth === 0) {
      if (viewYear > minYear) {
        setViewYear(viewYear - 1);
        setViewMonth(11);
      }
    } else {
      setViewMonth(viewMonth - 1);
    }
  };

  const nextMonth = () => {
    if (viewMonth === 11) {
      if (viewYear < maxYear) {
        setViewYear(viewYear + 1);
        setViewMonth(0);
      }
    } else {
      setViewMonth(viewMonth + 1);
    }
  };

  const handleSelect = (day: number) => {
    onChange(new Date(viewYear, viewMonth, day));
    onClose();
  };

  const handleToday = () => {
    const now = new Date();
    onChange(new Date(now.getFullYear(), now.getMonth(), now.getDate()));
    onClose();
  };

  return (
    <div
      className="fixed inset-0 z-50 flex items-center justify-center bg-black/70 p-4 backdrop-blur-sm"
      onClick={onClose}
      role="dialog"
      aria-modal="true"
      aria-label="Seleccionar fecha"
    >
      <div
        className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#121826] p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <button
            type="button"
            onClick={prevMonth}
            disabled={atMin}
            aria-label="Mes anterior"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1A2233] text-[#A78BFA] transition hover:bg-[#243047] disabled:cursor-not-allowed disabled:opacity-30"
          >
            <ChevronLeft className="h-5 w-5" />
          </button>

          <div className="min-w-0 flex-1 text-center">
            <button
              type="button"
              onClick={() => setShowYearPicker(true)}
              aria-label="Seleccionar año"
              className="mx-auto inline-flex items-center gap-1 rounded-lg px-2 py-0.5 text-xs font-bold tracking-wider text-[#A78BFA] transition hover:bg-white/5"
            >
              <span>{viewYear}</span>
              {yearCounts[viewYear] > 0 && (
                <span className="text-[10px] font-medium text-[#8A93A6]">
                  ({yearCounts[viewYear]})
                </span>
              )}
              <ChevronDown className="h-3 w-3 opacity-80" />
            </button>
            <p className="truncate text-lg font-bold capitalize text-white">{monthName}</p>
          </div>

          <button
            type="button"
            onClick={nextMonth}
            disabled={atMax}
            aria-label="Mes siguiente"
            className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl bg-[#1A2233] text-[#A78BFA] transition hover:bg-[#243047] disabled:cursor-not-allowed disabled:opacity-30"
          >
            <ChevronRight className="h-5 w-5" />
          </button>
        </div>

        <div className="mb-1.5 grid grid-cols-7 gap-1">
          {WEEK_DAYS.map((d, i) => (
            <div
              key={`${d}-${i}`}
              className="py-1 text-center text-[11px] font-bold text-[#8A93A6]"
            >
              {d}
            </div>
          ))}
        </div>

        <div className="grid grid-cols-7 gap-1">
          {cells.map((day, i) => {
            if (day === null) {
              return <div key={`empty-${i}`} className="aspect-square" />;
            }
            const selected = isSelected(day);
            const todayCell = isToday(day);
            const dotted = hasEvent(day);
            return (
              <button
                key={`day-${day}`}
                type="button"
                onClick={() => handleSelect(day)}
                className={`relative flex aspect-square items-center justify-center rounded-full text-sm font-semibold transition ${
                  selected
                    ? 'bg-[#8B5CF6] text-white'
                    : todayCell
                      ? 'border border-[#8B5CF6] bg-[#8B5CF6]/15 text-[#C4B5FD] hover:bg-[#8B5CF6]/25'
                      : 'text-[#E2E8F0] hover:bg-white/10'
                }`}
              >
                <span>{day}</span>
                {dotted && (
                  <span
                    className={`absolute bottom-1 left-1/2 h-1 w-1 -translate-x-1/2 rounded-full ${
                      selected ? 'bg-white' : 'bg-[#A78BFA]'
                    }`}
                  />
                )}
              </button>
            );
          })}
        </div>

        <div className="mt-4 flex items-center justify-between border-t border-white/[0.06] pt-3">
          <button
            type="button"
            onClick={handleToday}
            className="rounded-lg px-3 py-1.5 text-xs font-semibold text-[#A3AFC4] transition hover:bg-white/5 hover:text-white"
          >
            Hoy
          </button>
          <button
            type="button"
            onClick={onClose}
            className="rounded-lg px-3 py-1.5 text-xs font-bold text-[#A78BFA] transition hover:bg-[#8B5CF6]/15"
          >
            Cerrar
          </button>
        </div>
      </div>

      {showYearPicker && (
        <YearPicker
          selectedYear={viewYear}
          minYear={minYear}
          maxYear={maxYear}
          yearCounts={yearCounts}
          onChange={(yr) => setViewYear(clampYear(yr))}
          onClose={() => setShowYearPicker(false)}
        />
      )}
    </div>
  );
}
