'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { privateFileUrl } from '../../lib/app/media-links';
import { PORTFOLIO_BUCKET, loadWorkPhotos, softMarks, type WorkPhoto } from '../../lib/app/vendor-cards';
import { ImageViewer } from '../chat/image-viewer';
import { EmptyState } from '../app/empty-state';

export const photoAlt = (photo: Pick<WorkPhoto, 'alt' | 'caption'>, n: number): string => softMarks(photo.alt || photo.caption) || `Work done, photo ${n}`;

/** One photo from the private bucket. The space is kept while it loads, so nothing jumps. */
export function WorkPicture({ path, alt, className }: { path: string | null; alt: string; className?: string }) {
  const [url, setUrl] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    setUrl(undefined);
    void privateFileUrl(PORTFOLIO_BUCKET, path).then((found) => live && setUrl(found));
    return () => {
      live = false;
    };
  }, [path]);
  // eslint-disable-next-line @next/next/no-img-element
  if (url) return <img src={url} alt={alt} loading="lazy" draggable={false} className={cn('object-cover', className)} />;
  return <span role="img" aria-label={alt} className={cn('block bg-card-muted', url === undefined && 'motion-safe:animate-pulse', className)} />;
}

export function PhotoGrid({ photos, onOpen }: { photos: readonly WorkPhoto[]; onOpen: (id: string) => void }) {
  return (
    <ul className="grid grid-cols-2 gap-2 sm:grid-cols-3">
      {photos.map((photo, i) => (
        <li key={photo.id}>
          <button type="button" onClick={() => onOpen(photo.id)} aria-label={`Open ${photoAlt(photo, i + 1)}`} className="relative block aspect-square w-full overflow-hidden rounded-2xl border border-border/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
            <WorkPicture path={photo.thumb} alt="" className="size-full" />
            <span className="absolute left-2 top-2 rounded-full bg-navy-950/85 px-2 py-0.5 text-[11px] font-bold text-surface">Work done</span>
          </button>
          {photo.caption ? <p className="mt-1 line-clamp-2 text-xs text-muted-foreground">{softMarks(photo.caption)}</p> : null}
        </li>
      ))}
    </ul>
  );
}

/** A vendor's past work: a page at a time, each photo opening full size with swipe and zoom. */
export function WorkPhotos({ vendorId }: { vendorId: string }) {
  const [photos, setPhotos] = useState<WorkPhoto[] | null>(null);
  const [total, setTotal] = useState(0);
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [open, setOpen] = useState<string | null>(null);

  const more = useCallback(async (offset: number) => {
    setBusy(true);
    const res = await loadWorkPhotos(vendorId, offset);
    setBusy(false);
    if (!res.ok) return setError(res.error);
    setError(null);
    setTotal(res.data.total);
    setPhotos((now) => {
      const have = offset === 0 ? [] : (now ?? []);
      return [...have, ...res.data.images.filter((p) => !have.some((h) => h.id === p.id))];
    });
  }, [vendorId]);
  useEffect(() => {
    void more(0);
  }, [more]);

  if (error && !photos) {
    return <EmptyState title="The photos did not load" description={error} action={<Button type="button" variant="secondary" onClick={() => void more(0)}>Try again</Button>} />;
  }
  if (!photos) {
    return (
      <div aria-busy="true" aria-label="Loading work photos" className="grid grid-cols-2 gap-2 sm:grid-cols-3">
        {[0, 1, 2].map((n) => <div key={n} className="aspect-square rounded-2xl bg-card-muted motion-safe:animate-pulse" />)}
      </div>
    );
  }
  if (photos.length === 0) return <p className="rounded-2xl border border-dashed border-border p-5 text-center text-sm text-muted-foreground">This vendor has not added work photos yet</p>;
  return (
    <div className="space-y-3">
      <PhotoGrid photos={photos} onOpen={setOpen} />
      {error ? <p role="alert" className="text-sm font-semibold text-danger">{error}</p> : null}
      {photos.length < total ? <Button type="button" variant="secondary" className="w-full" loading={busy} onClick={() => void more(photos.length)}>Show more photos</Button> : null}
      {open ? (
        <ImageViewer startId={open} onClose={() => setOpen(null)}
          images={photos.map((p, i) => ({ id: p.id, alt: photoAlt(p, i + 1), caption: softMarks(p.alt || p.caption) || undefined, load: () => privateFileUrl(PORTFOLIO_BUCKET, p.path) }))} />
      ) : null}
    </div>
  );
}
