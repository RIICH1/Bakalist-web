import type { MouseEvent } from 'react';
import type { ReaderInvertTouchZones, ReaderTouchZones } from '../../services/reader-settings';

interface TouchZonesProps {
  currentPage: number;
  totalPages: number;
  direction: 'ltr' | 'rtl';
  zones: ReaderTouchZones;
  invert?: ReaderInvertTouchZones;
  hasNextChapter?: boolean;
  hasPrevChapter?: boolean;
  onPageChange: (nextPage: number) => void;
  onNextChapter?: () => void;
  onPrevChapter?: () => void;
  onToggleToolbar: () => void;
}

export function TouchZones({
  currentPage,
  totalPages,
  direction,
  zones,
  invert = 'none',
  hasNextChapter = false,
  hasPrevChapter = false,
  onPageChange,
  onNextChapter,
  onPrevChapter,
  onToggleToolbar,
}: TouchZonesProps) {
  const invertH = invert === 'horizontal' || invert === 'both';
  const invertV = invert === 'vertical' || invert === 'both';

  const applyStep = (step: 'prev' | 'next', axis: 'h' | 'v') => {
    const shouldFlip = (axis === 'h' && invertH) || (axis === 'v' && invertV);
    const effective = shouldFlip ? (step === 'next' ? 'prev' : 'next') : step;
    const target = effective === 'next' ? currentPage + 1 : currentPage - 1;
    if (target >= 0 && target < totalPages) {
      onPageChange(target);
    } else if (effective === 'next' && target >= totalPages && hasNextChapter && onNextChapter) {
      onNextChapter();
    } else if (effective === 'prev' && target < 0 && hasPrevChapter && onPrevChapter) {
      onPrevChapter();
    }
  };

  const handleClick = (e: MouseEvent<HTMLDivElement>) => {
    if (zones === 'disabled') {
      onToggleToolbar();
      return;
    }

    const rect = e.currentTarget.getBoundingClientRect();
    const relX = (e.clientX - rect.left) / Math.max(1, rect.width);
    const relY = (e.clientY - rect.top) / Math.max(1, rect.height);

    // Edge: only 10% outer borders navigate, middle toggles toolbar
    if (zones === 'edge') {
      if (relX <= 0.1) {
        applyStep(direction === 'rtl' ? 'next' : 'prev', 'h');
      } else if (relX >= 0.9) {
        applyStep(direction === 'rtl' ? 'prev' : 'next', 'h');
      } else {
        onToggleToolbar();
      }
      return;
    }

    // L-shape (Mihon classic): top/left = prev, bottom/right = next, center box = toolbar
    if (zones === 'l-shape') {
      if (relX > 0.3 && relX < 0.7 && relY > 0.3 && relY < 0.7) {
        onToggleToolbar();
        return;
      }
      if (relY < 0.33 && relX < 0.67) {
        applyStep('prev', 'v');
      } else if (relX < 0.33) {
        applyStep('prev', 'h');
      } else {
        applyStep('next', 'h');
      }
      return;
    }

    // Kindle: center-top toggles toolbar, left 25% prev, right 75% next (flipped in RTL)
    if (zones === 'kindle') {
      if (relX > 0.35 && relX < 0.65 && relY > 0.35 && relY < 0.65) {
        onToggleToolbar();
        return;
      }
      if (relX < 0.25) {
        applyStep(direction === 'rtl' ? 'next' : 'prev', 'h');
      } else {
        applyStep(direction === 'rtl' ? 'prev' : 'next', 'h');
      }
      return;
    }

    // rightLeft: strictly left = prev, right = next, thin center = toolbar
    if (zones === 'rightLeft') {
      if (relX > 0.4 && relX < 0.6 && relY > 0.35 && relY < 0.65) {
        onToggleToolbar();
        return;
      }
      if (relX < 0.5) {
        applyStep(direction === 'rtl' ? 'next' : 'prev', 'h');
      } else {
        applyStep(direction === 'rtl' ? 'prev' : 'next', 'h');
      }
      return;
    }

    // Original (Mihon default): 25% side zones navigate, 50% center toggles toolbar
    if (relX < 0.28) {
      applyStep(direction === 'rtl' ? 'next' : 'prev', 'h');
    } else if (relX > 0.72) {
      applyStep(direction === 'rtl' ? 'prev' : 'next', 'h');
    } else {
      onToggleToolbar();
    }
  };

  return (
    <div
      className="absolute inset-0 z-10 cursor-pointer"
      onClick={handleClick}
      aria-hidden="true"
    />
  );
}
