'use client';

import { MyId } from './my-id';
import { useState } from 'react';
import { Button } from '@askalert/ui';
import { clubCall, type Club } from '../../lib/app/club';
import { ClubMember, JoinByCode } from '../club/join';
import { panel } from '../club/parts';
import { money } from '../../lib/app/usage';

export const card = `space-y-3 ${panel}`;

/** The headline, the joining step and the member level of one side. */
export function ClubIntro({ club, onChange }: { club: Club; onChange: () => void }) {
  return (
    <section className={card}>
      <h2 className="text-lg font-extrabold text-foreground">{club.headline}</h2>
      <p className="text-sm text-muted-foreground">{club.intro}</p>
      {club.joined ? <><MyId kind="club" /><ClubMember club={club} onChange={onChange} /></> : club.by_code ? <JoinByCode club={club} onChange={onChange} /> : <PlainJoin club={club} onChange={onChange} />}
    </section>
  );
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
        <details key={q}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-foreground">{q}</summary>
          <p className="pb-2 text-sm text-muted-foreground">{a}</p>
        </details>
      ))}
    </section>
  );
}
