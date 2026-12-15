'use client';

import { useEffect, useState } from 'react';
import { cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { casePhotoUrl, type SupportCase } from '../../lib/app/support-remote';
import { ImageIcon, XIcon } from './icons';

type Photo = SupportCase['photos'][number];

/** Thumbnails of the photos on a case. A link is fetched for each and lasts a few minutes. */
export function CasePhotos({ photos }: { photos: readonly Photo[] }) {
  const [urls, setUrls] = useState<Record<string, string | null>>({});
  const [viewing, setViewing] = useState<string | null>(null);

  useEffect(() => {
    let live = true;
    const client = authClient();
    if (!client) return;
    for (const photo of photos) {
      if (photo.status === 'scanning' || photo.status === 'rejected' || urls[photo.id] !== undefined) continue;
      void casePhotoUrl(client, photo.path).then((url) => live && setUrls((prev) => ({ ...prev, [photo.id]: url })));
    }
    return () => {
      live = false;
    };
    // eslint-disable-next-line react-hooks/exhaustive-deps -- fetch only the links not yet fetched
  }, [photos]);

  useEffect(() => {
    if (!viewing) return;
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && setViewing(null);
    document.addEventListener('keydown', onKey);
    return () => document.removeEventListener('keydown', onKey);
  }, [viewing]);

  if (photos.length === 0) return null;
  return (
    <>
      <ul className="flex flex-wrap gap-2" aria-label="Photos">
        {photos.map((photo, index) => {
          const url = urls[photo.id];
          const label = `Photo ${index + 1}`;
          return (
            <li key={photo.id}>
              {photo.status === 'scanning' || photo.status === 'rejected' ? (
                <span
                  className={cn(
                    'flex size-20 flex-col items-center justify-center gap-1 rounded-xl border border-dashed px-1 text-center text-[10px] font-semibold',
                    photo.status === 'rejected' ? 'border-danger/50 text-danger' : 'border-border text-muted-foreground',
                  )}
                >
                  <ImageIcon size={18} />
                  {photo.status === 'rejected' ? 'Not accepted' : 'Checking'}
                </span>
              ) : (
                <button
                  type="button"
                  disabled={!url}
                  onClick={() => url && setViewing(url)}
                  aria-label={`Open ${label.toLowerCase()}`}
                  className="relative size-20 overflow-hidden rounded-xl border border-border bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
                >
                  {url ? (
                    // eslint-disable-next-line @next/next/no-img-element -- short-lived signed link, not optimisable
                    <img src={url} alt={label} className="size-full object-cover" />
                  ) : (
                    <span className="block size-full animate-pulse bg-card-muted" aria-hidden />
                  )}
                </button>
              )}
            </li>
          );
        })}
      </ul>
      {viewing ? (
        <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-[60] flex items-center justify-center bg-navy-950/90 p-4">
          <button type="button" aria-label="Close photo" className="absolute inset-0" onClick={() => setViewing(null)} />
          {/* eslint-disable-next-line @next/next/no-img-element -- short-lived signed link */}
          <img src={viewing} alt="Case photo, full size" className="relative max-h-full max-w-full rounded-xl object-contain" />
          <button
            type="button"
            aria-label="Close photo"
            onClick={() => setViewing(null)}
            className="absolute right-4 top-4 flex size-11 items-center justify-center rounded-full bg-surface/15 text-surface backdrop-blur hover:bg-surface/25 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-400"
          >
            <XIcon />
          </button>
        </div>
      ) : null}
    </>
  );
}
