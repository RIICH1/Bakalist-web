import type { ReaderSettings } from '../../services/reader-settings';
import { PagedReader } from './PagedReader';
import { VerticalPagedReader } from './VerticalPagedReader';
import { WebtoonReader, type ChapterBlock } from './WebtoonReader';

interface ReaderPageContainerProps {
  settings: ReaderSettings;
  blocks: ChapterBlock[];
  activeBlockIdx: number;
  currentPage: number;
  seekSignal: number;
  restoreSignal?: number;
  loadingMore: boolean;
  hasMoreChapters: boolean;
  hasPrevChapter?: boolean;
  failedPages: Record<string, boolean>;
  pageRetries: Record<string, number>;
  getPageSrc: (block: ChapterBlock, rawSrc: string, idx: number) => string;
  getPageReferer: (block: ChapterBlock, rawSrc: string) => string | undefined;
  onPageError: (block: ChapterBlock, rawSrc: string, idx: number) => void;
  onRetryPage: (block: ChapterBlock, idx: number) => void;
  onVisibleBlockPage: (blockIdx: number, pageIdx: number) => void;
  onBlockPassed: (block: ChapterBlock) => void;
  onReachEnd: () => void;
  onNextChapter?: () => void;
  onPrevChapter?: () => void;
  onReachEndChange: (atEnd: boolean) => void;
  onToggleToolbar: () => void;
}

export function ReaderPageContainer({
  settings,
  blocks,
  activeBlockIdx,
  currentPage,
  seekSignal,
  restoreSignal = 0,
  loadingMore,
  hasMoreChapters,
  hasPrevChapter = false,
  failedPages,
  pageRetries,
  getPageSrc,
  getPageReferer,
  onPageError,
  onRetryPage,
  onVisibleBlockPage,
  onBlockPassed,
  onReachEnd,
  onNextChapter,
  onPrevChapter,
  onReachEndChange,
  onToggleToolbar,
}: ReaderPageContainerProps) {
  const sidePaddingPct = Math.round((settings.sidePadding / 100) * 35);
  const activeBlock = blocks[activeBlockIdx] ?? blocks[0];
  if (!activeBlock) return null;

  // Map composite page keys back to numeric index for single-chapter paged modes
  const singleFailed: Record<number, boolean> = {};
  const singleRetries: Record<number, number> = {};
  const prefix = `${activeBlock.chapterKey}::`;
  for (const [k, v] of Object.entries(failedPages)) {
    if (k.startsWith(prefix)) singleFailed[Number(k.slice(prefix.length))] = v;
  }
  for (const [k, v] of Object.entries(pageRetries)) {
    if (k.startsWith(prefix)) singleRetries[Number(k.slice(prefix.length))] = v;
  }

  switch (settings.readingMode) {
    case 'ltr':
      return (
        <PagedReader
          pages={activeBlock.pages}
          direction="ltr"
          currentPage={currentPage}
          touchZones={settings.touchZones}
          invertTouchZones={settings.invertTouchZones}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={activeBlock.sourceName}
          failedPages={singleFailed}
          pageRetries={singleRetries}
          getPageSrc={(rawSrc, idx) => getPageSrc(activeBlock, rawSrc, idx)}
          getPageReferer={(rawSrc) => getPageReferer(activeBlock, rawSrc)}
          onPageError={(rawSrc, idx) => onPageError(activeBlock, rawSrc, idx)}
          onRetryPage={(idx) => onRetryPage(activeBlock, idx)}
          onPageChange={(page) => onVisibleBlockPage(activeBlockIdx, page)}
          onNextChapter={onNextChapter}
          onPrevChapter={onPrevChapter}
          hasNextChapter={hasMoreChapters}
          hasPrevChapter={hasPrevChapter}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'rtl':
      return (
        <PagedReader
          pages={activeBlock.pages}
          direction="rtl"
          currentPage={currentPage}
          touchZones={settings.touchZones}
          invertTouchZones={settings.invertTouchZones}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={activeBlock.sourceName}
          failedPages={singleFailed}
          pageRetries={singleRetries}
          getPageSrc={(rawSrc, idx) => getPageSrc(activeBlock, rawSrc, idx)}
          getPageReferer={(rawSrc) => getPageReferer(activeBlock, rawSrc)}
          onPageError={(rawSrc, idx) => onPageError(activeBlock, rawSrc, idx)}
          onRetryPage={(idx) => onRetryPage(activeBlock, idx)}
          onPageChange={(page) => onVisibleBlockPage(activeBlockIdx, page)}
          onNextChapter={onNextChapter}
          onPrevChapter={onPrevChapter}
          hasNextChapter={hasMoreChapters}
          hasPrevChapter={hasPrevChapter}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'vertical':
      return (
        <VerticalPagedReader
          pages={activeBlock.pages}
          currentPage={currentPage}
          seekSignal={seekSignal}
          restoreSignal={restoreSignal}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={activeBlock.sourceName}
          failedPages={singleFailed}
          pageRetries={singleRetries}
          getPageSrc={(rawSrc, idx) => getPageSrc(activeBlock, rawSrc, idx)}
          getPageReferer={(rawSrc) => getPageReferer(activeBlock, rawSrc)}
          onPageError={(rawSrc, idx) => onPageError(activeBlock, rawSrc, idx)}
          onRetryPage={(idx) => onRetryPage(activeBlock, idx)}
          onVisiblePageChange={(page) => onVisibleBlockPage(activeBlockIdx, page)}
          onReachEndChange={onReachEndChange}
          onNextChapter={onNextChapter}
          hasNextChapter={hasMoreChapters}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'webtoon-divided':
      return (
        <WebtoonReader
          blocks={blocks}
          gap={16}
          activeBlockIdx={activeBlockIdx}
          currentPage={currentPage}
          seekSignal={seekSignal}
          restoreSignal={restoreSignal}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          loadingMore={loadingMore}
          hasMoreChapters={hasMoreChapters}
          failedPages={failedPages}
          pageRetries={pageRetries}
          getPageSrc={getPageSrc}
          getPageReferer={getPageReferer}
          onPageError={onPageError}
          onRetryPage={onRetryPage}
          onVisibleBlockPage={onVisibleBlockPage}
          onBlockPassed={onBlockPassed}
          onReachEnd={onReachEnd}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'webtoon':
    case 'original':
    default:
      return (
        <WebtoonReader
          blocks={blocks}
          gap={0}
          activeBlockIdx={activeBlockIdx}
          currentPage={currentPage}
          seekSignal={seekSignal}
          restoreSignal={restoreSignal}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          loadingMore={loadingMore}
          hasMoreChapters={hasMoreChapters}
          failedPages={failedPages}
          pageRetries={pageRetries}
          getPageSrc={getPageSrc}
          getPageReferer={getPageReferer}
          onPageError={onPageError}
          onRetryPage={onRetryPage}
          onVisibleBlockPage={onVisibleBlockPage}
          onBlockPassed={onBlockPassed}
          onReachEnd={onReachEnd}
          onToggleToolbar={onToggleToolbar}
        />
      );
  }
}
