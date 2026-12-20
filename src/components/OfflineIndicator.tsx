import { useEffect, useState } from 'react';
import { RefreshCw, WifiOff } from 'lucide-react';

export function OfflineIndicator() {
  const [isOnline, setIsOnline] = useState(
    typeof navigator !== 'undefined' ? navigator.onLine : true,
  );
  const [updateReady, setUpdateReady] = useState(false);

  useEffect(() => {
    const handleOnline = () => setIsOnline(true);
    const handleOffline = () => setIsOnline(false);
    const handleSwUpdate = () => setUpdateReady(true);

    window.addEventListener('online', handleOnline);
    window.addEventListener('offline', handleOffline);
    window.addEventListener('bakalist-sw-update', handleSwUpdate);

    return () => {
      window.removeEventListener('online', handleOnline);
      window.removeEventListener('offline', handleOffline);
      window.removeEventListener('bakalist-sw-update', handleSwUpdate);
    };
  }, []);

  if (updateReady) {
    return (
      <div className="fixed bottom-20 left-4 z-[75] flex items-center gap-2 rounded-xl border border-[#8B5CF6]/50 bg-[#1A2233] px-3 py-2 text-xs font-medium text-white shadow-xl">
        <span>Nueva versión disponible</span>
        <button
          type="button"
          onClick={() => window.dispatchEvent(new CustomEvent('bakalist-sw-apply'))}
          className="inline-flex items-center gap-1 rounded-lg bg-[#7C3AED] px-2.5 py-1 text-[11px] font-bold text-white transition hover:bg-[#6D28D9]"
        >
          <RefreshCw className="h-3 w-3" />
          Recargar
        </button>
      </div>
    );
  }

  if (isOnline) return null;

  return (
    <div className="fixed bottom-20 left-4 z-[75] flex items-center gap-2 rounded-xl border border-amber-400/40 bg-amber-500/95 px-3 py-1.5 text-xs font-semibold text-[#0B0F1A] shadow-lg">
      <WifiOff className="h-3.5 w-3.5 shrink-0" />
      <span>Sin conexión — usando datos en caché</span>
    </div>
  );
}
