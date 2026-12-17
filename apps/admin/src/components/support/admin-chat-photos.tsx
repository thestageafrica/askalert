'use client';

import { useEffect, useState } from 'react';
import { adminBrowserClient } from '../../lib/supabase-browser';
import type { ChatPhoto } from '../../lib/chat-photos';

/** Photos from a chat. Staff can open a clean photo, or one that could not be scanned. */
export function AdminChatPhotos({ photos }: { photos: ChatPhoto[] }) {
  if (photos.length === 0) return null;
  return (
    <div className="mt-2 flex flex-wrap gap-2">
      {photos.map((photo) => (
        <Tile key={photo.id} photo={photo} />
      ))}
    </div>
  );
}

function Tile({ photo }: { photo: ChatPhoto }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    const db = adminBrowserClient();
    if (!photo.path || !db) return;
    void (
      db as unknown as {
        storage: { from: (b: string) => { createSignedUrl: (p: string, s: number) => Promise<{ data: { signedUrl: string } | null; error: unknown }> } };
      }
    ).storage
      .from('chat-media')
      .createSignedUrl(photo.path, 300)
      .then(({ data, error }) => {
        if (cancelled) return;
        setUrl(error ? null : (data?.signedUrl ?? null));
        setFailed(Boolean(error) || !data);
      });
    return () => {
      cancelled = true;
    };
  }, [photo.path]);

  const box = 'flex size-24 items-center justify-center rounded-xl border border-border/60 bg-card-muted px-2 text-center text-[11px] font-semibold text-muted-foreground';
  if (photo.status === 'rejected') return <div className={box}>Refused by the virus check</div>;
  if (!photo.path) return <div className={box}>Being checked</div>;
  if (failed) return <div className={box}>Could not load</div>;
  if (!url) return <div className={`${box} animate-pulse`} aria-busy="true" />;
  return (
    <a href={url} target="_blank" rel="noopener noreferrer" className="relative block overflow-hidden rounded-xl border border-border/60 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="Chat photo" className="size-24 object-cover" />
      {photo.status === 'not_scanned' ? <span className="absolute inset-x-0 bottom-0 bg-warning/90 px-1 text-center text-[10px] font-bold text-navy-900">Not virus-checked</span> : null}
    </a>
  );
}
