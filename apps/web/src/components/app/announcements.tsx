'use client';

import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth/auth-provider';
import { contentImage, keep, loadAnnouncements, mayInterrupt, takePopupTurn, tapAnnouncement, type AnnouncementCard, type Announcements as Answer } from '../../lib/app/announcements';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

function Gift() {
  return (
    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 8h18v4H3zM5 12v9h14v-9M12 8v13M12 8S10.5 3 7.8 3A2.5 2.5 0 0 0 7.5 8H12Zm0 0s1.5-5 4.2-5A2.5 2.5 0 0 1 16.5 8H12Z" />
    </svg>
  );
}
function News() {
  return (
    <svg width="44" height="44" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
      <path d="M3 10v4a1 1 0 0 0 1 1h3l9 5V4L7 9H4a1 1 0 0 0-1 1Zm16-1.5a5 5 0 0 1 0 7" />
    </svg>
  );
}

/** The card itself, also used by the preview in tests. */
export function PopupCard({ card, onOpen, onClose }: { card: AnnouncementCard; onOpen: () => void; onClose: () => void }) {
  return (
    <div className="overflow-hidden rounded-[1.5rem] bg-card text-foreground">
      <div className="relative flex min-h-36 items-center justify-center bg-navy-950 text-orange-500">
        {/* eslint-disable-next-line @next/next/no-img-element */}
        {card.image ? <img src={contentImage(card.image)} alt={card.alt} className="max-h-52 w-full object-cover" /> : card.offer ? <Gift /> : <News />}
        <button type="button" aria-label="Close" onClick={onClose} className="absolute right-2 top-2 flex size-11 items-center justify-center rounded-full bg-navy-950/70 text-xl text-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">×</button>
      </div>
      <div className="space-y-2 p-5">
        <h2 id="announcement-title" className="text-lg font-extrabold">{card.title}</h2>
        <p className="whitespace-pre-line text-sm text-muted-foreground">{card.body}</p>
        {card.url ? <Link href={card.url} onClick={onOpen} className="mt-3 flex min-h-12 w-full items-center justify-center rounded-2xl bg-orange-500 px-5 text-base font-bold text-navy-900">{card.button || 'Open'}</Link> : null}
        <button type="button" onClick={onClose} className="flex min-h-11 w-full items-center justify-center text-sm font-semibold text-muted-foreground">{card.url ? 'Not now' : 'Close'}</button>
      </div>
    </div>
  );
}

export function BannerStrip({ card, onOpen, onClose }: { card: AnnouncementCard; onOpen: () => void; onClose: () => void }) {
  return (
    <aside aria-label="Announcement" className="mx-auto mt-2 flex w-[calc(100%-1.5rem)] max-w-3xl items-start gap-2 rounded-2xl border border-orange-500/30 bg-orange-500/10 p-3 pr-1 text-sm text-foreground">
      <div className="min-w-0 flex-1">
        <p className="break-words font-bold">{card.title}</p>
        <p className="break-words text-xs text-muted-foreground">{card.body}</p>
        {card.url ? <Link href={card.url} onClick={onOpen} className="inline-flex min-h-11 items-center font-bold text-orange-text underline underline-offset-2">{card.button || 'Open'}</Link> : null}
      </div>
      <button type="button" aria-label="Close this announcement" onClick={onClose} className="flex size-11 shrink-0 items-center justify-center text-xl text-muted-foreground">×</button>
    </aside>
  );
}

/** A native dialog: the browser keeps the keyboard inside, closes on Escape and gives focus back. */
function Popup({ card, onOpen, onClose }: { card: AnnouncementCard; onOpen: () => void; onClose: () => void }) {
  const box = useRef<HTMLDialogElement>(null);
  useEffect(() => {
    const el = box.current;
    if (el && !el.open) el.showModal();
    return () => el?.close();
  }, []);
  return (
    <dialog ref={box} aria-labelledby="announcement-title" onCancel={(event) => { event.preventDefault(); onClose(); }} className="m-auto w-[calc(100%-2rem)] max-w-sm bg-transparent p-0 backdrop:bg-navy-950/50 motion-safe:animate-[plug-fade_.2s_ease-out]">
      <PopupCard card={card} onOpen={onOpen} onClose={onClose} />
    </dialog>
  );
}

export function Announcements({ mode }: { mode: 'buyer' | 'vendor' }) {
  const { user } = useAuth();
  const path = usePathname() || '/';
  const [data, setData] = useState<Answer | null>(null);
  const [popup, setPopup] = useState<AnnouncementCard | null>(null);
  const free = mayInterrupt(path);
  const here = useRef(free);
  here.current = free;

  useEffect(() => {
    if (!user) return;
    let live = true;
    // Opened from a bell notice: that counts as a tap.
    const from = new URLSearchParams(window.location.search).get('an');
    if (from && ID.test(from)) void tapAnnouncement(from, 'clicked');
    void loadAnnouncements(mode).then((next) => { if (live) setData(next); });
    return () => { live = false; };
  }, [user, mode]);

  // A popup waits for a quiet page and for any other window to be closed.
  const waiting = data?.popup ?? null;
  useEffect(() => {
    if (!waiting || !free) return;
    const timer = window.setTimeout(() => {
      if (!here.current || document.querySelector('[aria-modal="true"], dialog[open]') || !takePopupTurn()) return;
      setPopup(waiting);
      void tapAnnouncement(waiting.id, 'popup');
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [waiting, free]);

  const banner = data?.banner ?? null;
  const shown = free && banner ? banner.id : null;
  useEffect(() => { if (shown) void tapAnnouncement(shown, 'seen'); }, [shown]);

  const drop = (which: keyof Answer) => {
    const next = { banner: null, popup: null, ...data, [which]: null };
    setData(next);
    keep(mode, next);
  };
  const end = (which: keyof Answer, card: AnnouncementCard, what: 'clicked' | 'closed') => {
    void tapAnnouncement(card.id, what);
    if (which === 'popup') setPopup(null);
    drop(which);
  };
  return (
    <>
      {free && banner ? <BannerStrip card={banner} onOpen={() => end('banner', banner, 'clicked')} onClose={() => end('banner', banner, 'closed')} /> : null}
      {popup && free ? <Popup card={popup} onOpen={() => end('popup', popup, 'clicked')} onClose={() => end('popup', popup, 'closed')} /> : null}
    </>
  );
}
