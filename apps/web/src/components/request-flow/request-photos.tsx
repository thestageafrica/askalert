'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import { Button, ImageViewer } from '@askalert/ui';
import { compressChatImage } from '../../lib/app/chat-media';
import { privateFileUrl } from '../../lib/app/media-links';
import { REQUEST_BUCKET, addRequestPhoto, loadMediaOptions, loadRequestPhotos, type RequestPhoto } from '../../lib/app/request-media';

/** Its state in words, for the buyer who sent it. */
export const photoState = (status: string): string =>
  status === 'clean' ? 'Vendors can see it' : status === 'rejected' ? 'Not accepted' : 'Being checked';

function Tile({ photo, index, onOpen }: { photo: RequestPhoto; index: number; onOpen: () => void }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    let live = true;
    void privateFileUrl(REQUEST_BUCKET, photo.path).then((next) => live && setUrl(next));
    return () => {
      live = false;
    };
  }, [photo.path]);
  return (
    <li className="w-28 shrink-0">
      <button type="button" disabled={!photo.path} onClick={onOpen} aria-label={`Open photo ${index + 1}`}
        className="flex aspect-square w-full items-center justify-center overflow-hidden rounded-2xl bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {url ? <img src={url} alt="" loading="lazy" className="size-full object-cover" /> : null}
      </button>
      <p className="mt-1 text-xs text-muted-foreground">{photoState(photo.status)}</p>
    </li>
  );
}

/** The photos on a request that is still open, with room to add more. Shows nothing until they are read. */
export function RequestPhotos({ requestId, open }: { requestId: string; open: boolean }) {
  const [photos, setPhotos] = useState<RequestPhoto[] | null>(null);
  const [max, setMax] = useState(0);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [viewing, setViewing] = useState<string | null>(null);
  const input = useRef<HTMLInputElement>(null);
  const load = useCallback(async () => {
    const res = await loadRequestPhotos(requestId);
    if (res.ok) setPhotos(res.data);
  }, [requestId]);
  useEffect(() => {
    void load();
    void loadMediaOptions().then((res) => res.ok && setMax(res.data.photos));
  }, [load]);

  const add = async (file: File | undefined) => {
    if (!file) return;
    setBusy(true);
    const small = await compressChatImage(file, 0);
    setError(small.ok ? await addRequestPhoto(requestId, small) : small.error);
    await load();
    setBusy(false);
    if (input.current) input.current.value = '';
  };

  const room = open && photos !== null && photos.filter((p) => p.status !== 'rejected').length < max;
  if (!photos || (photos.length === 0 && !room)) return null;
  return (
    <section aria-label="Photos on this request" className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <h2 className="text-sm font-extrabold text-foreground">Your photos</h2>
      {photos.length > 0 ? <ul className="mt-3 flex gap-3 overflow-x-auto pb-1">{photos.map((photo, index) => <Tile key={photo.id} photo={photo} index={index} onOpen={() => setViewing(photo.id)} />)}</ul>
        : <p className="mt-1 text-sm text-muted-foreground">A photo helps vendors give you the right price.</p>}
      {room ? (
        <>
          <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" className="hidden" onChange={(event) => void add(event.target.files?.[0])} />
          <Button type="button" variant="secondary" className="mt-3 min-h-11" loading={busy} disabled={busy} onClick={() => input.current?.click()}>Add a photo</Button>
        </>
      ) : null}
      {viewing ? (
        <ImageViewer startId={viewing} onClose={() => setViewing(null)}
          images={photos.filter((p) => p.path).map((p) => ({ id: p.id, alt: 'Photo on your request', status: photoState(p.status), load: () => privateFileUrl(REQUEST_BUCKET, p.path) }))} />
      ) : null}
      {error ? <p role="alert" className="mt-2 text-sm font-medium text-danger">{error}</p> : null}
    </section>
  );
}
