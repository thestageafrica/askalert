'use client';

import { useState } from 'react';
import { ImageViewer } from '@askalert/ui';
import { privateFileUrl } from '../../lib/app/media-links';
import { REQUEST_BUCKET } from '../../lib/app/request-media';
import type { VendorLeadPhoto } from '../../lib/vendor/types';

/** The buyer's photos on a lead. The server gives a vendor only the ones that passed the check. */
export function LeadPhotos({ photos }: { photos: readonly VendorLeadPhoto[] }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <section aria-label="Photos">
      <h3 className="text-base font-extrabold text-foreground">Photos ({photos.length})</h3>
      <ul className="mt-2 flex gap-2 overflow-x-auto p-0.5 pb-1">
        {photos.map((photo, i) => (
          <li key={photo.path ?? photo.url} className="shrink-0">
            <button type="button" onClick={() => setOpen(photo.path ?? photo.url)} aria-label={`Open photo ${i + 1}`}
              className="block h-20 w-28 overflow-hidden rounded-xl bg-card-muted focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
              {/* eslint-disable-next-line @next/next/no-img-element */}
              <img src={photo.url} alt="" className="size-full object-cover" />
            </button>
          </li>
        ))}
      </ul>
      {open ? (
        <ImageViewer startId={open} onClose={() => setOpen(null)}
          images={photos.map((p) => ({ id: p.path ?? p.url, alt: 'Photo from the buyer', status: 'From the buyer', load: () => (p.path ? privateFileUrl(REQUEST_BUCKET, p.path) : Promise.resolve(p.url)) }))} />
      ) : null}
    </section>
  );
}
