import { useCallback, useMemo, useSyncExternalStore } from 'react';
import {
  backgroundSearch,
  type RetrySingleSourceParams,
  type SearchJob,
  type StartBackgroundSearchParams,
} from '../services/background-search';
import type { CatalogSourceItem, SourceCustomHeaders } from '../types';

export function useBackgroundSearch(mangaId: string) {
  useSyncExternalStore(
    backgroundSearch.subscribe,
    backgroundSearch.getSnapshotVersion,
    backgroundSearch.getSnapshotVersion,
  );

  const job = mangaId ? backgroundSearch.getJobByManga(mangaId) : undefined;
  const isSearching = Boolean(job && (job.status === 'running' || job.status === 'pending'));

  const startSearch = useCallback(
    (
      params: Omit<StartBackgroundSearchParams, 'mangaId'>,
    ): SearchJob => {
      return backgroundSearch.startSearch({
        ...params,
        mangaId,
      });
    },
    [mangaId],
  );

  const retrySingleSource = useCallback(
    (params: {
      mangaTitle?: string;
      source: CatalogSourceItem;
      query: string;
      alternativeTitles?: string[];
      customHeaders?: SourceCustomHeaders;
    }) => {
      const payload: RetrySingleSourceParams = {
        mangaId,
        ...params,
      };
      return backgroundSearch.retrySingleSource(payload);
    },
    [mangaId],
  );

  const cancelSearch = useCallback(() => {
    if (!mangaId) return false;
    return backgroundSearch.cancelSearch(job?.id || mangaId);
  }, [job?.id, mangaId]);

  const dismissJob = useCallback(() => {
    if (job?.id) {
      backgroundSearch.dismissJob(job.id);
    }
  }, [job?.id]);

  return {
    job,
    isSearching,
    startSearch,
    retrySingleSource,
    cancelSearch,
    dismissJob,
  };
}

export function useActiveBackgroundSearches() {
  useSyncExternalStore(
    backgroundSearch.subscribe,
    backgroundSearch.getSnapshotVersion,
    backgroundSearch.getSnapshotVersion,
  );

  const activeJobs = backgroundSearch.getActiveJobs();
  const completedJobs = backgroundSearch.getCompletedJobs();
  const allJobs = backgroundSearch.getAllJobs();

  const cancelJob = useCallback((jobId: string) => {
    return backgroundSearch.cancelSearch(jobId);
  }, []);

  const dismissJob = useCallback((jobId: string) => {
    backgroundSearch.dismissJob(jobId);
  }, []);

  return useMemo(
    () => ({
      activeJobs,
      completedJobs,
      allJobs,
      activeCount: activeJobs.length,
      cancelJob,
      dismissJob,
    }),
    [activeJobs, completedJobs, allJobs, cancelJob, dismissJob],
  );
}
