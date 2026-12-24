import { useCallback, useEffect, useState } from 'react';
import { Loader2, Play, RefreshCw, Tv } from 'lucide-react';
import { useSettings } from '../hooks/useSettings';
import { animeStore, type TrackedAnime } from '../services/anime-store';
import { getMalAuthStatus } from '../services/mal-auth';
import {
  computeNextEpisode,
  getMergedAdded,
  incrementMergedProgress,
  type MergedAddedItem,
} from '../services/tracker-sync';
import { addAnimeXP, calculateAnimeXP, updateStreak } from '../services/user-profile';

interface DisplayAnimeEntry {
  key: string;
  title: string;
  cover: string | null;
  progress: number;
  episodes: number | null;
  format?: string;
  mergedItem?: MergedAddedItem;
  localItem?: TrackedAnime;
}

export function AnimeCombatList({
  onNotify,
}: {
  onNotify: (msg: string) => void;
}) {
  const { settings } = useSettings();
  const anilistToken = settings.anilistToken?.trim() || '';

  const [malConnected, setMalConnected] = useState(false);
  const [entries, setEntries] = useState<DisplayAnimeEntry[]>([]);
  const [loading, setLoading] = useState(true);
  const [syncingKey, setSyncingKey] = useState<string | null>(null);
  const [error, setError] = useState<string | null>(null);

  const loadList = useCallback(async () => {
    setLoading(true);
    setError(null);
    try {
      const malStatus = await getMalAuthStatus().catch(() => ({
        connected: false,
      }));
      const isMalConnected = Boolean(malStatus.connected);
      setMalConnected(isMalConnected);

      if (anilistToken || isMalConnected) {
        const result = await getMergedAdded(anilistToken || null, isMalConnected);
        const watching = result.items
          .filter((item) => item.status === 'CURRENT')
          .map<DisplayAnimeEntry>((item) => ({
            key: item.key,
            title: item.rec.title,
            cover: item.rec.cover,
            progress: item.progress,
            episodes: item.episodes,
            format: item.rec.type,
            mergedItem: item,
          }));

        if (watching.length > 0 || result.items.length > 0) {
          setEntries(watching);
          return;
        }
      }

      // Fallback local si no hay trackers conectados o no devolvieron resultados
      const localWatching = animeStore
        .getAll()
        .filter((x) => (x.status || 'watching') === 'watching')
        .map<DisplayAnimeEntry>((x) => ({
          key: `local-${x.id}`,
          title: x.title,
          cover: x.posterUrl,
          progress: Math.max(0, x.progress ?? x.watchedEpisodes.length),
          episodes: x.episodes ?? null,
          format: x.type,
          localItem: x,
        }));
      setEntries(localWatching);
    } catch (err) {
      setError(err instanceof Error ? err.message : 'No se pudo cargar tu lista de anime.');
    } finally {
      setLoading(false);
    }
  }, [anilistToken]);

  useEffect(() => {
    void loadList();
  }, [loadList]);

  useEffect(() => {
    return animeStore.subscribe(() => {
      if (!anilistToken && !malConnected) {
        const localWatching = animeStore
          .getAll()
          .filter((x) => (x.status || 'watching') === 'watching')
          .map<DisplayAnimeEntry>((x) => ({
            key: `local-${x.id}`,
            title: x.title,
            cover: x.posterUrl,
            progress: Math.max(0, x.progress ?? x.watchedEpisodes.length),
            episodes: x.episodes ?? null,
            format: x.type,
            localItem: x,
          }));
        setEntries(localWatching);
      }
    });
  }, [anilistToken, malConnected]);

  const handleWatchEpisode = useCallback(
    async (entry: DisplayAnimeEntry) => {
      if (syncingKey) return;
      const { next: nextEp, reachedEnd } = computeNextEpisode(entry.progress, entry.episodes);
      if (entry.episodes && entry.episodes > 0 && entry.progress >= entry.episodes) {
        onNotify(`✓ ${entry.title} ya está completo`);
        return;
      }

      const xpReward = calculateAnimeXP({ format: entry.format });
      setSyncingKey(entry.key);
      setError(null);
      try {
        let completed = reachedEnd;
        let sequelSuffix = '';

        if (entry.mergedItem) {
          const res = await incrementMergedProgress(
            entry.mergedItem,
            nextEp,
            anilistToken || null,
            malConnected,
          );
          if (!res.anilistOk && !res.malOk) {
            if (res.errors.length > 0) {
              setError(res.errors.join(' · '));
              onNotify(res.errors[0]);
            } else {
              onNotify('No se pudo actualizar el progreso en tus trackers.');
            }
            return;
          }
          completed = res.completed;
          if (res.sequelResult?.added) {
            sequelSuffix = ` · ${res.sequelResult.sequelTitle} agregado a tu lista`;
          }
          setEntries((prev) =>
            completed
              ? prev.filter((x) => x.key !== entry.key)
              : prev.map((x) =>
                  x.key === entry.key && x.mergedItem
                    ? {
                        ...x,
                        progress: res.nextProgress,
                        mergedItem: {
                          ...x.mergedItem,
                          progress: res.nextProgress,
                          status: res.nextStatus,
                        },
                      }
                    : x,
                ),
          );
        } else if (entry.localItem) {
          animeStore.updateMeta(entry.localItem.id, {
            progress: nextEp,
            status: reachedEnd ? 'completed' : 'watching',
          });
          setEntries((prev) =>
            reachedEnd
              ? prev.filter((x) => x.key !== entry.key)
              : prev.map((x) =>
                  x.key === entry.key ? { ...x, progress: nextEp } : x,
                ),
          );
        }

        const { profile, leveledUp } = addAnimeXP(xpReward);
        updateStreak();

        if (leveledUp) {
          onNotify(`🎉 ¡Subiste al nivel ${profile.level}! (+${xpReward} XP)`);
        } else if (completed) {
          onNotify(`✓ ${entry.title} completado · +${xpReward} XP${sequelSuffix}`);
        } else {
          onNotify(`✓ Ep. ${nextEp} visto · +${xpReward} XP`);
        }
      } catch (err) {
        setError(err instanceof Error ? err.message : 'Error al registrar episodio.');
      } finally {
        setSyncingKey(null);
      }
    },
    [anilistToken, malConnected, onNotify, syncingKey],
  );

  return (
    <div className="space-y-3">
      <div className="flex items-center justify-between">
        <h2 className="text-sm font-bold text-white">En emisión / Viendo</h2>
        <button
          type="button"
          onClick={() => void loadList()}
          disabled={loading}
          className="inline-flex items-center gap-1.5 rounded-lg border border-white/10 bg-[#1A2233] px-2.5 py-1.5 text-[11px] font-semibold text-[#A3AFC4] transition hover:text-white disabled:opacity-50"
        >
          <RefreshCw className={`h-3.5 w-3.5 ${loading ? 'animate-spin' : ''}`} />
          Actualizar
        </button>
      </div>

      {error && (
        <div className="rounded-xl border border-[#EF4444]/40 bg-[#EF4444]/10 px-3 py-2 text-xs text-[#FCA5A5]">
          {error}
        </div>
      )}

      {loading ? (
        <div className="flex items-center justify-center rounded-2xl border border-white/[0.06] bg-[#1A2233] py-10 text-xs text-[#8A93A6]">
          <Loader2 className="mr-2 h-4 w-4 animate-spin text-[#8B5CF6]" />
          Cargando tus animes en curso...
        </div>
      ) : entries.length === 0 ? (
        <div className="flex flex-col items-center justify-center rounded-2xl border border-white/[0.06] bg-[#1A2233] px-4 py-10 text-center">
          <Tv className="mb-2 h-7 w-7 text-[#5F6B80]" />
          <p className="text-sm font-semibold text-white">No hay animes en Viendo</p>
          <p className="mt-1 text-xs text-[#8A93A6]">
            Agregá animes a tu lista o conectá AniList / MAL en Cuenta → Settings para ganar XP viendo episodios.
          </p>
        </div>
      ) : (
        <div className="space-y-2.5">
          {entries.map((entry) => {
            const { next: nextEp } = computeNextEpisode(entry.progress, entry.episodes);
            const xpReward = calculateAnimeXP({ format: entry.format });
            const isSyncing = syncingKey === entry.key;

            return (
              <div
                key={entry.key}
                className="flex items-center gap-3.5 rounded-2xl border border-white/[0.06] bg-[#1A2233] p-3.5"
              >
                {entry.cover ? (
                  <img
                    src={entry.cover}
                    alt={entry.title}
                    className="h-24 w-17 shrink-0 rounded-xl bg-[#0B0F1A] object-cover"
                    loading="lazy"
                  />
                ) : (
                  <div className="flex h-24 w-17 shrink-0 items-center justify-center rounded-xl bg-[#0B0F1A] text-[#5F6B80]">
                    <Tv className="h-5 w-5" />
                  </div>
                )}

                <div className="min-w-0 flex-1">
                  <h3 className="line-clamp-2 text-sm font-bold text-white">{entry.title}</h3>
                  <p className="mt-1 text-xs text-[#8A93A6]">
                    Ep. {entry.progress}/{entry.episodes ?? '?'}
                    {entry.format ? ` · ${entry.format}` : ''}
                  </p>
                  <p className="mt-1 text-xs font-semibold text-[#A78BFA]">
                    Próximo: Ep. {nextEp} · +{xpReward} XP
                  </p>
                </div>

                <button
                  type="button"
                  disabled={Boolean(syncingKey)}
                  onClick={() => void handleWatchEpisode(entry)}
                  className="inline-flex shrink-0 items-center gap-1.5 rounded-xl bg-[#8B5CF6] px-3.5 py-2.5 text-xs font-bold text-white transition hover:bg-[#7C3AED] disabled:opacity-50"
                >
                  {isSyncing ? (
                    <Loader2 className="h-3.5 w-3.5 animate-spin" />
                  ) : (
                    <Play className="h-3.5 w-3.5 fill-current" />
                  )}
                  Ver
                </button>
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}
