import React, { useCallback, useEffect, useMemo, useState } from 'react';
import {
  AlertTriangle,
  ArrowLeft,
  BarChart3,
  BookOpen,
  Clock,
  Download,
  ExternalLink,
  ListChecks,
  MessageSquare,
  Plus,
  Puzzle,
  RefreshCw,
  Search,
  Sparkles,
  Star,
  Tag,
  Users,
  X,
} from 'lucide-react';
import {
  fetchSeriesDetail,
  fetchSourceChapters,
  getCachedCover,
  searchInSource,
} from '../api';
import type {
  AccountSettings,
  CatalogSourceItem,
  ChapterInfo,
  MyListItem,
  SeriesDetail,
  SeriesPreview,
  SourceMangaResult,
} from '../types';
import { ExtensionIcon, MangaCover, OriginFlag } from './Common';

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
  installedSources,
  onOpenSourcesManager,
  onClose,
  onAddToList,
  onIncrementChapter,
  onOpenReader,
  onSelectRelated,
}: {
  seriesId: number;
  preview?: SeriesPreview | null;
  directSourceManga?: SourceMangaResult | null;
  myListItem?: MyListItem;
  settings: AccountSettings;
  installedSources: CatalogSourceItem[];
  onOpenSourcesManager?: (tab?: 'installed' | 'catalog') => void;
  onClose: () => void;
  onAddToList: (detail: SeriesDetail) => void;
  onIncrementChapter: (item: MyListItem) => void;
  onOpenReader: (payload: {
    seriesId: number;
    title: string;
    chapter: number;
    sourceId: string;
    sourceName?: string;
    chapterUrl?: string;
    baseUrl?: string;
  }) => void;
  onSelectRelated: (id: number) => void;
}) {
  const [detail, setDetail] = useState<SeriesDetail | null>(null);
  const [loadingDetail, setLoadingDetail] = useState(true);
  const [detailError, setDetailError] = useState<string | null>(null);
  const [reloadNonce, setReloadNonce] = useState(0);
  const [tab, setTab] = useState<'info' | 'sources'>(directSourceManga ? 'sources' : 'info');

  const availableSources = useMemo<CatalogSourceItem[]>(() => {
    if (
      directSourceManga &&
      !installedSources.some((s) => s.id === directSourceManga.sourceId)
    ) {
      return [
        {
          id: directSourceManga.sourceId,
          name: directSourceManga.sourceName,
          pkg: `direct.${directSourceManga.sourceId}`,
          lang: directSourceManga.lang,
          baseUrl: directSourceManga.baseUrl,
          adapterSupported: true,
          adapterKind: 'generic',
        },
        ...installedSources,
      ];
    }
    return installedSources;
  }, [installedSources, directSourceManga]);

  const [selectedSourceId, setSelectedSourceId] = useState<string>(() => {
    if (directSourceManga?.sourceId) return directSourceManga.sourceId;
    if (settings.preferredSourceId && installedSources.some((s) => s.id === settings.preferredSourceId)) {
      return settings.preferredSourceId;
    }
    return installedSources[0]?.id || '';
  });
  const [chapters, setChapters] = useState<ChapterInfo[]>([]);
  const [matchedManga, setMatchedManga] = useState<SourceMangaResult | null>(directSourceManga ?? null);
  const [chaptersLoading, setChaptersLoading] = useState(false);
  const [chaptersError, setChaptersError] = useState<string | undefined>(undefined);
  const [requiresHeaders, setRequiresHeaders] = useState(false);

  // Manual source search inside tab
  const [manualQuery, setManualQuery] = useState('');
  const [manualSearching, setManualSearching] = useState(false);
  const [manualResults, setManualResults] = useState<SourceMangaResult[] | null>(null);

  useEffect(() => {
    let active = true;
    setLoadingDetail(true);
    setDetail(null);
    setDetailError(null);

    if (directSourceManga) {
      const synthetic: SeriesDetail = {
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
      setDetail(synthetic);
      setManualQuery(directSourceManga.title);
      setLoadingDetail(false);
      return;
    }

    if (preview?.title) {
      setManualQuery(preview.title);
    }

    fetchSeriesDetail(seriesId, preview?.title)
      .then((d) => {
        if (!active) return;
        setDetail(d);
        setManualQuery(d.title);
      })
      .catch((err) => {
        if (!active) return;
        setDetailError(
          err instanceof Error
            ? err.message
            : `No se pudo cargar la ficha desde MangaUpdates.`,
        );
      })
      .finally(() => {
        if (active) setLoadingDetail(false);
      });

    return () => {
      active = false;
    };
  }, [seriesId, directSourceManga, reloadNonce, preview?.title]);

  useEffect(() => {
    if (availableSources.length === 0) {
      setSelectedSourceId('');
      setChapters([]);
      setChaptersError(undefined);
      return;
    }
    const stillValid = availableSources.some((s) => s.id === selectedSourceId);
    if (!stillValid) {
      const preferred = availableSources.find((s) => s.id === settings.preferredSourceId);
      setSelectedSourceId(preferred?.id || availableSources[0].id);
    }
  }, [availableSources, selectedSourceId, settings.preferredSourceId]);

  const effectiveSeriesId = detail?.seriesId || seriesId;
  const effectiveTitle = detail?.title ?? preview?.title ?? (seriesId > 0 ? `Serie #${seriesId}` : 'Ficha de Serie');
  const effectiveCover = detail?.coverUrl ?? preview?.coverUrl ?? getCachedCover(effectiveSeriesId);
  const effectiveOrigin = detail?.origin ?? preview?.origin ?? 'UNKNOWN';

  const selectedSource = useMemo(
    () => availableSources.find((s) => s.id === selectedSourceId) ?? null,
    [availableSources, selectedSourceId],
  );

  const titleCandidates = useMemo(() => {
    const seen = new Set<string>();
    const out: string[] = [];
    const add = (t: string | null | undefined) => {
      const clean = (t ?? '').trim();
      if (!clean || /^Serie #\d+$/.test(clean)) return;
      const key = clean.toLowerCase();
      if (seen.has(key)) return;
      seen.add(key);
      out.push(clean);
    };
    add(detail?.title ?? preview?.title);
    for (const alt of detail?.alternativeTitles ?? []) {
      add(alt);
    }
    return out;
  }, [detail?.title, detail?.alternativeTitles, preview?.title]);

  const loadChapters = useCallback(
    async (srcId: string, overrideMangaUrl?: string) => {
      if (!srcId) return;
      const srcMeta = availableSources.find((s) => s.id === srcId);
      if (!srcMeta) return;
      const searchTitle = detail?.title ?? preview?.title;
      if (!searchTitle) return;
      setChaptersLoading(true);
      setChaptersError(undefined);
      setRequiresHeaders(false);
      setManualResults(null);
      try {
        const res = await fetchSourceChapters({
          seriesId: effectiveSeriesId,
          seriesTitle: searchTitle,
          alternativeTitles: detail?.alternativeTitles ?? [],
          sourceId: srcId,
          baseUrl: srcMeta.baseUrl || (srcId === directSourceManga?.sourceId ? directSourceManga.baseUrl : undefined),
          mangaUrl: overrideMangaUrl,
          customHeaders: settings.sourceHeaders?.[srcId],
        });
        setChapters(res.chapters);
        if (res.matchedManga) setMatchedManga(res.matchedManga);
        setChaptersError(res.error);
        setRequiresHeaders(Boolean(res.requiresHeaders));
      } finally {
        setChaptersLoading(false);
      }
    },
    [detail, preview?.title, effectiveSeriesId, availableSources, directSourceManga, settings.sourceHeaders],
  );

  useEffect(() => {
    if (!selectedSourceId || availableSources.length === 0) return;
    if (!detail && !preview?.title) return;
    if (loadingDetail && !detail) return;
    loadChapters(selectedSourceId, directSourceManga?.sourceId === selectedSourceId ? directSourceManga.url : undefined);
  }, [detail, preview?.title, loadingDetail, selectedSourceId, availableSources.length, directSourceManga, loadChapters]);

  async function runManualSearch(queryToSearch: string) {
    const clean = queryToSearch.trim();
    if (!clean || !selectedSource) return;
    setManualQuery(clean);
    setManualSearching(true);
    setChaptersError(undefined);
    try {
      const res = await searchInSource({
        sourceId: selectedSource.id,
        baseUrl: selectedSource.baseUrl,
        query: clean,
        customHeaders: settings.sourceHeaders?.[selectedSource.id],
      });
      setManualResults(res.results);
      if (res.error) setChaptersError(res.error);
      if (res.requiresHeaders) setRequiresHeaders(true);
    } finally {
      setManualSearching(false);
    }
  }

  function handleManualSearch(e: React.FormEvent) {
    e.preventDefault();
    runManualSearch(manualQuery);
  }

  const recommendations = useMemo(() => {
    const merged = [...(detail?.categoryRecommendations ?? []), ...(detail?.recommendations ?? [])];
    const seen = new Set<number>();
    return merged.filter((r) => {
      if (!r.id || seen.has(r.id)) return false;
      seen.add(r.id);
      return true;
    });
  }, [detail?.categoryRecommendations, detail?.recommendations]);

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0B0F1A]">
      <header className="flex items-center gap-2 border-b border-white/[0.06] bg-[#0B0F1A] px-3 py-3">
        <button type="button" onClick={onClose} className="rounded-lg p-1.5 text-white hover:bg-[#1A2233]">
          <ArrowLeft className="h-5 w-5" />
        </button>
        <div className="flex min-w-0 flex-1 items-center gap-2">
          <OriginFlag origin={effectiveOrigin} />
          <h2 className="truncate text-base font-bold text-white">{effectiveTitle}</h2>
        </div>
        {effectiveSeriesId > 0 && (
          <a
            href={detail?.url || `https://www.mangaupdates.com/series.html?id=${effectiveSeriesId}`}
            target="_blank"
            rel="noreferrer"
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
          className={`py-2.5 text-xs font-semibold ${
            tab === 'sources' ? 'border-b-2 border-[#2D5BFF] text-white' : 'text-[#8A93A6]'
          }`}
        >
          Fuentes ({chapters.length})
        </button>
      </div>

      <div className="flex-1 overflow-y-auto p-4">
        {loadingDetail && !detail ? (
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
                        href={detail.forum.url || `https://www.mangaupdates.com/forum/${detail.forum.id}`}
                        target="_blank"
                        rel="noreferrer"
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

              {detail.related.length > 0 && (
                <div>
                  <h4 className="mb-2 text-xs font-bold uppercase tracking-wider text-[#8A93A6]">
                    Related Series ({detail.related.length})
                  </h4>
                  <div className="space-y-1.5">
                    {detail.related.map((rel) => (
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
                      onClick={() => setReloadNonce((n) => n + 1)}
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
          <div className="mx-auto max-w-2xl space-y-3 pb-10">
            {availableSources.length === 0 ? (
              <div className="flex flex-col items-center justify-center rounded-2xl border border-dashed border-white/10 bg-[#1A2233] px-6 py-12 text-center">
                <Puzzle className="h-10 w-10 text-[#6EA8FF]/80" />
                <p className="mt-3 text-sm font-bold text-white">No hay extensiones instaladas</p>
                <p className="mt-1 max-w-sm text-xs text-[#8A93A6]">
                  Al estilo Mihon, las búsquedas de capítulos consultan únicamente las extensiones que instales desde el catálogo de Keiyoushi.
                </p>
                {onOpenSourcesManager && (
                  <button
                    type="button"
                    onClick={() => onOpenSourcesManager('catalog')}
                    className="mt-4 inline-flex items-center gap-1.5 rounded-xl bg-[#2D5BFF] px-4 py-2.5 text-xs font-bold text-white"
                  >
                    <Download className="h-3.5 w-3.5" />
                    Instalar extensiones desde Keiyoushi
                  </button>
                )}
              </div>
            ) : (
              <>
                <div className="space-y-2.5 rounded-xl border border-white/[0.06] bg-[#1A2233] p-3">
                  <div className="flex flex-wrap items-center gap-2">
                    {selectedSource && (
                      <ExtensionIcon
                        iconUrl={selectedSource.iconUrl}
                        name={selectedSource.name}
                        sourceId={selectedSource.id}
                        size="sm"
                      />
                    )}
                    <select
                      value={selectedSourceId}
                      onChange={(e) => {
                        setMatchedManga(null);
                        setSelectedSourceId(e.target.value);
                      }}
                      className="min-w-0 flex-1 rounded-xl border border-white/10 bg-[#0B0F1A] px-3 py-2 text-xs font-semibold text-white"
                    >
                      {availableSources.map((s) => (
                        <option key={s.id} value={s.id}>
                          {s.name} ({s.lang.toUpperCase()}){s.version ? ` v${s.version}` : ''}
                          {s.adapterKind === 'dedicated' ? ' · Directo' : ''}
                        </option>
                      ))}
                    </select>
                    <button
                      type="button"
                      onClick={() =>
                        loadChapters(
                          selectedSourceId,
                          matchedManga?.sourceId === selectedSourceId ? matchedManga.url : undefined,
                        )
                      }
                      disabled={chaptersLoading}
                      className="inline-flex items-center gap-1 rounded-xl bg-[#2D5BFF] px-3 py-2 text-xs font-semibold text-white"
                    >
                      <RefreshCw className={`h-3.5 w-3.5 ${chaptersLoading ? 'animate-spin' : ''}`} />
                      Recargar
                    </button>
                    {onOpenSourcesManager && (
                      <button
                        type="button"
                        onClick={() => onOpenSourcesManager('installed')}
                        className="rounded-xl bg-[#0B0F1A] px-2.5 py-2 text-xs font-semibold text-[#8A93A6] hover:text-white"
                      >
                        Gestionar
                      </button>
                    )}
                  </div>

                  {selectedSource && (
                    <div className="flex flex-wrap items-center gap-1.5 text-[10px] text-[#8A93A6]">
                      <span>{selectedSource.repoOrigin || 'Keiyoushi'}</span>
                      {selectedSource.version && (
                        <span className="rounded bg-[#0B0F1A] px-1.5 py-0.5 text-[#B8C0D2]">
                          v{selectedSource.version}
                        </span>
                      )}
                      {selectedSource.nsfw === '18+' && (
                        <span className="rounded bg-[#EF4444]/15 px-1.5 py-0.5 font-bold text-[#F87171]">18+</span>
                      )}
                      {selectedSource.nsfw === 'MIXED' && (
                        <span className="rounded bg-[#FFB800]/15 px-1.5 py-0.5 font-bold text-[#FFB800]">Mixed</span>
                      )}
                      {selectedSource.adapterKind === 'dedicated' && (
                        <span className="rounded bg-[#00D68F]/15 px-1.5 py-0.5 font-semibold text-[#00D68F]">
                          Adaptador directo
                        </span>
                      )}
                    </div>
                  )}

                  <form onSubmit={handleManualSearch} className="flex gap-2">
                    <div className="relative flex-1">
                      <Search className="absolute top-2.5 left-2.5 h-3.5 w-3.5 text-[#8A93A6]" />
                      <input
                        type="text"
                        value={manualQuery}
                        onChange={(e) => setManualQuery(e.target.value)}
                        placeholder="Buscar título exacto o alternativo en esta fuente..."
                        className="w-full rounded-xl border border-white/10 bg-[#0B0F1A] py-2 pr-3 pl-8 text-xs text-white"
                      />
                    </div>
                    <button
                      type="submit"
                      disabled={manualSearching}
                      className="rounded-xl bg-[#0B0F1A] px-3 py-2 text-xs font-semibold text-[#6EA8FF] hover:text-white"
                    >
                      {manualSearching ? 'Buscando...' : 'Buscar'}
                    </button>
                  </form>

                  {titleCandidates.length > 0 && (
                    <div className="space-y-1">
                      <p className="text-[10px] font-semibold uppercase tracking-wider text-[#8A93A6]">
                        Buscar rápido con título principal o Associated Names:
                      </p>
                      <div className="flex flex-wrap gap-1.5">
                        {titleCandidates.map((cand) => (
                          <button
                            key={cand}
                            type="button"
                            onClick={() => runManualSearch(cand)}
                            className={`rounded-lg border px-2 py-1 text-[11px] transition ${
                              manualQuery.trim().toLowerCase() === cand.toLowerCase()
                                ? 'border-[#2D5BFF] bg-[#2D5BFF]/20 text-white'
                                : 'border-white/10 bg-[#0B0F1A] text-[#B8C0D2] hover:border-[#2D5BFF] hover:text-white'
                            }`}
                          >
                            {cand}
                          </button>
                        ))}
                      </div>
                    </div>
                  )}

                  {matchedManga && matchedManga.sourceId === selectedSourceId && (
                    <div className="flex items-center justify-between gap-2 rounded-lg bg-[#0B0F1A] px-3 py-1.5 text-[11px]">
                      <span className="truncate text-[#8A93A6]">
                        Vinculado: <strong className="text-white">{matchedManga.title}</strong>
                      </span>
                      <a
                        href={matchedManga.url}
                        target="_blank"
                        rel="noreferrer"
                        className="shrink-0 text-[#6EA8FF] hover:underline"
                      >
                        Web
                      </a>
                    </div>
                  )}
                </div>

                {manualResults && (
                  <div className="space-y-1.5 rounded-xl border border-[#2D5BFF]/30 bg-[#1A2233] p-3">
                    <p className="text-xs font-bold text-white">
                      Resultados en fuente ({manualResults.length}) — elige uno para cargar sus capítulos:
                    </p>
                    {manualResults.length === 0 ? (
                      <p className="text-xs text-[#8A93A6]">
                        Sin coincidencias. Prueba con otro título alternativo o cambia de extensión instalada.
                      </p>
                    ) : (
                      <div className="max-h-56 space-y-1.5 overflow-y-auto">
                        {manualResults.map((r) => (
                          <button
                            key={r.url}
                            type="button"
                            onClick={() => {
                              setMatchedManga(r);
                              loadChapters(selectedSourceId, r.url);
                            }}
                            className="flex w-full items-center gap-2.5 rounded-lg bg-[#0B0F1A] p-2 text-left hover:border hover:border-[#2D5BFF]"
                          >
                            <MangaCover url={r.coverUrl} title={r.title} className="h-12 w-9" />
                            <div className="min-w-0 flex-1">
                              <p className="truncate text-xs font-bold text-white">{r.title}</p>
                              <p className="truncate text-[10px] text-[#8A93A6]">{r.url}</p>
                            </div>
                          </button>
                        ))}
                      </div>
                    )}
                  </div>
                )}

                {chaptersError && (
                  <div className="rounded-xl border border-[#FFB800]/30 bg-[#FFB800]/10 p-3 text-xs text-[#FFB800]">
                    <div className="flex items-start gap-2">
                      <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0" />
                      <div className="flex-1">
                        <p>{chaptersError}</p>
                        {requiresHeaders && (
                          <p className="mt-1 text-[11px] text-white/80">
                            Tip: Configura Referer/Cookie en Gestionar extensiones → Cabeceras o prueba otra extensión instalada.
                          </p>
                        )}
                      </div>
                    </div>
                  </div>
                )}

                {chaptersLoading ? (
                  <div className="flex flex-col items-center justify-center gap-2 py-12 text-center text-xs text-[#8A93A6]">
                    <RefreshCw className="h-5 w-5 animate-spin text-[#6EA8FF]" />
                    Consultando capítulos reales en {selectedSource?.name ?? selectedSourceId}...
                  </div>
                ) : chapters.length === 0 ? (
                  <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-6 text-center text-xs text-[#8A93A6]">
                    No hay capítulos disponibles en {selectedSource?.name ?? 'esta fuente'}. Prueba otro título alternativo arriba o cambia de extensión instalada.
                  </div>
                ) : (
                  chapters.map((ch, idx) => (
                    <button
                      key={`${ch.id || ch.number}-${idx}`}
                      type="button"
                      onClick={() =>
                        onOpenReader({
                          seriesId: effectiveSeriesId,
                          title: effectiveTitle,
                          chapter: ch.number || idx + 1,
                          sourceId: ch.sourceId,
                          sourceName: ch.sourceName,
                          chapterUrl: ch.url,
                          baseUrl: ch.baseUrl,
                        })
                      }
                      className="flex w-full items-center justify-between rounded-xl border border-white/[0.06] bg-[#1A2233] px-4 py-3 text-left transition hover:border-[#2D5BFF]"
                    >
                      <div className="min-w-0 flex-1 pr-3">
                        <p className="truncate text-sm font-bold text-white">{ch.title}</p>
                        <p className="truncate text-xs text-[#8A93A6]">
                          {ch.group} {ch.lang ? `(${ch.lang.toUpperCase()})` : ''} · {ch.date}
                        </p>
                      </div>
                      <BookOpen className="h-4 w-4 shrink-0 text-[#6EA8FF]" />
                    </button>
                  ))
                )}
              </>
            )}
          </div>
        )}
      </div>
    </div>
  );
}
