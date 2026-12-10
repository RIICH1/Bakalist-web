import React, { useMemo } from 'react';
import { Bell, CalendarDays, RefreshCw } from 'lucide-react';
import type { AccountSettings, MyListItem, ReleaseItem, UserProfile, ViewMode } from '../types';
import { getOriginFlag } from '../origin';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import { AppHeader, MangaCover, OriginFlag, ViewToggle } from './Common';

export function AgendaScreen({
  releases,
  myList,
  loading,
  settings,
  user,
  username,
  onRefresh,
  onViewModeChange,
  onOpenSeries,
}: {
  releases: ReleaseItem[];
  myList: MyListItem[];
  loading: boolean;
  settings: AccountSettings;
  user?: UserProfile | null;
  username: string;
  onRefresh: () => void;
  onViewModeChange: (m: ViewMode) => void;
  onOpenSeries: (seriesId: number) => void;
}) {
  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const myListMap = useMemo(
    () =>
      new Map(
        myList
          .filter((m) => !isSeriesBlockedByPolicy(m, sensitivePolicy))
          .map((m) => [m.seriesId, m]),
      ),
    [myList, sensitivePolicy],
  );

  const myReleases = useMemo(
    () =>
      releases.filter(
        (r) => myListMap.has(r.seriesId) && !isSeriesBlockedByPolicy(r, sensitivePolicy),
      ),
    [releases, myListMap, sensitivePolicy],
  );

  const alerts = useMemo(() => {
    const weekMs = 7 * 24 * 3600_000;
    const now = Date.now();
    return myReleases.filter((r) => {
      const entry = myListMap.get(r.seriesId);
      if (!entry || entry.statusInMyList !== 'READING') return false;
      const ch = Number.parseInt(r.chapter ?? '0', 10) || 0;
      const age = now - new Date(r.publishedAt).getTime();
      return ch > entry.readChapters && age <= weekMs;
    });
  }, [myReleases, myListMap]);

  const days = useMemo(() => {
    const map = new Map<string, ReleaseItem[]>();
    for (const r of myReleases) {
      const d = new Date(r.publishedAt);
      const formatted = d.toLocaleDateString('es-ES', { weekday: 'short', day: 'numeric', month: 'short' });
      const label = d.toDateString() === new Date().toDateString() ? `Hoy · ${formatted}` : formatted;
      const list = map.get(label) ?? [];
      list.push(r);
      map.set(label, list);
    }
    return Array.from(map.entries()).map(([label, items]) => ({ label, items }));
  }, [myReleases]);

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="Calendario y Alertas"
        subtitle="Nuevos capítulos disponibles de tus series seguidas, alertas y grupos favoritos."
        username={username}
      />

      <div className="flex items-center justify-between px-4 py-1.5">
        <ViewToggle viewMode={settings.viewMode} onChange={onViewModeChange} />
        <button
          type="button"
          onClick={onRefresh}
          className="inline-flex items-center gap-1.5 rounded-[10px] border border-white/[0.06] bg-[#1A2233] px-3 py-1.5 text-xs font-medium text-white"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      <section className="px-4 pt-3">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <Bell className="h-4 w-4 text-[#6EA8FF]" />
            <h2 className="text-sm font-bold text-white">Alertas de nuevos capítulos</h2>
          </div>
          <span className="text-xs font-semibold text-[#8A93A6]">{alerts.length}</span>
        </div>

        <div className="mt-2 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3">
          {alerts.length === 0 ? (
            <p className="text-xs text-[#8A93A6]">
              No hay capítulos nuevos pendientes en tus series activas dentro de los últimos lanzamientos.
            </p>
          ) : (
            <div className="space-y-2">
              {alerts.map((alert) => (
                <button
                  key={alert.id}
                  type="button"
                  onClick={() => onOpenSeries(alert.seriesId)}
                  className="flex w-full items-center gap-3 rounded-lg bg-[#0B0F1A] p-2 text-left transition hover:bg-[#131B2E]"
                >
                  <MangaCover url={alert.coverUrl} title={alert.seriesTitle} className="h-14 w-10" />
                  <div className="min-w-0 flex-1">
                    <div className="flex items-center gap-1.5">
                      <OriginFlag origin={getOriginFlag(alert)} series={alert} />
                      <p className="truncate text-xs font-bold text-white">{alert.seriesTitle}</p>
                    </div>
                    <p className="mt-0.5 text-[11px] font-medium text-[#6EA8FF]">
                      Cap. {alert.chapter} nuevo · {alert.groupName ?? 'Oficial'}
                    </p>
                  </div>
                </button>
              ))}
            </div>
          )}
        </div>
      </section>

      <section className="px-4 pt-4">
        <div className="flex items-center gap-2">
          <CalendarDays className="h-4 w-4 text-[#6EA8FF]" />
          <h2 className="text-sm font-bold text-white">Calendario de tus series seguidas</h2>
        </div>

        <div className="mt-2">
          {days.length === 0 ? (
            <div className="py-12 text-center text-xs text-[#8A93A6]">
              No hay lanzamientos recientes de tus series seguidas.
            </div>
          ) : settings.viewMode === 'GRID' ? (
            <div className="grid grid-cols-3 gap-2.5 sm:grid-cols-4">
              {myReleases.map((r) => (
                <button
                  key={r.id}
                  type="button"
                  onClick={() => onOpenSeries(r.seriesId)}
                  className="flex flex-col items-center text-left"
                >
                  <MangaCover url={r.coverUrl} title={r.seriesTitle} className="aspect-[3/4] w-full" />
                  <span className="mt-1 line-clamp-1 w-full text-center text-xs font-medium text-white">
                    {r.seriesTitle}
                  </span>
                </button>
              ))}
            </div>
          ) : (
            <div className="space-y-3">
              {days.map((day) => (
                <div key={day.label} className="space-y-1.5">
                  <div className="flex items-center justify-between rounded-xl bg-[#1A2233] px-3.5 py-2 text-xs">
                    <span className="font-bold text-white">{day.label}</span>
                    <span className="text-[#8A93A6]">{day.items.length} capítulos</span>
                  </div>
                  {day.items.map((r) => (
                    <div
                      key={r.id}
                      onClick={() => onOpenSeries(r.seriesId)}
                      className="flex cursor-pointer items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-2.5 transition hover:border-[#2D5BFF]/60"
                    >
                      <MangaCover url={r.coverUrl} title={r.seriesTitle} className="h-14 w-10" />
                      <div className="min-w-0 flex-1">
                        <div className="flex items-center gap-1.5">
                          <OriginFlag origin={getOriginFlag(r)} series={r} />
                          <p className="truncate text-xs font-bold text-white">{r.seriesTitle}</p>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                          Cap. {r.chapter ?? '-'}
                          {r.groupName ? ` · ${r.groupName}` : ''}
                        </p>
                      </div>
                    </div>
                  ))}
                </div>
              ))}
            </div>
          )}
        </div>
      </section>
    </div>
  );
}
