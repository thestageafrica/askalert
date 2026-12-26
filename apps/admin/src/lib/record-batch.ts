'use client';

import { useEffect, useState } from 'react';

/**
 * Many rows each ask about one record; this asks the server once for all of them.
 * Answers are kept for the life of the page. A failed load is asked again next time.
 */
export function createBatch<T>(load: (ids: string[]) => Promise<Record<string, T> | null>) {
  const known = new Map<string, T | null>();
  const waiting = new Set<string>();
  const listeners = new Set<() => void>();
  let timer: ReturnType<typeof setTimeout> | null = null;

  async function flush() {
    timer = null;
    const ids = [...waiting];
    waiting.clear();
    const found = await load(ids);
    if (!found) return;
    for (const id of ids) known.set(id, found[id] ?? null);
    for (const listener of listeners) listener();
  }

  function ask(ids: ReadonlyArray<string>) {
    for (const id of ids) if (id && !known.has(id)) waiting.add(id);
    if (waiting.size > 0 && !timer) timer = setTimeout(() => void flush(), 0);
  }

  /** What is known about each id so far. */
  function useMany(ids: ReadonlyArray<string | null | undefined>): (id: string | null | undefined) => T | null {
    const [, setVersion] = useState(0);
    const key = ids.filter(Boolean).join(',');
    useEffect(() => {
      const listener = () => setVersion((v) => v + 1);
      listeners.add(listener);
      ask(key ? key.split(',') : []);
      return () => {
        listeners.delete(listener);
      };
    }, [key]);
    return (id) => (id ? (known.get(id) ?? null) : null);
  }

  return { ask, useMany };
}
