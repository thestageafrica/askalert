'use client';

import { useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { accessSchema, clubRead, clubSchema, openSchema, type Club, type ClubBatch, type ClubSide } from '../../lib/app/club';
import { BatchCard } from './batch-card';

const STEPS: Record<ClubSide, string[]> = {
  import: ['Show interest in a product. It costs nothing.', 'Pay only when the shipment opens.', 'Follow it here and collect in Lagos.'],
  export: ['Tell us what you produce or sell.', 'We contact you when buyers ask for it.'],
};

/** Ivy Club on a home screen. The words are the ones staff wrote for this side of the club. */
export function ClubHomePanel({ side, club, batches }: { side: ClubSide; club: Pick<Club, 'headline' | 'intro' | 'joined'>; batches: ClubBatch[] }) {
  const home = side === 'export' ? '/vendor/club/' : '/app/club/';
  const id = `club-home-${side}`;
  return (
    <section aria-labelledby={id} className="relative overflow-hidden rounded-3xl bg-gradient-to-br from-navy-950 via-navy-900 to-navy-700 p-5 text-surface shadow-lg lg:p-8">
      <svg aria-hidden viewBox="0 0 200 200" className="pointer-events-none absolute -right-10 -top-10 size-56 text-orange-400/20" fill="none" stroke="currentColor" strokeWidth="1.5">
        <path d="M100 20 170 55v80l-70 35-70-35V55l70-35Z" /><path d="m30 55 70 35 70-35M100 90v80M65 38l70 35" />
      </svg>
      <div className={cn('relative grid gap-6', side === 'import' && 'lg:grid-cols-[minmax(0,19rem)_minmax(0,1fr)] lg:items-center lg:gap-8')}>
        <div className="min-w-0">
          <p className="text-xs font-bold uppercase tracking-widest text-orange-400">Ivy Club · {side === 'export' ? 'Export' : 'Import'}</p>
          <h2 id={id} className="mt-2 text-balance text-xl font-extrabold tracking-tight lg:text-2xl">{club.headline}</h2>
          <p className="mt-2 text-sm leading-relaxed text-surface/85">{club.intro}</p>
          <Button href={home} className="mt-4">{club.joined ? 'Open Ivy Club' : 'See how to join'}</Button>
        </div>
        {batches.length ? (
          <ul aria-label="Open shipments" className="-mx-5 flex snap-x scroll-px-5 gap-4 overflow-x-auto px-5 pb-2 lg:mx-0 lg:scroll-px-0 lg:px-0">
            {batches.slice(0, 4).map((batch) => <li key={batch.id} className="w-64 shrink-0 snap-start"><BatchCard batch={batch} /></li>)}
          </ul>
        ) : (
          <ol className={cn('grid gap-3', side === 'import' && 'sm:grid-cols-3')}>
            {STEPS[side].map((step, i) => (
              <li key={step} className="flex items-start gap-3 rounded-2xl border border-surface/15 bg-surface/5 p-4 text-sm font-semibold leading-snug">
                <span className="flex size-6 shrink-0 items-center justify-center rounded-full bg-orange-500 text-xs font-extrabold text-navy-900">{i + 1}</span>{step}
              </li>
            ))}
          </ol>
        )}
      </div>
    </section>
  );
}

/** Shows nothing until the server says this person has the club on this side. */
export function ClubHomeEntry({ side }: { side: ClubSide }) {
  const [state, setState] = useState<{ club: Club; batches: ClubBatch[] } | null>(null);
  useEffect(() => {
    let live = true;
    void (async () => {
      const access = await clubRead(accessSchema, 'my_club_access');
      if (!access?.[side]) return;
      const [club, open] = await Promise.all([clubRead(clubSchema, 'my_club', { p_side: side }), side === 'import' ? clubRead(openSchema, 'club_list_open') : null]);
      if (live && club) setState({ club, batches: open?.batches ?? [] });
    })();
    return () => {
      live = false;
    };
  }, [side]);
  return state ? <ClubHomePanel side={side} club={state.club} batches={state.batches} /> : null;
}
