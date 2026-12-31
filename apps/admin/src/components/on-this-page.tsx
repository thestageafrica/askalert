'use client';

import { useEffect, useRef, useState, type ReactNode } from 'react';
import { cn } from '@askalert/ui';

export const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
export const pill = (on: boolean) =>
  cn('inline-flex min-h-11 shrink-0 items-center gap-1.5 rounded-full border px-4 text-sm font-bold transition', FOCUS,
    on ? 'border-orange-400/40 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground hover:bg-surface-subtle');

/** For a long record page: a row of links made from the headings that are on the page now. */
export function OnThisPage({ children }: { children: ReactNode }) {
  const box = useRef<HTMLDivElement | null>(null);
  const [names, setNames] = useState<readonly string[]>([]);
  const headings = () => Array.from(box.current?.querySelectorAll<HTMLElement>('section h2') ?? []).filter((h) => h.offsetParent !== null && (h.textContent ?? '').trim());
  useEffect(() => {
    if (!box.current) return;
    const read = () => {
      const next = headings().map((h) => (h.textContent ?? '').trim());
      setNames((old) => (old.join('\n') === next.join('\n') ? old : next));
    };
    read();
    const watch = new MutationObserver(read);
    watch.observe(box.current, { childList: true, subtree: true });
    return () => watch.disconnect();
  }, []);
  return (
    <div className="space-y-5">
      {names.length > 2 ? (
        <nav aria-label="On this page" className="flex flex-wrap gap-1.5">
          {names.map((name, at) => (
            <button key={`${name}:${at}`} type="button" className={`${pill(false)} max-w-full`} onClick={() => headings()[at]?.closest('section')?.scrollIntoView({ block: 'start', behavior: 'smooth' })}><span className="truncate">{name}</span></button>
          ))}
        </nav>
      ) : null}
      <div ref={box} className="space-y-5 [&_section]:scroll-mt-24">{children}</div>
    </div>
  );
}
