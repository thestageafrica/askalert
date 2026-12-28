'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { AppHeader } from './app-header';
import { ClubIntro, Faq, card } from './club-shared';
import { ClubOrders } from './club-orders';
import { clubCall, clubRead, clubSchema, openSchema, type Club, type ClubBatch, type ClubOpen } from '../../lib/app/club';
import { money } from '../../lib/app/usage';
import { navigateStatic } from '../../lib/app/static-nav';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

function BatchCard({ batch, onChange }: { batch: ClubBatch; onChange: () => void }) {
  const [units, setUnits] = useState(batch.mine?.units ?? batch.min_units);
  const [agreed, setAgreed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paying = batch.state === 'PAYMENT_OPEN';

  const send = async (fn: string, args: Record<string, unknown>) => {
    setBusy(true);
    const res = await clubCall(fn, args);
    setBusy(false);
    setNotice(res.error);
    return res.error ? null : (res.data as { payment_id?: string });
  };
  const interest = async (n: number) => {
    if (await send('club_set_interest', { p_batch: batch.id, p_units: n })) onChange();
  };
  const pay = async () => {
    const made = await send('club_checkout', { p_batch: batch.id, p_units: units, p_terms_version: 'preorder-v1' });
    if (made?.payment_id) navigateStatic(`/checkout/?id=${encodeURIComponent(made.payment_id)}`);
  };

  return (
    <article className={card}>
      {batch.image_url ? <img src={batch.image_url} alt="" className="h-40 w-full rounded-xl object-cover" /> : null}
      <h3 className="text-base font-extrabold text-foreground">{batch.name}{batch.demo ? ' (demonstration)' : ''}</h3>
      <p className="text-sm text-muted-foreground">{batch.description}</p>
      <p className="text-sm font-semibold text-foreground">
        {money(batch.unit_total_minor)} per {batch.unit_label}{batch.vat_minor > 0 ? `, including ${money(batch.vat_minor)} VAT` : ''}
      </p>
      {batch.delivery_from && batch.delivery_to ? <p className="text-sm text-muted-foreground">Expected {day(batch.delivery_from)} to {day(batch.delivery_to)}.</p> : null}
      {batch.interested !== null ? <p className="text-sm text-muted-foreground">{batch.interested} interested</p> : null}
      {paying && batch.window_ends_at ? <p className="text-sm font-semibold text-foreground">Payment closes {day(batch.window_ends_at)}.</p> : null}
      <Input label="Units" type="number" min={batch.min_units} max={batch.max_units} value={units}
        hint={`Up to ${batch.max_units}.`} onChange={(e) => setUnits(Math.max(1, Math.floor(Number(e.target.value) || 1)))} />
      {paying ? (
        <>
          <label className="flex min-h-11 items-start gap-2 text-sm">
            <input type="checkbox" className="mt-1 h-5 w-5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
            <span>I am pre-ordering from AskAlert, delivery dates are estimates, and if the shipment is cancelled my payment is returned.</span>
          </label>
          <Button type="button" className="min-h-11 w-full" disabled={!agreed || busy} onClick={() => void pay()}>Pay {money(batch.unit_total_minor * units)}</Button>
        </>
      ) : (
        <>
          <Button type="button" className="min-h-11 w-full" disabled={busy} onClick={() => void interest(units)}>{batch.mine ? 'Update my interest' : 'I am interested'}</Button>
          {batch.mine ? <Button type="button" variant="ghost" className="min-h-11 w-full" disabled={busy} onClick={() => void interest(0)}>Withdraw</Button> : null}
          <p className="text-xs text-muted-foreground">Showing interest costs nothing and is not an order.</p>
        </>
      )}
      {notice ? <p role="alert" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </article>
  );
}

function Extras({ open, onChange }: { open: ClubOpen; onChange: () => void }) {
  const [name, setName] = useState('');
  const [details, setDetails] = useState('');
  const [quantity, setQuantity] = useState('1');
  const [business, setBusiness] = useState(open.business?.business_name ?? '');
  const [cac, setCac] = useState(open.business?.cac_number ?? '');
  const [notice, setNotice] = useState<string | null>(null);

  const send = async (fn: string, args: Record<string, unknown>, done: string) => {
    const res = await clubCall(fn, args);
    setNotice(res.error ?? done);
    if (!res.error) onChange();
  };

  return (
    <>
      <Button type="button" variant="secondary" className="min-h-11 w-full"
        onClick={() => void send('club_watch', { p_on: !open.watching }, open.watching ? 'You will not be told.' : 'We will tell you.')}>
        {open.watching ? 'Stop notifying me' : 'Notify me about new shipments'}
      </Button>
      <section className={card}>
        <h2 className="text-base font-extrabold text-foreground">Request a product</h2>
        <Input label="Product" value={name} maxLength={120} onChange={(e) => setName(e.target.value)} />
        <Input label="Details" value={details} maxLength={1000} onChange={(e) => setDetails(e.target.value)} />
        <Input label="Quantity" type="number" min={1} value={quantity} onChange={(e) => setQuantity(e.target.value)} />
        <Button type="button" className="min-h-11 w-full" disabled={name.trim().length < 3}
          onClick={() => void send('club_request_product', { p_name: name, p_details: details, p_quantity: Math.max(1, Math.floor(Number(quantity) || 1)) }, 'Request received.')}>
          Send request
        </Button>
        {open.requests.map((r, i) => <p key={i} className="text-sm text-muted-foreground">{r.name} × {r.quantity}: {r.status}</p>)}
      </section>
      <section className={card}>
        <h2 className="text-base font-extrabold text-foreground">Buying as a business?</h2>
        {open.business ? <p className="text-sm text-muted-foreground">{open.business.verified ? 'Checked.' : 'Waiting to be checked.'}</p> : null}
        <Input label="Business name" value={business} maxLength={120} onChange={(e) => setBusiness(e.target.value)} />
        <Input label="CAC number" value={cac} maxLength={20} onChange={(e) => setCac(e.target.value)} />
        <Button type="button" variant="secondary" className="min-h-11 w-full" disabled={business.trim().length < 2}
          onClick={() => void send('club_save_business', { p_name: business, p_cac: cac }, 'Saved.')}>
          Save business details
        </Button>
      </section>
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </>
  );
}

export function ClubImportView() {
  const [club, setClub] = useState<Club | null>(null);
  const [open, setOpen] = useState<ClubOpen | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    const [c, o] = await Promise.all([clubRead(clubSchema, 'my_club', { p_side: 'import' }), clubRead(openSchema, 'club_list_open')]);
    setClub(c);
    setOpen(o);
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <AppHeader title="Ivy Club: Import" subtitle="Group shipments at one price for every member." />
      <div className="space-y-4 px-4 py-4">
        {loading ? <Skeleton className="h-40 w-full" /> : null}
        {!loading && !club ? <p className={card}>Ivy Club is not open yet.</p> : null}
        {club ? <ClubIntro club={club} onChange={() => void load()} /> : null}
        {open ? (
          <>
            <ClubOrders />
            {open.batches.length === 0 ? <p className={card}>No shipment is open right now.</p> : null}
            {open.batches.map((b) => <BatchCard key={b.id} batch={b} onChange={() => void load()} />)}
            <Extras open={open} onChange={() => void load()} />
            <Faq items={[
              ['How it works', 'You show interest. When enough members have, payment opens for a short window. When the shipment is full it is locked and ordered.'],
              ['When do I pay?', 'Only when payment opens, and only if you choose to.'],
              ['What if the shipment does not fill?', 'AskAlert extends the window, takes the rest, makes the shipment smaller, or cancels it and returns your payment.'],
              ['When will it arrive?', 'Each shipment shows an estimate. Dates can move.'],
              ['Something is damaged or missing', 'Open a claim from your order within 48 hours of pickup.'],
            ]} />
          </>
        ) : null}
      </div>
    </div>
  );
}
