import { useState } from 'react';
import { Download, Smartphone } from 'lucide-react';
import { usePWAInstall } from '../hooks/usePWAInstall';

export function PWAInstallButton() {
  const { isInstallable, isInstalled, isIOS, install } = usePWAInstall();
  const [showIOSGuide, setShowIOSGuide] = useState(false);

  if (isInstalled) {
    return null;
  }

  if (isInstallable) {
    return (
      <section className="rounded-2xl border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 p-4">
        <div className="mb-1.5 flex items-center gap-2">
          <Smartphone className="h-4 w-4 text-[#C4B5FD]" />
          <h2 className="text-xs font-bold uppercase tracking-wide text-[#C4B5FD]">
            Instalar aplicación
          </h2>
        </div>
        <p className="mb-3 text-xs text-[#CBD5E1]">
          Instala BakaList como app web para abrirla más rápido y conservar portadas offline.
        </p>
        <button
          type="button"
          onClick={() => void install()}
          className="inline-flex w-full items-center justify-center gap-2 rounded-xl bg-[#7C3AED] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#6D28D9]"
        >
          <Download className="h-4 w-4" />
          Instalar BakaList
        </button>
      </section>
    );
  }

  if (isIOS) {
    return (
      <>
        <section className="rounded-2xl border border-[#8B5CF6]/30 bg-[#8B5CF6]/10 p-4">
          <div className="mb-1.5 flex items-center gap-2">
            <Smartphone className="h-4 w-4 text-[#C4B5FD]" />
            <h2 className="text-xs font-bold uppercase tracking-wide text-[#C4B5FD]">
              Instalar en iOS
            </h2>
          </div>
          <p className="mb-3 text-xs text-[#CBD5E1]">
            Agrega BakaList a tu pantalla de inicio desde Safari.
          </p>
          <button
            type="button"
            onClick={() => setShowIOSGuide(true)}
            className="inline-flex w-full items-center justify-center gap-2 rounded-xl border border-[#8B5CF6]/40 bg-[#1A2233] px-4 py-2.5 text-xs font-bold text-white transition hover:bg-[#232D44]"
          >
            Ver instrucciones
          </button>
        </section>

        {showIOSGuide && (
          <div className="fixed inset-0 z-[80] flex items-center justify-center bg-black/70 p-4">
            <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1A2233] p-5 shadow-2xl">
              <h3 className="text-base font-bold text-white">Instalar en iPhone / iPad</h3>
              <p className="mt-2 text-xs leading-relaxed text-[#CBD5E1]">
                1. Tocá el botón <strong>Compartir</strong> en la barra de Safari.<br />
                2. Deslizá hacia abajo y elegí <strong>Agregar a inicio</strong>.
              </p>
              <button
                type="button"
                onClick={() => setShowIOSGuide(false)}
                className="mt-4 w-full rounded-xl bg-[#7C3AED] py-2.5 text-xs font-bold text-white transition hover:bg-[#6D28D9]"
              >
                Cerrar
              </button>
            </div>
          </div>
        )}
      </>
    );
  }

  return null;
}
