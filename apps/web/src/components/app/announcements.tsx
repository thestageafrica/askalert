'use client';

import { AnnouncementPopup } from '@askalert/ui';
import Link from 'next/link';
import { usePathname } from 'next/navigation';
import { useEffect, useRef, useState } from 'react';
import { useAuth } from '../../lib/auth/auth-provider';
import { contentImage, isHome, keep, loadAnnouncements, mayInterrupt, takePopupTurn, tapAnnouncement, type AnnouncementCard, type Announcements as Answer } from '../../lib/app/announcements';

const ID = /^[0-9a-f]{8}(-[0-9a-f]{4}){3}-[0-9a-f]{12}$/;

/** The card itself, also used by the preview in tests. */
export function PopupCard({ card, onOpen, onClose }: { card: AnnouncementCard; onOpen: () => void; onClose: () => void }) {
  return (
    <AnnouncementPopup
      type={card.type}
      image={card.image ? contentImage(card.image) : null}
      alt={card.alt}
      title={card.title}
      body={card.body}
      titleId="announcement-title"
      close={<button type="button" aria-label="Close" onClick={onClose} className="flex size-11 items-center justify-center rounded-full bg-navy-950/80 text-xl text-surface focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">×</button>}
      actions={
        <>
          {card.url ? <Link href={card.url} onClick={onOpen} className="flex min-h-12 w-full items-center justify-center rounded-full bg-orange-500 px-5 text-base font-bold text-navy-900">{card.button || 'Open'}</Link> : null}
          <button type="button" onClick={onClose} className="mt-1 flex min-h-11 w-full items-center justify-center text-sm font-semibold text-foreground">{card.url ? 'Not now' : 'Close'}</button>
        </>
      }
    />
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
  const home = isHome(path);
  const here = useRef({ free, home });
  here.current = { free, home };

  useEffect(() => {
    if (!user) return;
    let live = true;
    // Opened from a bell notice: that counts as a tap.
    const from = new URLSearchParams(window.location.search).get('an');
    if (from && ID.test(from)) void tapAnnouncement(from, 'clicked');
    void loadAnnouncements(mode).then((next) => { if (live) setData(next); });
    return () => { live = false; };
  }, [user, mode, path]);

  // A popup waits for a quiet page and for any other window to be closed.
  const waiting = data?.popup ?? null;
  useEffect(() => {
    if (!waiting || !free || (waiting.home && !home)) return;
    const timer = window.setTimeout(() => {
      if (!here.current.free || (waiting.home && !here.current.home) || document.querySelector('[aria-modal="true"], dialog[open]') || !takePopupTurn(waiting.gap)) return;
      setPopup(waiting);
      void tapAnnouncement(waiting.id, 'popup');
      // One that may come back is asked for again, so the server decides each time.
      if (waiting.gap !== null) keep(mode, { banner: data?.banner ?? null, popup: null }, waiting);
    }, 2500);
    return () => window.clearTimeout(timer);
  }, [waiting, free, home, mode, data]);

  const banner = data?.banner ?? null;
  const shown = free && banner ? banner.id : null;
  useEffect(() => { if (shown) void tapAnnouncement(shown, 'seen'); }, [shown]);

  const drop = (which: keyof Answer, card: AnnouncementCard) => {
    const next = { banner: null, popup: null, ...data, [which]: null };
    setData(next);
    keep(mode, next, which === 'popup' ? card : null);
  };
  const end = (which: keyof Answer, card: AnnouncementCard, what: 'clicked' | 'closed') => {
    void tapAnnouncement(card.id, which === 'popup' && what === 'closed' ? 'popup_closed' : what);
    if (which === 'popup') setPopup(null);
    drop(which, card);
  };
  return (
    <>
      {free && banner ? <BannerStrip card={banner} onOpen={() => end('banner', banner, 'clicked')} onClose={() => end('banner', banner, 'closed')} /> : null}
      {popup && free ? <Popup card={popup} onOpen={() => end('popup', popup, 'clicked')} onClose={() => end('popup', popup, 'closed')} /> : null}
    </>
  );
}
