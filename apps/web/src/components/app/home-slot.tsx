'use client';

import { useEffect, useLayoutEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@askalert/ui';

const KEY = 'aa_home_space';
/** After this the part is taken to have nothing to show, and its place closes. */
const GIVE_UP_MS = 6000;

function kept(): Record<string, number> {
  try {
    const value: unknown = JSON.parse(window.localStorage.getItem(KEY) ?? '{}');
    return value && typeof value === 'object' ? (value as Record<string, number>) : {};
  } catch {
    return {};
  }
}

/**
 * Keeps the place of a part of the home screen that comes from the server a moment later, at the height it had last time on this phone, so
 * nothing below it jumps. Only heights are stored.
 */
export function HomeSlot({ id, children }: { id: string; children: ReactNode }) {
  const inner = useRef<HTMLDivElement>(null);
  const [space, setSpace] = useState(0);

  useLayoutEffect(() => {
    const height = Number(kept()[id]);
    if (inner.current?.offsetHeight === 0 && height > 0 && height < 2000) setSpace(height);
  }, [id]);

  useEffect(() => {
    const node = inner.current;
    if (!node || typeof ResizeObserver === 'undefined') return;
    let seen = false;
    const save = (height: number) => {
      try {
        window.localStorage.setItem(KEY, JSON.stringify({ ...kept(), [id]: Math.round(height) }));
      } catch {
        // A full or blocked store only means the place is not kept next time.
      }
    };
    const watch = new ResizeObserver(() => {
      const height = node.offsetHeight;
      if (height > 0) {
        seen = true;
        setSpace(0);
        save(height);
      } else if (seen) save(0);
    });
    watch.observe(node);
    const timer = window.setTimeout(() => {
      if (!seen) {
        setSpace(0);
        save(0);
      }
    }, GIVE_UP_MS);
    return () => {
      watch.disconnect();
      window.clearTimeout(timer);
    };
  }, [id]);

  return (
    <div className={cn('empty:hidden', space > 0 && 'rounded-3xl bg-card-muted motion-safe:animate-pulse')} style={space > 0 ? { minHeight: space } : undefined}>
      <div ref={inner}>{children}</div>
    </div>
  );
}
