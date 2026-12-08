import React, { useState } from 'react';
import {
  CalendarDays,
  Check,
  EyeOff,
  LogOut,
  Puzzle,
  RefreshCw,
  Search,
  Settings,
  Shield,
  Star,
  X,
} from 'lucide-react';
import { ALL_GENRES } from '../rpg';
import type { AccountSettings, GenrePref, SensitiveLevel, UserProfile } from '../types';
import { AppHeader } from './Common';

export function AccountScreen({
  user,
  settings,
  syncing,
  onSync,
  onLogout,
  onUpdateSettings,
}: {
  user: UserProfile;
  settings: AccountSettings;
  syncing: boolean;
  onSync: () => void;
  onLogout: () => void;
  onUpdateSettings: (next: AccountSettings) => void;
}) {
  const [showLogoutConfirm, setShowLogoutConfirm] = useState(false);
  const [showBirthModal, setShowBirthModal] = useState(false);
  const [showSourceModal, setShowSourceModal] = useState(false);
  const [birthInput, setBirthInput] = useState(settings.birthDate);

  function cycleGenrePref(genre: string) {
    const current = settings.genrePrefs[genre] ?? 'NEUTRAL';
    const next: GenrePref =
      current === 'NEUTRAL' ? 'FAVORITE' : current === 'FAVORITE' ? 'HIDDEN' : 'NEUTRAL';
    onUpdateSettings({
      ...settings,
      genrePrefs: { ...settings.genrePrefs, [genre]: next },
    });
  }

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
              <p className="text-lg font-bold text-white">@{user.username}</p>
              <p className="text-xs text-[#8A93A6]">ID {user.id} · {user.isDemo ? 'Sesión Demo' : 'MangaUpdates'}</p>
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
              onClick={() => setShowLogoutConfirm(true)}
              className="inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#0B0F1A] py-2 text-xs font-semibold text-white"
            >
              <LogOut className="h-3.5 w-3.5" />
              Cerrar sesión
            </button>
          </div>
        </div>

        <div>
          <h2 className="text-sm font-bold text-white">Fuentes y Extensiones</h2>
          <p className="text-xs text-[#8A93A6]">Catálogo Keiyoushi y configuración del lector</p>
          <div className="mt-2 space-y-2">
            <button
              type="button"
              onClick={() => setShowSourceModal(true)}
              className="flex w-full items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3 text-left"
            >
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0B0F1A] text-white">
                <Puzzle className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-bold text-white">Configuración de Fuentes</p>
                <p className="text-xs text-[#8A93A6]">Repositorio Keiyoushi, actualizaciones, idioma</p>
              </div>
              <Settings className="h-4 w-4 text-[#8A93A6]" />
            </button>
            <div className="flex items-center gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3">
              <div className="flex h-10 w-10 items-center justify-center rounded-lg bg-[#0B0F1A] text-[#6EA8FF]">
                <Search className="h-5 w-5" />
              </div>
              <div className="flex-1">
                <p className="text-sm font-bold text-white">Lector Integrado</p>
                <p className="text-xs text-[#8A93A6]">Abre cualquier serie y entra a la pestaña Fuentes</p>
              </div>
            </div>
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

      {showSourceModal && (
        <div className="fixed inset-0 z-50 flex items-end justify-center bg-black/60 sm:items-center sm:p-4">
          <div className="w-full max-w-md rounded-t-2xl border border-white/10 bg-[#1A2233] p-5 sm:rounded-2xl">
            <div className="flex items-center justify-between">
              <h3 className="text-base font-bold text-white">Configuración de Fuentes</h3>
              <button type="button" onClick={() => setShowSourceModal(false)} className="text-[#8A93A6]">
                <X className="h-5 w-5" />
              </button>
            </div>
            <div className="mt-4 space-y-3 text-xs">
              <label className="flex items-center justify-between text-white">
                <span>Repositorio Keiyoushi</span>
                <input
                  type="checkbox"
                  checked={settings.keiyoushiRepoEnabled}
                  onChange={(e) => onUpdateSettings({ ...settings, keiyoushiRepoEnabled: e.target.checked })}
                  className="h-4 w-4 accent-[#2D5BFF]"
                />
              </label>
              <p className="truncate text-[11px] text-[#8A93A6]">{settings.keiyoushiRepoUrl}</p>
              <label className="flex items-center justify-between text-white">
                <span>Actualización automática</span>
                <input
                  type="checkbox"
                  checked={settings.autoUpdateExtensions}
                  onChange={(e) => onUpdateSettings({ ...settings, autoUpdateExtensions: e.target.checked })}
                  className="h-4 w-4 accent-[#2D5BFF]"
                />
              </label>
              <div>
                <p className="mb-1.5 text-[#8A93A6]">Idioma de extensiones</p>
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
              </div>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
