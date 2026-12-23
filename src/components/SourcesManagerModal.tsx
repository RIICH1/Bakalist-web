import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  Check,
  Cpu,
  Download,
  FolderSearch,
  Globe,
  KeyRound,
  Loader2,
  Pin,
  Puzzle,
  RefreshCw,
  Search,
  Trash2,
  X,
} from 'lucide-react';
import { fetchSourcesCatalog } from '../api';
import { useBackButtonLayer } from '../hooks/useBackButton';
import { useExtensionUpdates } from '../hooks/useExtensionUpdates';
import {
  detectCachedAndInstalledExtensions,
  isSensitiveExtension,
  normalizeKeiyoushiRepoUrl,
} from '../keiyoushiClient';
import { resolveEffectiveSensitivePolicy } from '../sensitive';
import {
  isBakalistBridgeAvailable,
  loadBakalistBridgeExtensions,
  resolveBridgeLoadStatus,
  useBakalistBridgeState,
} from '../services/bakalistBridge';
import {
  enrichSourcesWithNativeApkMetadata,
  preloadAllInstalledNativeExtensions,
} from '../services/extension-discovery';
import {
  isNativeExtensionRuntimeAvailable,
  useNativeExtensionRuntimeStates,
} from '../services/extension-runtime';
import { openUnknownAppsInstallSettings } from '../updater';
import type {
  AccountSettings,
  CatalogSourceItem,
  SourceCustomHeaders,
  UserProfile,
} from '../types';
import { ExtensionIcon } from './Common';
import { ExtensionsScreen } from './ExtensionsScreen';
import { ExtensionUpdateCard } from './ExtensionUpdateCard';

export function SourcesManagerModal({
  installedSources,
  settings,
  user,
  initialTab = 'installed',
  active = true,
  onClose,
  onInstall,
  onInstallBatch,
  onUninstall,
  onTogglePin,
  onUpdateInstalled,
  onUpdateSettings,
  onOpenGlobalSearch,
}: {
  installedSources: CatalogSourceItem[];
  settings: AccountSettings;
  user?: UserProfile | null;
  initialTab?: 'installed' | 'catalog';
  active?: boolean;
  onClose: () => void;
  onInstall: (src: CatalogSourceItem) => void;
  onInstallBatch?: (items: CatalogSourceItem[]) => void;
  onUninstall: (sourceId: string) => void;
  onTogglePin?: (sourceId: string) => void;
  onUpdateInstalled: (items: CatalogSourceItem[]) => void;
  onUpdateSettings: (next: AccountSettings) => void;
  onOpenGlobalSearch?: () => void;
}) {
  useBackButtonLayer('modal', active, onClose, 'manga');
  const [activeTab, setActiveTab] = useState<'installed' | 'catalog' | 'native'>(initialTab);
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

  const [detectedPending, setDetectedPending] = useState<CatalogSourceItem[]>([]);
  const [deviceDetectedCount, setDeviceDetectedCount] = useState(0);
  const [deviceInstalledPkgs, setDeviceInstalledPkgs] = useState<Set<string>>(new Set());
  const [installedFilter, setInstalledFilter] = useState('');
  const [installedLang, setInstalledLang] = useState<'Todos' | 'Español' | 'English'>('Todos');
  const [detectingExtensions, setDetectingExtensions] = useState(false);
  const [detectFeedback, setDetectFeedback] = useState<string | null>(null);
  const [manualUpdateFeedback, setManualUpdateFeedback] = useState<string | null>(null);
  const [confirmQueue, setConfirmQueue] = useState<CatalogSourceItem[] | null>(null);
  const [selectedConfirmIds, setSelectedConfirmIds] = useState<Set<string>>(new Set());
  const [confirmOrigin, setConfirmOrigin] = useState<'detected' | 'catalog'>('detected');
  const [verifyingNative, setVerifyingNative] = useState(false);
  const [nativeVerifySummary, setNativeVerifySummary] = useState<{
    ok: boolean;
    text: string;
    failedDetails?: Array<{ packageName: string; appName: string; error: string }>;
  } | null>(null);

  const runtimeStates = useNativeExtensionRuntimeStates();
  const bridgeState = useBakalistBridgeState();
  const canRunNativeHost = isNativeExtensionRuntimeAvailable();
  const canUseBakalistBridge = isBakalistBridgeAvailable();

  const {
    pendingUpdates,
    checking: checkingExtUpdates,
    updatingPkg,
    updatingAll,
    statusMessage: extUpdateStatus,
    error: extUpdateError,
    needsPermission: needsInstallPerm,
    checkUpdates: checkExtUpdates,
    updateSingle: updateSingleExt,
    updateAll: updateAllExts,
    clearError: clearExtUpdateError,
  } = useExtensionUpdates({
    repoUrl: settings.keiyoushiRepoUrl,
    installedSources,
    autoCheck: true,
  });

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );
  const allowSensitive = !sensitivePolicy.mustBlockAllSensitive;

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
            const isDeviceInstalled = Boolean(
              (inst.pkg && deviceInstalledPkgs.has(inst.pkg.toLowerCase())) ||
                inst.repoOrigin === 'APK instalado en dispositivo',
            );
            const nextIcon =
              inst.iconUrl && inst.iconUrl.startsWith('data:')
                ? inst.iconUrl
                : latest.iconUrl || inst.iconUrl;
            const nextVersion = isDeviceInstalled
              ? inst.version
              : latest.version || inst.version;
            const nextVersionCode = isDeviceInstalled
              ? inst.versionCode
              : latest.versionCode ?? inst.versionCode;
            const nextNsfw = latest.nsfw || inst.nsfw;
            const nextOrigin = isDeviceInstalled
              ? inst.repoOrigin
              : latest.repoOrigin || inst.repoOrigin;
            if (
              nextIcon !== inst.iconUrl ||
              nextVersion !== inst.version ||
              nextVersionCode !== inst.versionCode ||
              latest.apkUrl !== inst.apkUrl ||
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
                versionCode: nextVersionCode,
                apkUrl: latest.apkUrl || inst.apkUrl,
                apkPath: inst.apkPath,
                sourceClassName: inst.sourceClassName,
                nativeSourceId: inst.nativeSourceId,
                hasNativeApk: inst.hasNativeApk ?? isDeviceInstalled,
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

  const openConfirmDialog = useCallback(
    (items: CatalogSourceItem[], origin: 'detected' | 'catalog') => {
      const safeItems = allowSensitive
        ? items
        : items.filter((item) => !isSensitiveExtension(item));
      if (safeItems.length === 0) return;
      setConfirmOrigin(origin);
      setConfirmQueue(safeItems);
      setSelectedConfirmIds(new Set(safeItems.map((item) => item.id)));
      setDetectFeedback(null);
    },
    [allowSensitive],
  );

  useEffect(() => {
    let cancelled = false;
    detectCachedAndInstalledExtensions({
      activeInstalled: installedSources,
      catalogItems: catalog,
      sourceHeaders: settings.sourceHeaders,
      allowSensitive,
      includeCatalogCacheFallback: false,
    }).then((res) => {
      if (!cancelled) {
        setDetectedPending(res.items);
        setDeviceDetectedCount(res.deviceDetectedCount);
        setDeviceInstalledPkgs(new Set(res.deviceInstalledPkgs));
      }
    });
    return () => {
      cancelled = true;
    };
  }, [
    installedSources,
    catalog,
    settings.sourceHeaders,
    allowSensitive,
  ]);

  async function handleDetectInstalled() {
    setDetectingExtensions(true);
    setDetectFeedback(null);
    try {
      const res = await detectCachedAndInstalledExtensions({
        activeInstalled: installedSources,
        catalogItems: catalog,
        sourceHeaders: settings.sourceHeaders,
        allowSensitive,
        includeCatalogCacheFallback: true,
        forceRefreshNative: true,
      });
      setDeviceDetectedCount(res.deviceDetectedCount);
      setDeviceInstalledPkgs(new Set(res.deviceInstalledPkgs));
      if (res.items.length === 0) {
        setDetectFeedback(
          res.deviceDetectedCount > 0
            ? `Todas las ${res.deviceDetectedCount} extensiones detectadas en tu dispositivo ya están activas.`
            : 'No se detectaron extensiones Tachiyomi/Mihon instaladas ni en caché pendientes de agregar.',
        );
      } else {
        setDetectedPending(res.items);
        openConfirmDialog(res.items, 'detected');
      }
      if (canUseBakalistBridge) {
        void loadBakalistBridgeExtensions(true);
      }
      void checkExtUpdates(true);
    } finally {
      setDetectingExtensions(false);
    }
  }

  async function handleManualCheckExtUpdates() {
    setManualUpdateFeedback(null);
    clearExtUpdateError();
    const found = await checkExtUpdates(true);
    if (found.length === 0) {
      setManualUpdateFeedback('Todas tus extensiones están en la última versión disponible.');
    }
  }

  async function handleVerifyNativeRuntime() {
    setVerifyingNative(true);
    setNativeVerifySummary(null);
    try {
      if (!canRunNativeHost && canUseBakalistBridge) {
        const res = await loadBakalistBridgeExtensions(true);
        const enriched = await enrichSourcesWithNativeApkMetadata(installedSources, false);
        if (enriched.changed) {
          onUpdateInstalled(enriched.items);
        }
        const summaryText = res.error
          ? `Error cargando extensiones nativas: ${res.error}`
          : res.totalApks === 0
            ? `Bridge nativo OK (${res.durationMs}ms). No hay APKs de extensiones Tachiyomi/Mihon instalados en el dispositivo.`
            : `Bridge nativo ${res.failedCount === 0 ? 'OK' : 'CON ERRORES'}: ${res.loadedCount}/${res.totalApks} APKs cargados (${res.sources.length} fuentes) en ${res.durationMs}ms`;
        setNativeVerifySummary({
          ok: !res.error && res.failedCount === 0,
          text: summaryText,
          failedDetails: res.failed.map((f) => ({
            packageName: f.packageName,
            appName: f.appName,
            error: f.error,
          })),
        });
        return;
      }

      const result = await preloadAllInstalledNativeExtensions(true);
      const enriched = await enrichSourcesWithNativeApkMetadata(installedSources, false);
      if (enriched.changed) {
        onUpdateInstalled(enriched.items);
      }
      const missingInfo =
        !result.verify.ok && result.verify.missing.length > 0
          ? ` · Clases faltantes: ${result.verify.missing.join(', ')}`
          : '';
      const summaryText =
        result.totalApks === 0
          ? `Runtime nativo ${result.verify.ok ? 'OK' : 'INCOMPLETO'} (${result.verify.durationMs}ms)${missingInfo}. No hay APKs de extensiones Tachiyomi/Mihon instalados en el dispositivo.`
          : `Runtime ${result.verify.ok ? 'OK' : 'CON ERRORES'}: ${result.loadedPackages}/${result.totalApks} APKs cargados (${result.loadedSources} fuentes) en ${result.durationMs}ms${missingInfo}`;
      setNativeVerifySummary({
        ok: result.verify.ok && result.failedPackages.length === 0,
        text: summaryText,
        failedDetails: result.failedPackages,
      });
    } catch (err) {
      setNativeVerifySummary({
        ok: false,
        text: `Error verificando runtime nativo: ${err instanceof Error ? err.message : String(err)}`,
      });
    } finally {
      setVerifyingNative(false);
    }
  }

  function handleActivateSingleDetected(item: CatalogSourceItem) {
    if (!allowSensitive && isSensitiveExtension(item)) return;
    if (onInstallBatch) {
      onInstallBatch([item]);
    } else {
      onInstall(item);
    }
    setDetectedPending((prev) => prev.filter((x) => x.id !== item.id));
  }

  function toggleConfirmSelection(id: string) {
    setSelectedConfirmIds((prev) => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }

  function handleConfirmAdd() {
    if (!confirmQueue) return;
    const chosen = confirmQueue.filter(
      (item) =>
        selectedConfirmIds.has(item.id) && (allowSensitive || !isSensitiveExtension(item)),
    );
    if (chosen.length === 0) {
      setConfirmQueue(null);
      return;
    }
    if (onInstallBatch) {
      onInstallBatch(chosen);
    } else {
      for (const item of chosen) {
        onInstall(item);
      }
    }
    const chosenIds = new Set(chosen.map((item) => item.id));
    setDetectedPending((prev) => prev.filter((item) => !chosenIds.has(item.id)));
    setConfirmQueue(null);
    setSelectedConfirmIds(new Set());
  }

  const matchesInstalledFilter = useCallback(
    (src: CatalogSourceItem) => {
      if (!allowSensitive && isSensitiveExtension(src)) return false;
      const langNorm = (src.lang || 'all').toLowerCase();
      if (installedLang === 'Español' && langNorm !== 'es' && langNorm !== 'all') return false;
      if (installedLang === 'English' && langNorm !== 'en' && langNorm !== 'all') return false;
      const q = installedFilter.trim().toLowerCase();
      if (q) {
        return (
          src.name.toLowerCase().includes(q) ||
          src.lang.toLowerCase().includes(q) ||
          src.pkg.toLowerCase().includes(q) ||
          src.baseUrl.toLowerCase().includes(q) ||
          (src.version || '').toLowerCase().includes(q)
        );
      }
      return true;
    },
    [allowSensitive, installedLang, installedFilter],
  );

  const filteredInstalledSources = useMemo(
    () => installedSources.filter(matchesInstalledFilter),
    [installedSources, matchesInstalledFilter],
  );

  const filteredDetectedPending = useMemo(
    () => detectedPending.filter(matchesInstalledFilter),
    [detectedPending, matchesInstalledFilter],
  );

  const filteredCatalog = useMemo(() => {
    const q = catalogFilter.trim().toLowerCase();
    return catalog.filter((src) => {
      if (!allowSensitive && isSensitiveExtension(src)) return false;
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
  }, [catalog, contentFilter, catalogFilter, allowSensitive]);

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
                {installedSources.length} activas
                {deviceDetectedCount > 0 ? ` · ${deviceDetectedCount} APK en dispositivo` : ''}
                {` · ${catalogTotal || '—'} en catálogo Keiyoushi`}
              </p>
            </div>
          </div>
          <button type="button" onClick={onClose} className="rounded-lg p-1 text-[#8A93A6] hover:text-white">
            <X className="h-5 w-5" />
          </button>
        </div>

        <div className={`grid border-b border-white/[0.06] bg-[#0B0F1A]/60 ${canUseBakalistBridge ? 'grid-cols-3' : 'grid-cols-2'}`}>
          <button
            type="button"
            onClick={() => setActiveTab('installed')}
            className={`inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-bold transition ${
              activeTab === 'installed' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6] hover:text-white'
            }`}
          >
            <span>
              Instaladas ({installedSources.length}
              {detectedPending.length > 0 ? ` · +${detectedPending.length}` : ''})
            </span>
            {pendingUpdates.length > 0 && (
              <span className="inline-flex h-5 min-w-[20px] items-center justify-center rounded-full bg-[#EF4444] px-1.5 text-[10px] font-bold tabular-nums text-white">
                {pendingUpdates.length}
              </span>
            )}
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
          {canUseBakalistBridge && (
            <button
              type="button"
              onClick={() => setActiveTab('native')}
              className={`py-2.5 text-xs font-bold transition ${
                activeTab === 'native' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6] hover:text-white'
              }`}
            >
              Bridge APK ({bridgeState.loadedCount})
            </button>
          )}
        </div>

        {(detectedPending.length > 0 || detectFeedback) && (
          <div className="space-y-2 border-b border-white/[0.06] bg-[#0B0F1A]/40 px-4 py-2.5 text-xs">
            {detectedPending.length > 0 && (
              <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-[#2D5BFF]/35 bg-[#2D5BFF]/10 px-3 py-2">
                <div className="min-w-0 flex-1">
                  <p className="font-semibold text-white">
                    {detectedPending.length}{' '}
                    {detectedPending.length === 1
                      ? 'extensión detectada lista para activar'
                      : 'extensiones detectadas listas para activar'}
                  </p>
                  <p className="truncate text-[11px] text-[#A3AFC4]">
                    Detectadas desde APKs instalados en tu dispositivo o caché local.
                  </p>
                </div>
                <button
                  type="button"
                  onClick={() => openConfirmDialog(detectedPending, 'detected')}
                  className="shrink-0 rounded-lg bg-[#2D5BFF] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#1E46D9]"
                >
                  Revisar y agregar
                </button>
              </div>
            )}
            {detectFeedback && (
              <div className="rounded-xl border border-white/[0.06] bg-[#0B0F1A] px-3 py-2 text-[11px] text-[#8A93A6]">
                {detectFeedback}
              </div>
            )}
          </div>
        )}

        {activeTab === 'installed' ? (
          <div className="flex-1 space-y-2.5 overflow-y-auto p-4 text-xs">
            <div className="flex flex-wrap items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#0B0F1A] px-3 py-2 text-[11px] text-[#8A93A6]">
              <span>Solo las fuentes activas se usan para buscar y leer capítulos.</span>
              <div className="flex shrink-0 flex-wrap items-center gap-1.5">
                <button
                  type="button"
                  onClick={handleManualCheckExtUpdates}
                  disabled={checkingExtUpdates || updatingAll}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#1A2233] px-2.5 py-1.5 font-semibold text-[#6EA8FF] hover:text-white disabled:opacity-50"
                >
                  <RefreshCw className={`h-3 w-3 ${checkingExtUpdates ? 'animate-spin' : ''}`} />
                  {checkingExtUpdates ? 'Buscando...' : 'Buscar actualizaciones'}
                </button>
                <button
                  type="button"
                  onClick={handleDetectInstalled}
                  disabled={detectingExtensions}
                  className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#1A2233] px-2.5 py-1.5 font-semibold text-[#C7D0E0] hover:text-white disabled:opacity-50"
                >
                  <FolderSearch className="h-3 w-3 text-[#6EA8FF]" />
                  {detectingExtensions ? 'Buscando...' : 'Detectar instaladas'}
                </button>
                {(canRunNativeHost || canUseBakalistBridge) && (
                  <button
                    type="button"
                    onClick={() => void handleVerifyNativeRuntime()}
                    disabled={verifyingNative}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#1A2233] px-2.5 py-1.5 font-semibold text-[#34D399] hover:text-white disabled:opacity-50"
                  >
                    <Cpu className={`h-3 w-3 ${verifyingNative ? 'animate-pulse' : ''}`} />
                    {verifyingNative ? 'Verificando...' : 'Verificar runtime nativo'}
                  </button>
                )}
                {onOpenGlobalSearch && installedSources.length > 0 && (
                  <button
                    type="button"
                    onClick={() => {
                      onClose();
                      onOpenGlobalSearch();
                    }}
                    className="inline-flex items-center gap-1 whitespace-nowrap rounded-lg bg-[#1A2233] px-2.5 py-1.5 font-semibold text-[#6EA8FF] hover:text-white"
                  >
                    <Globe className="h-3 w-3" />
                    Buscar en Fuentes
                  </button>
                )}
                <button
                  type="button"
                  onClick={() => setActiveTab('catalog')}
                  className="whitespace-nowrap rounded-lg bg-[#2D5BFF] px-2.5 py-1.5 font-semibold text-white"
                >
                  + Añadir
                </button>
              </div>
            </div>

            {nativeVerifySummary && (
              <div
                className={`space-y-1.5 rounded-xl border px-3 py-2.5 text-[11px] ${
                  nativeVerifySummary.ok
                    ? 'border-[#00D68F]/30 bg-[#00D68F]/10 text-[#34D399]'
                    : 'border-[#EF4444]/35 bg-[#EF4444]/10 text-[#FCA5A5]'
                }`}
              >
                <div className="flex items-start justify-between gap-2">
                  <span className="font-semibold">{nativeVerifySummary.text}</span>
                  <button
                    type="button"
                    onClick={() => setNativeVerifySummary(null)}
                    className="shrink-0 text-white/60 hover:text-white"
                  >
                    <X className="h-3.5 w-3.5" />
                  </button>
                </div>
                {nativeVerifySummary.failedDetails && nativeVerifySummary.failedDetails.length > 0 && (
                  <div className="space-y-1 border-t border-white/10 pt-1.5 text-[10px] text-[#FCA5A5]">
                    {nativeVerifySummary.failedDetails.slice(0, 6).map((f) => (
                      <div key={f.packageName} className="truncate">
                        • {f.appName} ({f.packageName}): {f.error}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            )}

            {checkingExtUpdates && pendingUpdates.length === 0 && (
              <div className="flex items-center gap-2 rounded-xl border border-white/[0.06] bg-[#0B0F1A] px-3 py-2.5 text-[11px] text-[#A3AFC4]">
                <Loader2 className="h-3.5 w-3.5 animate-spin text-[#6EA8FF]" />
                <span>Comprobando versiones en el repositorio de Keiyoushi...</span>
              </div>
            )}

            {manualUpdateFeedback && !checkingExtUpdates && pendingUpdates.length === 0 && !extUpdateError && (
              <div className="flex items-center gap-2 rounded-xl border border-[#00D68F]/25 bg-[#00D68F]/10 px-3 py-2 text-[11px] text-[#34D399]">
                <Check className="h-3.5 w-3.5 shrink-0" />
                <span>{manualUpdateFeedback}</span>
              </div>
            )}

            {extUpdateError && (
              <div className="space-y-2 rounded-xl border border-[#EF4444]/35 bg-[#EF4444]/10 px-3 py-2.5 text-[11px] text-[#FCA5A5]">
                <div className="flex items-start gap-2">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#EF4444]" />
                  <span className="flex-1">{extUpdateError}</span>
                </div>
                {needsInstallPerm && (
                  <button
                    type="button"
                    onClick={() => void openUnknownAppsInstallSettings()}
                    className="rounded-lg bg-[#FFB800] px-3 py-1.5 text-[11px] font-bold text-[#0B0F1A]"
                  >
                    Permitir apps desconocidas
                  </button>
                )}
              </div>
            )}

            {pendingUpdates.length > 0 && (
              <div className="space-y-2 rounded-xl border border-[#2D5BFF]/30 bg-[#1A2233]/80 p-3">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <div className="min-w-0">
                    <h4 className="text-xs font-bold text-white sm:text-sm">
                      Actualizaciones pendientes ({pendingUpdates.length})
                    </h4>
                    {extUpdateStatus && (
                      <p className="mt-0.5 truncate text-[11px] text-[#6EA8FF]">{extUpdateStatus}</p>
                    )}
                  </div>
                  <button
                    type="button"
                    disabled={updatingAll || updatingPkg !== null}
                    onClick={() => void updateAllExts()}
                    className="inline-flex min-h-[40px] shrink-0 items-center gap-1.5 whitespace-nowrap rounded-xl bg-[#2D5BFF] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#1E46D9] disabled:opacity-50"
                  >
                    {updatingAll ? (
                      <>
                        <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        Actualizando...
                      </>
                    ) : (
                      <>
                        <Download className="h-3.5 w-3.5" />
                        Actualizar todas
                      </>
                    )}
                  </button>
                </div>

                <div className="space-y-2">
                  {pendingUpdates.map((upd) => (
                    <ExtensionUpdateCard
                      key={upd.packageName}
                      update={upd}
                      updating={updatingPkg === upd.packageName}
                      disabled={updatingAll || (updatingPkg !== null && updatingPkg !== upd.packageName)}
                      onUpdate={(item) => void updateSingleExt(item)}
                    />
                  ))}
                </div>
              </div>
            )}

            {(installedSources.length > 0 || detectedPending.length > 0) && (
              <div className="space-y-2">
                <div className="grid grid-cols-3 gap-2">
                  {(['Todos', 'Español', 'English'] as const).map((langOpt) => (
                    <button
                      key={langOpt}
                      type="button"
                      onClick={() => setInstalledLang(langOpt)}
                      className={`rounded-lg py-1.5 font-semibold ${
                        installedLang === langOpt
                          ? 'bg-[#2D5BFF] text-white'
                          : 'bg-[#0B0F1A] text-[#8A93A6]'
                      }`}
                    >
                      {langOpt}
                    </button>
                  ))}
                </div>
                <div className="relative">
                  <Search className="absolute top-2 left-2.5 h-3.5 w-3.5 text-[#8A93A6]" />
                  <input
                    type="text"
                    value={installedFilter}
                    onChange={(e) => setInstalledFilter(e.target.value)}
                    placeholder="Buscar por nombre, idioma o versión..."
                    className="w-full rounded-lg border border-white/10 bg-[#0B0F1A] py-1.5 pr-3 pl-8 text-xs text-white"
                  />
                </div>
              </div>
            )}

            {installedSources.length === 0 && detectedPending.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#0B0F1A]/70 px-6 py-12 text-center">
                <Puzzle className="h-10 w-10 text-[#6EA8FF]/70" />
                <p className="mt-3 text-sm font-bold text-white">No tienes extensiones instaladas</p>
                <p className="mt-1 max-w-sm text-xs text-[#8A93A6]">
                  Explora el catálogo de Keiyoushi o pulsa Detectar instaladas para escanear los APKs de Tachiyomi/Mihon en tu dispositivo.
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
            ) : filteredInstalledSources.length === 0 && filteredDetectedPending.length === 0 ? (
              <div className="py-10 text-center text-[#8A93A6]">
                No hay extensiones instaladas que coincidan con el filtro.
              </div>
            ) : (
              <>
                {filteredInstalledSources.map((src) => {
                  const isDeviceApk = Boolean(
                    (src.pkg && deviceInstalledPkgs.has(src.pkg.toLowerCase())) || src.hasNativeApk,
                  );
                  const runtimeState =
                    (src.pkg ? runtimeStates[src.pkg.toLowerCase()] : undefined) ||
                    runtimeStates[src.id.toLowerCase()];
                  const bridgeStatus = resolveBridgeLoadStatus(bridgeState, src);
                  const isConfirmedNativeLoaded =
                    bridgeStatus.status === 'loaded' ||
                    (canRunNativeHost && runtimeState?.status === 'loaded');
                  const nativeLoadFailure =
                    bridgeStatus.status === 'failed'
                      ? bridgeStatus.error
                      : canRunNativeHost && runtimeState?.status === 'failed'
                        ? runtimeState.lastError
                        : undefined;
                  const isNativeLoading =
                    (bridgeState.loading && isDeviceApk && !isConfirmedNativeLoaded) ||
                    (canRunNativeHost && runtimeState?.status === 'loading');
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
                            <span className="rounded bg-[#2D5BFF]/20 px-1.5 py-0.5 text-[10px] font-semibold text-[#6EA8FF]">
                              Activa
                            </span>
                            {isConfirmedNativeLoaded ? (
                              <span className="rounded bg-[#00D68F]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#34D399]">
                                ✅ Nativo cargado
                                {typeof bridgeStatus.sourcesCount === 'number' && bridgeStatus.sourcesCount > 1
                                  ? ` (${bridgeStatus.sourcesCount})`
                                  : ''}
                                {typeof runtimeState?.durationMs === 'number'
                                  ? ` · ${runtimeState.durationMs}ms`
                                  : ''}
                              </span>
                            ) : nativeLoadFailure ? (
                              <span className="rounded bg-[#EF4444]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#F87171]">
                                ❌ Error carga APK
                              </span>
                            ) : isNativeLoading ? (
                              <span className="rounded bg-[#2D5BFF]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#6EA8FF]">
                                Cargando APK...
                              </span>
                            ) : isDeviceApk ? (
                              <span className="rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] font-semibold text-[#8A93A6]">
                                APK detectado
                              </span>
                            ) : canRunNativeHost ? (
                              <span className="rounded bg-[#EF4444]/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#FCA5A5]">
                                ❌ Sin APK (usando JS)
                              </span>
                            ) : null}
                            {src.adapterKind === 'dedicated' && (
                              <span className="rounded bg-[#00D68F]/15 px-1.5 py-0.5 text-[10px] font-semibold text-[#00D68F]">
                                Adaptador directo
                              </span>
                            )}
                          </div>
                          <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                            {src.repoOrigin || 'Keiyoushi'} · {src.baseUrl}
                          </p>
                          {nativeLoadFailure && (
                            <p className="mt-0.5 truncate text-[10px] text-[#FCA5A5]">
                              Bridge: {nativeLoadFailure}
                            </p>
                          )}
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
              })}
                {filteredDetectedPending.length > 0 && (
                  <div className="space-y-2 pt-2">
                    <div className="flex items-center justify-between px-1">
                      <span className="text-[11px] font-bold uppercase tracking-wider text-[#8A93A6]">
                        Instaladas en dispositivo · sin activar ({filteredDetectedPending.length})
                      </span>
                      <button
                        type="button"
                        onClick={() => openConfirmDialog(filteredDetectedPending, 'detected')}
                        className="text-[11px] font-semibold text-[#6EA8FF] hover:underline"
                      >
                        Seleccionar varias
                      </button>
                    </div>
                    {filteredDetectedPending.map((src) => {
                      const isDeviceApk = Boolean(
                        src.pkg && deviceInstalledPkgs.has(src.pkg.toLowerCase()),
                      );
                      return (
                        <div
                          key={`pending-${src.id}`}
                          className="flex items-center gap-3 rounded-xl border border-[#2D5BFF]/25 bg-[#0B0F1A]/90 p-3"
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
                              <span className="rounded bg-white/10 px-1.5 py-0.5 text-[10px] font-semibold text-[#C7D0E0]">
                                {isDeviceApk ? 'APK instalado · Inactiva' : 'En caché · Inactiva'}
                              </span>
                            </div>
                            <p className="mt-0.5 truncate text-[11px] text-[#8A93A6]">
                              {src.pkg || src.repoOrigin} · {src.baseUrl}
                            </p>
                          </div>
                          <button
                            type="button"
                            onClick={() => handleActivateSingleDetected(src)}
                            className="inline-flex shrink-0 items-center gap-1 rounded-lg bg-[#2D5BFF] px-3 py-1.5 text-[11px] font-bold text-white hover:bg-[#1E46D9]"
                          >
                            <Download className="h-3.5 w-3.5" />
                            Activar
                          </button>
                        </div>
                      );
                    })}
                  </div>
                )}
              </>
            )}
          </div>
        ) : activeTab === 'native' ? (
          <div className="flex-1 overflow-y-auto text-xs">
            <ExtensionsScreen />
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
                {allowSensitive && <option value="SFW">Sin 18+</option>}
                <option value="DIRECT">Solo Directas</option>
              </select>
              <button
                type="button"
                onClick={handleDetectInstalled}
                disabled={detectingExtensions}
                className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-3 py-1.5 font-semibold text-[#C7D0E0] hover:text-white disabled:opacity-50"
              >
                <FolderSearch className="h-3.5 w-3.5 text-[#6EA8FF]" />
                Detectar
              </button>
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
                        onClick={() =>
                          isInstalled ? onUninstall(src.id) : openConfirmDialog([src], 'catalog')
                        }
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

      {confirmQueue && (
        <div className="fixed inset-0 z-[70] flex items-end justify-center bg-black/80 sm:items-center sm:p-4">
          <div className="flex max-h-[85vh] w-full max-w-lg flex-col rounded-t-2xl border border-white/10 bg-[#1A2233] sm:rounded-2xl">
            <div className="flex items-start justify-between gap-3 border-b border-white/[0.06] px-5 py-4">
              <div>
                <h4 className="text-sm font-bold text-white">
                  {confirmOrigin === 'detected'
                    ? 'Extensiones detectadas en caché / almacenamiento'
                    : 'Confirmar extensión a agregar'}
                </h4>
                <p className="mt-0.5 text-[11px] text-[#8A93A6]">
                  Selecciona las extensiones que quieres activar en tus fuentes de BakaList.
                </p>
              </div>
              <button
                type="button"
                onClick={() => setConfirmQueue(null)}
                className="rounded-lg p-1 text-[#8A93A6] hover:text-white"
              >
                <X className="h-4 w-4" />
              </button>
            </div>

            <div className="flex items-center justify-between border-b border-white/[0.06] bg-[#0B0F1A]/60 px-5 py-2 text-[11px]">
              <span className="text-[#8A93A6]">
                {selectedConfirmIds.size} de {confirmQueue.length} seleccionadas
              </span>
              {confirmQueue.length > 1 && (
                <button
                  type="button"
                  onClick={() => {
                    if (selectedConfirmIds.size === confirmQueue.length) {
                      setSelectedConfirmIds(new Set());
                    } else {
                      setSelectedConfirmIds(new Set(confirmQueue.map((item) => item.id)));
                    }
                  }}
                  className="font-semibold text-[#6EA8FF] hover:underline"
                >
                  {selectedConfirmIds.size === confirmQueue.length
                    ? 'Deseleccionar todas'
                    : 'Seleccionar todas'}
                </button>
              )}
            </div>

            <div className="flex-1 space-y-2 overflow-y-auto p-4 text-xs">
              {confirmQueue.map((item) => {
                const checked = selectedConfirmIds.has(item.id);
                return (
                  <label
                    key={item.id}
                    className={`flex cursor-pointer items-start gap-3 rounded-xl border p-3 transition ${
                      checked
                        ? 'border-[#2D5BFF]/60 bg-[#0B0F1A]'
                        : 'border-white/[0.06] bg-[#0B0F1A]/60 opacity-75'
                    }`}
                  >
                    <input
                      type="checkbox"
                      checked={checked}
                      onChange={() => toggleConfirmSelection(item.id)}
                      className="mt-1 h-4 w-4 shrink-0 accent-[#2D5BFF]"
                    />
                    <ExtensionIcon iconUrl={item.iconUrl} name={item.name} sourceId={item.id} size="sm" />
                    <div className="min-w-0 flex-1">
                      <div className="flex flex-wrap items-center gap-1.5">
                        <span className="font-bold text-white">{item.name}</span>
                        <span className="rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] font-semibold uppercase text-[#6EA8FF]">
                          {item.lang}
                        </span>
                        {item.version && (
                          <span className="rounded bg-[#1A2233] px-1.5 py-0.5 text-[10px] text-[#B8C0D2]">
                            v{item.version}
                          </span>
                        )}
                        {allowSensitive && renderNsfwBadge(item.nsfw)}
                      </div>
                      <p className="mt-1 truncate font-mono text-[10px] text-[#8A93A6]">
                        {item.pkg || item.id}
                      </p>
                      <p className="mt-0.5 truncate text-[10px] text-[#6EA8FF]/80">
                        {item.repoOrigin || 'Keiyoushi'} · {item.baseUrl}
                      </p>
                    </div>
                  </label>
                );
              })}
            </div>

            <div className="flex items-center justify-end gap-2 border-t border-white/[0.06] px-5 py-3.5">
              <button
                type="button"
                onClick={() => setConfirmQueue(null)}
                className="rounded-xl bg-[#0B0F1A] px-4 py-2 text-xs font-semibold text-[#C7D0E0] hover:text-white"
              >
                Cancelar
              </button>
              <button
                type="button"
                disabled={selectedConfirmIds.size === 0}
                onClick={handleConfirmAdd}
                className="rounded-xl bg-[#2D5BFF] px-4 py-2 text-xs font-bold text-white hover:bg-[#1E46D9] disabled:opacity-45"
              >
                Confirmar y agregar ({selectedConfirmIds.size})
              </button>
            </div>
          </div>
        </div>
      )}
    </div>
  );
}
