'use client';

import { useEffect, useMemo, useState } from 'react';
import { PHOTO_TYPES } from '../../lib/chat/chat-flow';

/** Adds the new pictures up to the limit, and says so when some were left out. */
export function takePhotos(have: readonly File[], more: readonly File[], limit: number | null): { photos: File[]; problem: string | null } {
  const good = more.filter((f) => PHOTO_TYPES.includes(f.type));
  const photos = [...have, ...good].slice(0, limit ?? undefined);
  if (good.length < more.length) return { photos, problem: 'Use JPEG, PNG or WebP pictures only.' };
  return { photos, problem: photos.length < have.length + good.length ? `You can add up to ${limit} pictures.` : null };
}

/** Choose pictures, see them, take one out. They are sent only with the form. */
export function PhotoPicker({ photos, onChange, limit, label = 'Pictures (optional)' }: { photos: File[]; onChange: (next: File[]) => void; limit: number | null; label?: string }) {
  const [problem, setProblem] = useState<string | null>(null);
  const previews = useMemo(() => photos.map((p) => URL.createObjectURL(p)), [photos]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);
  const full = limit !== null && photos.length >= limit;
  return (
    <fieldset className="space-y-2">
      <legend className="text-sm font-medium text-foreground">{label}</legend>
      <div className="flex flex-wrap gap-3">
        {previews.map((url, i) => (
          <div key={url} className="relative size-20">
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img src={url} alt={`Picture ${i + 1} to send`} className="size-full rounded-xl border border-border/60 object-cover" />
            <button type="button" className="absolute -right-3 -top-3 flex size-11 items-center justify-center focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              onClick={() => { onChange(photos.filter((_, n) => n !== i)); setProblem(null); }} aria-label={`Take out picture ${i + 1}`}>
              <span className="flex size-6 items-center justify-center rounded-full bg-navy-950 text-sm leading-none text-surface" aria-hidden>×</span>
            </button>
          </div>
        ))}
        {!full ? (
          <label className="flex size-20 cursor-pointer flex-col items-center justify-center rounded-xl border-2 border-dashed border-border text-xs font-semibold text-muted-foreground transition hover:border-orange-500 focus-within:ring-2 focus-within:ring-orange-500">
            <span className="text-2xl leading-none" aria-hidden>+</span>Add
            <input type="file" multiple accept={PHOTO_TYPES.join(',')} className="sr-only" onChange={(event) => {
              const next = takePhotos(photos, [...(event.target.files ?? [])], limit);
              event.target.value = '';
              onChange(next.photos);
              setProblem(next.problem);
            }} />
          </label>
        ) : null}
      </div>
      {limit !== null ? <p className="text-xs text-muted-foreground">Up to {limit}. Location data is taken out before sending.</p> : null}
      {problem ? <p role="alert" className="text-sm font-semibold text-foreground">{problem}</p> : null}
    </fieldset>
  );
}
