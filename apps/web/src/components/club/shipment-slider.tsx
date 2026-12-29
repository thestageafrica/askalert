'use client';

import { useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { itemHref, type ClubBatch } from '../../lib/app/club';
import { money } from '../../lib/app/usage';
import { ClubPicture } from './club-picture';
import { Countdown, StageChip } from './parts';

const PIXELS_PER_SECOND = 36;
/** After a tap or a swipe the row waits this long before it moves again. */
const REST_MS = 6000;

/** One product, picture first. Every figure is the server's. */
function ShipmentTile({ batch, copy }: { batch: ClubBatch; copy: boolean }) {
  return (
    <article className="group relative flex aspect-[4/5] w-60 flex-col justify-end overflow-hidden rounded-3xl bg-navy-950 text-surface shadow-lg ring-1 ring-border/40 focus-within:ring-2 focus-within:ring-orange-500 lg:w-72">
      <ClubPicture image={batch.cover} alt="" className="absolute inset-0 size-full transition duration-700 motion-safe:group-hover:scale-105" />
      <div aria-hidden className="absolute inset-0 bg-gradient-to-t from-navy-950 via-navy-950/65 via-40% to-transparent" />
      <span className="absolute left-3 top-3"><StageChip stage={batch.stage} /></span>
      <div className="relative space-y-2 p-4">
        <p className="text-xs font-semibold text-surface/80">{batch.category}{batch.demo ? ' · demonstration' : ''}</p>
        <h3 className="line-clamp-2 text-lg font-extrabold leading-tight">
          <Link href={itemHref(batch.id)} tabIndex={copy ? -1 : undefined} className="after:absolute after:inset-0 focus-visible:outline-none">{batch.name}</Link>
        </h3>
        <p><span className="text-2xl font-extrabold tabular-nums text-orange-400">{money(batch.unit_total_minor)}</span> <span className="text-sm text-surface/85">per {batch.unit_label}</span></p>
        {batch.progress ? (
          <div>
            <div aria-hidden className="h-2 overflow-hidden rounded-full bg-surface/25"><div className="h-full rounded-full bg-orange-500" style={{ width: `${batch.progress.percent}%` }} /></div>
            <p className="mt-1 text-xs font-semibold text-surface/90">{batch.progress.units} of {batch.progress.target} {batch.progress.paid ? 'ordered' : 'wanted'}</p>
          </div>
        ) : null}
        {batch.deadline ? <Countdown deadline={batch.deadline} className="text-xs text-surface/90" /> : null}
      </div>
    </article>
  );
}

/**
 * The open shipments, sliding by on their own. It stops under a mouse, a finger or the keyboard, when it is off the screen, with the Pause button,
 * and for anyone whose phone asks for less movement. The second set of tiles only makes the loop: it is hidden from screen readers.
 */
export function ShipmentSlider({ batches }: { batches: readonly ClubBatch[] }) {
  const row = useRef<HTMLUListElement>(null);
  const resting = useRef(false);
  const [paused, setPaused] = useState(false);
  const [loops, setLoops] = useState(false);

  // Slide only when there is more than fits, and only if the person has not asked for less movement.
  useEffect(() => {
    const node = row.current;
    if (!node) return;
    const calm = window.matchMedia('(prefers-reduced-motion: reduce)');
    const measure = () => {
      const first = node.children[0] as HTMLElement | undefined;
      const wide = first ? batches.length * (first.offsetWidth + 16) : 0;
      setLoops(!calm.matches && batches.length > 1 && wide > node.clientWidth);
    };
    measure();
    const watch = new ResizeObserver(measure);
    watch.observe(node);
    calm.addEventListener('change', measure);
    return () => {
      watch.disconnect();
      calm.removeEventListener('change', measure);
    };
  }, [batches.length]);

  useEffect(() => {
    const node = row.current;
    if (!node || !loops || paused) return;
    let frame = 0;
    let last = 0;
    let seen = false;
    let restUntil = 0;
    let at = node.scrollLeft;
    const step = (now: number) => {
      const passed = last ? Math.min(64, now - last) : 0;
      last = now;
      if (resting.current || now < restUntil) at = node.scrollLeft;
      else {
        const half = node.children[batches.length] as HTMLElement | undefined;
        const first = node.children[0] as HTMLElement | undefined;
        const span = half && first ? half.offsetLeft - first.offsetLeft : 0;
        at += (PIXELS_PER_SECOND * passed) / 1000;
        if (span > 0 && at >= span) at -= span;
        node.scrollLeft = at;
      }
      frame = seen ? requestAnimationFrame(step) : 0;
    };
    const eye = new IntersectionObserver(([entry]) => {
      seen = Boolean(entry?.isIntersecting);
      last = 0;
      if (seen && !frame) frame = requestAnimationFrame(step);
    });
    eye.observe(node);
    const touch = () => { restUntil = performance.now() + REST_MS; };
    node.addEventListener('pointerdown', touch);
    node.addEventListener('touchmove', touch, { passive: true });
    node.addEventListener('wheel', touch, { passive: true });
    return () => {
      eye.disconnect();
      cancelAnimationFrame(frame);
      node.removeEventListener('pointerdown', touch);
      node.removeEventListener('touchmove', touch);
      node.removeEventListener('wheel', touch);
    };
  }, [loops, paused, batches.length]);

  return (
    <div>
      <div className="mb-3 flex min-h-11 items-center justify-between gap-3">
        <h3 className="text-base font-extrabold tracking-tight text-foreground lg:text-lg">Shipments you can join</h3>
        <div className="flex items-center gap-1">
          {loops ? (
            <button type="button" onClick={() => setPaused(!paused)} aria-label={paused ? 'Move the shipments again' : 'Stop the shipments moving'} className="flex size-11 items-center justify-center rounded-full text-foreground transition hover:bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              <svg viewBox="0 0 24 24" className="size-5" fill="currentColor" aria-hidden><path d={paused ? 'M8 5v14l11-7L8 5Z' : 'M7 5h3.5v14H7V5Zm6.5 0H17v14h-3.5V5Z'} /></svg>
            </button>
          ) : null}
          <Link href="/app/club/" className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text">See all</Link>
        </div>
      </div>
      <ul ref={row} aria-label="Shipments you can join"
        onPointerEnter={(e) => { if (e.pointerType === 'mouse') resting.current = true; }}
        onPointerLeave={(e) => { if (e.pointerType === 'mouse') resting.current = false; }}
        onFocus={(e) => { if (e.target.matches(':focus-visible')) resting.current = true; }}
        onBlur={() => { resting.current = false; }}
        className="-mx-4 flex gap-4 overflow-x-auto px-4 pb-4 [scrollbar-width:none] lg:mx-0 lg:px-0 [&::-webkit-scrollbar]:hidden">
        {batches.map((batch) => <li key={batch.id} className="shrink-0"><ShipmentTile batch={batch} copy={false} /></li>)}
        {loops ? batches.map((batch) => <li key={`again-${batch.id}`} aria-hidden className="shrink-0"><ShipmentTile batch={batch} copy /></li>) : null}
      </ul>
    </div>
  );
}
