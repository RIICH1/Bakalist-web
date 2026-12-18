import React from 'react';
import { Globe } from 'lucide-react';
import { latinDubSignal } from '../services/latin-dub';
import { getCountryFlag, getRegionLabel } from '../services/provider-logos';
import type { StreamProvider } from '../services/tmdb-api';

export function AnimeStreams({
  providers,
  region = 'AR',
  hasTmdbKey = true,
}: {
  providers: StreamProvider[];
  region?: string;
  hasTmdbKey?: boolean;
}) {
  if (!hasTmdbKey) return null;

  const upperRegion = (region || 'AR').toUpperCase();
  if (providers.length === 0) {
    return (
      <div className="mt-2.5 rounded-xl border border-white/[0.05] bg-[#0B0F1A]/80 px-3 py-2 text-[11px] text-[#8A93A6]">
        No disponible en {getRegionLabel(upperRegion)}
      </div>
    );
  }

  const dub = latinDubSignal(providers);

  return (
    <div className="mt-2.5 rounded-xl border border-white/[0.06] bg-[#0B0F1A]/90 p-2.5">
      <div className="mb-2 flex items-center justify-between gap-2">
        <span className="text-[11px] font-medium text-[#8A93A6]">
          STREAMS · {getCountryFlag(upperRegion)} {upperRegion} · {providers.length}{' '}
          {providers.length === 1 ? 'proveedor' : 'proveedores'}
        </span>
        {dub === 'likely' && (
          <span className="inline-flex items-center gap-1 text-[10px] font-medium text-[#6EA8FF]">
            <Globe className="h-3 w-3" />
            Doblaje latino probable
          </span>
        )}
      </div>

      <div className="flex flex-wrap gap-1.5">
        {providers.map((p) => (
          <div
            key={p.providerId}
            className="flex items-center gap-1.5 rounded-lg bg-[#1A2233] px-2 py-1"
          >
            {p.logoUrl && (
              <img
                src={p.logoUrl}
                alt={p.name}
                className="h-4.5 w-4.5 rounded object-cover"
              />
            )}
            <span className="text-[11px] font-medium text-[#E2E8F0]">{p.name}</span>
          </div>
        ))}
      </div>
    </div>
  );
}
