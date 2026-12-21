import { useEffect, useState } from 'react';

export function useImagePreload(src?: string | null) {
  const [loaded, setLoaded] = useState(false);
  const [error, setError] = useState(false);

  useEffect(() => {
    setLoaded(false);
    setError(false);

    if (!src) {
      setError(true);
      return;
    }

    const img = new Image();
    img.referrerPolicy = 'no-referrer';
    img.onload = () => setLoaded(true);
    img.onerror = () => setError(true);
    img.src = src;

    if (img.complete && img.naturalWidth > 0) {
      setLoaded(true);
    }

    return () => {
      img.onload = null;
      img.onerror = null;
    };
  }, [src]);

  return { loaded, error };
}
