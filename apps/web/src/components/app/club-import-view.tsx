'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { AppHeader } from './app-header';
import { ClubIntro, Faq, card } from './club-shared';
import { ClubOrders } from './club-orders';
import { BatchCard } from '../club/batch-card';
import { ClubPicture } from '../club/club-picture';
import { Problem } from '../club/parts';
import { ProductRequests } from '../club/requests';
import { clubCall, clubLoad, clubSchema, itemHref, openSchema, type Club, type ClubOpen } from '../../lib/app/club';

function Watch({ on, onChange }: { on: boolean; onChange: () => void }) {
  const [error, setError] = useState<string | null>(null);
  return (
    <div className="shrink-0">
      <Button type="button" variant="secondary" aria-pressed={on} onClick={() => void clubCall('club_watch', { p_on: !on }).then((res) => { setError(res.error); if (!res.error) onChange(); })}>
        {on ? 'Stop telling me' : 'Tell me about new ones'}
      </Button>
      {error ? <p role="alert" className="mt-1 text-sm font-semibold text-foreground">{error}</p> : null}
    </div>
  );
}

function Business({ saved, onChange }: { saved: ClubOpen['business']; onChange: () => void }) {
  const [name, setName] = useState(saved?.business_name ?? '');
  const [cac, setCac] = useState(saved?.cac_number ?? '');
  const [notice, setNotice] = useState<string | null>(null);
  return (
    <form className={card} onSubmit={(event) => {
      event.preventDefault();
      void clubCall('club_save_business', { p_name: name, p_cac: cac }).then((res) => { setNotice(res.error ?? 'Saved. We will check it.'); if (!res.error) onChange(); });
    }}>
      <h2 className="text-base font-extrabold text-foreground">Buying as a business?</h2>
      <p className="text-sm text-muted-foreground">{saved ? (saved.verified ? 'Your business is checked.' : 'Waiting to be checked.') : 'A checked business may order more units.'}</p>
      <Input label="Business name" value={name} maxLength={120} autoComplete="organization" onChange={(event) => setName(event.target.value)} />
      <Input label="CAC number" value={cac} maxLength={20} onChange={(event) => setCac(event.target.value)} />
      <Button type="submit" variant="secondary" disabled={name.trim().length < 2}>Save business details</Button>
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </form>
  );
}

export function ClubImportView() {
  const [state, setState] = useState<{ club: Club | null; open: ClubOpen | null; error: string | null } | null>(null);
  const load = useCallback(async () => {
    const [club, open] = await Promise.all([clubLoad(clubSchema, 'my_club', { p_side: 'import' }), clubLoad(openSchema, 'club_list_open')]);
    setState({ club: club.data, open: open.data, error: club.error ?? open.error });
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const { club, open, error } = state ?? {};

  return (
    <div>
      <AppHeader title="Ivy Club" subtitle="Group shipments at one price for every member." />
      <div className="space-y-6 py-5">
        {!state ? <div className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3" aria-busy="true">{[0, 1, 2].map((n) => <Skeleton key={n} className="h-80 w-full rounded-3xl" />)}</div> : null}
        {error ? <Problem text={error} onRetry={() => { setState(null); void load(); }} /> : null}
        {club ? <ClubIntro club={club} onChange={() => void load()} /> : null}
        {open ? (
          <>
            <section aria-labelledby="club-open">
              <div className="mb-3 flex flex-wrap items-center justify-between gap-3">
                <h2 id="club-open" className="text-lg font-extrabold text-foreground">Open shipments</h2>
                <Watch on={open.watching} onChange={() => void load()} />
              </div>
              {open.batches.length ? (
                <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">{open.batches.map((b) => <li key={b.id}><BatchCard batch={b} /></li>)}</ul>
              ) : (
                <div className={card}><p className="font-bold text-foreground">No shipment is open right now.</p><p className="text-sm text-muted-foreground">Ask for a product below, or let us tell you when one opens.</p></div>
              )}
            </section>
            <ClubOrders />
            {open.wishes.length ? (
              <section aria-labelledby="club-saved">
                <h2 id="club-saved" className="mb-3 text-base font-extrabold text-foreground">Saved, not open now</h2>
                <ul className="flex gap-3 overflow-x-auto pb-1">
                  {open.wishes.map((w) => <li key={w.product_id} className="w-36 shrink-0"><Link href={itemHref(w.product_id)} className="block space-y-2 rounded-2xl focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"><ClubPicture image={w.cover} alt="" className="aspect-square w-full rounded-2xl" /><span className="block truncate text-sm font-bold text-foreground">{w.name}</span></Link></li>)}
                </ul>
              </section>
            ) : null}
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.4fr)_minmax(0,1fr)] lg:items-start">
              <ProductRequests />
              <div className="space-y-5">
                <Business saved={open.business} onChange={() => void load()} />
                <Faq items={[
                  ['How it works', 'You show interest. When enough members have, payment opens for a short window. When the shipment is full it is locked and ordered.'],
                  ['When do I pay?', 'Only when payment opens, and only if you choose to.'],
                  ['What if the shipment does not fill?', 'AskAlert extends the window, takes the rest, makes the shipment smaller, or cancels it and returns the price of your order. The rule for the payment processing fee is shown before you pay.'],
                  ['When will it arrive?', 'Each shipment shows an estimate. Dates can move.'],
                  ['Something is damaged or missing', 'Report it from your order within 48 hours of pickup.'],
                ]} />
              </div>
            </div>
          </>
        ) : null}
      </div>
    </div>
  );
}
