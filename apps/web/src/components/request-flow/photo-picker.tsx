'use client';

import { countOf } from '@askalert/core';
import { useEffect, useMemo, useRef, useState } from 'react';
import { ImageViewer } from '@askalert/ui';
import { compressChatImage } from '../../lib/app/chat-media';

export type PickedPhoto = { id: string; blob: Blob; mime: string };

const tile = 'relative flex size-24 shrink-0 items-center justify-center overflow-hidden rounded-2xl border border-border bg-card-muted';

function Preview({ photo, index, onRemove }: { photo: PickedPhoto; index: number; onRemove: () => void }) {
  const url = useMemo(() => URL.createObjectURL(photo.blob), [photo.blob]);
  useEffect(() => () => URL.revokeObjectURL(url), [url]);
  const [open, setOpen] = useState(false);
  return (
    <li className={tile}>
      <button type="button" onClick={() => setOpen(true)} aria-label={`Open photo ${index + 1}`} className="size-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        <img src={url} alt="" className="size-full object-cover" />
      </button>
      {open ? <ImageViewer startId={photo.id} onClose={() => setOpen(false)} images={[{ id: photo.id, alt: `Photo ${index + 1} you added`, status: 'Not sent yet', load: () => Promise.resolve(url) }]} /> : null}
      <button type="button" onClick={onRemove} aria-label={`Remove photo ${index + 1}`}
        className="absolute right-0 top-0 flex size-11 items-start justify-end p-1 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <span className="flex size-6 items-center justify-center rounded-full bg-navy-950/85 text-sm font-bold text-surface" aria-hidden>×</span>
      </button>
    </li>
  );
}

/** Photos to send with a request. They stay in memory until the request is sent; each is drawn again, so no location data leaves the phone. */
export function PhotoPicker({ photos, max, onChange }: { photos: readonly PickedPhoto[]; max: number; onChange: (next: PickedPhoto[]) => void }) {
  const input = useRef<HTMLInputElement>(null);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const add = async (files: FileList | null) => {
    if (!files || files.length === 0) return;
    setBusy(true);
    setError(null);
    const next = [...photos];
    for (const file of [...files].slice(0, max - photos.length)) {
      const small = await compressChatImage(file, 0);
      if (small.ok) next.push({ id: crypto.randomUUID(), blob: small.blob, mime: small.mime });
      else setError(small.error);
    }
    if (files.length > max - photos.length) setError(`You can add up to ${countOf(max, 'photo')}.`);
    onChange(next);
    setBusy(false);
    if (input.current) input.current.value = '';
  };

  return (
    <div className="space-y-2">
      <input ref={input} type="file" accept="image/jpeg,image/png,image/webp" multiple className="hidden" onChange={(event) => void add(event.target.files)} />
      <ul className="flex flex-wrap gap-3" aria-label="Your photos">
        {photos.map((photo, index) => <Preview key={photo.id} photo={photo} index={index} onRemove={() => onChange(photos.filter((p) => p.id !== photo.id))} />)}
        {photos.length < max ? (
          <li>
            <button type="button" disabled={busy} onClick={() => input.current?.click()}
              className={`${tile} flex-col gap-1 border-dashed text-sm font-bold text-foreground transition hover:border-orange-500/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:opacity-60`}>
              <span className="text-2xl leading-none text-orange-text" aria-hidden>+</span>
              {busy ? 'Adding' : 'Add photo'}
            </button>
          </li>
        ) : null}
      </ul>
      {error ? <p role="alert" className="text-sm font-medium text-danger">{error}</p> : null}
      <p className="text-xs text-muted-foreground">Up to {max}. We check each photo before vendors see it. Leave out phone numbers and addresses.</p>
    </div>
  );
}
