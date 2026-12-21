import { useCallback, useRef, useState, type TouchEvent } from 'react';

function getTouchDistance(e: TouchEvent): number | null {
  if (e.touches.length < 2) return null;
  const dx = e.touches[0].clientX - e.touches[1].clientX;
  const dy = e.touches[0].clientY - e.touches[1].clientY;
  return Math.hypot(dx, dy);
}

export function useZoom({
  doubleTapEnabled,
  disabled,
  maxScale = 4,
}: {
  doubleTapEnabled: boolean;
  disabled: boolean;
  maxScale?: number;
}) {
  const [scale, setScale] = useState(1);
  const lastTapRef = useRef(0);
  const pinchStartDistRef = useRef<number | null>(null);
  const pinchStartScaleRef = useRef(1);

  const resetZoom = useCallback(() => {
    setScale(1);
    pinchStartDistRef.current = null;
  }, []);

  const handleDoubleTap = useCallback((): boolean => {
    if (disabled || !doubleTapEnabled) return false;
    const now = Date.now();
    if (now - lastTapRef.current < 300) {
      lastTapRef.current = 0;
      setScale((prev) => (prev > 1.05 ? 1 : 2));
      return true;
    }
    lastTapRef.current = now;
    return false;
  }, [disabled, doubleTapEnabled]);

  const handleDoubleClick = useCallback(() => {
    if (disabled || !doubleTapEnabled) return;
    setScale((prev) => (prev > 1.05 ? 1 : 2));
  }, [disabled, doubleTapEnabled]);

  const handlePinchStart = useCallback(
    (e: TouchEvent) => {
      if (disabled) return;
      const dist = getTouchDistance(e);
      if (dist !== null) {
        pinchStartDistRef.current = dist;
        pinchStartScaleRef.current = scale;
      }
    },
    [disabled, scale],
  );

  const handlePinchMove = useCallback(
    (e: TouchEvent): boolean => {
      if (disabled || pinchStartDistRef.current === null) return false;
      const dist = getTouchDistance(e);
      if (dist === null) return false;
      const next = pinchStartScaleRef.current * (dist / Math.max(1, pinchStartDistRef.current));
      setScale(Math.max(1, Math.min(maxScale, Number(next.toFixed(2)))));
      return true;
    },
    [disabled, maxScale],
  );

  const handlePinchEnd = useCallback(() => {
    pinchStartDistRef.current = null;
  }, []);

  return {
    scale: disabled ? 1 : scale,
    isZoomed: !disabled && scale > 1.05,
    resetZoom,
    handleDoubleTap,
    handleDoubleClick,
    handlePinchStart,
    handlePinchMove,
    handlePinchEnd,
  };
}
