'use client';

import { useCallback, useEffect, useState } from 'react';
import { getMyProfileAvatar } from './avatar-remote';

/** Loads the approved profile photo for the current app mode (buyer ≠ vendor). */
export function useModeAvatar(mode: 'buyer' | 'vendor') {
  const [photoUrl, setPhotoUrl] = useState<string | null>(null);
  const [ready, setReady] = useState(false);

  const refresh = useCallback(async () => {
    const url = await getMyProfileAvatar(mode);
    setPhotoUrl(url);
    setReady(true);
  }, [mode]);

  useEffect(() => {
    let cancelled = false;
    setReady(false);
    void (async () => {
      const url = await getMyProfileAvatar(mode);
      if (!cancelled) {
        setPhotoUrl(url);
        setReady(true);
      }
    })();
    return () => {
      cancelled = true;
    };
  }, [mode]);

  return { photoUrl, ready, refresh, setPhotoUrl };
}
