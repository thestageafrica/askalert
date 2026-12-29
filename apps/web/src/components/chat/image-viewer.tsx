'use client';

import { useCallback, useEffect, useRef, useState, type PointerEvent } from 'react';
import { cn } from '@askalert/ui';

export type ViewerImage = { id: string; alt: string; /** Words shown under the photo. */ caption?: string; load: () => Promise<string | null> };

const SWIPE = 50;
const ROUND = 'flex size-11 items-center justify-center rounded-full bg-surface/15 text-2xl leading-none text-surface transition hover:bg-surface/25 disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** Which image a swipe or arrow leads to. It stops at both ends. */
export const stepTo = (index: number, step: number, count: number): number => Math.min(Math.max(index + step, 0), count - 1);

/** Full-size photos over the page: arrows or swipe to move, buttons or a double tap to zoom, Escape or Close to leave. */
export function ImageViewer({ images, startId, onClose }: { images: readonly ViewerImage[]; startId: string; onClose: () => void }) {
  const [index, setIndex] = useState(() => Math.max(0, images.findIndex((i) => i.id === startId)));
  const [zoom, setZoom] = useState(1);
  const [offset, setOffset] = useState({ x: 0, y: 0 });
  const [shown, setShown] = useState<{ id: string; url: string | null } | null>(null);
  const dialog = useRef<HTMLDivElement>(null);
  const drag = useRef<{ x: number; y: number; from: { x: number; y: number } } | null>(null);
  const image = images[index];

  const go = useCallback((step: number) => {
    setIndex((now) => stepTo(now, step, images.length));
    setZoom(1);
    setOffset({ x: 0, y: 0 });
  }, [images.length]);
  const zoomTo = (next: number) => {
    setZoom(next);
    if (next === 1) setOffset({ x: 0, y: 0 });
  };

  const load = image?.load;
  const id = image?.id;
  useEffect(() => {
    let live = true;
    if (load && id) void load().then((url) => live && setShown({ id, url }));
    return () => {
      live = false;
    };
    // The caller may build new load functions on each render; the picture changes only with its id.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [id]);

  // Focus moves into the viewer, stays there, and goes back when it closes.
  useEffect(() => {
    const before = document.activeElement as HTMLElement | null;
    dialog.current?.querySelector('button')?.focus();
    return () => before?.focus?.();
  }, []);
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
      else if (event.key === 'ArrowLeft') go(-1);
      else if (event.key === 'ArrowRight') go(1);
      else if (event.key === 'Tab') {
        const buttons = [...(dialog.current?.querySelectorAll<HTMLButtonElement>('button:not(:disabled)') ?? [])];
        const edge = event.shiftKey ? buttons[0] : buttons[buttons.length - 1];
        if (document.activeElement === edge) {
          event.preventDefault();
          (event.shiftKey ? buttons[buttons.length - 1] : buttons[0])?.focus();
        }
      }
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [go, onClose]);

  if (!image) return null;
  const down = (event: PointerEvent) => {
    drag.current = { x: event.clientX, y: event.clientY, from: offset };
  };
  const move = (event: PointerEvent) => {
    if (drag.current && zoom > 1) setOffset({ x: drag.current.from.x + event.clientX - drag.current.x, y: drag.current.from.y + event.clientY - drag.current.y });
  };
  const up = (event: PointerEvent) => {
    const start = drag.current;
    drag.current = null;
    if (!start || zoom > 1) return;
    const dx = event.clientX - start.x;
    if (Math.abs(dx) > SWIPE && Math.abs(dx) > Math.abs(event.clientY - start.y)) go(dx < 0 ? 1 : -1);
  };
  const url = shown?.id === image.id ? shown.url : undefined;

  return (
    <div ref={dialog} role="dialog" aria-modal="true" aria-label={image.alt} className="fixed inset-0 z-50 flex flex-col bg-navy-950/95 text-surface">
      <div className="flex items-center justify-between gap-3 px-3 pb-2 pt-[max(0.75rem,env(safe-area-inset-top))]">
        <button type="button" className={ROUND} onClick={onClose} aria-label="Close photo"><span aria-hidden>×</span></button>
        <p className="text-sm font-semibold" aria-live="polite">{images.length > 1 ? `Photo ${index + 1} of ${images.length}` : 'Photo'}</p>
        <div className="flex gap-2">
          <button type="button" className={ROUND} onClick={() => zoomTo(Math.max(1, zoom - 1))} disabled={zoom <= 1} aria-label="Zoom out"><span aria-hidden>−</span></button>
          <button type="button" className={ROUND} onClick={() => zoomTo(Math.min(4, zoom + 1))} disabled={zoom >= 4} aria-label="Zoom in"><span aria-hidden>+</span></button>
        </div>
      </div>
      <div className="relative min-h-0 flex-1 touch-none overflow-hidden" onPointerDown={down} onPointerMove={move} onPointerUp={up} onDoubleClick={() => zoomTo(zoom > 1 ? 1 : 2)}>
        {url ? (
          // eslint-disable-next-line @next/next/no-img-element
          <img src={url} alt={image.alt} draggable={false} className="size-full select-none object-contain motion-safe:transition-transform"
            style={{ transform: `translate(${offset.x}px, ${offset.y}px) scale(${zoom})` }} />
        ) : (
          <p className={cn('flex size-full items-center justify-center text-sm font-semibold', url === undefined && 'motion-safe:animate-pulse')} role="status">
            {url === undefined ? 'Loading photo' : 'The photo could not load.'}
          </p>
        )}
      </div>
      {image.caption ? <p className="px-6 pt-3 text-center text-sm">{image.caption}</p> : null}
      {images.length > 1 ? (
        <div className="flex justify-center gap-6 px-3 pb-[max(0.75rem,env(safe-area-inset-bottom))] pt-2">
          <button type="button" className={ROUND} onClick={() => go(-1)} disabled={index === 0} aria-label="Previous photo"><span aria-hidden>‹</span></button>
          <button type="button" className={ROUND} onClick={() => go(1)} disabled={index === images.length - 1} aria-label="Next photo"><span aria-hidden>›</span></button>
        </div>
      ) : null}
    </div>
  );
}
