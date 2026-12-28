'use client';

import Link from 'next/link';
import { useEffect, useRef, useState, type ClipboardEvent } from 'react';
import { cn } from '@askalert/ui';
import type { ChatCosts } from '../../lib/app/chat-media-cost';
import { mediaCostLine, PHOTO_TYPES, pickPhotos, sendBlocked } from '../../lib/chat/chat-flow';
import { MediaIcon } from './chat-chips';

const FOCUS = 'focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
const MAX_TEXT = 4000;

/** The rule about phone numbers shows once while the app is open, in the first chat it applies to. */
let ruleShown = false;

export type ComposerProps = {
  mode: 'buyer' | 'vendor';
  onSend: (text: string, photos: File[]) => void;
  /** Null while it is unknown: the server still decides. */
  cost: ChatCosts | null;
  refreshCost: () => void;
  /** "46 of 60 chat messages left". */
  allowance: string | null;
  quickReplies: readonly string[];
  photosAllowed: boolean;
  /** Contact details stay private in this chat until the booking is paid. */
  contactsPrivate: boolean;
  ready: boolean;
};

/** The message box, the same for buyers and vendors. A draft is kept in memory only. Photos are uploaded when they are sent, not when they are picked. */
export function Composer({ mode, onSend, cost, refreshCost, allowance, quickReplies, photosAllowed, contactsPrivate, ready }: ComposerProps) {
  const [draft, setDraft] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [problem, setProblem] = useState<string | null>(null);
  const [sheet, setSheet] = useState(false);
  const [rule, setRule] = useState(false);
  const box = useRef<HTMLTextAreaElement>(null);

  useEffect(() => {
    if (!contactsPrivate || ruleShown) return;
    ruleShown = true;
    setRule(true);
  }, [contactsPrivate]);
  useEffect(() => {
    const el = box.current;
    if (!el) return;
    el.style.height = 'auto';
    el.style.height = `${Math.min(el.scrollHeight, 144)}px`;
  }, [draft]);

  const add = (files: File[]) => {
    if (files.length === 0) return;
    const next = pickPhotos(photos, files);
    setPhotos(next.photos);
    setProblem(next.problem);
    setSheet(false);
    // The price of a photo is a setting: ask again each time one is picked.
    refreshCost();
  };
  const paste = (event: ClipboardEvent) => {
    const files = [...event.clipboardData.files].filter((f) => f.type.startsWith('image/'));
    if (!photosAllowed || files.length === 0) return;
    event.preventDefault();
    add(files);
  };
  const blocked = sendBlocked({ photo: cost, text: cost?.text ?? null }, photos.length);
  const empty = !draft.trim() && photos.length === 0;
  const submit = () => {
    if (empty || blocked || !ready) return;
    onSend(draft, photos);
    setDraft('');
    setPhotos([]);
    setProblem(null);
    setRule(false);
    box.current?.focus();
  };

  return (
    <form className="space-y-2" onSubmit={(event) => {
      event.preventDefault();
      submit();
    }}>
      {photos.length > 0 ? <PickedPhotos photos={photos} onRemove={(at) => setPhotos(photos.filter((_, i) => i !== at))} /> : null}
      {problem ? <p role="alert" className="text-xs font-semibold text-foreground">{problem}</p> : null}
      <CostLine mode={mode} cost={cost} photos={photos.length} allowance={allowance} />
      {rule ? <p className="text-xs text-muted-foreground">Phone numbers, emails and addresses are hidden until the booking is paid on AskAlert.</p> : null}
      {quickReplies.length > 0 && empty ? (
        <div role="group" aria-label="Quick replies" className="flex gap-2 overflow-x-auto pb-0.5">
          {quickReplies.map((reply) => (
            <button key={reply} type="button" onClick={() => {
              setDraft(reply);
              box.current?.focus();
            }} className={cn('min-h-11 shrink-0 rounded-full border border-border bg-surface-subtle px-3.5 text-xs font-semibold text-foreground hover:border-orange-500/50 dark:bg-card-muted', FOCUS)}>{reply}</button>
          ))}
        </div>
      ) : null}
      <div className="flex items-end gap-1 rounded-[1.6rem] border border-border bg-card p-1.5 focus-within:border-orange-500/60 focus-within:ring-2 focus-within:ring-orange-500/25">
        {photosAllowed ? (
          <button type="button" aria-label="Attach a photo" aria-expanded={sheet} disabled={!ready} onClick={() => setSheet(!sheet)}
            className={cn('flex size-11 shrink-0 items-center justify-center rounded-full text-foreground hover:bg-orange-500/10 disabled:opacity-40', FOCUS)}>
            <svg width="22" height="22" viewBox="0 0 24 24" fill="none" aria-hidden stroke="currentColor" strokeWidth="2" strokeLinecap="round"><path d="M12 5v14M5 12h14" /></svg>
          </button>
        ) : null}
        <textarea ref={box} rows={1} value={draft} maxLength={MAX_TEXT} disabled={!ready} aria-label="Message" placeholder="Write a message"
          onChange={(event) => setDraft(event.target.value)} onPaste={paste}
          onKeyDown={(event) => {
            // On a phone the Enter key makes a new line; the button sends.
            if (event.key === 'Enter' && !event.shiftKey && !event.nativeEvent.isComposing && window.matchMedia('(pointer: fine)').matches) {
              event.preventDefault();
              submit();
            }
          }}
          className="max-h-36 min-h-11 flex-1 resize-none overflow-y-auto bg-transparent px-2 py-2.5 text-base leading-relaxed text-foreground placeholder:text-muted-foreground focus:outline-none disabled:opacity-50 lg:text-[15px]" />
        <button type="submit" disabled={empty || blocked || !ready} aria-label="Send message"
          className={cn('flex size-11 shrink-0 items-center justify-center rounded-full bg-orange-500 text-navy-900 transition hover:bg-orange-400 disabled:bg-border disabled:text-muted-foreground', FOCUS)}>
          <svg width="18" height="18" viewBox="0 0 24 24" fill="none" aria-hidden><path d="M5 12h14M13 6l6 6-6 6" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" /></svg>
        </button>
      </div>
      {sheet ? <AttachSheet onPick={add} onClose={() => setSheet(false)} /> : null}
    </form>
  );
}

/** What sending will use, or why it is not possible and where to fix that. */
export function CostLine({ mode, cost, photos, allowance }: { mode: 'buyer' | 'vendor'; cost: ChatCosts | null; photos: number; allowance: string | null }) {
  const blocked = sendBlocked({ photo: cost, text: cost?.text ?? null }, photos);
  const line = photos > 0 && cost ? mediaCostLine(cost, photos) : blocked ? 'You have used your chat messages and your credit does not cover another.' : allowance;
  if (!line) return null;
  return (
    <p role="status" className={cn('text-xs', blocked ? 'font-semibold text-foreground' : 'text-muted-foreground')}>
      {line}
      {blocked ? (
        <>
          {' '}
          <Link href={mode === 'vendor' ? '/vendor/plan/' : '/app/plan/'} className="inline-flex min-h-11 items-center font-bold text-orange-text underline">Upgrade</Link>
          {' or '}
          <Link href={mode === 'vendor' ? '/vendor/credits/' : '/app/credits/'} className="inline-flex min-h-11 items-center font-bold text-orange-text underline">add credit</Link>
        </>
      ) : null}
    </p>
  );
}

function PickedPhotos({ photos, onRemove }: { photos: File[]; onRemove: (index: number) => void }) {
  return (
    <ul aria-label="Photos to send" className="flex gap-3 overflow-x-auto pb-1 pt-2">
      {photos.map((photo, index) => (
        <li key={`${photo.name}-${photo.lastModified}-${index}`} className="relative shrink-0">
          <LocalPhoto file={photo} alt={`Photo ${index + 1} to send`} className="size-20 rounded-xl object-cover" />
          <button type="button" onClick={() => onRemove(index)} aria-label={`Remove photo ${index + 1}`} className={cn('absolute -right-2 -top-2 flex size-11 items-start justify-end', FOCUS)}>
            <span aria-hidden className="flex size-6 items-center justify-center rounded-full bg-navy-950 text-sm font-bold text-surface">×</span>
          </button>
        </li>
      ))}
    </ul>
  );
}

/** A photo that is still only on this device. */
export function LocalPhoto({ file, alt, className }: { file: File; alt: string; className: string }) {
  const [url, setUrl] = useState<string | null>(null);
  useEffect(() => {
    const next = URL.createObjectURL(file);
    setUrl(next);
    return () => URL.revokeObjectURL(next);
  }, [file]);
  // eslint-disable-next-line @next/next/no-img-element
  return url ? <img src={url} alt={alt} className={className} /> : <span className={cn('block bg-card-muted', className)} />;
}

function AttachSheet({ onPick, onClose }: { onPick: (files: File[]) => void; onClose: () => void }) {
  const first = useRef<HTMLInputElement>(null);
  useEffect(() => {
    first.current?.focus();
    const onKey = (event: KeyboardEvent) => event.key === 'Escape' && onClose();
    window.addEventListener('keydown', onKey);
    return () => window.removeEventListener('keydown', onKey);
  }, [onClose]);
  const choice = (label: string, camera: boolean) => (
    <label className="flex min-h-14 flex-1 cursor-pointer items-center justify-center gap-2 rounded-2xl border border-border bg-card px-4 text-sm font-bold text-foreground focus-within:ring-2 focus-within:ring-orange-500 hover:border-orange-500/50">
      <MediaIcon kind="image" />
      {label}
      <input ref={camera ? undefined : first} type="file" accept={PHOTO_TYPES.join(',')} multiple={!camera} {...(camera ? { capture: 'environment' as const } : {})} className="sr-only"
        onChange={(event) => {
          onPick([...(event.target.files ?? [])]);
          event.target.value = '';
        }} />
    </label>
  );
  return (
    <div role="group" aria-label="Attach a photo" className="flex gap-2">
      {choice('Photo from gallery', false)}
      {choice('Camera', true)}
    </div>
  );
}
