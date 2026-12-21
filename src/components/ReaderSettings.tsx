import { useState } from 'react';
import { RotateCcw, X } from 'lucide-react';
import {
  DEFAULT_READER_SETTINGS,
  type ReaderInvertTouchZones,
  type ReaderMode,
  type ReaderRotation,
  type ReaderSettings as ReaderSettingsData,
  type ReaderTouchZones,
} from '../services/reader-settings';

const READING_MODE_OPTIONS: Array<{ value: ReaderMode; label: string }> = [
  { value: 'original', label: 'Auto (según país)' },
  { value: 'ltr', label: 'Izquierda a derecha' },
  { value: 'rtl', label: 'Derecha a izquierda' },
  { value: 'vertical', label: 'Vertical paginado' },
  { value: 'webtoon', label: 'Tira continua' },
  { value: 'webtoon-divided', label: 'Tira discontinua' },
];

const ROTATION_OPTIONS: Array<{ value: ReaderRotation; label: string }> = [
  { value: 'original', label: 'Original' },
  { value: 'free', label: 'Cualquier dirección' },
  { value: 'portrait', label: 'En vertical' },
  { value: 'landscape', label: 'En horizontal' },
  { value: 'lockedPortrait', label: 'Forzar vertical' },
  { value: 'lockedLandscape', label: 'Forzar horizontal' },
  { value: 'reversePortrait', label: 'Vertical al revés' },
];

const TOUCH_ZONE_OPTIONS: Array<{ value: ReaderTouchZones; label: string }> = [
  { value: 'original', label: 'Original' },
  { value: 'l-shape', label: 'Forma de L' },
  { value: 'kindle', label: 'Estilo Kindle' },
  { value: 'edge', label: 'Borde' },
  { value: 'rightLeft', label: 'Derecha e izq.' },
  { value: 'disabled', label: 'Desactivado' },
];

const INVERT_OPTIONS: Array<{ value: ReaderInvertTouchZones; label: string }> = [
  { value: 'none', label: 'No invertir' },
  { value: 'horizontal', label: 'Horizontal' },
  { value: 'vertical', label: 'Vertical' },
  { value: 'both', label: 'Ambos' },
];

const TOGGLE_OPTIONS: Array<{
  key:
    | 'cropBorders'
    | 'splitWidePages'
    | 'rotateWidePages'
    | 'doubleTapToZoom'
    | 'disableZoom'
    | 'autoAdvance';
  label: string;
}> = [
  { key: 'cropBorders', label: 'Recortar bordes' },
  { key: 'splitWidePages', label: 'Partir en dos las páginas anchas' },
  { key: 'rotateWidePages', label: 'Girar páginas anchas para adaptarlas' },
  { key: 'doubleTapToZoom', label: 'Ampliar tocando dos veces la pantalla' },
  { key: 'disableZoom', label: 'Desactivar zoom' },
  { key: 'autoAdvance', label: 'Avanzar automáticamente al siguiente capítulo' },
];

export function ReaderSettings({
  settings,
  onSave,
  onClose,
}: {
  settings: ReaderSettingsData;
  onSave: (next: ReaderSettingsData) => void;
  onClose: () => void;
}) {
  const [local, setLocal] = useState<ReaderSettingsData>(settings);

  const update = <K extends keyof ReaderSettingsData>(key: K, value: ReaderSettingsData[K]) => {
    setLocal((prev) => ({ ...prev, [key]: value }));
  };

  return (
    <div
      className="fixed inset-0 z-[70] flex items-end justify-center bg-black/75"
      onClick={onClose}
    >
      <div
        className="max-h-[82vh] w-full max-w-xl overflow-y-auto rounded-t-2xl border-t border-white/10 bg-[#111827] p-4 shadow-2xl"
        onClick={(e) => e.stopPropagation()}
      >
        <div className="mb-4 flex items-center justify-between gap-2">
          <h2 className="text-base font-bold text-white">Configuración del lector</h2>
          <div className="flex items-center gap-1.5">
            <button
              type="button"
              onClick={() => setLocal({ ...DEFAULT_READER_SETTINGS })}
              className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-2.5 py-1.5 text-[11px] font-semibold text-[#A3AFC4] transition hover:text-white"
            >
              <RotateCcw className="h-3.5 w-3.5" />
              Restaurar
            </button>
            <button
              type="button"
              onClick={onClose}
              aria-label="Cerrar configuración"
              className="rounded-lg p-1.5 text-[#8A93A6] transition hover:bg-[#1A2233] hover:text-white"
            >
              <X className="h-5 w-5" />
            </button>
          </div>
        </div>

        <section className="mb-5">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
            Modo de lectura
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {READING_MODE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => update('readingMode', opt.value)}
                className={`rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                  local.readingMode === opt.value
                    ? 'bg-[#2D5BFF] text-white'
                    : 'bg-[#1A2233] text-[#CBD5E1] hover:bg-[#232D42]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
            Tipo de rotación
          </h3>
          <div className="grid grid-cols-2 gap-2">
            {ROTATION_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => update('rotation', opt.value)}
                className={`rounded-xl px-3 py-2 text-left text-xs font-medium transition ${
                  local.rotation === opt.value
                    ? 'bg-[#2D5BFF] text-white'
                    : 'bg-[#1A2233] text-[#CBD5E1] hover:bg-[#232D42]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
            Zonas de toque
          </h3>
          <div className="grid grid-cols-3 gap-2">
            {TOUCH_ZONE_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => update('touchZones', opt.value)}
                className={`rounded-xl px-2.5 py-2 text-center text-xs font-medium transition ${
                  local.touchZones === opt.value
                    ? 'bg-[#2D5BFF] text-white'
                    : 'bg-[#1A2233] text-[#CBD5E1] hover:bg-[#232D42]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section className="mb-5">
          <h3 className="mb-2 text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
            Invertir zonas de toque
          </h3>
          <div className="grid grid-cols-4 gap-2">
            {INVERT_OPTIONS.map((opt) => (
              <button
                key={opt.value}
                type="button"
                onClick={() => update('invertTouchZones', opt.value)}
                className={`rounded-xl px-2 py-2 text-center text-[11px] font-medium transition ${
                  local.invertTouchZones === opt.value
                    ? 'bg-[#2D5BFF] text-white'
                    : 'bg-[#1A2233] text-[#CBD5E1] hover:bg-[#232D42]'
                }`}
              >
                {opt.label}
              </button>
            ))}
          </div>
        </section>

        <section className="mb-5">
          <div className="mb-2 flex items-center justify-between">
            <h3 className="text-xs font-bold uppercase tracking-wide text-[#6EA8FF]">
              Espaciado lateral
            </h3>
            <span className="text-xs font-semibold text-[#A3AFC4]">{local.sidePadding}%</span>
          </div>
          <input
            type="range"
            min={0}
            max={100}
            value={local.sidePadding}
            onChange={(e) => update('sidePadding', Number(e.target.value))}
            className="w-full accent-[#2D5BFF]"
          />
        </section>

        <section className="mb-5 space-y-2.5">
          {TOGGLE_OPTIONS.map((opt) => (
            <label
              key={opt.key}
              className="flex cursor-pointer items-center gap-3 rounded-xl bg-[#1A2233]/70 px-3 py-2.5"
            >
              <input
                type="checkbox"
                checked={local[opt.key]}
                onChange={(e) => update(opt.key, e.target.checked)}
                className="h-4.5 w-4.5 accent-[#2D5BFF]"
              />
              <span className="text-xs font-medium text-[#E2E8F0]">{opt.label}</span>
            </label>
          ))}
        </section>

        <div className="flex gap-2.5 pt-1">
          <button
            type="button"
            onClick={() => onSave(local)}
            className="flex-1 rounded-xl bg-[#2D5BFF] py-2.5 text-xs font-bold text-white transition hover:bg-[#254CE0]"
          >
            Guardar
          </button>
          <button
            type="button"
            onClick={onClose}
            className="flex-1 rounded-xl bg-[#1A2233] py-2.5 text-xs font-bold text-[#CBD5E1] transition hover:bg-[#232D42]"
          >
            Cancelar
          </button>
        </div>
      </div>
    </div>
  );
}
