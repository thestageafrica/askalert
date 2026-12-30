'use client';

import { useEffect, useState } from 'react';
import { requestNews } from './request-news';

/** The buyer's requests that have a notice they have not read. Reads again when the trigger changes (a path or the unread count). */
export function useRequestNews(trigger?: unknown): readonly string[] {
  const [ids, setIds] = useState<readonly string[]>([]);
  useEffect(() => {
    let cancelled = false;
    void requestNews().then((found) => {
      if (!cancelled && found) setIds(found);
    });
    return () => {
      cancelled = true;
    };
  }, [trigger]);
  return ids;
}
