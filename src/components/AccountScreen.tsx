import React, { useEffect, useState } from 'react';
import {
  CalendarDays,
  Check,
  ChevronRight,
  Download,
  EyeOff,
  Globe,
  LogOut,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Star,
  X,
} from 'lucide-react';
import { searchInSource } from '../api';
import { ALL_GENRES } from '../rpg';
import type {
  AccountSettings,
  CatalogSourceItem,
  GenrePref,
  SensitiveLevel,
  SourceMangaResult,
  UserProfile,
} from '../types';
import { AppHeader, ExtensionIcon, MangaCover } from './Common';

export function AccountScreen({
  user,
  settings,
  installedSources,
  syncing,
  onSync,
  onLogout,
  onUpdateSettings,
  onOpenSourcesManager,
  onOpenSourceManga,
}: {
  user: UserProfile;
  settings: AccountSettings;
  installedSources: CatalogSourceItem[];
  syncing: boolean;
  onSync: () => void;
  onLogout: () => void;
  onUpdateSettings: (next: AccountSettings) => void;
  onOpenSourcesManager: (tab?: 'installed' | 'catalog') => void;
  onOpenSourceManga?: (manga: SourceMangaResult) => void;
}) {
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showBirthModal, setShowBirthModal] = useState(false);
  const [showSourceSearchModal, setShowSourceSearchModal] = useState(false);
  const [birthInput, setBirthInput] = useState(settings.birthDate);

  // Live source search tester state (restricted to installed extensions)
  const [searchSourceId, setSearchSourceId] = useState(
    () =>
      installedSources.find((s) => s.id === settings.preferredSourceId)?.id ||
      installedSources[0]?.id ||
      '',
  );
  const [searchQuery, setSearchQuery] = useState('');
  const [searchLoading, setSearchLoading] = useState(false);
  const [searchError, setSearchError] = useState<string | undefined>(undefined);
  const [searchResults, setSearchResults] = useState<SourceMangaResult[]>([]);

  useEffect(() => {
    if (installedSources.length === 0) {
      setSearchSourceId('');
      return;
    }
    const stillInstalled = installedSources.some((s) => s.id === searchSourceId);
    if (!stillInstalled) {
      const preferred = installedSources.find((s) => s.id === settings.preferredSourceId);
      setSearchSourceId(preferred?.id || installedSources[0].id);
    }
  }, [installedSources, searchSourceId, settings.preferredSourceId]);

  async function handleRunSourceSearch(e?: React.FormEvent) {
    e?.preventDefault();
    if (!searchQuery.trim() || !searchSourceId) return;
    const chosen = installedSources.find((c) => c.id === searchSourceId);
    if (!chosen) return;
    setSearchLoading(true);
    setSearchError(undefined);
    try {
      const res = await searchInSource({
        sourceId: chosen.id,
        baseUrl: chosen.baseUrl,
        query: searchQuery,
        customHeaders: settings.sourceHeaders?.[chosen.id],
      });
      setSearchResults(res.results);
      setSearchError(res.error);
    } catch (err) {
      setSearchError(err instanceof Error ? err.message : 'Error al buscar en fuente');
      setSearchResults([]);
    } finally {
      setSearchLoading(false);
    }
  }

  function cycleGenrePref(genre: string) {
    const current = settings.genrePrefs[genre] ?? 'NEUTRAL';
    const next: GenrePref =
      current === 'NEUTRAL' ? 'FAVORITE' : current === 'FAVORITE' ? 'HIDDEN' : 'NEUTRAL';
    onUpdateSettings({
      ...settings,
      genrePrefs: { ...settings.genrePrefs, [genre]: next },
    });
  }

  const activeDefaultSource =
    installedSources.find((c) => c.id === settings.preferredSourceId) || installedSources[0] || null;
  const activeSearchSource = installedSources.find((c) => c.id === searchSourceId) || installedSources[0] || null;

  return (
    <div className="mx-auto max-w-4xl pb-24">
      <AppHeader
        title="Cuenta y Preferencias"
        subtitle="Sincronización con MangaUpdates, fuentes, filtros y apariencia"
        username={user.username}
      />

      <div className="space-y-4 px-4 pt-2">
        <div className="rounded-2xl border border-white/[0.06] bg-[#1A2233] p-4">
          <div className="flex items-center gap-3.5">
            <div className="flex h-16 w-16 shrink-0 items-center justify-center rounded-full border-2 border-[#6EA8FF] bg-[#0B0F1A] text-2xl font-bold text-white">
              {user.username.slice(0, 1).toUpperCase()}
            </div>
            <div className="min-w-0 flex-1">
              <div className="flex flex-wrap items-center gap-2">
                <p className="text-lg font-bold text-white">@{user.username}</p>
                <span
                  className={`rounded-md px-2 py-0.5 text-[10px] font-bold ${
                    user.isDemo
                      ? 'bg-[#FFB800]/15 text-[#FFB800]'
                      : 'bg-[#00D68F]/15 text-[#00D68F]'
                  }`}
                >
                  {user.isDemo ? 'Sesión Demo' : 'MangaUpdates · Sesión activa'}
                </span>
              </div>
              <p className="text-xs text-[#8A93A6]">ID {user.id}</p>
              <p className="text-xs text-[#8A93A6]">
                Última sincronización: {new Date(user.updatedAt).toLocaleTimeString('es-ES', { hour: '2-digit', minute: '2-digit' })}
              </p>
            </div>
          </div>

          <div className="mt-4 grid grid-cols-2 gap-2">
            <button
              type="button"
              onClick={onSync}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2D5BFF] py-2 text-xs font-semibold text-white"
            >
              <RefreshCw className={`h-3.5 w-3.5 ${syncing ? 'animate-spin' : ''}`} />
              Sincronizar
            </button>
            <button
              type="button"
              onClick={() => (user.isDemo ? onLogout() : setShowLogoutConfirm(true))}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0B0F1A] py-2 text-xs font-semibold text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              {user.isDemo ? 'Iniciar sesión real' : 'Cerrar sesión'}
            </button>
          </div>
        </div>

        <div>
          <h2 className="text-sm font-bold text-white">Fuentes y Extensiones (Sources)</h2>
          <p className="text-xs text-[#8A93A6]">
            Aislado solo para lectura de capítulos · {installedSources.length} instaladas en caché ({settings.extensionLang})
          </p>
          <div className="mt-2 space-y-2">
            <button
              type="button"
              onClick={() => onOpenSourcesManager(installedSources.length === 0 ? 'catalog' : 'installed')}
              className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3 text-left hover:border-[#2D5BFF]/60"
            >
              {activeDefaultSource ? (
                <ExtensionIcon
                  iconUrl={activeDefaultSource.iconUrl}
                  name={activeDefaultSource.name}
                  sourceId={activeDefaultSource.id}
                  size="md"
                />
              ) : (
                <div className="flex h-10 w-10 items-center justify-center rounded-xl bg-[#0B0F1A] text-white">
                  <Puzzle className="h-5 w-5" />
                </div>
              )}
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white">Configuración de Fuentes</p>
                <p className="truncate text-xs text-[#8A93A6]">
                  {installedSources.length > 0
                    ? `${installedSources.length} instaladas · Principal: ${activeDefaultSource?.name}`
                    : 'Ninguna instalada aún · Abre el catálogo Keiyoushi'}
                </p>
              </div>
              <Settings className="h-4 w-4 text-[#8A93A6]" />
            </button>
            <button
              type="button"
              onClick={() => setShowSourceSearchModal(true)}
              className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3 text-left hover:border-[#2D5BFF]/60"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#6EA8FF]">
                <Search className="h-5 w-5" />
              </div>
              <div className="min-w-0 flex-1">
                <p className="text-sm font-bold text-white">Explorar y Buscar en Fuentes</p>
                <p className="text-xs text-[#8A93A6]">
                  {installedSources.length > 0
                    ? `Busca directo en tus ${installedSources.length} extensiones instaladas`
                    : 'Instala extensiones para buscar series y capítulos'}
                </p>
              </div>
              <ChevronRight className="h-4 w-4 text-[#8A93A6]" />
            </button>
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-bold text-white">Seguridad y Contenido</h2>
          <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
            <div className="flex items-center gap-2">
              <CalendarDays className="h-4 w-4 text-[#6EA8FF]" />
              <span className="text-sm font-bold text-white">Fecha de nacimiento</span>
            </div>
            <div className="mt-2 flex items-center gap-2 text-xs">
              <Check className={`h-4 w-4 ${settings.isAdult ? 'text-[#00D68F]' : 'text-[#FF4D4D]'}`} />
              <span className={settings.isAdult ? 'text-[#00D68F]' : 'text-[#FF4D4D]'}>
                {settings.isAdult
                  ? 'Mayor de 18 · Verificado en este dispositivo'
                  : 'Menor de 18 · Filtro sensible forzado'}
              </span>
            </div>
            <button
              type="button"
              onClick={() => setShowBirthModal(true)}
              className="mt-3 rounded-lg bg-[#0B0F1A] px-3 py-1.5 text-xs font-medium text-white"
            >
              Cambiar fecha
            </button>
          </div>

          <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
            <div className="flex items-center justify-between">
              <div className="flex items-center gap-2">
                <Shield className="h-4 w-4 text-[#6EA8FF]" />
                <span className="text-sm font-bold text-white">Contenido sensible</span>
              </div>
              <input
                type="checkbox"
                checked={settings.sensitiveEnabled}
                onChange={(e) => onUpdateSettings({ ...settings, sensitiveEnabled: e.target.checked })}
                className="h-4 w-4 accent-[#2D5BFF]"
              />
            </div>
            {settings.sensitiveEnabled && (
              <div className="mt-3 space-y-1.5">
                {(
                  [
                    ['SHOW_ALL', 'Mostrar todo'],
                    ['HIDE_EXPLICIT', 'Ocultar solo lo explícito (recomendado)'],
                    ['HIDE_ALL', 'Ocultar todo lo sensible'],
                  ] as Array<[SensitiveLevel, string]>
                ).map(([lvl, label]) => (
                  <button
                    key={lvl}
                    type="button"
                    disabled={!settings.isAdult && lvl === 'SHOW_ALL'}
                    onClick={() => onUpdateSettings({ ...settings, sensitiveLevel: lvl })}
                    className={`flex w-full items-center gap-2 rounded-lg px-3 py-2 text-left text-xs ${
                      settings.sensitiveLevel === lvl ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                    } disabled:opacity-40`}
                  >
                    <span>{label}</span>
                  </button>
                ))}
              </div>
            )}
          </div>
        </div>

        <div className="space-y-2">
          <h2 className="text-sm font-bold text-white">Preferencias de la App</h2>
          <div className="space-y-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
            <div>
              <p className="mb-1.5 text-xs text-[#8A93A6]">Vista por defecto</p>
              <div className="grid grid-cols-2 gap-2">
                {(['LIST', 'GRID'] as const).map((vm) => (
                  <button
                    key={vm}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, viewMode: vm })}
                    className={`rounded-lg py-2 text-xs font-semibold ${
                      settings.viewMode === vm ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                    }`}
                  >
                    {vm === 'LIST' ? 'Lista' : 'Portadas'}
                  </button>
                ))}
              </div>
            </div>

            <div>
              <p className="mb-1.5 text-xs text-[#8A93A6]">Idioma</p>
              <div className="grid grid-cols-2 gap-2">
                {(['ES', 'EN'] as const).map((lang) => (
                  <button
                    key={lang}
                    type="button"
                    onClick={() => onUpdateSettings({ ...settings, language: lang })}
                    className={`rounded-lg py-2 text-xs font-semibold ${
                      settings.language === lang ? 'bg-[#2D5BFF] text-white' : 'bg-[#0B0F1A] text-[#8A93A6]'
                    }`}
                  >
                    {lang === 'ES' ? 'Español' : 'English'}
                  </button>
                ))}
              </div>
            </div>
          </div>
        </div>

        <div>
          <div className="flex items-center justify-between">
            <div>
              <h2 className="text-sm font-bold text-white">Preferencias de Géneros</h2>
              <p className="text-xs text-[#8A93A6]">Toca un género: Normal → Favorito (★) → Ocultar (⊘)</p>
            </div>
            <button
              type="button"
              onClick={() => onUpdateSettings({ ...settings, genrePrefs: {} })}
              className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs text-[#8A93A6] hover:text-white"
            >
              Restablecer
            </button>
          </div>
          <div className="mt-2 max-h-72 space-y-1 overflow-y-auto rounded-xl border border-white/[0.06] bg-[#1A2233] p-2">
            {ALL_GENRES.map((g) => {
              const pref = settings.genrePrefs[g] ?? 'NEUTRAL';
              return (
                <button
                  key={g}
                  type="button"
                  onClick={() => cycleGenrePref(g)}
                  className="flex w-full items-center justify-between rounded-lg px-2.5 py-2 text-left text-xs hover:bg-[#0B0F1A]"
                >
                  <span className="font-medium text-white">{g}</span>
                  <div className="flex items-center gap-2">
                    <Star
                      className={`h-4 w-4 ${pref === 'FAVORITE' ? 'fill-[#FFB800] text-[#FFB800]' : 'text-[#5F6B80]'}`}
                    />
                    <EyeOff className={`h-4 w-4 ${pref === 'HIDDEN' ? 'text-[#FF4D4D]' : 'text-[#5F6B80]'}`} />
                  </div>
                </button>
              );
            })}
          </div>
        </div>
      </div>

      {showLogoutConfirm && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1A2233] p-5">
            <h3 className="text-base font-bold text-white">¿Cerrar sesión?</h3>
            <p className="mt-2 text-xs text-[#8A93A6]">
              Tu lista local se mantiene en este dispositivo. Solo se borra el token de MangaUpdates.
            </p>
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  setShowLogoutConfirm(false);
                  onLogout();
                }}
                className="flex-1 rounded-xl bg-[#FF4D4D] py-2 text-xs font-semibold text-white"
              >
                Cerrar sesión
              </button>
              <button
                type="button"
                onClick={() => setShowLogoutConfirm(false)}
                className="flex-1 rounded-xl bg-[#0B0F1A] py-2 text-xs font-semibold text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {showBirthModal && (
        <div className="fixed inset-0 z-50 flex items-center justify-center bg-black/60 p-4">
          <div className="w-full max-w-sm rounded-2xl border border-white/10 bg-[#1A2233] p-5">
            <h3 className="text-base font-bold text-white">Fecha de nacimiento</h3>
            <input
              type="date"
              value={birthInput}
              onChange={(e) => setBirthInput(e.target.value)}
              className="mt-3 w-full rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2 text-sm text-white"
            />
            <div className="mt-4 flex gap-2">
              <button
                type="button"
                onClick={() => {
                  const dt = new Date(birthInput);
                  const cutoff = new Date();
                  cutoff.setFullYear(cutoff.getFullYear() - 18);
                  const isAdult = !Number.isNaN(dt.getTime()) && dt <= cutoff;
                  onUpdateSettings({
                    ...settings,
                    birthDate: birthInput,
                    isAdult,
                    sensitiveLevel: isAdult ? settings.sensitiveLevel : 'HIDE_ALL',
                  });
                  setShowBirthModal(false);
                }}
                className="flex-1 rounded-xl bg-[#2D5BFF] py-2 text-xs font-semibold text-white"
              >
                Guardar
              </button>
              <button
                type="button"
                onClick={() => setShowBirthModal(false)}
                className="flex-1 rounded-xl bg-[#0B0F1A] py-2 text-xs font-semibold text-white"
              >
                Cancelar
              </button>
            </div>
          </div>
        </div>
      )}

      {showSourceSearchModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/70 sm:items-center sm:p-4">
          <div className="flex max-h-[90vh] w-full max-w-2xl flex-col rounded-t-2xl border border-white/10 bg-[#1A2233] sm:rounded-2xl">
            <div className="flex items-center justify-between border-b border-white/[0.06] px-5 py-4">
              <div className="flex items-center gap-2">
                <Globe className="h-4 w-4 text-[#6EA8FF]" />
                <div>
                  <h3 className="text-base font-bold text-white">Buscar en Fuentes Instaladas</h3>
                  <p className="text-[11px] text-[#8A93A6]">
                    {installedSources.length} extensiones activas en caché
                  </p>
                </div>
              </div>
              <button type="button" onClick={() => setShowSourceSearchModal(false)} className="text-[#8A93A6] hover:text-white">
                <X className="h-5 w-5" />
              </button>
            </div>

            {installedSources.length === 0 ? (
              <div className="flex flex-col items-center justify-center px-6 py-14 text-center">
                <Puzzle className="h-10 w-10 text-[#6EA8FF]/70" />
                <p className="mt-3 text-sm font-bold text-white">No tienes extensiones instaladas en caché</p>
                <p className="mt-1 max-w-sm text-xs text-[#8A93A6]">
                  Para mantener la búsqueda rápida y limpia estilo Mihon, solo se consultan las extensiones que instalas desde el catálogo de Keiyoushi.
                </p>
                <button
                  type="button"
                  onClick={() => {
                    setShowSourceSearchModal(false);
                    onOpenSourcesManager('catalog');
                  }}
                  className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2.5 text-xs font-bold text-white"
                >
                  <Download className="h-3.5 w-3.5" />
                  Ir a instalar extensiones
                </button>
              </div>
            ) : (
              <>
                <div className="space-y-2.5 border-b border-white/[0.06] p-4">
                  <div className="flex gap-2 overflow-x-auto pb-1 no-scrollbar">
                    {installedSources.map((src) => {
                      const active = src.id === (activeSearchSource?.id ?? '');
                      return (
                        <button
                          key={src.id}
                          type="button"
                          onClick={() => setSearchSourceId(src.id)}
                          className={`inline-flex shrink-0 items-center gap-2 rounded-xl border px-2.5 py-1.5 text-xs font-semibold transition ${
                            active
                              ? 'border-[#2D5BFF] bg-[#2D5BFF]/20 text-white'
                              : 'border-white/10 bg-[#0B0F1A] text-[#8A93A6] hover:text-white'
                          }`}
                        >
                          <ExtensionIcon iconUrl={src.iconUrl} name={src.name} sourceId={src.id} size="sm" />
                          <span>{src.name}</span>
                          <span className="text-[10px] uppercase text-[#6EA8FF]">{src.lang}</span>
                        </button>
                      );
                    })}
                  </div>

                  <form onSubmit={handleRunSourceSearch} className="flex flex-wrap items-center gap-2">
                    {activeSearchSource && (
                      <ExtensionIcon
                        iconUrl={activeSearchSource.iconUrl}
                        name={activeSearchSource.name}
                        sourceId={activeSearchSource.id}
                        size="sm"
                      />
                    )}
                    <input
                      type="text"
                      value={searchQuery}
                      onChange={(e) => setSearchQuery(e.target.value)}
                      placeholder={`Buscar en ${activeSearchSource?.name ?? 'fuente'}...`}
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2 text-xs text-white"
                    />
                    <button
                      type="submit"
                      disabled={searchLoading}
                      className="rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-bold text-white"
                    >
                      {searchLoading ? 'Buscando...' : 'Buscar'}
                    </button>
                  </form>
                </div>

                <div className="flex-1 space-y-2 overflow-y-auto p-4">
                  {searchError && (
                    <div className="rounded-xl border border-[#FFB800]/30 bg-[#FFB800]/10 p-3 text-xs text-[#FFB800]">
                      {searchError}
                    </div>
                  )}
                  {searchResults.length === 0 && !searchLoading && !searchError && (
                    <p className="py-10 text-center text-xs text-[#8A93A6]">
                      Escribe un título para consultar directamente {activeSearchSource?.name ?? 'la extensión seleccionada'}.
                    </p>
                  )}
                  {searchResults.map((item) => (
                    <button
                      key={item.url}
                      type="button"
                      onClick={() => {
                        setShowSourceSearchModal(false);
                        onOpenSourceManga?.(item);
                      }}
                      className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#0B0F1A] p-2.5 text-left hover:border-[#2D5BFF]"
                    >
                      <MangaCover url={item.coverUrl} title={item.title} className="h-16 w-12" />
                      <div className="min-w-0 flex-1">
                        <p className="truncate text-sm font-bold text-white">{item.title}</p>
                        <p className="text-xs text-[#6EA8FF]">
                          {item.sourceName} · {item.lang.toUpperCase()}
                        </p>
                      </div>
                      <ChevronRight className="h-4 w-4 text-[#8A93A6]" />
                    </button>
                  ))}
                </div>
              </>
            )}
          </div>
        </div>
      )}
    </div>
  );
}
