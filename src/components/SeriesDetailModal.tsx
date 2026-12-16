import React, { useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  Clock,
  ExternalLink,
  ListChecks,
  MessageSquare,
  Plus,
  RefreshCw,
  SlidersHorizontal,
  Sparkles,
  Star,
  Tag,
  Users,
  X,
} from 'lucide-react';
import { getCachedCover, safeExternalUrl } from '../api';
import { useBackgroundSearch } from '../hooks/useBackgroundSearch';
import { useMangaDetails } from '../hooks/useMangaDetails';
import { getOriginFlag } from '../origin';
import { isSeriesBlockedByPolicy, resolveEffectiveSensitivePolicy } from '../sensitive';
import { getMangaKey } from '../services/manga-sources';
import { stripAddTag } from '../services/releases';
import { DEFAULT_CHAPTER_FILTER_PREFS, useAppStore } from '../store/appStore';
import type {
  AccountSettings,
  CatalogSourceItem,
  MyListItem,
  SeriesDetail,
  SeriesPreview,
  SourceMangaResult,
  UserProfile,
} from '../types';
import { MangaCover, OriginFlag } from './Common';
import { SourcesWorkspace } from './SourcesWorkspace';

function ActivityStatCell({
  label,
  current,
  previous,
}: {
  label: string;
  current: number | null;
  previous: number | null;
}) {
  const delta = current != null && previous != null ? previous - current : null;
  return (
    <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-2">
      <p className="text-[10px] font-medium text-[#8A93A6]">{label}</p>
      <div className="mt-0.5 flex items-baseline gap-1.5">
        <span className="text-xs font-bold text-white">{current != null ? `#${current}` : '—'}</span>
        {delta != null && delta !== 0 && (
          <span className={`text-[10px] font-semibold ${delta > 0 ? 'text-[#34D399]' : 'text-[#F87171]'}`}>
            {delta > 0 ? `+${delta}` : delta}
          </span>
        )}
      </div>
    </div>
  );
}

export function SeriesDetailModal({
  seriesId,
  preview,
  directSourceManga,
  myListItem,
  settings,
  user,
  blockedSeriesIds,
  installedSources,
  initialTab,
  skipDetails = false,
  onUpdateSettings,
  onOpenSourcesManager,
  onTogglePin,
  onClose,
  onAddToList,
  onIncrementChapter,
  onOpenReader,
  onSelectRelated,
  onSyncReadProgress,
  onNotify,
}: {
  seriesId: number;
  preview?: SeriesPreview | null;
  directSourceManga?: SourceMangaResult | null;
  myListItem?: MyListItem;
  settings: AccountSettings;
  user?: UserProfile | null;
  blockedSeriesIds?: Set<number>;
  installedSources: CatalogSourceItem[];
  initialTab?: 'info' | 'sources';
  skipDetails?: boolean;
  onUpdateSettings?: (next: AccountSettings) => void;
  onOpenSourcesManager?: (tab?: 'installed' | 'catalog') => void;
  onTogglePin?: (sourceId: string) => void;
  onClose: () => void;
  onAddToList: (detail: SeriesDetail) => void;
  onIncrementChapter: (item: MyListItem) => void;
  onOpenReader: (payload: {
    seriesId: number;
    mangaKey?: string;
    chapterId?: string;
    title: string;
    chapter: number;
    sourceId: string;
    sourceName?: string;
    chapterUrl?: string;
    baseUrl?: string;
  }) => void;
  onSelectRelated: (id: number) => void;
  onSyncReadProgress?: (seriesId: number, chapter: number) => void;
  onNotify?: (message: string) => void;
}) {
  const [selectedTab, setSelectedTab] = useState<'info' | 'sources'>(
    skipDetails ? 'sources' : (initialTab ?? (directSourceManga ? 'sources' : 'info')),
  );
  const tab = skipDetails ? 'sources' : selectedTab;
  const setTab = setSelectedTab;
  const [sourcesChapterCount, setSourcesChapterCount] = useState<number | null>(null);
  const [chapterControlSignal, setChapterControlSignal] = useState(0);
  const chapterPrefs = useAppStore((s) => s.chapterPrefs) ?? DEFAULT_CHAPTER_FILTER_PREFS;

  const sensitivePolicy = useMemo(
    () => resolveEffectiveSensitivePolicy(user, settings),
    [user, settings],
  );

  const previewBlocked = Boolean(
    (preview && isSeriesBlockedByPolicy(preview, sensitivePolicy)) ||
      (myListItem && isSeriesBlockedByPolicy(myListItem, sensitivePolicy)) ||
      (seriesId > 0 && blockedSeriesIds?.has(seriesId)),
  );

  const syntheticDetail = useMemo<SeriesDetail | null>(() => {
    if (!directSourceManga) return null;
    return {
      seriesId: seriesId || 0,
      title: directSourceManga.title,
      coverUrl: directSourceManga.coverUrl,
      origin: 'UNKNOWN',
      description: `Serie cargada directamente desde ${directSourceManga.sourceName}.`,
      type: 'Manga',
      year: null,
      status: 'En curso',
      completed: false,
      licensed: false,
      bayesianRating: null,
      ratingVotes: null,
      rank: null,
      latestChapter: null,
      genres: [],
      tags: [],
      authors: [],
      publishers: [directSourceManga.sourceName],
      publications: [],
      alternativeTitles: [],
      related: [],
      groups: [directSourceManga.sourceName],
      comments: [],
    };
  }, [directSourceManga, seriesId]);

  const {
    data: fetchedDetail,
    isLoading: queryLoading,
    isFetching,
    error: queryError,
    refetch,
  } = useMangaDetails({
    seriesId,
    titleHint: preview?.title,
    enabled: !previewBlocked && !directSourceManga && !skipDetails,
  });

  const rawDetail = syntheticDetail ?? fetchedDetail ?? null;
  const detail = useMemo<SeriesDetail | null>(() => {
    if (!rawDetail) return null;
    return {
      ...rawDetail,
      title: rawDetail.title || preview?.title || `Serie #${rawDetail.seriesId || seriesId}`,
      genres: Array.isArray(rawDetail.genres) ? rawDetail.genres : [],
      tags: Array.isArray(rawDetail.tags) ? rawDetail.tags : [],
      authors: Array.isArray(rawDetail.authors) ? rawDetail.authors : [],
      authorsOnly: Array.isArray(rawDetail.authorsOnly) ? rawDetail.authorsOnly : undefined,
      artistsOnly: Array.isArray(rawDetail.artistsOnly) ? rawDetail.artistsOnly : undefined,
      publishers: Array.isArray(rawDetail.publishers) ? rawDetail.publishers : [],
      originalPublishers: Array.isArray(rawDetail.originalPublishers) ? rawDetail.originalPublishers : undefined,
      englishPublishers: Array.isArray(rawDetail.englishPublishers) ? rawDetail.englishPublishers : undefined,
      publications: Array.isArray(rawDetail.publications) ? rawDetail.publications : [],
      alternativeTitles: Array.isArray(rawDetail.alternativeTitles) ? rawDetail.alternativeTitles : [],
      related: Array.isArray(rawDetail.related) ? rawDetail.related : [],
      groups: Array.isArray(rawDetail.groups) ? rawDetail.groups : [],
      comments: Array.isArray(rawDetail.comments) ? rawDetail.comments : [],
      latestReleases: Array.isArray(rawDetail.latestReleases) ? rawDetail.latestReleases : undefined,
      categoryDetails: Array.isArray(rawDetail.categoryDetails) ? rawDetail.categoryDetails : undefined,
      recommendations: Array.isArray(rawDetail.recommendations) ? rawDetail.recommendations : undefined,
      categoryRecommendations: Array.isArray(rawDetail.categoryRecommendations)
        ? rawDetail.categoryRecommendations
        : undefined,
    };
  }, [rawDetail, preview?.title, seriesId]);
  const loadingDetail = !previewBlocked && !directSourceManga && !skipDetails && queryLoading && !detail;
  const detailError = queryError
    ? queryError.message || 'No se pudo cargar la ficha desde MangaUpdates.'
    : null;

  const detailBlocked = Boolean(detail && isSeriesBlockedByPolicy(detail, sensitivePolicy));
  const isRestricted = previewBlocked || detailBlocked;
  const isPendingVerification = loadingDetail && !detail && !preview && !directSourceManga && !isRestricted;

  const effectiveSeriesId = detail?.seriesId || seriesId;
  const rawEffectiveTitle = detail?.title ?? preview?.title ?? (seriesId > 0 ? `Serie #${seriesId}` : 'Fuentes');
  const effectiveTitle = stripAddTag(rawEffectiveTitle) || rawEffectiveTitle;
  const effectiveCover = isRestricted
    ? null
    : (detail?.coverUrl ?? preview?.coverUrl ?? getCachedCover(effectiveSeriesId));
  const effectiveOrigin = getOriginFlag(detail ?? preview ?? { origin: 'UNKNOWN' });
  const cleanSearchTitle = /^Serie #\d+$/.test(effectiveTitle) || effectiveTitle === 'Fuentes' ? '' : effectiveTitle;
  const mangaKey = useMemo(
    () =>
      getMangaKey({
        seriesId: effectiveSeriesId,
        directSourceManga,
        title: cleanSearchTitle,
      }),
    [effectiveSeriesId, directSourceManga, cleanSearchTitle],
  );
  const { job: bgSearchJob, isSearching: bgSearchRunning } = useBackgroundSearch(mangaKey);

  const visibleRelated = useMemo(
    () => (detail?.related ?? []).filter((rel) => rel && !blockedSeriesIds?.has(rel.id)),
    [detail?.related, blockedSeriesIds],
  );

  const recommendations = useMemo(() => {
    const merged = [...(detail?.categoryRecommendations ?? []), ...(detail?.recommendations ?? [])];
    const seen = new Set<number>();
    return merged.filter((r) => {
      if (!r || !r.id || seen.has(r.id) || blockedSeriesIds?.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
  }, [detail?.categoryRecommendations, detail?.recommendations, blockedSeriesIds]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0B0F1A]">
      <header className="flex items-center gap-2 border-b border-white/[0.06] bg-[#0B0F1A] px-3 py-3">
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white hover:bg-[#1A2233]">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          {!isRestricted && !isPendingVerification && (
            <OriginFlag origin={effectiveOrigin} series={detail ?? preview ?? undefined} />
          )}
          <h2 className="truncate text-base font-bold text-white">
            {isRestricted
              ? 'Serie no disponible'
              : isPendingVerification
                ? 'Cargando ficha...'
                : effectiveTitle}
          </h2>
        </div>
        {!isRestricted && !isPendingVerification && (
          <button
            type="button"
            onClick={() => {
              setTab('sources');
              setChapterControlSignal((n) => n + 1);
            }}
            aria-label="Opciones de capítulos (filtrar, ordenar, apariencia)"
            title="Opciones de capítulos (filtrar, ordenar, apariencia)"
            className={`inline-flex min-h-[40px] min-w-[40px] items-center justify-center rounded-lg p-1.5 transition hover:bg-[#1A2233] ${
              chapterPrefs.hideRead ||
              chapterPrefs.hideDownloaded ||
              chapterPrefs.hideReadAndDownloaded ||
              chapterPrefs.onlyBookmarked
                ? 'text-[#6EA8FF]'
                : 'text-[#8A93A6] hover:text-white'
            }`}
          >
            <SlidersHorizontal className="h-4 w-4" />
          </button>
        )}
        {!isRestricted && !directSourceManga && !skipDetails && !isPendingVerification && (
          <button
            type="button"
            onClick={() => void refetch()}
            disabled={isFetching}
            aria-label="Actualizar ficha"
            title={isFetching ? 'Actualizando...' : 'Actualizar ficha'}
            className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium text-[#8A93A6] hover:bg-[#1A2233] hover:text-white disabled:opacity-60"
          >
            <RefreshCw className={`h-4 w-4 ${isFetching ? 'animate-spin text-[#6EA8FF]' : ''}`} />
            {isFetching && detail ? <span className="hidden sm:inline text-[#6EA8FF]">Actualizando...</span> : null}
          </button>
        )}
        {!isRestricted && !skipDetails && !isPendingVerification && effectiveSeriesId > 0 && (
          <a
            href={
              safeExternalUrl(detail?.url) ||
              `https://www.mangaupdates.com/series.html?id=${effectiveSeriesId}`
            }
            target="_blank"
            rel="noopener noreferrer"
            className="rounded-lg p-1.5 text-[#8A93A6] hover:text-white"
            aria-label="Abrir en MangaUpdates"
          >
            <ExternalLink className="h-4 w-4" />
          </a>
        )}
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-[#8A93A6] hover:text-white">
          <X className="h-5 w-5" />
        </button>
      </header>

      {!isRestricted && !isPendingVerification && !skipDetails && (
        <div className="grid grid-cols-2 border-b border-white/[0.06] bg-[#0B0F1A]">
          <button
            type="button"
            onClick={() => setTab('info')}
            className={`py-2.5 text-xs font-semibold ${
              tab === 'info' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6]'
            }`}
          >
            Información
          </button>
          <button
            type="button"
            onClick={() => setTab('sources')}
            className={`inline-flex items-center justify-center gap-1.5 py-2.5 text-xs font-semibold tabular-nums ${
              tab === 'sources' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6]'
            }`}
          >
            {bgSearchRunning && bgSearchJob ? (
              <>
                <RefreshCw className="h-3 w-3 animate-spin text-[#6EA8FF]" />
                <span>
                  Fuentes ({bgSearchJob.progress.completed}/{bgSearchJob.progress.total})
                </span>
              </>
            ) : sourcesChapterCount != null ? (
              `Fuentes (${sourcesChapterCount})`
            ) : (
              'Fuentes'
            )}
          </button>
        </div>
      )}

      <div className="flex-1 overflow-y-auto p-4">
        {isRestricted ? (
          <div className="mx-auto mt-8 max-w-md rounded-2xl border border-white/[0.08] bg-[#1A2233] p-6 text-center">
            <div className="mx-auto flex h-12 w-12 items-center justify-center rounded-full bg-white/[0.06] text-[#8A93A6]">
              <AlertTriangle className="h-6 w-6" />
            </div>
            <h3 className="mt-4 text-base font-bold text-white">Serie no disponible</h3>
            <p className="mt-2 text-xs leading-relaxed text-[#8A93A6]">
              Esta serie no está disponible en este momento.
            </p>
            <button
              type="button"
              onClick={onClose}
              className="mt-5 inline-flex items-center justify-center gap-1.5 rounded-xl bg-[#2D5BFF] px-5 py-2.5 text-xs font-bold text-white hover:bg-[#254CE0]"
            >
              Volver
            </button>
          </div>
        ) : loadingDetail && !detail ? (
          <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-[#8A93A6]">
            <RefreshCw className="h-5 w-5 animate-spin text-[#6EA8FF]" />
            Cargando ficha completa de MangaUpdates{preview?.title ? `: ${preview.title}` : ''}...
          </div>
        ) : tab === 'info' ? (
          detail ? (
            <div className="mx-auto max-w-2xl space-y-5 pb-10">
              <div className="flex gap-4">
                <MangaCover url={effectiveCover} title={detail.title} className="h-48 w-32 shadow-xl" />
                <div className="min-w-0 flex-1 space-y-2">
                  <h3 className="text-lg font-extrabold leading-snug text-white">{detail.title}</h3>
                  <p className="text-xs text-[#8A93A6]">
                    {detail.type ?? 'Manga'} · {detail.year ?? '—'} ·{' '}
                    {detail.completed ? 'Scanlation completo' : 'Scanlation en curso'}
                  </p>

                  <div className="flex flex-wrap items-center gap-1.5">
                    {detail.bayesianRating != null && (
                      <div className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs font-bold text-[#FFB800]">
                        <Star className="h-3.5 w-3.5 fill-[#FFB800]" />
                        {detail.bayesianRating.toFixed(2)}
                        {detail.ratingVotes ? (
                          <span className="font-normal text-[#8A93A6]">({detail.ratingVotes} votos)</span>
                        ) : null}
                      </div>
                    )}
                    {detail.rank != null && (
                      <span className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs font-semibold text-[#6EA8FF]">
                        Año #{detail.rank}
                      </span>
                    )}
                    {detail.latestChapter && (
                      <span className="rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs font-semibold text-white">
                        Últ. Cap. {detail.latestChapter}
                      </span>
                    )}
                    {detail.readingUsers != null && detail.readingUsers > 0 && (
                      <span className="inline-flex items-center gap-1 rounded-lg bg-[#1A2233] px-2.5 py-1 text-xs text-[#8A93A6]">
                        <Users className="h-3 w-3 text-[#6EA8FF]" />
                        {detail.readingUsers.toLocaleString()} leyendo
                      </span>
                    )}
                  </div>

                  {effectiveSeriesId > 0 && (
                    myListItem ? (
                      <div className="space-y-1.5 pt-1">
                        <p className="text-xs font-semibold text-[#6EA8FF]">
                          En tu lista: Cap. {myListItem.readChapters}
                          {myListItem.totalChapters ? ` / ${myListItem.totalChapters}` : ''}
                        </p>
                        <button
                          type="button"
                          onClick={() => onIncrementChapter(myListItem)}
                          className="inline-flex items-center gap-1 rounded-xl bg-[#2D5BFF] px-3.5 py-2 text-xs font-bold text-white"
                        >
                          <Plus className="h-3.5 w-3.5" />1 Capítulo
                        </button>
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => onAddToList(detail)}
                        className="mt-1 inline-flex items-center gap-1 rounded-xl bg-[#2D5BFF] px-3.5 py-2 text-xs font-bold text-white"
                      >
                        <Plus className="h-3.5 w-3.5" />
                        Añadir a Mi Lista
                      </button>
                    )
                  )}
                </div>
              </div>

              <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#8A93A6]">Descripción</h4>
                <p className="mt-2 whitespace-pre-line text-sm leading-relaxed text-white/90">
                  {detail.description || 'Sin sinopsis disponible en MangaUpdates.'}
                </p>
              </div>

              {detail.alternativeTitles.length > 0 && (
                <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
                  <h4 className="text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                    Associated Names ({detail.alternativeTitles.length})
                  </h4>
                  <ul className="mt-2 space-y-1 text-xs text-white/90">
                    {detail.alternativeTitles.map((alt) => (
                      <li key={alt} className="leading-snug">
                        • {alt}
                      </li>
                    ))}
                  </ul>
                </div>
              )}

              {detail.latestReleases && detail.latestReleases.length > 0 && (
                <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
                  <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                    <Clock className="h-3.5 w-3.5" />
                    Latest Release(s) ({detail.latestReleases.length})
                  </h4>
                  <div className="space-y-1.5">
                    {detail.latestReleases.slice(0, 6).map((rel, i) => (
                      <div
                        key={`${rel.id ?? i}-${rel.chapter ?? ''}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#0B0F1A] px-3 py-2 text-xs"
                      >
                        <span className="truncate text-white">
                          <strong className="text-[#6EA8FF]">
                            {rel.chapter ? `c.${rel.chapter}` : 'Release'}
                          </strong>{' '}
                          por {rel.group}
                        </span>
                        <span className="shrink-0 text-[11px] text-[#8A93A6]">{rel.date}</span>
                      </div>
                    ))}
                  </div>
                </div>
              )}

              <div className="space-y-2 rounded-xl border border-white/[0.06] bg-[#1A2233] p-4 text-xs">
                <h4 className="text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                  Ficha de publicación y Staff
                </h4>
                <div className="grid grid-cols-1 gap-2 pt-1 sm:grid-cols-2">
                  <div>
                    <span className="text-[#8A93A6]">Type: </span>
                    <span className="font-medium text-white">{detail.type ?? 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-[#8A93A6]">Year: </span>
                    <span className="font-medium text-white">{detail.year ?? 'N/A'}</span>
                  </div>
                  <div>
                    <span className="text-[#8A93A6]">Completely Scanlated?: </span>
                    <span className="font-medium text-white">{detail.completed ? 'Sí' : 'No'}</span>
                  </div>
                  <div>
                    <span className="text-[#8A93A6]">Licensed (English): </span>
                    <span className="font-medium text-white">{detail.licensed ? 'Sí' : 'No'}</span>
                  </div>
                </div>

                <div className="space-y-1.5 border-t border-white/[0.06] pt-2">
                  <p className="text-[#8A93A6]">
                    Status in Country of Origin:{' '}
                    <span className="text-white">{detail.status || 'Sin especificar'}</span>
                  </p>
                  <p className="text-[#8A93A6]">
                    Author(s):{' '}
                    <span className="text-white">
                      {detail.authorsOnly && detail.authorsOnly.length > 0
                        ? detail.authorsOnly.join(', ')
                        : detail.authors.length > 0
                          ? detail.authors.join(', ')
                          : 'N/A'}
                    </span>
                  </p>
                  {detail.artistsOnly && detail.artistsOnly.length > 0 && (
                    <p className="text-[#8A93A6]">
                      Artist(s): <span className="text-white">{detail.artistsOnly.join(', ')}</span>
                    </p>
                  )}
                  <p className="text-[#8A93A6]">
                    Original Publisher:{' '}
                    <span className="text-white">
                      {detail.originalPublishers && detail.originalPublishers.length > 0
                        ? detail.originalPublishers.join(', ')
                        : detail.publishers.length > 0
                          ? detail.publishers.join(', ')
                          : 'N/A'}
                    </span>
                  </p>
                  <p className="text-[#8A93A6]">
                    Serialized In:{' '}
                    <span className="text-white">
                      {detail.publications.length > 0 ? detail.publications.join(', ') : 'N/A'}
                    </span>
                  </p>
                  {detail.englishPublishers && detail.englishPublishers.length > 0 && (
                    <p className="text-[#8A93A6]">
                      English Publisher: <span className="text-white">{detail.englishPublishers.join(', ')}</span>
                    </p>
                  )}
                  <p className="text-[#8A93A6]">
                    Anime Start/End Chapter:{' '}
                    <span className="text-white">{detail.anime ?? 'N/A'}</span>
                  </p>
                  <p className="text-[#8A93A6]">
                    Groups Scanlating:{' '}
                    <span className="text-[#6EA8FF]">
                      {detail.groups.length > 0 ? detail.groups.join(', ') : 'Ninguno registrado'}
                    </span>
                  </p>
                  {detail.forum && (
                    <p className="text-[#8A93A6]">
                      Forum:{' '}
                      <a
                        href={
                          safeExternalUrl(detail.forum.url) ||
                          `https://www.mangaupdates.com/forum/${detail.forum.id}`
                        }
                        target="_blank"
                        rel="noopener noreferrer"
                        className="text-[#6EA8FF] hover:underline"
                      >
                        {detail.forum.name || `Foro de la serie (#${detail.forum.id})`}
                      </a>
                    </p>
                  )}
                </div>
              </div>

              {detail.genres.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">Genre</h4>
                  <div className="flex flex-wrap gap-1.5">
                    {detail.genres.map((g) => (
                      <span key={g} className="rounded-full bg-[#1A2233] px-2.5 py-1 text-xs text-white">
                        {g}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(detail.categoryDetails?.length || detail.tags.length > 0) && (
                <div>
                  <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                    <Tag className="h-3.5 w-3.5" />
                    Categories ({detail.categoryDetails?.length ?? detail.tags.length})
                  </h4>
                  <div className="flex flex-wrap gap-1.5">
                    {(detail.categoryDetails && detail.categoryDetails.length > 0
                      ? detail.categoryDetails
                      : detail.tags.map((name) => ({ name, votes: 1 }))
                    ).map((cat) => (
                      <span
                        key={cat.name}
                        className="rounded-lg border border-white/[0.06] bg-[#1A2233]/80 px-2.5 py-1 text-[11px] text-[#B8C0D2]"
                      >
                        {cat.name}
                        {cat.votes > 1 ? <span className="ml-1 text-[#6EA8FF]">({cat.votes})</span> : null}
                      </span>
                    ))}
                  </div>
                </div>
              )}

              {(detail.activityStats || detail.listStats || detail.bayesianRating != null) && (
                <div className="space-y-4 rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
                  <h4 className="flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                    <BarChart3 className="h-3.5 w-3.5" />
                    User Rating, Activity & List Stats
                  </h4>

                  {detail.bayesianRating != null && (
                    <div className="rounded-lg bg-[#0B0F1A] p-3 text-xs">
                      <div className="flex items-center justify-between">
                        <span className="text-[#8A93A6]">Bayesian Average</span>
                        <span className="font-bold text-[#FFB800]">
                          {detail.bayesianRating.toFixed(2)} / 10 ({detail.ratingVotes ?? 0} votos)
                        </span>
                      </div>
                      <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#1A2233]">
                        <div
                          className="h-full rounded-full bg-[#FFB800]"
                          style={{ width: `${Math.min(100, Math.max(0, detail.bayesianRating * 10))}%` }}
                        />
                      </div>
                    </div>
                  )}

                  {detail.activityStats && (
                    <div>
                      <p className="mb-1.5 text-[11px] font-semibold text-[#8A93A6]">Activity Stats (Ranking)</p>
                      <div className="grid grid-cols-2 gap-2 sm:grid-cols-5">
                        <ActivityStatCell
                          label="Weekly Pos"
                          current={detail.activityStats.week}
                          previous={detail.activityStats.weekOld}
                        />
                        <ActivityStatCell
                          label="Monthly Pos"
                          current={detail.activityStats.month}
                          previous={detail.activityStats.monthOld}
                        />
                        <ActivityStatCell
                          label="3 Month Pos"
                          current={detail.activityStats.threeMonths}
                          previous={detail.activityStats.threeMonthsOld}
                        />
                        <ActivityStatCell
                          label="6 Month Pos"
                          current={detail.activityStats.sixMonths}
                          previous={detail.activityStats.sixMonthsOld}
                        />
                        <ActivityStatCell
                          label="Year Pos"
                          current={detail.activityStats.year}
                          previous={detail.activityStats.yearOld}
                        />
                      </div>
                    </div>
                  )}

                  {detail.listStats && (
                    <div>
                      <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#8A93A6]">
                        <ListChecks className="h-3.5 w-3.5" />
                        List Stats
                      </p>
                      <div className="grid grid-cols-2 gap-1.5 text-xs sm:grid-cols-3">
                        <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                          Reading: <strong className="text-white">{detail.listStats.reading ?? 0}</strong>
                        </div>
                        <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                          Wish: <strong className="text-white">{detail.listStats.wish ?? 0}</strong>
                        </div>
                        <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                          Completed: <strong className="text-white">{detail.listStats.complete ?? 0}</strong>
                        </div>
                        <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                          Unfinished: <strong className="text-white">{detail.listStats.unfinished ?? 0}</strong>
                        </div>
                        <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                          Custom: <strong className="text-white">{detail.listStats.custom ?? 0}</strong>
                        </div>
                      </div>
                      {detail.lastUpdated && (
                        <p className="mt-2 text-[11px] text-[#8A93A6]">
                          Last Updated: <span className="text-white">{detail.lastUpdated}</span>
                        </p>
                      )}
                    </div>
                  )}
                </div>
              )}

              {visibleRelated.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                    Related Series ({visibleRelated.length})
                  </h4>
                  <div className="space-y-1.5">
                    {visibleRelated.map((rel) => (
                      <button
                        key={`${rel.id}-${rel.relation}`}
                        type="button"
                        onClick={() => onSelectRelated(rel.id)}
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#1A2233] px-3.5 py-2.5 text-left text-xs hover:border-[#2D5BFF]"
                      >
                        <span className="font-semibold text-white">{rel.title}</span>
                        <span className="shrink-0 text-[#6EA8FF]">{rel.relation}</span>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              {recommendations.length > 0 && (
                <div>
                  <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                    <Sparkles className="h-3.5 w-3.5" />
                    Category Recommendations ({recommendations.length})
                  </h4>
                  <div className="flex gap-2.5 overflow-x-auto pb-2 no-scrollbar">
                    {recommendations.slice(0, 15).map((rec) => (
                      <button
                        key={rec.id}
                        type="button"
                        onClick={() => onSelectRelated(rec.id)}
                        className="w-24 shrink-0 text-left transition hover:opacity-90"
                      >
                        <MangaCover url={rec.coverUrl} title={rec.title} className="h-36 w-24" />
                        <p className="mt-1 line-clamp-2 text-[11px] font-medium text-white">{rec.title}</p>
                      </button>
                    ))}
                  </div>
                </div>
              )}

              <div>
                <h4 className="mb-2 flex items-center gap-1.5 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                  <MessageSquare className="h-3.5 w-3.5" />
                  User Comments ({detail.comments.length})
                </h4>
                {detail.comments.length === 0 ? (
                  <p className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4 text-xs text-[#8A93A6]">
                    No hay comentarios registrados todavía en MangaUpdates.
                  </p>
                ) : (
                  <div className="space-y-2">
                    {detail.comments.slice(0, 8).map((c, idx) => (
                      <div key={`${c.author}-${idx}`} className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-3 text-xs">
                        <div className="flex flex-wrap items-center justify-between gap-2">
                          <span className="font-bold text-white">{c.subject || 'Comentario'}</span>
                          <div className="flex items-center gap-2 text-[11px] text-[#8A93A6]">
                            {c.rating != null && (
                              <span className="font-semibold text-[#FFB800]">★ {c.rating}/10</span>
                            )}
                            <span>
                              {c.author} {c.date ? `· ${c.date}` : ''}
                            </span>
                          </div>
                        </div>
                        <p className="mt-1.5 whitespace-pre-line text-white/85">{c.content}</p>
                        {c.useful != null && (
                          <p className="mt-1.5 text-[10px] text-[#8A93A6]">Útil: {c.useful}</p>
                        )}
                      </div>
                    ))}
                  </div>
                )}
              </div>
            </div>
          ) : (
            <div className="mx-auto max-w-2xl space-y-4 pb-10">
              <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 p-4 text-xs text-white">
                <div className="flex items-start gap-2.5">
                  <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-[#F87171]" />
                  <div className="flex-1 space-y-2">
                    <p className="font-bold text-[#FCA5A5]">
                      No se pudo cargar la ficha completa desde MangaUpdates
                      {effectiveSeriesId > 0 ? ` (ID #${effectiveSeriesId})` : ''}
                    </p>
                    <p className="text-white/80">{detailError || 'Error de conexión con la API de MangaUpdates.'}</p>
                    <button
                      type="button"
                      onClick={() => void refetch()}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-[#2D5BFF] px-3 py-1.5 text-xs font-bold text-white"
                    >
                      <RefreshCw className="h-3.5 w-3.5" />
                      Reintentar
                    </button>
                  </div>
                </div>
              </div>

              {preview && (
                <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4">
                  <p className="mb-3 text-[11px] font-semibold uppercase tracking-wider text-[#8A93A6]">
                    Vista previa disponible de la tarjeta
                  </p>
                  <div className="flex gap-4">
                    <MangaCover url={effectiveCover} title={preview.title} className="h-36 w-24 shadow-lg" />
                    <div className="min-w-0 flex-1 space-y-2">
                      <h3 className="text-base font-bold text-white">{preview.title}</h3>
                      <p className="text-xs text-[#8A93A6]">
                        {preview.type ?? 'Serie'}
                        {preview.latestChapter ? ` · Cap. ${preview.latestChapter}` : ''}
                      </p>
                      {preview.bayesianRating != null && (
                        <div className="inline-flex items-center gap-1 rounded-lg bg-[#0B0F1A] px-2 py-1 text-xs font-bold text-[#FFB800]">
                          <Star className="h-3.5 w-3.5 fill-[#FFB800]" />
                          {preview.bayesianRating.toFixed(2)}
                        </div>
                      )}
                      {preview.genres && preview.genres.length > 0 && (
                        <div className="flex flex-wrap gap-1 pt-1">
                          {preview.genres.map((g) => (
                            <span key={g} className="rounded-full bg-[#0B0F1A] px-2 py-0.5 text-[11px] text-white/90">
                              {g}
                            </span>
                          ))}
                        </div>
                      )}
                    </div>
                  </div>
                </div>
              )}
            </div>
          )
        ) : (
          <div className="mx-auto max-w-2xl pb-10">
            <SourcesWorkspace
              seriesId={effectiveSeriesId}
              initialQuery={cleanSearchTitle}
              initialAlternativeTitles={(detail?.alternativeTitles ?? []).slice(0, 4)}
              directSourceManga={directSourceManga}
              installedSources={installedSources}
              settings={settings}
              onUpdateSettings={onUpdateSettings}
              onTogglePin={onTogglePin}
              onOpenSourcesManager={onOpenSourcesManager}
              onOpenReader={onOpenReader}
              onChaptersCountChange={setSourcesChapterCount}
              onSyncReadProgress={onSyncReadProgress}
              onNotify={onNotify}
              openChapterControlSignal={chapterControlSignal}
            />
          </div>
        )}
      </div>
    </div>
  );
}
