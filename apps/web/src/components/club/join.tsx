'use client';

import { countOf } from '@askalert/core';
import { useEffect, useRef, useState } from 'react';
import { Button, Sheet } from '@askalert/ui';
import { WhatsAppGlyph } from '../auth/security-icons';
import { clubCall, clubLoad, clubRead, clubSchema, countdownText, groupSchema, joinCodeSchema, type Club, type ClubGroup, type ClubSide, type JoinCode } from '../../lib/app/club';
import { deviceId } from '../../lib/auth/account-security';
import { getWhatsAppUrl } from '../../lib/site';
import { whileVisible } from '../../lib/while-visible';

/** The tick box. Its version is kept with the membership; new words need a new version, here and in the database. */
export const GROUP_CONSENT = {
  version: 'club_group_v1',
  text: 'I understand that joining the club’s WhatsApp group shows my WhatsApp number to the other members of that group, and that the group is not run by AskAlert’s bot.',
};
export const joinText = (code: string): string => `JOIN IVY CLUB ${code}`;
export const GROUP_RULE = 'The group is for club news. Do not share vendor or buyer phone numbers, bank details or payment details there.';

export function JoinCodeStep({ code, secondsLeft, onAgain }: { code: string; secondsLeft: number; onAgain: () => void }) {
  if (secondsLeft <= 0) {
    return <div className="space-y-4"><p role="status" className="text-sm font-semibold text-foreground">This code has expired.</p><Button type="button" className="w-full" onClick={onAgain}>Get a new code</Button></div>;
  }
  return (
    <div className="space-y-4">
      <p className="text-sm text-foreground">Send this message to AskAlert on WhatsApp, from the number you want to use:</p>
      <p className="select-all rounded-2xl border border-border bg-card-muted px-4 py-4 text-center text-lg font-extrabold tracking-wide text-foreground">{joinText(code)}</p>
      <a href={getWhatsAppUrl(joinText(code))} target="_blank" rel="noopener noreferrer" className="inline-flex min-h-12 w-full items-center justify-center rounded-full bg-orange-500 px-5 text-sm font-bold text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring">Open WhatsApp</a>
      <p className="text-sm text-muted-foreground">The code works once, for {countdownText(secondsLeft)}. This page changes when you have joined.</p>
      <details className="text-sm text-muted-foreground">
        <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Nothing happened?</summary>
        <p>Send the message as it is, from the WhatsApp number on your account if you have one. If you sent STOP to AskAlert before, send START first.</p>
        <Button type="button" variant="ghost" className="mt-2" onClick={onAgain}>Get a new code</Button>
      </details>
    </div>
  );
}

export function JoinByCode({ club, onChange }: { club: Club; onChange: () => void }) {
  const [open, setOpen] = useState(false);
  const [agreed, setAgreed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [made, setMade] = useState<JoinCode | null>(null);
  const [now, setNow] = useState(0);
  const changed = useRef(onChange);
  changed.current = onChange;

  const begin = async () => {
    setBusy(true);
    const res = await clubLoad(joinCodeSchema, 'club_join_code_start', { p_side: club.side, p_consent: agreed ? GROUP_CONSENT.version : '', p_device: deviceId() || crypto.randomUUID() });
    setBusy(false);
    setNow(Date.now());
    setError(res.error);
    setMade(res.data);
  };
  const left = made ? Math.floor((Date.parse(made.expires_at) - now) / 1000) : 0;
  const waiting = open && left > 0;
  useEffect(() => {
    if (!waiting) return;
    let busyNow = false;
    const clock = window.setInterval(() => setNow(Date.now()), 1000);
    const stop = whileVisible(() => {
      if (busyNow) return;
      busyNow = true;
      void clubRead(clubSchema, 'my_club', { p_side: club.side }).then((found) => {
        busyNow = false;
        if (found?.joined) changed.current();
      });
    }, 4000);
    return () => {
      window.clearInterval(clock);
      stop();
    };
  }, [waiting, club.side]);

  return (
    <>
      <p className="text-sm text-muted-foreground">Joining is free. You join with a message on WhatsApp.</p>
      <Button type="button" className="w-full sm:w-auto" onClick={() => setOpen(true)}>Join the club</Button>
      <Sheet open={open} onOpenChange={(next) => { setOpen(next); if (!next) { setMade(null); setError(null); } }} title="Join the club">
        {made ? <JoinCodeStep code={made.code} secondsLeft={left} onAgain={() => void begin()} /> : (
          <div className="space-y-4">
            <ol className="list-decimal space-y-1 pl-5 text-sm text-foreground">
              <li>We give you a code that works for {countOf(club.code_minutes, 'minute')}.</li>
              <li>You send it to AskAlert on WhatsApp. This also links that number to your account.</li>
              <li>You get the link to the club’s WhatsApp group.</li>
            </ol>
            <p className="text-sm font-semibold text-foreground">{GROUP_RULE}</p>
            <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-foreground">
              <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-orange-500" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />{GROUP_CONSENT.text}
            </label>
            <Button type="button" className="w-full" disabled={!agreed || busy} onClick={() => void begin()}>Get my code</Button>
          </div>
        )}
        {error ? <p role="alert" className="mt-3 text-sm font-semibold text-foreground">{error}</p> : null}
      </Sheet>
    </>
  );
}

/** The way into the WhatsApp group. The link itself is never written on the page. */
export function GroupButton({ group }: { group: ClubGroup | null }) {
  if (!group || group.status === 'off') return null;
  if (!group.link) return <p role="status" className="w-full text-sm font-semibold">Your group link will arrive soon.</p>;
  return (
    <a href={group.link} target="_blank" rel="noopener noreferrer" referrerPolicy="no-referrer" className="inline-flex min-h-11 shrink-0 items-center justify-center gap-2 rounded-full bg-orange-500 px-4 text-sm font-bold text-navy-900 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-surface"><WhatsAppGlyph className="size-4" />Club group</a>
  );
}

/** The member's group, asked for once. Null while loading, and for a club without WhatsApp joining. */
export function useClubGroup(club: Club | null | undefined): ClubGroup | null {
  const [group, setGroup] = useState<ClubGroup | null>(null);
  const side = club?.joined && club.by_code ? club.side : null;
  useEffect(() => {
    if (!side) return setGroup(null);
    let live = true;
    void clubRead(groupSchema, 'my_club_group', { p_side: side }).then((found) => live && setGroup(found));
    return () => {
      live = false;
    };
  }, [side]);
  return group;
}

export function LeaveText({ side }: { side: ClubSide }) {
  return (
    <ul className="list-disc space-y-1 pl-5 text-sm text-foreground">
      <li>Your {side === 'export' ? 'saved products' : 'wishlist'} and club alerts stop.</li>
      {side === 'import' ? <li>Your interest in shipments you have not ordered from is withdrawn.</li> : null}
      <li>Orders you already paid for continue until they are complete.</li>
      <li>You can join again later with a new code.</li>
      <li>You must leave the WhatsApp group yourself. We cannot do that for you.</li>
    </ul>
  );
}

export function LeaveClub({ club, onChange }: { club: Club; onChange: () => void }) {
  const [asking, setAsking] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const leave = async () => {
    setBusy(true);
    const res = await clubCall('club_leave', { p_side: club.side });
    setBusy(false);
    setError(res.error);
    if (res.error) return;
    setAsking(false);
    onChange();
  };
  return (
    <>
      <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={() => setAsking(true)}>Leave the club</Button>
      <Sheet open={asking} onOpenChange={setAsking} title="Leave the club?">
        <div className="space-y-4">
          <LeaveText side={club.side} />
          <div className="flex flex-wrap gap-2"><Button type="button" disabled={busy} onClick={() => void leave()}>Leave the club</Button><Button type="button" variant="secondary" onClick={() => setAsking(false)}>Stay</Button></div>
          {error ? <p role="alert" className="text-sm font-semibold text-foreground">{error}</p> : null}
        </div>
      </Sheet>
    </>
  );
}
