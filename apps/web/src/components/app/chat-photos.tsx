'use client';

import { useEffect, useState } from 'react';
import { cn } from '@askalert/ui';
import { chatPhotoUrl, deleteChatPhoto, mediaStateLine } from '../../lib/app/chat-photo';
import type { ChatPhoto } from '../../lib/app/types';
import { VoiceNote } from './voice-note';

/** Photos and voice notes inside a chat bubble. A tap on a photo opens it full size. */
export function ChatPhotoGrid({ photos, mine = false, transcript = '', onOpen }: { photos: ChatPhoto[]; mine?: boolean; transcript?: string; onOpen: (photoId: string) => void }) {
  return (
    <div className={cn('grid gap-1.5', photos.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
      {photos.map((photo) => (
        photo.kind === 'voice' ? <VoiceNote key={photo.id} note={photo} mine={mine} transcript={transcript} />
          : mine ? <OwnPhoto key={photo.id} photo={photo} onOpen={onOpen} /> : <ChatPhotoTile key={photo.id} photo={photo} onOpen={onOpen} />
      ))}
    </div>
  );
}

async function showUrl(photo: ChatPhoto): Promise<string | null> {
  const small = photo.thumb ? await chatPhotoUrl(photo.thumb) : null;
  return small ?? (photo.path ? chatPhotoUrl(photo.path) : null);
}

function ChatPhotoTile({ photo, onOpen, mine = false }: { photo: ChatPhoto; onOpen: (photoId: string) => void; mine?: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    let cancelled = false;
    if (!photo.path) {
      setUrl(null);
      return;
    }
    // The small picture in the list; the photo itself when there is none or it does not load.
    void showUrl(photo).then((next) => {
      if (cancelled) return;
      setUrl(next);
      setFailed(next === null);
    });
    return () => {
      cancelled = true;
    };
  }, [photo]);

  const frame = 'flex aspect-[4/3] w-full items-center justify-center rounded-xl bg-navy-950/10 px-3 text-center dark:bg-surface/10 text-xs font-semibold';

  if (photo.status === 'rejected' || !photo.path) {
    return <div className={frame}>{mediaStateLine(photo, mine)}</div>;
  }
  if (failed) {
    return <div className={frame}>The photo could not load.</div>;
  }
  if (!url) {
    return <div className={cn(frame, 'animate-pulse')} aria-label="Loading photo" />;
  }
  return (
    <button
      type="button"
      onClick={() => onOpen(photo.id)}
      className="block overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      aria-label="Open photo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="Chat photo" loading="lazy" className="aspect-[4/3] w-full object-cover" />
      {mine ? <span className="block bg-navy-950/80 px-2 py-0.5 text-[11px] font-semibold text-surface">{mediaStateLine(photo, true)}</span> : null}
    </button>
  );
}

function OwnPhoto({ photo, onOpen }: { photo: ChatPhoto; onOpen: (photoId: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (done) return <p className="rounded-xl bg-navy-950/10 px-3 py-4 text-center text-xs font-semibold">{note}</p>;
  const remove = async () => {
    const result = await deleteChatPhoto(photo.id);
    setNote(result.message);
    setDone(result.ok);
    setAsking(false);
  };
  return (
    <div>
      <ChatPhotoTile photo={photo} onOpen={onOpen} mine />
      <button type="button" className="min-h-11 w-full text-xs font-semibold underline" onClick={() => (asking ? void remove() : setAsking(true))}>
        {asking ? 'Tap again to delete' : 'Delete photo'}
      </button>
      {note ? <p role="alert" className="text-xs font-semibold">{note}</p> : null}
    </div>
  );
}
