'use client';

import { useState, type ReactNode } from 'react';
import { Button, cn } from '@askalert/ui';
import { clubCall, type Club, type ClubSide } from '../../lib/app/club';
import { GROUP_RULE, GroupButton, JoinByCode, LeaveClub, useClubGroup } from '../club/join';
import { MyClubId } from './my-id';
import { PANEL } from './settings-parts';
import { money } from '../../lib/app/usage';

export const card = `space-y-3 p-4 ${PANEL}`;

/** The navy top of a club page. A member also sees their Ivy ID and the way into the WhatsApp group. */
export function ClubHeader({ side, club, eyebrow, title, line }: { side: ClubSide; club: Club | null | undefined; eyebrow?: string; title: string; line: string }) {
  const group = useClubGroup(club);
  return (
    <header className={cn('relative -mx-4 overflow-hidden rounded-b-[1.75rem] bg-navy-950 px-4 pb-5 pt-6 text-surface md:mx-0 md:mt-0 md:rounded-3xl md:p-6', side === 'export' && '-mt-6')}>
      <div aria-hidden className="pointer-events-none absolute inset-0 bg-[radial-gradient(ellipse_55%_70%_at_95%_0%,_var(--glow-orange-strong),_transparent_65%),radial-gradient(90%_90%_at_0%_0%,_var(--navy-700),_transparent_60%)]" />
      <div className="relative">
        {eyebrow ? <p className="text-xs font-bold uppercase tracking-[0.14em] text-orange-400">{eyebrow}</p> : null}
        <div className="flex flex-wrap items-center gap-2">
          <h1 className="text-balance text-2xl font-extrabold tracking-tight">{title}</h1>
          {club?.joined ? <span className="inline-flex min-h-6 items-center rounded-full border border-surface/25 bg-surface/10 px-2.5 text-xs font-bold">{club.level === 'ivy' ? 'Ivy Club Member' : 'Member'}</span> : null}
        </div>
        <p className="mt-1 text-sm text-surface/80">{line}</p>
        {club?.joined ? (
          <>
            <div className="mt-4 flex flex-wrap items-center justify-between gap-x-3 gap-y-2 rounded-2xl border border-surface/15 bg-surface/10 p-3"><MyClubId /><GroupButton group={group} /></div>
            {group && group.status !== 'off' ? <p className="mt-2 text-xs leading-relaxed text-surface/75">{GROUP_RULE}</p> : null}
          </>
        ) : null}
      </div>
    </header>
  );
}

/** For somebody who has not joined: one line on what joining gives, and the button. */
export function JoinCard({ club, children, onChange }: { club: Club; children: ReactNode; onChange: () => void }) {
  return (
    <section className={card}>
      <h2 className="text-base font-extrabold text-foreground">{club.headline}</h2>
      <p className="text-sm text-foreground">{children}</p>
      {club.by_code ? <JoinByCode club={club} onChange={onChange} /> : <PlainJoin club={club} onChange={onChange} />}
    </section>
  );
}

/** Leaving, kept away from the everyday parts of the page. */
export function ClubControls({ club, onChange }: { club: Club; onChange: () => void }) {
  return club.joined ? <section className={card}><h2 className="text-base font-extrabold text-foreground">Club settings</h2><LeaveClub club={club} onChange={onChange} /></section> : null;
}

function PlainJoin({ club, onChange }: { club: Club; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const join = async () => {
    setBusy(true);
    const res = await clubCall('club_join', { p_side: club.side });
    setBusy(false);
    setError(res.error);
    if (!res.error) onChange();
  };
  return (
    <>
      <p className="text-sm text-muted-foreground">
        {club.join_fee_minor > 0
          ? `Joining costs ${money(club.join_fee_minor)}, taken once from your ${club.side === 'export' ? 'vendor' : 'buyer'} credit.`
          : 'Joining is free.'}
      </p>
      <Button type="button" className="w-full" disabled={busy} onClick={() => void join()}>Join the club</Button>
      {club.join_fee_minor > 0 ? <Button href={club.side === 'export' ? '/vendor/credits/' : '/app/credits/'} variant="ghost" className="w-full">See your credit</Button> : null}
      {error ? <p role="alert" className="text-sm font-semibold text-foreground">{error}</p> : null}
    </>
  );
}

export function Faq({ items }: { items: [string, string][] }) {
  return (
    <section className={card}>
      <h2 className="text-base font-extrabold text-foreground">Questions</h2>
      {items.map(([q, a]) => (
        <details key={q} className="group border-t border-border/50 first-of-type:border-0">
          <summary className="flex min-h-11 cursor-pointer list-none items-center justify-between gap-3 rounded-lg text-sm font-semibold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 [&::-webkit-details-marker]:hidden">{q}<span aria-hidden className="text-lg leading-none text-muted-foreground transition motion-safe:duration-200 group-open:rotate-90">›</span></summary>
          <p className="pb-3 text-sm text-muted-foreground">{a}</p>
        </details>
      ))}
    </section>
  );
}
