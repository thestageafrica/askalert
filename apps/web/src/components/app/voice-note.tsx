'use client';

import { useEffect, useState } from 'react';
import { chatPhotoUrl, mediaStateLine } from '../../lib/app/chat-photo';
import type { ChatPhoto } from '../../lib/app/types';

const length = (seconds: number | null) => (seconds === null ? null : `${Math.floor(seconds / 60)}:${String(seconds % 60).padStart(2, '0')}`);

/** What WhatsApp records is Opus in an Ogg file, which some iPhones cannot play. */
export function canPlay(mime: string | null): boolean {
  if (typeof document === 'undefined') return true;
  return document.createElement('audio').canPlayType(mime === 'audio/ogg' ? 'audio/ogg; codecs=opus' : (mime ?? '')) !== '';
}

/** A voice note in a chat. What was said is the message text under it. */
export function VoiceNote({ note, mine }: { note: ChatPhoto; mine: boolean }) {
  const [url, setUrl] = useState<string | null>(null);
  const [failed, setFailed] = useState(false);
  const [playable, setPlayable] = useState(true);
  useEffect(() => {
    let live = true;
    setPlayable(canPlay(note.mime));
    if (note.path) {
      void chatPhotoUrl(note.path).then((next) => {
        if (!live) return;
        setUrl(next);
        setFailed(next === null);
      });
    }
    return () => {
      live = false;
    };
  }, [note.mime, note.path]);
  return <VoiceNoteView note={note} mine={mine} url={url} playable={playable && !failed} />;
}

export function VoiceNoteView({ note, mine, url, playable }: { note: ChatPhoto; mine: boolean; url: string | null; playable: boolean }) {
  const line = mediaStateLine(note, mine);
  return (
    <div className="min-w-52 rounded-xl bg-black/10 px-3 py-2 text-xs font-semibold">
      <p>Voice note{note.seconds === null ? '' : `, ${length(note.seconds)}`}</p>
      {note.path && !playable ? <p>This voice note cannot play on this device. Read what was said below.</p> : null}
      {note.path && playable && url ? <audio controls preload="none" src={url} aria-label="Play voice note" className="mt-1 h-11 w-full" /> : null}
      {line ? <p className="mt-1">{line}</p> : null}
    </div>
  );
}
