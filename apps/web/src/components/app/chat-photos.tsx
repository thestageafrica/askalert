'use client';

import { useCallback, useEffect, useRef, useState } from 'react';
import Link from 'next/link';
import { cn } from '@askalert/ui';
import { loadMediaCost, mediaCostLine, type MediaCost } from '../../lib/app/chat-media-cost';
import { chatPhotoUrl, sendChatPhoto, deleteChatPhoto, mediaStateLine } from '../../lib/app/chat-photo';
import type { ChatPhoto } from '../../lib/app/types';
import { VoiceNote } from './voice-note';

const ACCEPT = ['image/jpeg', 'image/png', 'image/webp'];
const MAX_PENDING = 4;

/** Photos waiting to be sent from the message box. */
export type PendingPhoto = { id: string; file: File; url: string };

export function useChatPhotoDraft(conversationId: string | null, onSent: () => void) {
  const [pending, setPending] = useState<PendingPhoto[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [sending, setSending] = useState(false);
  const pendingRef = useRef<PendingPhoto[]>([]);
  pendingRef.current = pending;

  useEffect(
    () => () => {
      for (const item of pendingRef.current) URL.revokeObjectURL(item.url);
    },
    [],
  );

  const add = useCallback((file: File | undefined) => {
    if (!file) return;
    if (!ACCEPT.includes(file.type)) {
      setError('Use a JPEG, PNG or WebP photo.');
      return;
    }
    if (file.size > 15 * 1024 * 1024) {
      setError('That photo is too large. Pick one under 15 MB.');
      return;
    }
    setError(null);
    setPending((current) =>
      current.length >= MAX_PENDING
        ? current
        : [...current, { id: `${Date.now()}-${current.length}`, file, url: URL.createObjectURL(file) }],
    );
  }, []);

  const remove = useCallback((id: string) => {
    setPending((current) => {
      const gone = current.find((item) => item.id === id);
      if (gone) URL.revokeObjectURL(gone.url);
      return current.filter((item) => item.id !== id);
    });
  }, []);

  /** Sends every waiting photo in order. The caption goes on the first one. */
  const send = useCallback(
    async (caption: string): Promise<boolean> => {
      if (!conversationId || pendingRef.current.length === 0 || sending) return false;
      setSending(true);
      setError(null);
      const items = [...pendingRef.current];
      for (const [index, item] of items.entries()) {
        const result = await sendChatPhoto({ conversationId, file: item.file, caption: index === 0 ? caption : '' });
        if (!result.ok) {
          setError(result.error);
          setSending(false);
          onSent();
          return false;
        }
        URL.revokeObjectURL(item.url);
        setPending((current) => current.filter((p) => p.id !== item.id));
      }
      setSending(false);
      onSent();
      return true;
    },
    [conversationId, onSent, sending],
  );

  return { pending, error, sending, add, remove, send, setError, full: pending.length >= MAX_PENDING };
}

export function PendingPhotoStrip({
  items,
  onRemove,
  sending,
  mode,
}: {
  items: PendingPhoto[];
  onRemove: (id: string) => void;
  sending: boolean;
  mode: 'buyer' | 'vendor';
}) {
  if (items.length === 0) return null;
  return (
    <>
    <ul className="flex gap-2 overflow-x-auto pb-1" aria-label="Photos to send">
      {items.map((item) => (
        <li key={item.id} className="relative shrink-0">
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={item.url} alt="Photo to send" className={cn('size-16 rounded-xl object-cover', sending && 'opacity-60')} />
          {!sending ? (
            <button
              type="button"
              onClick={() => onRemove(item.id)}
              aria-label="Remove photo"
              className="absolute -right-1.5 -top-1.5 flex size-6 items-center justify-center rounded-full bg-navy-950 text-xs font-bold text-surface shadow focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            >
              ×
            </button>
          ) : null}
        </li>
      ))}
    </ul>
    <PhotoCost mode={mode} photos={items.length} />
    </>
  );
}

/** What the waiting photos will use, read from the server when the first one is picked. */
function PhotoCost({ mode, photos }: { mode: 'buyer' | 'vendor'; photos: number }) {
  const [cost, setCost] = useState<MediaCost | null>(null);
  useEffect(() => {
    let live = true;
    void loadMediaCost(mode).then((next) => live && setCost(next));
    return () => {
      live = false;
    };
  }, [mode]);
  return cost ? <PhotoCostLine cost={cost} photos={photos} mode={mode} /> : null;
}

export function PhotoCostLine({ cost, photos, mode }: { cost: MediaCost; photos: number; mode: 'buyer' | 'vendor' }) {
  return (
    <p role="status" className="pb-1 text-xs font-medium text-muted-foreground">
      {mediaCostLine(cost, photos)}
      {!cost.affordable ? (
        <Link href={mode === 'vendor' ? '/vendor/plan/' : '/app/plan/'} className="ml-1 inline-flex min-h-11 items-center font-semibold text-orange-text underline">
          Upgrade or add credit
        </Link>
      ) : null}
    </p>
  );
}

/** The paperclip-style button that opens the photo picker. */
export function PhotoPickButton({ onPick, disabled }: { onPick: (file: File | undefined) => void; disabled?: boolean }) {
  const ref = useRef<HTMLInputElement>(null);
  return (
    <>
      <input
        ref={ref}
        type="file"
        accept={ACCEPT.join(',')}
        className="hidden"
        onChange={(event) => {
          onPick(event.target.files?.[0]);
          event.target.value = '';
        }}
      />
      <button
        type="button"
        disabled={disabled}
        className="flex size-11 shrink-0 items-center justify-center rounded-full text-muted-foreground transition hover:bg-orange-500/10 hover:text-orange-text disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
        onClick={() => ref.current?.click()}
        aria-label="Attach photo"
      >
        <svg width="20" height="20" viewBox="0 0 24 24" fill="none" aria-hidden>
          <rect x="3.5" y="5" width="17" height="14" rx="3" stroke="currentColor" strokeWidth="1.8" />
          <circle cx="9" cy="10.5" r="1.6" fill="currentColor" />
          <path d="m5 17 4.5-4.5 3 3 2.5-2.5L19 17" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" />
        </svg>
      </button>
    </>
  );
}

/** Photos inside a chat bubble. Each opens full size. */
export function ChatPhotoGrid({ photos, mine = false }: { photos: ChatPhoto[]; mine?: boolean }) {
  const [open, setOpen] = useState<string | null>(null);
  return (
    <>
      <div className={cn('grid gap-1.5', photos.length > 1 ? 'grid-cols-2' : 'grid-cols-1')}>
        {photos.map((photo) => (
          photo.kind === 'voice' ? <VoiceNote key={photo.id} note={photo} mine={mine} />
            : mine ? <OwnPhoto key={photo.id} photo={photo} onOpen={setOpen} /> : <ChatPhotoTile key={photo.id} photo={photo} onOpen={setOpen} />
        ))}
      </div>
      {open ? <Lightbox url={open} onClose={() => setOpen(null)} /> : null}
    </>
  );
}

async function showUrl(photo: ChatPhoto): Promise<string | null> {
  const small = photo.thumb ? await chatPhotoUrl(photo.thumb) : null;
  return small ?? (photo.path ? chatPhotoUrl(photo.path) : null);
}

function ChatPhotoTile({ photo, onOpen, mine = false }: { photo: ChatPhoto; onOpen: (url: string) => void; mine?: boolean }) {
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

  const openFull = async () => {
    const full = photo.thumb && photo.path ? await chatPhotoUrl(photo.path) : url;
    if (full) onOpen(full);
    else setFailed(true);
  };

  const frame = 'flex aspect-[4/3] w-full items-center justify-center rounded-xl bg-black/10 px-3 text-center text-xs font-semibold';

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
      onClick={() => void openFull()}
      className="block overflow-hidden rounded-xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      aria-label="Open photo"
    >
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="Chat photo" loading="lazy" className="aspect-[4/3] w-full object-cover" />
      {mine ? <span className="block bg-black/40 px-2 py-0.5 text-[10px] font-semibold text-white">{mediaStateLine(photo, true)}</span> : null}
    </button>
  );
}

function OwnPhoto({ photo, onOpen }: { photo: ChatPhoto; onOpen: (url: string) => void }) {
  const [asking, setAsking] = useState(false);
  const [done, setDone] = useState(false);
  const [note, setNote] = useState<string | null>(null);
  if (done) return <p className="rounded-xl bg-black/10 px-3 py-4 text-center text-xs font-semibold">{note}</p>;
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

function Lightbox({ url, onClose }: { url: string; onClose: () => void }) {
  useEffect(() => {
    const onKey = (event: KeyboardEvent) => {
      if (event.key === 'Escape') onClose();
    };
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  return (
    <div role="dialog" aria-modal="true" aria-label="Photo" className="fixed inset-0 z-50 flex items-center justify-center bg-black/85 p-4" onClick={onClose}>
      {/* eslint-disable-next-line @next/next/no-img-element */}
      <img src={url} alt="Chat photo, full size" className="max-h-full max-w-full rounded-xl object-contain" />
      <button
        type="button"
        onClick={onClose}
        aria-label="Close photo"
        className="absolute right-4 top-[max(1rem,env(safe-area-inset-top))] flex size-11 items-center justify-center rounded-full bg-white/15 text-2xl text-white focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
      >
        ×
      </button>
    </div>
  );
}
