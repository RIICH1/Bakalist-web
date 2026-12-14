import React, { useEffect, useState } from 'react';
import { loadExtensions, reloadExtensions, type ExtensionInfo } from '../services/bakalist-bridge';

export function ExtensionsScreen() {
  const [extensions, setExtensions] = useState<ExtensionInfo[]>([]);
  const [loading, setLoading] = useState(true);
  const [reloading, setReloading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  useEffect(() => {
    let active = true;
    loadExtensions()
      .then((result) => {
        if (!active) return;
        setExtensions(result.extensions);
        console.log(
          `[Extensions] Loaded ${result.totalExtensions} extensions with ${result.totalSources} sources`,
        );
      })
      .catch((err) => {
        if (!active) return;
        console.error('[Extensions] Failed to load:', err);
        setError(err instanceof Error ? err.message : String(err));
      })
      .finally(() => {
        if (active) setLoading(false);
      });
    return () => {
      active = false;
    };
  }, []);

  async function handleReload() {
    setReloading(true);
    setError(null);
    try {
      await reloadExtensions();
      const refreshed = await loadExtensions();
      setExtensions(refreshed.extensions);
    } catch (err) {
      setError(err instanceof Error ? err.message : String(err));
    } finally {
      setReloading(false);
    }
  }

  if (loading) {
    return (
      <div className="p-4">
        <div className="mx-auto h-6 w-6 animate-spin rounded-full border-2 border-[#2D5BFF] border-t-transparent" />
        <p className="mt-2 text-center text-xs text-[#8A93A6]">Cargando extensiones...</p>
      </div>
    );
  }

  if (error) {
    return (
      <div className="p-4">
        <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 p-4">
          <p className="text-xs text-[#FCA5A5]">Error al cargar extensiones: {error}</p>
        </div>
      </div>
    );
  }

  if (extensions.length === 0) {
    return (
      <div className="p-4">
        <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-6 text-center">
          <p className="mb-1 text-sm font-semibold text-[#C7D0E0]">No hay extensiones instaladas</p>
          <p className="text-xs text-[#8A93A6]">
            Instala APKs de extensiones Tachiyomi/Keiyoushi para usarlas aquí.
          </p>
        </div>
      </div>
    );
  }

  return (
    <div className="space-y-3 p-4">
      <div className="flex items-center justify-between gap-2">
        <h2 className="text-base font-bold text-white">
          Extensiones instaladas ({extensions.length})
        </h2>
        <button
          type="button"
          onClick={() => void handleReload()}
          disabled={reloading}
          className="rounded-lg bg-[#1A2233] px-3 py-1.5 text-xs font-semibold text-[#6EA8FF] disabled:opacity-50"
        >
          {reloading ? 'Recargando...' : 'Recargar'}
        </button>
      </div>
      {extensions.map((ext) => (
        <div
          key={ext.pkgName}
          className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-4"
        >
          <div className="mb-1.5 flex items-center justify-between gap-2">
            <h3 className="font-bold text-white">{ext.name}</h3>
            <span className="rounded bg-[#2D5BFF] px-2 py-0.5 text-[10px] font-bold uppercase text-white">
              {ext.lang}
            </span>
          </div>
          <p className="mb-1.5 text-xs text-[#8A93A6]">
            v{ext.versionName || '—'} • lib {ext.libVersion || '—'}
          </p>
          <div className="text-[11px] text-[#A3AFC4]">
            {ext.sources.length} fuente(s): {ext.sources.map((s) => s.name).join(', ')}
          </div>
        </div>
      ))}
    </div>
  );
}
