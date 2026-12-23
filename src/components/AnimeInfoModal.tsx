import { useCallback, useEffect, useMemo, useState, type ReactNode } from 'react';
import { useBackButtonLayer } from '../hooks/useBackButton';
import {
  ArrowLeft,
  BarChart3,
  Check,
  Clock,
  ExternalLink,
  ListChecks,
  Loader2,
  MessageSquare,
  Plus,
  RefreshCw,
  Sparkles,
  Tag,
  Tv,
} from 'lucide-react';
import { safeExternalUrl } from '../api';
import type { MangaOrigin } from '../types';
import type { AnimeRecord } from '../types/anime';
import type { AnnAnime } from '../services/ann-api';
import { getAnidbDetails, type AniDbDetailSummary } from '../services/anidb-details';
import { getRichAnimeDetails, type RichAnimeDetails } from '../services/anime-details';
import { formatTypeLabel } from '../services/anime-resolver';
import { animeStore } from '../services/anime-store';
import { anilistAddToList } from '../services/anilist-token';
import { getMalAuthStatus } from '../services/mal-auth';
import { malAddToList, resolveMalIdByTitle } from '../services/mal-list';
import { getMalStats, type MalAnimeStats } from '../services/mal-stats';
import {
  getConfiguredRegion,
  getStreamsInRegion,
  getTmdbKey,
  searchTmdbTvId,
  type StreamProvider,
} from '../services/tmdb-api';
import { readStoredUserSettings } from '../services/user-settings-storage';
import { AnimeStreams } from './AnimeStreams';
import { OriginFlag } from './Common';
import {
  Chip,
  DetailRow,
  ModalHeader,
  ModalHero,
  RecommendationCard,
  Section,
  StatCard,
} from './modal/shared';

type ModalTab = 'info' | 'sources';

interface NavTarget {
  aniListId?: number | null;
  malId?: number | null;
  anidbId?: number | null;
  title: string;
  cover?: string | null;
  format?: string | null;
}

const VALID_ORIGINS = new Set<string>([
  'JP',
  'KR',
  'CN',
  'TW',
  'US',
  'ES',
  'FR',
  'ID',
  'TH',
]);

function toMangaOrigin(raw?: string | null): MangaOrigin {
  const code = (raw || 'JP').trim().toUpperCase();
  return (VALID_ORIGINS.has(code) ? code : 'JP') as MangaOrigin;
}

function formatStatusLabel(raw?: string | null): string {
  if (!raw) return 'Desconocido';
  switch (raw.toUpperCase()) {
    case 'RELEASING':
      return 'En emisión';
    case 'FINISHED':
      return 'Finalizado';
    case 'NOT_YET_RELEASED':
      return 'Próximamente';
    case 'CANCELLED':
      return 'Cancelado';
    case 'HIATUS':
      return 'En pausa';
    default:
      return raw.replace(/_/g, ' ');
  }
}

function formatSeasonLabel(season?: string | null, year?: number | null): string | null {
  if (!season && !year) return null;
  const map: Record<string, string> = {
    WINTER: 'Invierno',
    SPRING: 'Primavera',
    SUMMER: 'Verano',
    FALL: 'Otoño',
  };
  const label = season ? map[season.toUpperCase()] || season : '';
  return [label, year].filter(Boolean).join(' ') || null;
}

function formatUnixDate(unixSec: number): string {
  try {
    return new Date(unixSec * 1000).toLocaleDateString('es-AR', {
      day: '2-digit',
      month: 'short',
      year: 'numeric',
    });
  } catch {
    return '';
  }
}

function formatIsoDate(raw?: string | null): string {
  if (!raw) return 'N/A';
  const d = new Date(raw);
  if (Number.isNaN(d.getTime())) return raw;
  return d.toLocaleDateString('es-AR', {
    day: '2-digit',
    month: 'short',
    year: 'numeric',
  });
}

function formatRankingLabel(r: RichAnimeDetails['rankings'][number]): string {
  const kind = r.type === 'POPULAR' ? 'Popular' : 'Score';
  if (r.allTime) return `All Time (${kind})`;
  if (r.season && r.year) return `${formatSeasonLabel(r.season, r.year)} (${kind})`;
  if (r.year) return `${r.year} (${kind})`;
  return r.context ? r.context : kind;
}

/**
 * Safely renders plain text containing optional Markdown `[label](url)` or raw `https://` links
 * as React nodes without using dangerouslySetInnerHTML.
 */
function renderSafeDescription(text: string): ReactNode[] {
  const pattern = /\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)|(https?:\/\/[^\s<>"')\]]+)/g;
  const nodes: ReactNode[] = [];
  let lastIndex = 0;
  let match: RegExpExecArray | null;
  let key = 0;

  while ((match = pattern.exec(text)) !== null) {
    if (match.index > lastIndex) {
      nodes.push(text.slice(lastIndex, match.index));
    }
    const label = match[1] || match[3];
    const rawUrl = match[2] || match[3];
    const href = safeExternalUrl(rawUrl);
    if (href) {
      nodes.push(
        <a
          key={`lnk-${key++}`}
          href={href}
          target="_blank"
          rel="noopener noreferrer"
          className="text-[#6EA8FF] underline decoration-[#6EA8FF]/40 hover:decoration-[#6EA8FF]"
        >
          {label}
        </a>,
      );
    } else {
      nodes.push(match[0]);
    }
    lastIndex = match.index + match[0].length;
  }

  if (lastIndex < text.length) {
    nodes.push(text.slice(lastIndex));
  }
  return nodes;
}

function SourceLinkCard({
  name,
  subtitle,
  url,
  accentClass = 'text-[#6EA8FF]',
}: {
  name: string;
  subtitle: string;
  url: string;
  accentClass?: string;
}) {
  const safeHref = safeExternalUrl(url);
  if (!safeHref) return null;
  return (
    <a
      href={safeHref}
      target="_blank"
      rel="noopener noreferrer"
      className="flex items-center justify-between gap-3 rounded-xl border border-white/[0.06] bg-[#1A2233] px-4 py-3 transition hover:border-[#2D5BFF]"
    >
      <div className="min-w-0">
        <p className="truncate text-sm font-bold text-white">{name}</p>
        <p className="truncate text-xs text-[#8A93A6]">{subtitle}</p>
      </div>
      <ExternalLink className={`h-4 w-4 shrink-0 ${accentClass}`} />
    </a>
  );
}

export function AnimeInfoModal({
  anime,
  record,
  onClose,
  skipAnnFetch = false,
  externalUrl,
}: {
  anime: AnnAnime;
  record?: AnimeRecord;
  onClose: () => void;
  skipAnnFetch?: boolean;
  externalUrl?: string;
}) {
  const [tab, setTab] = useState<ModalTab>('info');
  const [navStack, setNavStack] = useState<NavTarget[]>([]);
  const [refreshTick, setRefreshTick] = useState(0);

  const handleBackClose = useCallback(() => {
    if (navStack.length > 0) {
      setNavStack((prev) => prev.slice(0, -1));
      return;
    }
    onClose();
  }, [navStack.length, onClose]);

  useBackButtonLayer('modal', true, handleBackClose, 'anime');

  const [details, setDetails] = useState<RichAnimeDetails | null>(null);
  const [malStats, setMalStats] = useState<MalAnimeStats | null>(null);
  const [anidbData, setAnidbData] = useState<AniDbDetailSummary | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState<string | null>(null);

  const [tmdbId, setTmdbId] = useState<number | null>(null);
  const [streams, setStreams] = useState<StreamProvider[]>([]);

  const [adding, setAdding] = useState(false);
  const [syncNotice, setSyncNotice] = useState<string | null>(null);
  const [storeVersion, setStoreVersion] = useState(0);

  const region = getConfiguredRegion();
  const hasTmdbKey = Boolean(getTmdbKey());

  useEffect(() => {
    return animeStore.subscribe(() => setStoreVersion((v) => v + 1));
  }, []);

  const currentNav = navStack.length > 0 ? navStack[navStack.length - 1] : null;
  const isRoot = currentNav === null;

  const targetAniListId = useMemo(() => {
    if (currentNav) return currentNav.aniListId ?? null;
    if (record?.aniListId && record.aniListId > 0) return record.aniListId;
    if (skipAnnFetch && anime.id && /^\d+$/.test(anime.id)) return Number(anime.id);
    return null;
  }, [currentNav, record?.aniListId, skipAnnFetch, anime.id]);

  const targetMalId = useMemo(() => {
    if (currentNav) return currentNav.malId ?? null;
    return record?.malId && record.malId > 0 ? record.malId : null;
  }, [currentNav, record?.malId]);

  const targetAnidbId = useMemo(() => {
    if (currentNav) return currentNav.anidbId ?? null;
    return record?.anidbId && record.anidbId > 0 ? record.anidbId : null;
  }, [currentNav, record?.anidbId]);

  const targetTitle = useMemo(() => {
    if (currentNav) return currentNav.title;
    return record?.title || anime.title;
  }, [currentNav, record?.title, anime.title]);

  // Reset tab & feedback when switching anime inside modal
  useEffect(() => {
    setSyncNotice(null);
    setTab('info');
  }, [targetAniListId, targetMalId, targetTitle]);

  // Fetch AniList + MAL/Jikan + AniDB details
  useEffect(() => {
    let active = true;
    setLoading(true);
    setError(null);
    setDetails(null);
    setMalStats(null);
    setAnidbData(null);

    let earlyMalStarted = false;
    if (targetMalId && targetMalId > 0) {
      earlyMalStarted = true;
      getMalStats(targetMalId)
        .then((stats) => {
          if (active) setMalStats(stats);
        })
        .catch(() => {
          if (active) setMalStats(null);
        });
    }

    getRichAnimeDetails({
      aniListId: targetAniListId,
      malId: targetMalId,
      title: targetTitle,
    })
      .then((res) => {
        if (!active) return;
        setDetails(res);
        if (!res && !isRoot) {
          setError('No se encontraron detalles adicionales para este anime.');
        }

        const resolvedMalId = res?.idMal ?? targetMalId ?? null;
        if (resolvedMalId && (!earlyMalStarted || resolvedMalId !== targetMalId)) {
          getMalStats(resolvedMalId)
            .then((stats) => {
              if (active) setMalStats(stats);
            })
            .catch(() => {
              if (active) setMalStats(null);
            });
        }

        const resolvedAnilistId = res?.id ?? targetAniListId ?? null;
        if (resolvedAnilistId || resolvedMalId || targetAnidbId) {
          getAnidbDetails({
            anilistId: resolvedAnilistId,
            malId: resolvedMalId,
            anidbId: targetAnidbId,
          })
            .then((adb) => {
              if (active) setAnidbData(adb);
            })
            .catch(() => {
              if (active) setAnidbData(null);
            });
        }
      })
      .catch((err) => {
        if (!active) return;
        setError(err instanceof Error ? err.message : 'Error al cargar detalles del anime.');
      })
      .finally(() => {
        if (active) setLoading(false);
      });

    return () => {
      active = false;
    };
  }, [targetAniListId, targetMalId, targetAnidbId, targetTitle, isRoot, refreshTick]);

  // Resolve TMDB streaming providers when key is configured
  useEffect(() => {
    if (!hasTmdbKey) {
      setTmdbId(null);
      setStreams([]);
      return;
    }
    const controller = new AbortController();
    let active = true;
    const lookupTitle = details?.title.english || details?.title.romaji || targetTitle;
    searchTmdbTvId(lookupTitle, controller.signal)
      .then((id) => {
        if (!active) return [];
        setTmdbId(id);
        if (!id) return [];
        return getStreamsInRegion(id, region, controller.signal);
      })
      .then((providers) => {
        if (active) setStreams(providers);
      })
      .catch(() => {
        if (active) {
          setTmdbId(null);
          setStreams([]);
        }
      });
    return () => {
      active = false;
      controller.abort();
    };
  }, [details?.title.english, details?.title.romaji, targetTitle, hasTmdbKey, region]);

  const resolvedAniListId = details?.id ?? targetAniListId ?? null;
  const resolvedMalId = details?.idMal ?? targetMalId ?? null;
  const displayTitle =
    details?.title.english ||
    details?.title.romaji ||
    currentNav?.title ||
    record?.title ||
    anime.title;
  const displayCover =
    details?.coverImage.large ||
    details?.coverImage.medium ||
    currentNav?.cover ||
    (isRoot ? record?.cover ?? anime.coverUrl : null) ||
    null;
  const rawFormat =
    details?.format || currentNav?.format || (isRoot ? record?.type || anime.type : null) || 'TV';
  const typeLabel = formatTypeLabel(rawFormat);
  const yearLabel =
    details?.startYear ??
    details?.seasonYear ??
    (isRoot && record?.startDate ? record.startDate.slice(0, 4) : null) ??
    (isRoot && anime.vintage ? anime.vintage.slice(0, 4) : null) ??
    '—';
  const statusLabel = formatStatusLabel(details?.status);
  const origin = toMangaOrigin(details?.countryOfOrigin ?? (isRoot ? record?.country : null) ?? 'JP');

  // Normalized score on 0–10 scale
  const score =
    (malStats?.mean && malStats.mean > 0 ? malStats.mean : null) ??
    (details?.averageScore && details.averageScore > 0 ? details.averageScore / 10 : null) ??
    (isRoot && record?.score && record.score > 0 ? record.score : null) ??
    (isRoot && anime.rating && anime.rating > 0 ? anime.rating : null);
  const scoreVotes = malStats?.scoredBy ?? null;

  const bestRank =
    malStats?.rank ??
    details?.rankings.find((r) => r.allTime && r.type === 'RATED')?.rank ??
    details?.rankings.find((r) => r.type === 'RATED')?.rank ??
    null;

  // Associated names deduplicated
  const associatedNames = useMemo(() => {
    const raw = [
      details?.title.native,
      details?.title.english,
      details?.title.romaji,
      ...(details?.synonyms ?? []),
    ];
    const seen = new Set<string>();
    const out: string[] = [];
    for (const item of raw) {
      const cleaned = item?.trim();
      if (!cleaned) continue;
      const key = cleaned.toLowerCase();
      if (seen.has(key)) continue;
      seen.add(key);
      out.push(cleaned);
    }
    return out;
  }, [details]);

  // Merge AniList + AniDB recent/upcoming episodes
  const mergedReleases = useMemo(() => {
    const byNum = new Map<
      number,
      { number: number; title?: string; dateLabel: string; source: string; upcoming?: boolean }
    >();

    if (details?.nextAiringEpisode) {
      byNum.set(details.nextAiringEpisode.episode, {
        number: details.nextAiringEpisode.episode,
        dateLabel: formatUnixDate(details.nextAiringEpisode.airingAt),
        source: 'Próximo · AniList',
        upcoming: true,
      });
    }

    for (const ep of details?.recentEpisodes ?? []) {
      if (!byNum.has(ep.number)) {
        byNum.set(ep.number, {
          number: ep.number,
          dateLabel: formatUnixDate(ep.airingAt),
          source: 'AniList',
        });
      }
    }

    for (const ep of anidbData?.recentEpisodes ?? []) {
      const existing = byNum.get(ep.number);
      if (existing) {
        if (!existing.title && ep.title) {
          existing.title = ep.title;
          existing.source = existing.upcoming ? 'Próximo · AniDB' : 'AniList + AniDB';
        }
        if (!existing.dateLabel && ep.airdate) {
          existing.dateLabel = ep.airdate;
        }
      } else {
        byNum.set(ep.number, {
          number: ep.number,
          title: ep.title || undefined,
          dateLabel: ep.airdate || '',
          source: 'AniDB',
        });
      }
    }

    return Array.from(byNum.values())
      .sort((a, b) => b.number - a.number)
      .slice(0, 8);
  }, [details?.nextAiringEpisode, details?.recentEpisodes, anidbData?.recentEpisodes]);

  const latestEpLabel = useMemo(() => {
    if (details?.nextAiringEpisode) {
      return `Próx. Ep. ${details.nextAiringEpisode.episode}`;
    }
    if (mergedReleases.length > 0) {
      return `Últ. Ep. ${mergedReleases[0].number}`;
    }
    if (details?.episodes) {
      return `${details.episodes} eps`;
    }
    return null;
  }, [details?.nextAiringEpisode, details?.episodes, mergedReleases]);

  // List stats (prefer MAL if present, otherwise AniList statusDistribution)
  const listStats = useMemo(() => {
    if (malStats?.stats) {
      return {
        watching: malStats.stats.watching,
        planToWatch: malStats.stats.planToWatch,
        completed: malStats.stats.completed,
        dropped: malStats.stats.dropped,
        onHold: malStats.stats.onHold,
        total: malStats.stats.total,
        source: 'MyAnimeList',
      };
    }
    if (details?.statusDistribution && details.statusDistribution.length > 0) {
      const find = (k: string) =>
        details.statusDistribution.find((s) => s.status.toUpperCase() === k)?.amount ?? 0;
      const watching = find('CURRENT');
      const planToWatch = find('PLANNING');
      const completed = find('COMPLETED');
      const dropped = find('DROPPED');
      const onHold = find('PAUSED');
      const total = watching + planToWatch + completed + dropped + onHold;
      return {
        watching,
        planToWatch,
        completed,
        dropped,
        onHold,
        total,
        source: 'AniList',
      };
    }
    return null;
  }, [malStats?.stats, details?.statusDistribution]);

  const watchersCount = listStats?.watching ?? details?.popularity ?? null;
  const watchersLabel = listStats?.watching ? 'viendo' : 'en listas';

  const studiosLabel =
    details?.studios && details.studios.length > 0
      ? details.studios.join(', ')
      : malStats?.studios && malStats.studios.length > 0
        ? malStats.studios.join(', ')
        : null;
  const producersLabel =
    details?.producers && details.producers.length > 0
      ? details.producers.join(', ')
      : malStats?.producers && malStats.producers.length > 0
        ? malStats.producers.join(', ')
        : null;
  const durationLabel =
    details?.duration != null
      ? `${details.duration} min`
      : malStats?.duration || null;
  const sourceLabel = details?.source || malStats?.source || null;
  const descriptionText =
    details?.description || (isRoot ? record?.synopsis || anime.synopsis : null) || null;
  const genresList =
    details?.genres && details.genres.length > 0
      ? details.genres
      : isRoot
        ? record?.genres ?? anime.genres ?? []
        : [];
  const effectiveStreams =
    streams.length > 0 ? streams : isRoot ? record?.providers ?? [] : [];

  const localStoreId = resolvedAniListId
    ? String(resolvedAniListId)
    : isRoot && anime.id
      ? anime.id
      : '';
  const isInList = useMemo(() => {
    void storeVersion;
    if (!localStoreId) return false;
    return animeStore.has(localStoreId);
  }, [localStoreId, storeVersion]);

  const headerExternalUrl = useMemo(() => {
    if (resolvedAniListId) return `https://anilist.co/anime/${resolvedAniListId}`;
    if (resolvedMalId) return `https://myanimelist.net/anime/${resolvedMalId}`;
    if (isRoot) {
      return (
        safeExternalUrl(externalUrl) ||
        safeExternalUrl(record?.externalUrl) ||
        (!skipAnnFetch && anime.id
          ? `https://www.animenewsnetwork.com/encyclopedia/anime.php?id=${encodeURIComponent(anime.id)}`
          : null)
      );
    }
    return null;
  }, [resolvedAniListId, resolvedMalId, isRoot, externalUrl, record?.externalUrl, skipAnnFetch, anime.id]);

  // Direct links for Fuentes tab
  const kitsuLink = details?.externalLinks.find((l) => l.url.toLowerCase().includes('kitsu.'));
  const anidbExtLink = details?.externalLinks.find((l) => l.url.toLowerCase().includes('anidb.'));
  const anidbHref = anidbData?.aid
    ? `https://anidb.net/anime/${anidbData.aid}`
    : targetAnidbId
      ? `https://anidb.net/anime/${targetAnidbId}`
      : anidbExtLink?.url || null;
  const otherExternalLinks = (details?.externalLinks ?? []).filter((l) => {
    const u = l.url.toLowerCase();
    return (
      !u.includes('anilist.co') &&
      !u.includes('myanimelist.net') &&
      !u.includes('kitsu.') &&
      !u.includes('anidb.')
    );
  });

  const lastUpdatedLabel = malStats?.lastUpdated
    ? formatIsoDate(malStats.lastUpdated)
    : details?.updatedAt
      ? formatUnixDate(details.updatedAt)
      : null;

  const handleNavigate = (target: NavTarget) => {
    setNavStack((prev) => [...prev, target]);
  };

  const handlePopNav = () => {
    setNavStack((prev) => prev.slice(0, -1));
  };

  const handleAddToList = async () => {
    if (!localStoreId || isInList || adding) return;
    setAdding(true);
    setSyncNotice(null);

    animeStore.add({
      id: localStoreId,
      title: displayTitle,
      posterUrl: displayCover,
      country: origin,
      type: rawFormat,
    });

    try {
      const anilistToken = readStoredUserSettings().anilistToken?.trim() || '';
      const malStatus = await getMalAuthStatus();
      const tasks: Promise<void>[] = [];
      const okTargets: string[] = [];
      const failNotes: string[] = [];

      if (anilistToken && resolvedAniListId && resolvedAniListId > 0) {
        tasks.push(
          anilistAddToList(anilistToken, resolvedAniListId, {
            status: 'CURRENT',
            progress: 0,
          }).then((ok) => {
            if (ok) okTargets.push('AniList');
            else failNotes.push('AniList');
          }),
        );
      }

      if (malStatus.connected) {
        tasks.push(
          (async () => {
            let malIdToWrite = resolvedMalId;
            if (!malIdToWrite) {
              malIdToWrite = await resolveMalIdByTitle(displayTitle);
            }
            if (!malIdToWrite) {
              failNotes.push('MAL (sin ID)');
              return;
            }
            const writeRes = await malAddToList(malIdToWrite, {
              status: 'watching',
              progress: 0,
            });
            if (writeRes.ok) okTargets.push('MAL');
            else if (writeRes.status === 403) failNotes.push('MAL (solo lectura)');
            else failNotes.push(`MAL (HTTP ${writeRes.status || '?'})`);
          })(),
        );
      }

      await Promise.all(tasks);
      if (okTargets.length > 0 && failNotes.length === 0) {
        setSyncNotice(`Guardado en ${okTargets.join(' y ')}`);
      } else if (failNotes.length > 0) {
        setSyncNotice(
          `${okTargets.length > 0 ? `Guardado en ${okTargets.join(', ')}. ` : ''}Error en ${failNotes.join(', ')}`,
        );
      } else {
        setSyncNotice('Añadido a tu lista local');
      }
    } catch {
      setSyncNotice('Añadido a tu lista local');
    } finally {
      setAdding(false);
    }
  };

  return (
    <div className="fixed inset-0 z-50 flex flex-col bg-[#0B0F1A]">
      <ModalHeader<ModalTab>
        countryFlag={<OriginFlag origin={origin} />}
        title={displayTitle}
        tabs={[
          { id: 'info', label: 'Información' },
          { id: 'sources', label: 'Fuentes' },
        ]}
        activeTab={tab}
        onTabChange={setTab}
        onClose={onClose}
        actions={
          <>
            <button
              type="button"
              onClick={() => setRefreshTick((t) => t + 1)}
              disabled={loading}
              aria-label="Actualizar ficha"
              title={loading ? 'Actualizando...' : 'Actualizar ficha'}
              className="inline-flex min-h-[36px] items-center gap-1.5 rounded-lg px-2 py-1.5 text-[11px] font-medium text-[#8A93A6] hover:bg-[#1A2233] hover:text-white disabled:opacity-60"
            >
              <RefreshCw className={`h-4 w-4 ${loading ? 'animate-spin text-[#6EA8FF]' : ''}`} />
            </button>
            {headerExternalUrl && (
              <a
                href={headerExternalUrl}
                target="_blank"
                rel="noopener noreferrer"
                aria-label="Abrir ficha externa"
                className="rounded-lg p-1.5 text-[#8A93A6] hover:bg-[#1A2233] hover:text-white"
              >
                <ExternalLink className="h-4 w-4" />
              </a>
            )}
          </>
        }
      />

      <div className="flex-1 overflow-y-auto p-4">
        <div className="mx-auto max-w-2xl space-y-5 pb-10">
          {navStack.length > 0 && (
            <button
              type="button"
              onClick={handlePopNav}
              className="inline-flex items-center gap-1.5 rounded-lg bg-[#1A2233] px-3 py-1.5 text-xs font-semibold text-[#6EA8FF] hover:bg-[#232D42]"
            >
              <ArrowLeft className="h-3.5 w-3.5" />
              Volver a{' '}
              {navStack.length > 1
                ? navStack[navStack.length - 2].title
                : record?.title || anime.title}
            </button>
          )}

          {loading && !details ? (
            <div className="flex flex-col items-center justify-center gap-2 py-16 text-center text-sm text-[#8A93A6]">
              <RefreshCw className="h-5 w-5 animate-spin text-[#6EA8FF]" />
              Cargando ficha completa de {displayTitle}...
            </div>
          ) : tab === 'info' ? (
            <>
              {error && (
                <div className="rounded-xl border border-amber-500/25 bg-amber-500/10 px-3 py-2 text-xs text-amber-200">
                  {error}
                </div>
              )}

              <ModalHero
                cover={displayCover}
                title={displayTitle}
                subtitle={`${typeLabel} · ${yearLabel} · ${statusLabel}`}
                score={score}
                scoreVotes={scoreVotes}
                ranking={bestRank}
                latestLabel={latestEpLabel}
                watchers={watchersCount}
                watchersLabel={watchersLabel}
                actionSlot={
                  <div className="space-y-1.5 pt-1">
                    {isInList ? (
                      <div className="inline-flex items-center gap-1.5 rounded-xl bg-[#1A2233] px-3.5 py-2 text-xs font-bold text-[#34D399]">
                        <Check className="h-3.5 w-3.5" />
                        En Mi Lista
                      </div>
                    ) : (
                      <button
                        type="button"
                        onClick={() => void handleAddToList()}
                        disabled={adding || !localStoreId}
                        className="inline-flex items-center gap-1 rounded-xl bg-[#2D5BFF] px-3.5 py-2 text-xs font-bold text-white transition hover:bg-[#254CE0] disabled:opacity-60"
                      >
                        {adding ? (
                          <Loader2 className="h-3.5 w-3.5 animate-spin" />
                        ) : (
                          <Plus className="h-3.5 w-3.5" />
                        )}
                        Añadir a Mi Lista
                      </button>
                    )}
                    {syncNotice && (
                      <p className="text-[11px] text-[#6EA8FF]">{syncNotice}</p>
                    )}
                  </div>
                }
              />

              <Section title="Descripción">
                <p className="whitespace-pre-line text-sm leading-relaxed text-white/90">
                  {descriptionText
                    ? renderSafeDescription(descriptionText)
                    : 'Sin sinopsis disponible.'}
                </p>
              </Section>

              {associatedNames.length > 0 && (
                <Section title={`Associated Names (${associatedNames.length})`}>
                  <ul className="space-y-1 text-xs text-white/90">
                    {associatedNames.map((alt) => (
                      <li key={alt} className="leading-snug">
                        • {alt}
                      </li>
                    ))}
                  </ul>
                </Section>
              )}

              {mergedReleases.length > 0 && (
                <Section
                  title={`Latest Release(s) (${mergedReleases.length})`}
                  icon={<Clock className="h-3.5 w-3.5" />}
                >
                  <div className="space-y-1.5">
                    {mergedReleases.map((rel) => (
                      <div
                        key={`ep-${rel.number}`}
                        className="flex items-center justify-between gap-2 rounded-lg bg-[#0B0F1A] px-3 py-2 text-xs"
                      >
                        <div className="min-w-0 truncate text-white">
                          <strong className="text-[#6EA8FF]">Ep. {rel.number}</strong>
                          {rel.title ? <span className="ml-1.5 text-white/90">{rel.title}</span> : null}
                          <span className="ml-1.5 text-[10px] text-[#8A93A6]">· {rel.source}</span>
                        </div>
                        <span className="shrink-0 text-[11px] text-[#8A93A6]">
                          {rel.dateLabel || '—'}
                        </span>
                      </div>
                    ))}
                  </div>
                </Section>
              )}

              <Section title="Ficha de Publicación y Staff">
                <div className="grid grid-cols-1 gap-x-6 gap-y-2 sm:grid-cols-2">
                  <DetailRow label="Type" value={typeLabel} />
                  <DetailRow label="Year" value={yearLabel} />
                  <DetailRow label="Status" value={statusLabel} />
                  <DetailRow label="Episodes" value={details?.episodes ?? (isRoot ? record?.episodes ?? anime.episodes : null)} />
                  <DetailRow label="Duration" value={durationLabel} />
                  <DetailRow label="Source" value={sourceLabel} />
                  <DetailRow label="Season" value={formatSeasonLabel(details?.season, details?.seasonYear)} />
                  <DetailRow label="Aired" value={details?.startDate ? `${details.startDate}${details.endDate ? ` → ${details.endDate}` : ''}` : null} />
                </div>
                <div className="mt-2.5 space-y-2 border-t border-white/[0.06] pt-2.5">
                  <DetailRow label="Studios" value={studiosLabel} />
                  <DetailRow label="Producers" value={producersLabel} />
                  <DetailRow label="Rating" value={malStats?.rating} />
                  <DetailRow label="Broadcast" value={malStats?.broadcast} />
                </div>
              </Section>

              {genresList.length > 0 && (
                <Section title="Genre" card={false}>
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {genresList.map((g) => (
                      <Chip key={g} label={g} variant="solid" />
                    ))}
                  </div>
                </Section>
              )}

              {details && details.tags.length > 0 && (
                <Section
                  title={`Categories (${Math.min(details.tags.length, 20)})`}
                  icon={<Tag className="h-3.5 w-3.5" />}
                  card={false}
                >
                  <div className="flex flex-wrap gap-1.5 pt-1">
                    {details.tags.slice(0, 20).map((t) => (
                      <Chip
                        key={t.name}
                        label={t.name}
                        sublabel={t.rank > 0 ? `${t.rank}%` : undefined}
                        variant="outline"
                      />
                    ))}
                  </div>
                </Section>
              )}

              {(score != null || bestRank != null || (details?.rankings.length ?? 0) > 0 || listStats) && (
                <Section
                  title="User Rating, Activity & List Stats"
                  icon={<BarChart3 className="h-3.5 w-3.5" />}
                >
                  <div className="space-y-4">
                    {score != null && (
                      <div className="rounded-lg bg-[#0B0F1A] p-3 text-xs">
                        <div className="flex items-center justify-between gap-2">
                          <span className="text-[#8A93A6]">
                            {malStats?.mean ? 'MAL Score' : 'AniList Average'}
                          </span>
                          <span className="font-bold text-[#FFB800]">
                            {score.toFixed(2)} / 10
                            {scoreVotes != null && scoreVotes > 0
                              ? ` (${scoreVotes.toLocaleString()} votos)`
                              : ''}
                          </span>
                        </div>
                        <div className="mt-2 h-2 overflow-hidden rounded-full bg-[#1A2233]">
                          <div
                            className="h-full rounded-full bg-[#FFB800]"
                            style={{ width: `${Math.min(100, Math.max(0, score * 10))}%` }}
                          />
                        </div>
                      </div>
                    )}

                    {(malStats?.rank != null ||
                      malStats?.popularity != null ||
                      (details?.rankings.length ?? 0) > 0) && (
                      <div>
                        <p className="mb-1.5 text-[11px] font-semibold text-[#8A93A6]">
                          Activity Stats (Ranking)
                        </p>
                        <div className="grid grid-cols-2 gap-2 sm:grid-cols-3">
                          {malStats?.rank != null && (
                            <StatCard label="MAL Rank" value={`#${malStats.rank}`} />
                          )}
                          {malStats?.popularity != null && (
                            <StatCard label="MAL Popularity" value={`#${malStats.popularity}`} />
                          )}
                          {details?.rankings.slice(0, 4).map((r, idx) => (
                            <StatCard
                              key={`${r.type}-${r.context}-${idx}`}
                              label={formatRankingLabel(r)}
                              value={`#${r.rank}`}
                            />
                          ))}
                        </div>
                      </div>
                    )}

                    {listStats && (
                      <div>
                        <p className="mb-1.5 flex items-center gap-1.5 text-[11px] font-semibold text-[#8A93A6]">
                          <ListChecks className="h-3.5 w-3.5" />
                          List Stats ({listStats.source})
                        </p>
                        <div className="grid grid-cols-2 gap-1.5 text-xs sm:grid-cols-3">
                          <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                            Watching:{' '}
                            <strong className="text-white tabular-nums">
                              {listStats.watching.toLocaleString()}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                            Plan to Watch:{' '}
                            <strong className="text-white tabular-nums">
                              {listStats.planToWatch.toLocaleString()}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                            Completed:{' '}
                            <strong className="text-white tabular-nums">
                              {listStats.completed.toLocaleString()}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                            On Hold:{' '}
                            <strong className="text-white tabular-nums">
                              {listStats.onHold.toLocaleString()}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                            Dropped:{' '}
                            <strong className="text-white tabular-nums">
                              {listStats.dropped.toLocaleString()}
                            </strong>
                          </div>
                          <div className="rounded-lg bg-[#0B0F1A] px-2.5 py-1.5 text-[#8A93A6]">
                            Total:{' '}
                            <strong className="text-white tabular-nums">
                              {listStats.total.toLocaleString()}
                            </strong>
                          </div>
                        </div>
                      </div>
                    )}

                    {lastUpdatedLabel && (
                      <p className="text-[11px] text-[#8A93A6]">
                        Last Updated: <span className="text-white">{lastUpdatedLabel}</span>
                      </p>
                    )}
                  </div>
                </Section>
              )}

              {details && details.related.length > 0 && (
                <Section title={`Related Series (${details.related.length})`} card={false}>
                  <div className="space-y-1.5 pt-1">
                    {details.related.map((rel) => (
                      <button
                        key={`${rel.id}-${rel.relation}`}
                        type="button"
                        onClick={() =>
                          handleNavigate({
                            aniListId: rel.id,
                            malId: rel.idMal,
                            title: rel.title,
                            cover: rel.coverUrl,
                            format: rel.format,
                          })
                        }
                        className="flex w-full items-center justify-between gap-2 rounded-xl border border-white/[0.06] bg-[#1A2233] px-3.5 py-2.5 text-left text-xs transition hover:border-[#2D5BFF]"
                      >
                        <span className="truncate font-semibold text-white">{rel.title}</span>
                        <span className="shrink-0 text-[#6EA8FF]">{rel.relation}</span>
                      </button>
                    ))}
                  </div>
                </Section>
              )}

              {details && details.recommendations.length > 0 && (
                <Section
                  title={`Category Recommendations (${details.recommendations.length})`}
                  icon={<Sparkles className="h-3.5 w-3.5" />}
                  card={false}
                >
                  <div className="flex gap-2.5 overflow-x-auto pb-2 pt-1 no-scrollbar">
                    {details.recommendations.map((rec) => (
                      <RecommendationCard
                        key={rec.id}
                        cover={rec.coverUrl}
                        title={rec.title}
                        badge={
                          rec.averageScore
                            ? `★ ${(rec.averageScore / 10).toFixed(1)}`
                            : undefined
                        }
                        onClick={() =>
                          handleNavigate({
                            aniListId: rec.id,
                            malId: rec.idMal,
                            title: rec.title,
                            cover: rec.coverUrl,
                            format: rec.format,
                          })
                        }
                      />
                    ))}
                  </div>
                </Section>
              )}

              <Section
                title="User Comments (0)"
                icon={<MessageSquare className="h-3.5 w-3.5" />}
              >
                <p className="text-xs text-[#8A93A6]">
                  No hay comentarios públicos disponibles desde las APIs de AniList, MAL o AniDB.
                </p>
              </Section>
            </>
          ) : (
            <div className="space-y-5">
              <Section title="Bases de Datos y Fichas Externas" card={false}>
                <div className="space-y-2 pt-1">
                  {resolvedAniListId && (
                    <SourceLinkCard
                      name="AniList"
                      subtitle={`ID #${resolvedAniListId}`}
                      url={`https://anilist.co/anime/${resolvedAniListId}`}
                    />
                  )}
                  {resolvedMalId && (
                    <SourceLinkCard
                      name="MyAnimeList"
                      subtitle={`ID #${resolvedMalId}`}
                      url={`https://myanimelist.net/anime/${resolvedMalId}`}
                    />
                  )}
                  {kitsuLink && (
                    <SourceLinkCard
                      name="Kitsu"
                      subtitle={kitsuLink.url}
                      url={kitsuLink.url}
                    />
                  )}
                  {anidbHref && (
                    <SourceLinkCard
                      name="AniDB"
                      subtitle={anidbData?.aid ? `AID #${anidbData.aid}` : anidbHref}
                      url={anidbHref}
                    />
                  )}
                  {tmdbId && (
                    <SourceLinkCard
                      name="TMDB"
                      subtitle={`TV ID #${tmdbId}`}
                      url={`https://www.themoviedb.org/tv/${tmdbId}`}
                    />
                  )}
                  {!resolvedAniListId && !resolvedMalId && !kitsuLink && !anidbHref && !tmdbId && (
                    <div className="rounded-xl border border-white/[0.06] bg-[#1A2233] p-4 text-xs text-[#8A93A6]">
                      No hay enlaces externos vinculados para este anime.
                    </div>
                  )}
                </div>
              </Section>

              {hasTmdbKey && effectiveStreams.length > 0 && (
                <Section
                  title={`Streaming (${region})`}
                  icon={<Tv className="h-3.5 w-3.5" />}
                  card={false}
                >
                  <div className="pt-1">
                    <AnimeStreams
                      providers={effectiveStreams}
                      region={region}
                      hasTmdbKey={hasTmdbKey}
                    />
                  </div>
                </Section>
              )}

              {otherExternalLinks.length > 0 && (
                <Section
                  title={`Otros Enlaces (${otherExternalLinks.length})`}
                  card={false}
                >
                  <div className="space-y-2 pt-1">
                    {otherExternalLinks.slice(0, 12).map((link) => (
                      <SourceLinkCard
                        key={link.url}
                        name={link.site}
                        subtitle={link.url}
                        url={link.url}
                      />
                    ))}
                  </div>
                </Section>
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
