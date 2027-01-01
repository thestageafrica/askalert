'use client';

import { useEffect, useRef, useState } from 'react';
import { cn } from '@askalert/ui';
import { mediaStatusLine, shouldRefreshSignedUrl, signMessageMedia, type DeskMediaItem } from '../lib/whatsapp-media';
import { whileVisible } from '../lib/while-visible';

export function MessageMediaBlock({
  items,
  onDark = false,
}: {
  items: DeskMediaItem[];
  onDark?: boolean;
}) {
  if (items.length === 0) return null;
  return (
    <div className="mt-2 space-y-2">
      {items.map((item) => (
        <MediaItem key={item.id} item={item} onDark={onDark} />
      ))}
    </div>
  );
}

function transcriptNotice(failureCode: string | null): string {
  if (failureCode === 'silence') return 'No speech detected in that voice note.';
  if (failureCode === 'too_long') return 'That voice note is too long to transcribe.';
  if (failureCode === 'too_short') return 'That voice note is too short to transcribe.';
  if (failureCode === 'upstream' || failureCode === 'stt_upstream') {
    return 'Transcript failed. It will be tried again.';
  }
  return 'No transcript yet.';
}

function MediaItem({ item, onDark }: { item: DeskMediaItem; onDark: boolean }) {
  const unavailable = mediaStatusLine(item);
  const path =
    item.kind === 'image' && item.thumbnailPath ? item.thumbnailPath : item.storagePath;
  const fullPath = item.storagePath;
  const [url, setUrl] = useState<string | null>(null);
  const [open, setOpen] = useState(false);
  const [fullUrl, setFullUrl] = useState<string | null>(null);
  const [audioError, setAudioError] = useState(false);
  const [signError, setSignError] = useState(false);
  const issuedAtRef = useRef(0);

  useEffect(() => {
    if (!path || unavailable) return;
    let cancelled = false;
    issuedAtRef.current = 0;
    setSignError(false);
    setAudioError(false);

    const load = () => {
      void signMessageMedia(path).then((signed) => {
        if (cancelled) return;
        if (!signed) {
          setSignError(true);
          return;
        }
        setUrl(signed.url);
        issuedAtRef.current = signed.issuedAt;
        setSignError(false);
      });
    };

    load();
    const stop = whileVisible(() => {
      if (shouldRefreshSignedUrl(issuedAtRef.current, Date.now())) load();
    }, 60_000);

    return () => {
      cancelled = true;
      stop();
    };
  }, [path, unavailable]);

  const mutedClass = onDark ? 'text-orange-300/90' : 'text-muted-foreground';
  const bodyClass = onDark ? 'text-surface/90' : 'text-foreground';

  if (unavailable) {
    return <p className={cn('text-xs font-semibold', mutedClass)}>{unavailable}</p>;
  }

  if (signError && !url) {
    return (
      <p className={cn('text-xs font-semibold', mutedClass)}>
        Could not open this file. Refresh and try again.
      </p>
    );
  }

  if (item.kind === 'image' && url) {
    return (
      <>
        <button
          type="button"
          className="block min-h-11 overflow-hidden rounded-xl"
          onClick={() => {
            setOpen(true);
            if (fullPath) {
              void signMessageMedia(fullPath).then((signed) => {
                if (signed) setFullUrl(signed.url);
              });
            }
          }}
        >
          {/* eslint-disable-next-line @next/next/no-img-element */}
          <img src={url} alt={item.safeLabel} className="max-h-40 max-w-full rounded-xl object-cover" />
        </button>
        {open ? (
          <div className="fixed inset-0 z-50 flex items-center justify-center bg-navy-950/80 p-4">
            <button
              type="button"
              className="absolute right-4 top-4 min-h-11 rounded-full bg-orange-500 px-4 text-sm font-bold text-navy-950"
              onClick={() => setOpen(false)}
            >
              Close
            </button>
            {/* eslint-disable-next-line @next/next/no-img-element */}
            <img
              src={fullUrl ?? url}
              alt={item.safeLabel}
              className="max-h-[80vh] max-w-full rounded-2xl"
            />
          </div>
        ) : null}
      </>
    );
  }

  if (item.kind === 'audio') {
    if (!url) {
      return <p className={cn('text-xs font-semibold', mutedClass)}>Preparing voice note…</p>;
    }
    return (
      <div className="space-y-1.5">
        <audio
          controls
          preload="metadata"
          className="min-h-11 w-full"
          onError={() => setAudioError(true)}
        >
          <source src={url} type={item.mimeType || 'audio/ogg'} />
        </audio>
        {audioError ? (
          <a
            href={url}
            className={cn('inline-flex min-h-11 items-center text-xs font-bold underline', bodyClass)}
            target="_blank"
            rel="noreferrer"
          >
            Download voice note
          </a>
        ) : null}
        {item.transcript ? (
          <p className={cn('text-xs leading-relaxed', bodyClass)}>
            {item.transcript}
            {item.lowConfidence ? ' Low quality, please confirm.' : ''}
          </p>
        ) : (
          <p className={cn('text-xs font-semibold', mutedClass)}>{transcriptNotice(item.failureCode)}</p>
        )}
      </div>
    );
  }

  if ((item.kind === 'document' || item.kind === 'video') && url) {
    return (
      <a
        href={url}
        className={cn('inline-flex min-h-11 items-center text-sm font-bold underline', bodyClass)}
        target="_blank"
        rel="noreferrer"
      >
        {item.kind === 'video' ? 'Play video' : 'Download document'}
      </a>
    );
  }

  return <p className={cn('text-xs font-semibold', mutedClass)}>Media unavailable</p>;
}
