'use client';

import { useRef, useState } from 'react';
import { cn } from '@askalert/ui';
import type { ClubImage } from '../../lib/app/club';
import { clubImageUrl } from '../../lib/app/club-media';
import { ImageViewer, stepTo } from '../chat/image-viewer';
import { ClubPicture } from './club-picture';

const ARROW = 'absolute top-1/2 hidden size-11 -translate-y-1/2 items-center justify-center rounded-full bg-navy-950/75 text-2xl leading-none text-surface transition hover:bg-navy-950 disabled:opacity-30 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 sm:flex';

/** Product pictures: swipe or use the arrows, choose from the strip, and tap to see one full size with zoom. */
export function Carousel({ images, name }: { images: readonly ClubImage[]; name: string }) {
  const [index, setIndex] = useState(0);
  const [open, setOpen] = useState(false);
  const track = useRef<HTMLDivElement>(null);
  if (images.length === 0) return <ClubPicture image={null} className="aspect-square w-full rounded-3xl" />;
  const altOf = (i: number) => images[i]?.alt || `${name}, picture ${i + 1}`;
  const show = (next: number) => {
    setIndex(next);
    const box = track.current;
    box?.scrollTo({ left: next * box.clientWidth, behavior: 'smooth' });
  };

  return (
    <section aria-roledescription="carousel" aria-label={`Pictures of ${name}`} className="space-y-3">
      <div className="relative overflow-hidden rounded-3xl border border-border/60 bg-card-muted">
        <div ref={track} tabIndex={0} role="group" aria-label={`Picture ${index + 1} of ${images.length}. Use the left and right arrow keys to move.`}
          className="flex aspect-square snap-x snap-mandatory overflow-x-auto [scrollbar-width:none] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500 [&::-webkit-scrollbar]:hidden"
          onKeyDown={(event) => {
            if (event.key !== 'ArrowLeft' && event.key !== 'ArrowRight') return;
            event.preventDefault();
            show(stepTo(index, event.key === 'ArrowRight' ? 1 : -1, images.length));
          }}
          onScroll={(event) => {
            const box = event.currentTarget;
            if (box.clientWidth) setIndex(stepTo(Math.round(box.scrollLeft / box.clientWidth), 0, images.length));
          }}>
          {images.map((image, i) => (
            <button key={image.id} type="button" tabIndex={i === index ? 0 : -1} className="size-full shrink-0 cursor-zoom-in snap-center" onClick={() => { setIndex(i); setOpen(true); }} aria-label={`Open full size: ${altOf(i)}`}>
              {/* Only the picture on screen and its neighbours are fetched at full size. */}
              <ClubPicture image={image} alt={altOf(i)} full={Math.abs(i - index) <= 1} className="size-full" />
            </button>
          ))}
        </div>
        {images.length > 1 ? (
          <>
            <button type="button" className={cn(ARROW, 'left-3')} disabled={index === 0} onClick={() => show(index - 1)} aria-label="Previous picture"><span aria-hidden>‹</span></button>
            <button type="button" className={cn(ARROW, 'right-3')} disabled={index === images.length - 1} onClick={() => show(index + 1)} aria-label="Next picture"><span aria-hidden>›</span></button>
            <p className="pointer-events-none absolute bottom-3 right-3 rounded-full bg-navy-950/75 px-3 py-1 text-xs font-bold text-surface" aria-live="polite">{index + 1} / {images.length}</p>
          </>
        ) : null}
      </div>
      {images.length > 1 ? (
        <div className="flex gap-2 overflow-x-auto p-0.5">
          {images.map((image, i) => (
            <button key={image.id} type="button" onClick={() => show(i)} aria-label={`Show ${altOf(i)}`} aria-current={i === index ? 'true' : undefined}
              className={cn('size-16 shrink-0 overflow-hidden rounded-xl border-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', i === index ? 'border-orange-500' : 'border-transparent opacity-75 hover:opacity-100')}>
              <ClubPicture image={image} alt="" className="size-full" />
            </button>
          ))}
        </div>
      ) : null}
      {open ? <Lightbox images={images} startId={images[index]!.id} name={name} onClose={() => setOpen(false)} /> : null}
    </section>
  );
}

function Lightbox({ images, startId, name, onClose }: { images: readonly ClubImage[]; startId: string; name: string; onClose: () => void }) {
  return <ImageViewer startId={startId} onClose={onClose} images={images.map((image, i) => ({ id: image.id, alt: image.alt || `${name}, picture ${i + 1}`, load: () => clubImageUrl(image.path ?? image.thumb) }))} />;
}

/** Small pictures in a row that open full size. A member's own pictures also say when one is still being checked. */
export function ThumbRow({ images, name }: { images: readonly ClubImage[]; name: string }) {
  const [open, setOpen] = useState<string | null>(null);
  const viewable = images.filter((i) => i.path);
  if (images.length === 0) return null;
  return (
    <>
      <ul className="flex flex-wrap gap-2">
        {images.map((image, i) => (
          <li key={image.id} className="w-20">
            {image.path ? (
              <button type="button" className="block size-20 overflow-hidden rounded-xl border border-border/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" onClick={() => setOpen(image.id)} aria-label={`Open ${image.alt || `${name}, picture ${i + 1}`}`}>
                <ClubPicture image={image} alt="" className="size-full" />
              </button>
            ) : null}
            {image.status === 'rejected' ? <p className="mt-1 text-xs font-semibold text-foreground">Not accepted</p> : image.status !== 'clean' ? <p className="mt-1 text-xs text-muted-foreground">Being checked</p> : null}
          </li>
        ))}
      </ul>
      {open ? <Lightbox images={viewable} startId={open} name={name} onClose={() => setOpen(null)} /> : null}
    </>
  );
}
