import type { ReaderSettings } from '../../services/reader-settings';
import { PagedReader } from './PagedReader';
import { VerticalPagedReader } from './VerticalPagedReader';
import { WebtoonReader } from './WebtoonReader';

interface ReaderPageContainerProps {
  settings: ReaderSettings;
  pages: string[];
  currentPage: number;
  seekSignal: number;
  restoreSignal?: number;
  sourceName: string;
  failedPages: Record<number, boolean>;
  pageRetries: Record<number, number>;
  getPageSrc: (rawSrc: string, idx: number) => string;
  getPageReferer: (rawSrc: string) => string | undefined;
  onPageError: (rawSrc: string, idx: number) => void;
  onRetryPage: (idx: number) => void;
  onPageChange: (page: number) => void;
  onReachEndChange: (atEnd: boolean) => void;
  onToggleToolbar: () => void;
}

export function ReaderPageContainer({
  settings,
  pages,
  currentPage,
  seekSignal,
  restoreSignal = 0,
  sourceName,
  failedPages,
  pageRetries,
  getPageSrc,
  getPageReferer,
  onPageError,
  onRetryPage,
  onPageChange,
  onReachEndChange,
  onToggleToolbar,
}: ReaderPageContainerProps) {
  const sidePaddingPct = Math.round((settings.sidePadding / 100) * 35);

  switch (settings.readingMode) {
    case 'ltr':
      return (
        <PagedReader
          pages={pages}
          direction="ltr"
          currentPage={currentPage}
          touchZones={settings.touchZones}
          invertTouchZones={settings.invertTouchZones}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={sourceName}
          failedPages={failedPages}
          pageRetries={pageRetries}
          getPageSrc={getPageSrc}
          getPageReferer={getPageReferer}
          onPageError={onPageError}
          onRetryPage={onRetryPage}
          onPageChange={onPageChange}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'rtl':
      return (
        <PagedReader
          pages={pages}
          direction="rtl"
          currentPage={currentPage}
          touchZones={settings.touchZones}
          invertTouchZones={settings.invertTouchZones}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={sourceName}
          failedPages={failedPages}
          pageRetries={pageRetries}
          getPageSrc={getPageSrc}
          getPageReferer={getPageReferer}
          onPageError={onPageError}
          onRetryPage={onRetryPage}
          onPageChange={onPageChange}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'vertical':
      return (
        <VerticalPagedReader
          pages={pages}
          currentPage={currentPage}
          seekSignal={seekSignal}
          restoreSignal={restoreSignal}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={sourceName}
          failedPages={failedPages}
          pageRetries={pageRetries}
          getPageSrc={getPageSrc}
          getPageReferer={getPageReferer}
          onPageError={onPageError}
          onRetryPage={onRetryPage}
          onVisiblePageChange={onPageChange}
          onReachEndChange={onReachEndChange}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'webtoon-divided':
      return (
        <WebtoonReader
          pages={pages}
          gap={16}
          currentPage={currentPage}
          seekSignal={seekSignal}
          restoreSignal={restoreSignal}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={sourceName}
          failedPages={failedPages}
          pageRetries={pageRetries}
          getPageSrc={getPageSrc}
          getPageReferer={getPageReferer}
          onPageError={onPageError}
          onRetryPage={onRetryPage}
          onVisiblePageChange={onPageChange}
          onReachEndChange={onReachEndChange}
          onToggleToolbar={onToggleToolbar}
        />
      );
    case 'webtoon':
    case 'original':
    default:
      return (
        <WebtoonReader
          pages={pages}
          gap={0}
          currentPage={currentPage}
          seekSignal={seekSignal}
          restoreSignal={restoreSignal}
          sidePaddingPct={sidePaddingPct}
          cropBorders={settings.cropBorders}
          doubleTapToZoom={settings.doubleTapToZoom}
          disableZoom={settings.disableZoom}
          sourceName={sourceName}
          failedPages={failedPages}
          pageRetries={pageRetries}
          getPageSrc={getPageSrc}
          getPageReferer={getPageReferer}
          onPageError={onPageError}
          onRetryPage={onRetryPage}
          onVisiblePageChange={onPageChange}
          onReachEndChange={onReachEndChange}
          onToggleToolbar={onToggleToolbar}
        />
      );
  }
}
