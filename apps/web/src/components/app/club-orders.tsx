'use client';

import { countOf } from '@askalert/core';
import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { CLAIM_KIND, CLAIM_STATUS, ORDER_STATUS, clubCall, clubDay, clubLoad, clubRead, itemHref, ordersSchema, trackingSchema, type ClubOrder, type Tracking } from '../../lib/app/club';
import { addClubImages } from '../../lib/app/club-media';
import { useAppLimit } from '../../lib/app/app-limits';
import { money } from '../../lib/app/usage';
import { ThumbRow } from '../club/carousel';
import { ClubPicture } from '../club/club-picture';
import { DollarChoice } from '../club/dollar';
import { Problem, Timeline, panel } from '../club/parts';
import { PhotoPicker } from '../club/photo-picker';
import { ReviewForm, area } from '../club/reviews';

function ClaimForm({ orderId, onSent }: { orderId: string; onSent: () => void }) {
  const [open, setOpen] = useState(false);
  const [kind, setKind] = useState('');
  const [details, setDetails] = useState('');
  const [photos, setPhotos] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const limit = useAppLimit('club_claim_images');
  if (!open) return <Button type="button" variant="ghost" onClick={() => setOpen(true)}>Report a problem with this order</Button>;
  const send = async () => {
    setBusy(true);
    const res = await clubCall('club_open_claim', { p_order: orderId, p_kind: kind, p_details: details });
    const claim = (res.data as { claim_id?: string } | null)?.claim_id;
    const pictures = claim && photos.length ? await addClubImages('claim', claim, photos) : null;
    setBusy(false);
    setNotice(res.error ?? pictures);
    if (!res.error) onSent();
  };
  return (
    <form className="space-y-3 rounded-2xl bg-card-muted/60 p-4" onSubmit={(event) => { event.preventDefault(); void send(); }}>
      <fieldset>
        <legend className="text-sm font-medium text-foreground">What went wrong?</legend>
        <div className="mt-1 flex flex-wrap gap-x-4">
          {Object.entries(CLAIM_KIND).map(([value, label]) => <label key={value} className="flex min-h-11 items-center gap-2 text-sm text-foreground"><input type="radio" name={`claim-${orderId}`} className="size-5 accent-orange-500" checked={kind === value} onChange={() => setKind(value)} />{label}</label>)}
        </div>
      </fieldset>
      <label className="block space-y-1.5 text-sm font-medium text-foreground">Describe it
        <textarea className={area} value={details} maxLength={1000} onChange={(event) => setDetails(event.target.value)} />
      </label>
      <PhotoPicker photos={photos} onChange={setPhotos} limit={limit} />
      <div className="flex flex-wrap gap-2"><Button type="submit" loading={busy} disabled={!kind || details.trim().length < 10}>Send report</Button><Button type="button" variant="ghost" onClick={() => setOpen(false)}>Close</Button></div>
      {notice ? <p role="alert" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </form>
  );
}

function Order({ order, onChange }: { order: ClubOrder; onChange: () => void }) {
  const [tracking, setTracking] = useState<Tracking | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [asking, setAsking] = useState(false);
  const live = order.status === 'paid' || order.status === 'collected';
  const load = useCallback(async () => {
    if (live) setTracking(await clubRead(trackingSchema, 'club_tracking', { p_order: order.id }));
  }, [live, order.id]);
  useEffect(() => {
    void load();
  }, [load]);
  const send = async (fn: string) => {
    const res = await clubCall(fn, { p_order: order.id });
    setNotice(res.error);
    setAsking(false);
    if (!res.error) {
      onChange();
      await load();
    }
  };
  const pickup = tracking?.pickup;

  return (
    <li className="space-y-3 rounded-2xl border border-border/60 p-4">
      <div className="flex gap-3">
        <ClubPicture image={order.cover} alt="" className="size-16 shrink-0 rounded-xl" />
        <div className="min-w-0 flex-1">
          <Link href={itemHref(order.batch_id)} className="block truncate text-sm font-extrabold text-foreground underline-offset-2 hover:underline">{order.name}</Link>
          <p className="text-xs text-muted-foreground">{countOf(order.units, 'unit')}{order.option ? `, ${order.option}` : ''} · {clubDay(order.ordered_at)}</p>
          <p className="mt-0.5 text-sm font-bold tabular-nums text-foreground">{money(order.total_minor)}</p>
        </div>
        <span className="h-fit shrink-0 rounded-full bg-card-muted px-3 py-1 text-xs font-bold text-foreground">{ORDER_STATUS[order.status] ?? 'In progress'}</span>
      </div>
      {order.status === 'reserved' && order.payment_id ? (
        <>
          <Button href={`/checkout/?id=${encodeURIComponent(order.payment_id)}`} className="w-full">Finish paying</Button>
          <DollarChoice orderId={order.id} />
        </>
      ) : null}
      {pickup?.code ? (
        <div className="rounded-2xl bg-navy-950 p-4 text-surface">
          <p className="text-xs font-bold uppercase tracking-wide text-orange-400">Pickup code</p>
          <p className="text-3xl font-extrabold tracking-[0.2em]">{pickup.code}</p>
          <p className="mt-1 text-sm text-surface/80">Collect by {clubDay(pickup.deadline)}. {pickup.info}</p>
        </div>
      ) : null}
      {pickup?.collected_at && !pickup.confirmed_at ? <Button type="button" variant="secondary" className="w-full" onClick={() => void send('club_confirm_received')}>I received it</Button> : null}
      {live && order.timeline ? <details><summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold text-orange-text">Track this shipment</summary><div className="pt-2"><Timeline steps={order.timeline} /></div></details> : null}
      {order.batch_state === 'PAYMENT_OPEN' && (order.status === 'paid' || order.status === 'reserved') ? (
        asking ? (
          <div className="space-y-2 rounded-2xl bg-card-muted/60 p-4" role="group" aria-label="Cancel this order">
            <p className="text-sm font-semibold text-foreground">Cancel this order?{order.status === 'paid' ? ` You get ${order.refund_words ?? 'the price of your order'} back.` : ''}</p>
            <div className="flex flex-wrap gap-2"><Button type="button" onClick={() => void send('club_cancel_order')}>Yes, cancel it</Button><Button type="button" variant="ghost" onClick={() => setAsking(false)}>Keep it</Button></div>
          </div>
        ) : <Button type="button" variant="ghost" onClick={() => setAsking(true)}>Cancel this order</Button>
      ) : null}
      {tracking?.claim ? <div className="space-y-2"><p className="text-sm text-muted-foreground">Problem reported: {CLAIM_KIND[tracking.claim.kind] ?? tracking.claim.kind}. {CLAIM_STATUS[tracking.claim.status] ?? 'We are looking into it'}.</p><ThumbRow images={tracking.claim.images} name="Your report" /></div> : null}
      {order.status === 'collected' && tracking ? (
        <>
          <ReviewForm key={tracking.review?.id ?? 'new'} orderId={order.id} saved={tracking.review} onSaved={() => void load()} />
          {!tracking.claim ? <ClaimForm orderId={order.id} onSent={() => void load()} /> : null}
        </>
      ) : null}
      {notice ? <p role="alert" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </li>
  );
}

export function ClubOrders() {
  const [state, setState] = useState<{ data: ClubOrder[] | null; error: string | null }>({ data: null, error: null });
  const load = useCallback(async () => setState(await clubLoad(ordersSchema, 'club_my_orders')), []);
  useEffect(() => {
    void load();
  }, [load]);
  if (state.error) return <Problem text="Your orders could not load." onRetry={() => void load()} />;
  if (!state.data?.length) return null;
  return (
    <section id="orders" className={panel} aria-labelledby="club-orders">
      <h2 id="club-orders" className="mb-3 text-base font-extrabold text-foreground">Your orders</h2>
      <ul className="grid grid-cols-1 gap-3 xl:grid-cols-2">{state.data.map((o) => <Order key={o.id} order={o} onChange={() => void load()} />)}</ul>
    </section>
  );
}
