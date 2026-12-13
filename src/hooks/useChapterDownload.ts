import { useCallback, useEffect, useMemo, useState } from 'react';
import {
  buildOfflineChapterIds,
  chapterDownloader,
  type DownloadedChapterMetadata,
  type DownloadProgress,
} from '../services/chapter-downloader';
import type { SourceCustomHeaders } from '../types';

export interface UseChapterDownloadOptions {
  mangaId?: string;
  seriesId?: number;
  mangaTitle: string;
  chapterId?: string;
  chapterTitle: string;
  chapterNumber: number;
  sourceId: string;
  sourceName?: string;
  chapterUrl?: string;
  baseUrl?: string;
  customHeaders?: SourceCustomHeaders;
}

export function useChapterDownload(options: UseChapterDownloadOptions) {
  const identityInput = useMemo(
    () => ({
      mangaId: options.mangaId,
      seriesId: options.seriesId,
      mangaTitle: options.mangaTitle,
      sourceId: options.sourceId,
      chapterNumber: options.chapterNumber,
      chapterId: options.chapterId,
      chapterUrl: options.chapterUrl,
    }),
    [
      options.mangaId,
      options.seriesId,
      options.mangaTitle,
      options.sourceId,
      options.chapterNumber,
      options.chapterId,
      options.chapterUrl,
    ],
  );

  const { mangaKey, chapterKey } = useMemo(
    () => buildOfflineChapterIds(identityInput),
    [identityInput],
  );

  const [downloaded, setDownloaded] = useState<boolean>(() =>
    chapterDownloader.isChapterDownloadedSync(identityInput),
  );
  const [metadata, setMetadata] = useState<DownloadedChapterMetadata | null>(null);
  const [progress, setProgress] = useState<DownloadProgress | undefined>(() =>
    chapterDownloader.getProgress(mangaKey, chapterKey),
  );

  const syncFromService = useCallback(async () => {
    setProgress(chapterDownloader.getProgress(mangaKey, chapterKey));
    const found = await chapterDownloader.findLocalChapter(identityInput);
    setDownloaded(Boolean(found));
    setMetadata(found);
  }, [identityInput, mangaKey, chapterKey]);

  useEffect(() => {
    let active = true;
    chapterDownloader.findLocalChapter(identityInput).then((found) => {
      if (!active) return;
      setDownloaded(Boolean(found));
      setMetadata(found);
    });
    setProgress(chapterDownloader.getProgress(mangaKey, chapterKey));

    const unsubscribe = chapterDownloader.subscribe(() => {
      setProgress(chapterDownloader.getProgress(mangaKey, chapterKey));
      void chapterDownloader.findLocalChapter(identityInput).then((found) => {
        if (!active) return;
        setDownloaded(Boolean(found));
        setMetadata(found);
      });
    });

    return () => {
      active = false;
      unsubscribe();
    };
  }, [identityInput, mangaKey, chapterKey]);

  const download = useCallback(
    async (imageUrls?: string[]) => {
      return chapterDownloader.downloadChapter({
        mangaId: options.mangaId,
        seriesId: options.seriesId,
        mangaTitle: options.mangaTitle,
        chapterId: options.chapterId,
        chapterTitle: options.chapterTitle,
        chapterNumber: options.chapterNumber,
        sourceId: options.sourceId,
        sourceName: options.sourceName,
        chapterUrl: options.chapterUrl,
        baseUrl: options.baseUrl,
        customHeaders: options.customHeaders,
        imageUrls,
        onProgress: (p) => setProgress(p),
      });
    },
    [options],
  );

  const cancel = useCallback(() => {
    chapterDownloader.cancelDownload(mangaKey, chapterKey);
  }, [mangaKey, chapterKey]);

  const deleteDownload = useCallback(async () => {
    const targetMangaId = metadata?.mangaId || mangaKey;
    const targetChapterId = metadata?.chapterId || chapterKey;
    await chapterDownloader.deleteChapter(targetMangaId, targetChapterId);
    setDownloaded(false);
    setMetadata(null);
  }, [metadata, mangaKey, chapterKey]);

  const isDownloading =
    progress?.status === 'downloading' || progress?.status === 'resolving';

  return {
    mangaKey,
    chapterKey,
    downloaded,
    metadata,
    progress,
    isDownloading,
    download,
    cancel,
    deleteDownload,
    refresh: syncFromService,
  };
}
