'use client';

import { useEffect, useRef, useState } from 'react';
import { chatPhotoUrl, mediaStateLine } from '../../lib/app/chat-photo';
import type { ChatPhoto } from '../../lib/app/types';

const clock = (seconds: number) => `${Math.floor(seconds / 60)}:${String(Math.floor(seconds % 60)).padStart(2, '0')}`;

/** What WhatsApp records is Opus in an Ogg file, which some iPhones cannot play. */
export function canPlay(mime: string | null): boolean {
  if (typeof document === 'undefined') return true;
  return document.createElement('audio').canPlayType(mime === 'audio/ogg' ? 'audio/ogg; codecs=opus' : (mime ?? '')) !== '';
}

/** A voice note in a chat, with what was said in it. */
export function VoiceNote({ note, mine, transcript }: { note: ChatPhoto; mine: boolean; transcript: string }) {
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
  return <VoiceNoteView note={note} mine={mine} transcript={transcript} url={url} playable={playable && !failed} />;
}

export function VoiceNoteView({ note, mine, transcript, url, playable }: { note: ChatPhoto; mine: boolean; transcript: string; url: string | null; playable: boolean }) {
  const line = mediaStateLine(note, mine);
  const player = Boolean(note.path && playable && url);
  // The words are open at once when there is nothing to listen to.
  const [open, setOpen] = useState(!player);
  return (
    <div className="min-w-56 rounded-xl bg-navy-950/10 px-3 py-2 text-xs font-semibold dark:bg-surface/10">
      <p>Voice note{note.seconds === null ? '' : `, ${clock(note.seconds)}`}</p>
      {note.path && !playable ? <p>This voice note cannot play on this device. Read what was said below.</p> : null}
      {player && url ? <Player src={url} seconds={note.seconds} /> : null}
      {line ? <p className="mt-1">{line}</p> : null}
      {transcript ? (
        <>
          <button type="button" aria-expanded={open} onClick={() => setOpen(!open)} className="min-h-11 underline underline-offset-2 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
            {open ? 'Hide the words' : 'Read what was said'}
          </button>
          {open ? <p className="whitespace-pre-wrap pb-1 text-sm font-normal leading-relaxed [overflow-wrap:anywhere]">{transcript}</p> : null}
        </>
      ) : null}
    </div>
  );
}

function Player({ src, seconds }: { src: string; seconds: number | null }) {
  const audio = useRef<HTMLAudioElement>(null);
  const [playing, setPlaying] = useState(false);
  const [at, setAt] = useState(0);
  const [length, setLength] = useState(seconds ?? 0);
  const [problem, setProblem] = useState(false);
  const toggle = () => {
    const el = audio.current;
    if (!el) return;
    if (el.paused) void el.play().catch(() => setProblem(true));
    else el.pause();
  };
  return (
    <div className="mt-1 flex items-center gap-2">
      <audio ref={audio} src={src} preload="none" onPlay={() => setPlaying(true)} onPause={() => setPlaying(false)} onEnded={() => setAt(0)} onError={() => setProblem(true)}
        onTimeUpdate={(e) => setAt(e.currentTarget.currentTime)} onLoadedMetadata={(e) => Number.isFinite(e.currentTarget.duration) && setLength(e.currentTarget.duration)} />
      <button type="button" onClick={toggle} aria-label={playing ? 'Pause voice note' : 'Play voice note'}
        className="flex size-11 shrink-0 items-center justify-center rounded-full bg-navy-950 text-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <svg width="16" height="16" viewBox="0 0 16 16" fill="currentColor" aria-hidden>{playing ? <path d="M3 2h4v12H3zM9 2h4v12H9z" /> : <path d="M4 2l10 6-10 6z" />}</svg>
      </button>
      <input type="range" min={0} max={Math.max(length, 1)} step={1} value={Math.min(at, length)} aria-label="Position in the voice note" aria-valuetext={`${clock(at)} of ${clock(length)}`}
        onChange={(e) => {
          if (audio.current) audio.current.currentTime = Number(e.target.value);
          setAt(Number(e.target.value));
        }}
        className="h-11 min-w-0 flex-1 accent-navy-900 dark:accent-orange-500" />
      <span className="shrink-0 tabular-nums">{clock(at)} / {clock(length)}</span>
      {problem ? <span role="alert">It could not play.</span> : null}
    </div>
  );
}
