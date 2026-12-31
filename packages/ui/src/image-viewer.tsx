'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent, type ReactNode } from 'react';
import { cn } from './lib/cn';

export type ViewerImage = {
  id: string;
  alt: string;
  /** Words shown under the photo. */
  caption?: string;
  /** Where it stands, for example "Being checked". */
  status?: string;
  /** A short-lived link, asked for only when the photo is opened. */
  load: () => Promise<string | null>;
};

const SWIPE = 50;
const MAX_ZOOM = 4;
const ROUND = 'flex size-11 shrink-0 items-center justify-center rounded-full bg-surface/15 text-2xl leading-none text-surface transition hover:bg-surface/25 disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** Which image a swipe or arrow leads to. It stops at both ends. */
export const stepTo = (index: number, step: number, count: number): number => Math.min(Math.max(index + step, 0), count - 1);
/** The zoom after two fingers moved from one distance to another. */
export const pinchZoom = (zoom: number, from: number, to: number): number => Math.min(MAX_ZOOM, Math.max(1, from > 0 ? (zoom * to) / from : zoom));

/** The phone's back button closes the viewer and stays on the page. */
function useBackCloses(close: { readonly current: () => void }) {
  const open = useRef(false);
  useEffect(() => {
    let left = false;
    if (!open.current) window.history.pushState({ ...(window.history.state as object | null), photoViewer: true }, '');
    open.current = true;
    const back = () => {
      left = true;
      close.current();
    };
    window.addEventListener('popstate', back);
    return () => {
      window.removeEventListener('popstate', back);
      open.current = false;
      if (left) return;
      // Closed another way: take our own step out of the history. Waits a moment, because React may set the viewer up twice.
      window.setTimeout(() => {
        if (!open.current && (window.history.state as { photoViewer?: boolean } | null)?.photoViewer) window.history.back();
      }, 0);
    };
  }, [close]);
}

/**
 * The one full-screen photo viewer: swipe or arrows to move, two fingers, a double tap or the buttons to zoom, and Close, Escape or the
 * phone's back button to leave. `actions` puts buttons under the photo, for example Approve and Reject.
 */
export function ImageViewer({ images, startId, onClose, actions }: {
  images: readonly ViewerImage[]; startId: string; onClose: () => void; actions?: (image: ViewerImage) => ReactNode;
}) {
  const [index, setIndex] = useState(() => Math.max(0, images.findIndex((i) => i.id === startId)));
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [shown, setShown] = useState<{ id: string; url: string | null } | null>(null);
  const [tries, setTries] = useState(0);
  const dialog = useRef<HTMLDivElement>(null);
  const fingers = useRef(new Map<number, { x: number; y: number }>());
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null);
  const pinch = useRef<{ apart: number; zoom: number } | null>(null);
  const close = useRef(onClose);
  useEffect(() => {
    close.current = onClose;
  });
  useBackCloses(close);
  const at = Math.min(index, images.length - 1);
  const image = images[at];

  const zoomTo = useCallback((next: number) => {
    setZoom(next);
    if (next === 1) setOffset({ x: 0, y: 0 });
  }, []);
  const go = useCallback((step: number) => {
    setIndex((now) => stepTo(now, step, images.length));
    zoomTo(1);
  }, [images.length, zoomTo]);

  const load = image?.load;
  const id = image?.id;
  useEffect(() => {
    let live = true;
    if (load && id) void load().then((url) => live && setShown({ id, url }), () => live && setShown({ id, url: null }));
    return () => {
      live = false;
    };
    // The caller may build new load functions on each render; the picture changes only with its id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id, tries]);

  // Focus moves into the viewer, stays there, and goes back when it closes. The page behind does not scroll.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    const overflow = document.documentElement.style.overflow;
    document.documentElement.style.overflow = 'hidden';
    dialog.current?.querySelector('button')?.focus();
    return () => {
      document.documentElement.style.overflow = overflow;
      before?.focus?.({ preventScroll: true });
    };
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      // Typing a reason in the actions is not a command to the viewer.
      const typing = (event.target as HTMLElement | null)?.matches?.('input, textarea, select');
      if (event.key === 'Escape') {
        event.stopPropagation();
        close.current();
      } else if (event.key === 'ArrowLeft' && !typing) go(-1);
      else if (event.key === 'ArrowRight' && !typing) go(1);
      else if (event.key === 'Tab') {
        const stops = [...(dialog.current?.querySelectorAll<HTMLElement>('button:not(:disabled), input, select, textarea, a[href]') ?? [])];
        const edge = event.shiftKey ? stops[0] : stops[stops.length - 1];
        if (document.activeElement === edge || !dialog.current?.contains(document.activeElement)) {
          event.preventDefault();
          (event.shiftKey ? stops[stops.length - 1] : stops[0])?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey, true);
    return () => window.removeEventListener('keydown', onKey, true);
  }, [go]);

  if (!image) return null;
  const apart = () => {
    const [a, b] = [...fingers.current.values()];
    return a && b ? Math.hypot(a.x - b.x, a.y - b.y) : 0;
  };
  const down = (event: PointerEvent) => {
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (fingers.current.size === 2) {
      pinch.current = { apart: apart(), zoom };
      drag.current = null;
    } else if (fingers.current.size === 1) drag.current = { x: event.clientX, y: event.clientY, from: offset };
  };
  const move = (event: PointerEvent) => {
    if (!fingers.current.has(event.pointerId)) return;
    fingers.current.set(event.pointerId, { x: event.clientX, y: event.clientY });
    if (pinch.current && fingers.current.size === 2) zoomTo(pinchZoom(pinch.current.zoom, pinch.current.apart, apart()));
    else if (drag.current && zoom > 1) setOffset({ x: drag.current.from.x + event.clientX - drag.current.x, y: drag.current.from.y + event.clientY - drag.current.y });
  };
  const up = (event: PointerEvent) => {
    fingers.current.delete(event.pointerId);
    const start = drag.current;
    drag.current = null;
    if (pinch.current) {
      if (fingers.current.size === 0) pinch.current = null;
      return;
    }
    if (!start || zoom > 1 || event.type !== 'pointerup') return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(event.clientY - start.y)) go(dx < 0 ? 1 : -1);
  };
  const url = shown?.id === image.id ? shown.url : undefined;
  const footer = actions?.(image);

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={image.alt} className="fixed inset-0 z-[70] flex flex-col bg-navy-950/95 text-surface">
      <div className="flex items-center justify-between gap-3 px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button type="button" className={ROUND} onClick={onClose} aria-label="Close photo"><span aria-hidden>×</span></button>
        <div className="min-w-0 text-center" aria-live="polite">
          <p className="text-sm font-semibold">{images.length > 1 ? `Photo ${at + 1} of ${images.length}` : 'Photo'}</p>
          {image.status ? <p className="text-xs text-surface/80">{image.status}</p> : null}
        </div>
        <div className="flex gap-2">
          <button type="button" className={ROUND} onClick={() => zoomTo(Math.max(1, zoom - 1))} disabled={zoom <= 1} aria-label="Zoom out"><span aria-hidden>−</span></button>
          <button type="button" className={ROUND} onClick={() => zoomTo(Math.min(MAX_ZOOM, zoom + 1))} disabled={zoom >= MAX_ZOOM} aria-label="Zoom in"><span aria-hidden>+</span></button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 touch-none overflow-hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onPointerCancel={up} onPointerLeave={up} onDoubleClick={() => zoomTo(zoom > 1 ? 1 : 2)}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={image.alt} draggable={false} className="size-full select-none object-contain" onError={() => setShown({ id: image.id, url: null })}
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }} />
        ) : (
          <div className="flex size-full flex-col items-center justify-center gap-3 px-6 text-center">
            <p className={cn('text-sm font-semibold', url === undefined && 'motion-safe:animate-pulse')} role="status">{url === undefined ? 'Loading photo' : 'The photo could not load.'}</p>
            {url === null ? <button type="button" className="min-h-11 rounded-full bg-surface/15 px-5 text-sm font-bold" onClick={() => { setShown(null); setTries((n) => n + 1); }}>Try again</button> : null}
          </div>
        )}
      </div>
      {image.caption ? <p className="px-6 pt-3 text-center text-sm">{image.caption}</p> : null}
      {images.length > 1 ? (
        <div className={cn('flex justify-center gap-6 px-3 pt-2', footer ? 'pb-2' : 'pb-[max(0.75rem,env(safe-area-inset-bottom))]')}>
          <button type="button" className={ROUND} onClick={() => go(-1)} disabled={at === 0} aria-label="Previous photo"><span aria-hidden>‹</span></button>
          <button type="button" className={ROUND} onClick={() => go(1)} disabled={at === images.length - 1} aria-label="Next photo"><span aria-hidden>›</span></button>
        </div>
      ) : null}
      {footer ? <div className="border-t border-surface/15 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-3">{footer}</div> : null}
    </div>
  );
}
