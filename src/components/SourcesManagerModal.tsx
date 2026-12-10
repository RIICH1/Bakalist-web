import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Download,
  Globe,
  KeyRound,
  Pin,
  Puzzle,
  RefreshCw,
  Search,
  Star,
  Trash2,
  X,
} from 'lucide-react';
import { fetchSourcesCatalog } from '../api';
import { normalizeKeiyoushiRepoUrl } from '../keiyoushiClient';
import type { AccountSettings, CatalogSourceItem, SourceCustomHeaders } from '../types';
import { ExtensionIcon } from './Common';

export function SourcesManagerModal({
  installedSources,
  settings,
  initialTab = 'installed',
  onClose,
  onInstall,
  onUninstall,
  onTogglePin,
  onUpdateInstalled,
  onUpdateSettings,
  onOpenGlobalSearch,
}: {
  installedSources: CatalogSourceItem[];
  settings: AccountSettings;
  initialTab?: 'installed' | 'catalog';
  onClose: () => void;
  onInstall: (src: CatalogSourceItem) => void;
  onUninstall: (sourceId: string) => void;
  onTogglePin?: (sourceId: string) => void;
  onUpdateInstalled: (items: CatalogSourceItem[]) => void;
  onUpdateSettings: (next: AccountSettings) => void;
  onOpenGlobalSearch?: () => void;
}) {
  const [activeTab, setActiveTab] = useState<'installed' | 'catalog'>(initialTab);
  const [catalog, setCatalog] = useState<CatalogSourceItem[]>([]);
  const [catalogTotal, setCatalogTotal] = useState(0);
  const [catalogWarning, setCatalogWarning] = useState<string | undefined>(undefined);
  const [catalogLoading, setCatalogLoading] = useState(false);
  const [catalogFilter, setCatalogFilter] = useState('');
  const [contentFilter, setContentFilter] = useState<'ALL' | 'SFW' | 'DIRECT'>('ALL');
  const [repoUrlDraft, setRepoUrlDraft] = useState(settings.keiyoushiRepoUrl);
  const [showRepoSettings, setShowRepoSettings] = useState(false);

  const [editingHeadersFor, setEditingHeadersFor] = useState<string | null>(null);
  const [headerDraft, setHeaderDraft] = useState<SourceCustomHeaders>({});

  useEffect(() => {
    setActiveTab(initialTab);
  }, [initialTab]);

  useEffect(() => {
    setRepoUrlDraft(settings.keiyoushiRepoUrl);
  }, [settings.keiyoushiRepoUrl]);

  const installedIds = useMemo(() => new Set(installedSources.map((s) => s.id)), [installedSources]);

  const loadCatalog = useCallback(
    async (refresh = false, repoUrlOverride?: string) => {
      setCatalogLoading(true);
      try {
        const res = await fetchSourcesCatalog({
          repoUrl: repoUrlOverride ?? settings.keiyoushiRepoUrl,
          lang: settings.extensionLang,
          query: catalogFilter,
          refresh,
          enabled: settings.keiyoushiRepoEnabled,
        });
        setCatalog(res.items);
        setCatalogTotal(res.total);
        setCatalogWarning(res.warning);

        if (res.items.length > 0 && installedSources.length > 0) {
          const byId = new Map(res.items.map((item) => [item.id, item]));
          let changed = false;
          const synced = installedSources.map((inst) => {
            const latest = byId.get(inst.id);
            if (!latest) return inst;
            const nextIcon =
              inst.iconUrl && inst.iconUrl.startsWith('data:')
                ? inst.iconUrl
                : latest.iconUrl || inst.iconUrl;
            const nextVersion = latest.version || inst.version;
            const nextNsfw = latest.nsfw || inst.nsfw;
            const nextOrigin = latest.repoOrigin || inst.repoOrigin;
            if (
              nextIcon !== inst.iconUrl ||
              nextVersion !== inst.version ||
              nextNsfw !== inst.nsfw ||
              nextOrigin !== inst.repoOrigin ||
              latest.baseUrl !== inst.baseUrl
            ) {
              changed = true;
              return {
                ...inst,
                name: latest.name,
                pkg: latest.pkg,
                lang: latest.lang,
                baseUrl: latest.baseUrl,
                iconUrl: nextIcon,
                version: nextVersion,
                nsfw: nextNsfw,
                repoOrigin: nextOrigin,
                adapterSupported: latest.adapterSupported,
                adapterKind: latest.adapterKind,
                note: latest.note,
              };
            }
            return inst;
          });
          if (changed) {
            onUpdateInstalled(synced);
          }
        }
      } finally {
        setCatalogLoading(false);
      }
    },
    [
      settings.keiyoushiRepoUrl,
      settings.extensionLang,
      settings.keiyoushiRepoEnabled,
      catalogFilter,
      installedSources,
      onUpdateInstalled,
    ],
  );

  useEffect(() => {
    if (activeTab === 'catalog' || settings.autoUpdateExtensions) {
      loadCatalog(false);
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeTab, settings.extensionLang, settings.keiyoushiRepoUrl, settings.keiyoushiRepoEnabled, catalogFilter]);

  function openHeaderEditor(sourceId: string) {
    if (editingHeadersFor === sourceId) {
      setEditingHeadersFor(null);
      return;
    }
    setHeaderDraft(settings.sourceHeaders?.[sourceId] ?? {});
    setEditingHeadersFor(sourceId);
  }

  function saveSourceHeaders(sourceId: string) {
    const nextMap = { ...(settings.sourceHeaders ?? {}) };
    if (!headerDraft.referer?.trim() && !headerDraft.userAgent?.trim() && !headerDraft.cookie?.trim()) {
      delete nextMap[sourceId];
    } else {
      nextMap[sourceId] = {
        referer: headerDraft.referer?.trim() || undefined,
        userAgent: headerDraft.userAgent?.trim() || undefined,
        cookie: headerDraft.cookie?.trim() || undefined,
      };
    }
    onUpdateSettings({ ...settings, sourceHeaders: nextMap });
    setEditingHeadersFor(null);
  }

  const filteredCatalog = useMemo(() => {
    const q = catalogFilter.trim().toLowerCase();
    return catalog.filter((src) => {
      if (contentFilter === 'SFW' && src.nsfw === '18+') return false;
      if (contentFilter === 'DIRECT' && src.adapterKind !== 'dedicated') return false;
      if (q) {
        return (
          src.name.toLowerCase().includes(q) ||
          src.baseUrl.toLowerCase().includes(q) ||
          src.pkg.toLowerCase().includes(q) ||
          (src.version || '').toLowerCase().includes(q)
        );
      }
      return true;
    });
  }, [catalog, contentFilter, catalogFilter]);

  function renderNsfwBadge(nsfw?: CatalogSourceItem['nsfw']) {
    if (nsfw === '18+') {
      return (
        <span className="rounded bg-[#EF4444]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#F87171]">
          18+
        </span>
      );
    }
    if (nsfw === 'MIXED') {
      return (
        <span className="rounded bg-[#FFB800]/15 px-1.5 py-0.5 text-[10px] font-bold text-[#FFB800]">
          Mixed
        </span>
      );
    }
    return null;
  }

  return (
    <div className="fixed inset-0 z-[60] flex items-end justify-center bg-black/75 sm:items-center sm:p-4">
      <div className="flex max-h-[92vh] w-full max-w-2xl flex-col rounded-t-2xl border border-white/10 bg-[#1A2233] sm:rounded-2xl">
        <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
          <div className="flex items-center gap-2.5">
            <div className="flex h-9 w-9 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#6EA8FF]">
              <Puzzle className="h-4 w-4" />
            </div>
            <div>
              <h3 className="text-base font-bold text-white">Extensiones y Fuentes (Mihon)</h3>
              <p className="text-[11px] text-[#8A93A6]">
                {installedSources.length} instaladas en caché · {catalogTotal || '—'} en catálogo Keiyoushi
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-[#8A93A6] hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className="grid grid-cols-2 border-b border-white/[0.06] bg-[#0B0F1A]/60">
          <button
            type="button"
            onClick={() => setActiveTab('installed')}
            className={`py-2.5 text-xs font-bold transition ${
              activeTab === 'installed' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6] hover:text-white'
            }`}
          >
            Instaladas ({installedSources.length})
          </button>
          <button
            type="button"
            onClick={() => setActiveTab('catalog')}
            className={`py-2.5 text-xs font-bold transition ${
              activeTab === 'catalog' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6] hover:text-white'
            }`}
          >
            Catálogo Keiyoushi ({catalogTotal})
          </button>
        </div>

        {activeTab === 'installed' ? (
          <div className="flex-1 space-y-2.5 overflow-y-auto p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#0B0F1A] px-3 py-2 text-[11px] text-[#8A93A6]">
              <span>Solo las extensiones instaladas aquí se usan para buscar y leer capítulos.</span>
              <div className="flex shrink-0 items-center gap-1.5">
                {onOpenGlobalSearch && installedSources.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenGlobalSearch();
                    }}
                    className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-2.5 py-1 font-semibold text-[#6EA8FF] hover:text-white"
                  >
                    <Globe className="h-3 w-3" />
                    Buscar en Fuentes
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('catalog')}
                  className="rounded-lg bg-[#2D5BFF] px-2.5 py-1 font-semibold text-white"
                >
                  + Añadir
                </button>
              </div>
            </div>

            {installedSources.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#0B0F1A]/70 px-6 py-12 text-center">
                <Puzzle className="h-10 w-10 text-[#6EA8FF]/70" />
                <p className="mt-3 text-sm font-bold text-white">No tienes extensiones instaladas</p>
                <p className="mt-1 max-w-sm text-xs text-[#8A93A6]">
                  Explora el catálogo de Keiyoushi e instala solo las fuentes que quieras usar (por ejemplo EternalMangas, AnzManga, MangaPill o WeebCentral).
                </p>
                <button
                  type="button"
                  onClick={() => setActiveTab('catalog')}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-bold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  Explorar Catálogo Keiyoushi
                </button>
              </div>
            ) : (
              installedSources.map((src) => {
                const isDefault = settings.preferredSourceId === src.id;
                const hasCustomHeaders = Boolean(
                  settings.sourceHeaders?.[src.id]?.referer ||
                    settings.sourceHeaders?.[src.id]?.userAgent ||
                    settings.sourceHeaders?.[src.id]?.cookie,
                );
                return (
                  <div key={src.id} className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-3">
                    <div className="flex items-center gap-3">
                      <ExtensionIcon iconUrl={src.iconUrl} name={src.name} sourceId={src.id} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-white">{src.name}</span>
                          <span className="rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#6EA8FF]">
                            {src.lang}
                          </span>
                          {src.version && (
                            <span className="rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] text-[#B8C0D2]">
                              v{src.version}
                            </span>
                          )}
                          {renderNsfwBadge(src.nsfw)}
                          {src.adapterKind === 'dedicated' && (
                            <span className="rounded bg-[#00D68F]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#00D68F]">
                              Adaptador directo
                            </span>
                          )}
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                          {src.repoOrigin || 'Keiyoushi'} · {src.baseUrl}
                        </p>
                      </div>
                      <div className="flex shrink-0 items-center gap-1.5">
                        {onTogglePin && (
                          <button
                            type="button"
                            onClick={() => onTogglePin(src.id)}
                            title={src.pinned ? 'Quitar de ancladas' : 'Anclar fuente'}
                            className={`rounded-lg p-1.5 ${
                              src.pinned
                                ? 'bg-[#2D5BFF]/20 text-[#6EA8FF]'
                                : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
                            }`}
                          >
                            <Pin className={`h-3.5 w-3.5 ${src.pinned ? 'fill-[#6EA8FF]' : ''}`} />
                          </button>
                        )}
                        <button
                          type="button"
                          onClick={() => openHeaderEditor(src.id)}
                          title="Cabeceras HTTP opcionales (Referer / Cookie)"
                          className={`rounded-lg p-1.5 ${
                            hasCustomHeaders ? 'bg-[#FFB800]/20 text-[#FFB800]' : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
                          }`}
                        >
                          <KeyRound className="h-3.5 w-3.5" />
                        </button>
                        <button
                          type="button"
                          onClick={() => onUpdateSettings({ ...settings, preferredSourceId: src.id })}
                          title="Marcar como fuente principal"
                          className={`inline-flex items-center gap-1 rounded-lg px-2.5 py-1.5 text-[11px] font-semibold ${
                            isDefault
                              ? 'bg-[#2D5BFF] text-white'
                              : 'bg-[#1A2233] text-[#8A93A6] hover:text-white'
                          }`}
                        >
                          <Star className={`h-3 w-3 ${isDefault ? 'fill-white' : ''}`} />
                          {isDefault ? 'Principal' : 'Usar'}
                        </button>
                        <button
                          type="button"
                          onClick={() => onUninstall(src.id)}
                          title="Desinstalar extensión"
                          className="rounded-lg bg-[#1A2233] p-1.5 text-[#F87171] hover:bg-[#EF4444]/20"
                        >
                          <Trash2 className="h-3.5 w-3.5" />
                        </button>
                      </div>
                    </div>

                    {editingHeadersFor === src.id && (
                      <div className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2.5">
                        <p className="text-[10px] text-[#FFB800]">
                          Guardado solo en este navegador (localStorage), nunca en el código.
                        </p>
                        <input
                          type="text"
                          value={headerDraft.referer ?? ''}
                          onChange={(e) => setHeaderDraft({ ...headerDraft, referer: e.target.value })}
                          placeholder={`Referer (por defecto ${src.baseUrl}/)`}
                          className="w-full rounded-lg border border-white/10 bg-[#1A2233] px-2.5 py-1.5 text-[11px] text-white"
                        />
                        <input
                          type="text"
                          value={headerDraft.userAgent ?? ''}
                          onChange={(e) => setHeaderDraft({ ...headerDraft, userAgent: e.target.value })}
                          placeholder="User-Agent personalizado (opcional)"
                          className="w-full rounded-lg border border-white/10 bg-[#1A2233] px-2.5 py-1.5 text-[11px] text-white"
                        />
                        <input
                          type="password"
                          value={headerDraft.cookie ?? ''}
                          onChange={(e) => setHeaderDraft({ ...headerDraft, cookie: e.target.value })}
                          placeholder="Cookie / cf_clearance (opcional)"
                          className="w-full rounded-lg border border-white/10 bg-[#1A2233] px-2.5 py-1.5 text-[11px] text-white"
                        />
                        <div className="flex justify-end gap-2">
                          <button
                            type="button"
                            onClick={() => setEditingHeadersFor(null)}
                            className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-[11px] text-[#8A93A6]"
                          >
                            Cancelar
                          </button>
                          <button
                            type="button"
                            onClick={() => saveSourceHeaders(src.id)}
                            className="rounded-lg bg-[#2D5BFF] px-2.5 py-1 text-[11px] font-semibold text-white"
                          >
                            Guardar cabeceras
                          </button>
                        </div>
                      </div>
                    )}
                  </div>
                );
              })
            )}
          </div>
        ) : (
          <div className="flex-1 space-y-3 overflow-y-auto p-4 text-xs">
            <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-3">
              <div className="flex items-center justify-between gap-2">
                <label className="flex items-center gap-2 text-white">
                  <input
                    type="checkbox"
                    checked={settings.keiyoushiRepoEnabled}
                    onChange={(e) => onUpdateSettings({ ...settings, keiyoushiRepoEnabled: e.target.checked })}
                    className="h-4 w-4 accent-[#2D5BFF]"
                  />
                  <span className="font-semibold">Repositorio Keiyoushi activo</span>
                </label>
                <button
                  type="button"
                  onClick={() => setShowRepoSettings((v) => !v)}
                  className="text-[11px] font-semibold text-[#6EA8FF] hover:underline"
                >
                  {showRepoSettings ? 'Ocultar URL' : 'Configurar repo'}
                </button>
              </div>

              {showRepoSettings && (
                <div className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2.5">
                  <div className="flex gap-2">
                    <input
                      type="url"
                      value={repoUrlDraft}
                      onChange={(e) => setRepoUrlDraft(e.target.value)}
                      placeholder="https://raw.githubusercontent.com/keiyoushi/extensions/repo/index.pb"
                      className="min-w-0 flex-1 rounded-lg border border-white/10 bg-[#1A2233] px-2.5 py-1.5 text-[11px] text-white"
                    />
                    <button
                      type="button"
                      onClick={() => {
                        const nextUrl = normalizeKeiyoushiRepoUrl(repoUrlDraft);
                        setRepoUrlDraft(nextUrl);
                        if (nextUrl === settings.keiyoushiRepoUrl) {
                          loadCatalog(true, nextUrl);
                        } else {
                          onUpdateSettings({ ...settings, keiyoushiRepoUrl: nextUrl });
                        }
                      }}
                      className="rounded-lg bg-[#2D5BFF] px-3 py-1.5 text-[11px] font-semibold text-white"
                    >
                      Aplicar
                    </button>
                  </div>
                  <label className="flex items-center justify-between text-white">
                    <span>Actualización automática de catálogo</span>
                    <input
                      type="checkbox"
                      checked={settings.autoUpdateExtensions}
                      onChange={(e) => onUpdateSettings({ ...settings, autoUpdateExtensions: e.target.checked })}
                      className="h-4 w-4 accent-[#2D5BFF]"
                    />
                  </label>
                </div>
              )}
            </div>

            <div className="grid grid-cols-3 gap-2">
              {['Todos', 'Español', 'English'].map((l) => (
                <button
                  key={l}
                  type="button"
                  onClick={() => onUpdateSettings({ ...settings, extensionLang: l })}
                  className={`rounded-lg py-1.5 font-semibold ${
                    settings.extensionLang === l ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                  }`}
                >
                  {l}
                </button>
              ))}
            </div>

            <div className="flex flex-wrap items-center gap-2">
              <div className="relative min-w-[180px] flex-1">
                <Search className="absolute top-2 left-2.5 h-3.5 w-3.5 text-[#8A93A6]" />
                <input
                  type="text"
                  value={catalogFilter}
                  onChange={(e) => setCatalogFilter(e.target.value)}
                  placeholder="Buscar por nombre, idioma o versión..."
                  className="w-full rounded-lg border border-white/10 bg-[#0B0F1A] py-1.5 pr-3 pl-8 text-xs text-white"
                />
              </div>
              <select
                value={contentFilter}
                onChange={(e) => setContentFilter(e.target.value as 'ALL' | 'SFW' | 'DIRECT')}
                className="rounded-lg border border-white/10 bg-[#0B0F1A] px-2.5 py-1.5 text-xs font-medium text-white"
              >
                <option value="ALL">Todas</option>
                <option value="SFW">Sin 18+</option>
                <option value="DIRECT">Solo Directas</option>
              </select>
              <button
                type="button"
                onClick={() => loadCatalog(true)}
                disabled={catalogLoading}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-3 py-1.5 font-semibold text-[#6EA8FF] hover:text-white"
              >
                <RefreshCw className={`h-3.5 w-3.5 ${catalogLoading ? 'animate-spin' : ''}`} />
                Actualizar
              </button>
            </div>

            {catalogWarning && (
              <div className="flex items-start gap-2 rounded-xl border border-[#FFB800]/30 bg-[#FFB800]/10 p-2.5 text-[11px] text-[#FFB800]">
                <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                <span>{catalogWarning}</span>
              </div>
            )}

            <div className="space-y-2">
              {catalogLoading && filteredCatalog.length === 0 ? (
                <div className="py-10 text-center text-[#8A93A6]">Cargando catálogo Keiyoushi...</div>
              ) : filteredCatalog.length === 0 ? (
                <div className="py-10 text-center text-[#8A93A6]">No hay extensiones que coincidan con el filtro.</div>
              ) : (
                filteredCatalog.map((src) => {
                  const isInstalled = installedIds.has(src.id);
                  return (
                    <div
                      key={src.id}
                      className={`flex items-center gap-3 rounded-xl border p-3 ${
                        isInstalled
                          ? 'border-[#2D5BFF]/40 bg-[#0B0F1A]'
                          : 'border-white/[0.06] bg-[#0B0F1A]'
                      }`}
                    >
                      <ExtensionIcon iconUrl={src.iconUrl} name={src.name} sourceId={src.id} size="md" />
                      <div className="min-w-0 flex-1">
                        <div className="flex flex-wrap items-center gap-1.5">
                          <span className="font-bold text-white">{src.name}</span>
                          <span className="rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#6EA8FF]">
                            {src.lang}
                          </span>
                          {src.version && (
                            <span className="rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] text-[#B8C0D2]">
                              v{src.version}
                            </span>
                          )}
                          {renderNsfwBadge(src.nsfw)}
                          <span
                            className={`rounded px-1.5 py-0.5 text-[10px] font-semibold ${
                              src.adapterKind === 'dedicated'
                                ? 'bg-[#00D68F]/15 text-[#00D68F]'
                                : 'bg-white/10 text-[#8A93A6]'
                            }`}
                          >
                            {src.adapterKind === 'dedicated' ? 'Adaptador directo' : 'Keiyoushi Web'}
                          </span>
                        </div>
                        <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                          {src.repoOrigin || 'Keiyoushi'} · {src.baseUrl}
                        </p>
                        {src.note && <p className="mt-0.5 truncate text-[10px] text-[#8A93A6]">{src.note}</p>}
                      </div>
                      <button
                        type="button"
                        onClick={() => (isInstalled ? onUninstall(src.id) : onInstall(src))}
                        className={`inline-flex shrink-0 items-center gap-1 rounded-lg px-3 py-1.5 text-[11px] font-bold transition ${
                          isInstalled
                            ? 'bg-[#00D68F]/15 text-[#00D68F] hover:bg-[#EF4444]/15 hover:text-[#F87171]'
                            : 'bg-[#2D5BFF] text-white hover:bg-[#1E46D9]'
                        }`}
                      >
                        {isInstalled ? (
                          <>
                            <Check className="h-3.5 w-3.5" />
                            Instalada
                          </>
                        ) : (
                          <>
                            <Download className="h-3.5 w-3.5" />
                            Instalar
                          </>
                        )}
                      </button>
                    </div>
                  );
                })
              )}
            </div>
          </div>
        )}
      </div>
    </div>
  );
}
