'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { card } from './club-shared';
import { MILESTONES, clubCall, clubRead, ordersSchema, trackingSchema, type ClubOrder, type Tracking } from '../../lib/app/club';
import { money } from '../../lib/app/usage';

const STATUS: Record<string, string> = {
  reserved: 'Waiting for payment', paid: 'Paid', released: 'Not paid', refund_due: 'Refund on its way', refunded: 'Refunded', collected: 'Collected',
};
const when = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', timeZone: 'Africa/Lagos' });

function Order({ order, onChange }: { order: ClubOrder; onChange: () => void }) {
  const [tracking, setTracking] = useState<Tracking | null>(null);
  const [problem, setProblem] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const live = order.status === 'paid' || order.status === 'collected';

  const load = useCallback(async () => {
    if (live) setTracking(await clubRead(trackingSchema, 'club_tracking', { p_order: order.id }));
  }, [live, order.id]);
  useEffect(() => {
    void load();
  }, [load]);

  const send = async (fn: string, args: Record<string, unknown>) => {
    const res = await clubCall(fn, args);
    setNotice(res.error);
    if (!res.error) {
      onChange();
      await load();
    }
  };

  return (
    <div className="space-y-2 rounded-xl border border-border p-3">
      <p className="text-sm font-semibold text-foreground">{order.name} × {order.units}: {money(order.total_minor)}</p>
      <p className="text-sm text-muted-foreground">{STATUS[order.status] ?? order.status}</p>
      {order.status === 'reserved' && order.payment_id ? (
        <Button href={`/checkout/?id=${encodeURIComponent(order.payment_id)}`} className="min-h-11 w-full">Finish paying</Button>
      ) : null}
      {order.batch_state === 'PAYMENT_OPEN' && (order.status === 'paid' || order.status === 'reserved') ? (
        <Button type="button" variant="ghost" className="min-h-11 w-full" onClick={() => void send('club_cancel_order', { p_order: order.id })}>Cancel this order</Button>
      ) : null}
      {tracking ? (
        <ol className="space-y-1">
          {tracking.milestones.map((m) => <li key={m.milestone} className="text-sm text-muted-foreground">{MILESTONES[m.milestone] ?? m.milestone}, {when(m.at)}{m.note ? `: ${m.note}` : ''}</li>)}
        </ol>
      ) : null}
      {tracking?.pickup?.code ? (
        <p className="text-sm font-semibold text-foreground">Pickup code {tracking.pickup.code}. Collect by {when(tracking.pickup.deadline)}. {tracking.pickup.info}</p>
      ) : null}
      {tracking?.pickup?.collected_at && !tracking.pickup.confirmed_at ? (
        <Button type="button" variant="secondary" className="min-h-11 w-full" onClick={() => void send('club_confirm_received', { p_order: order.id })}>I received it</Button>
      ) : null}
      {tracking?.claim ? <p className="text-sm text-muted-foreground">Claim: {tracking.claim.status}</p> : null}
      {order.status === 'collected' && tracking && !tracking.claim ? (
        <>
          <Input label="Damaged or missing? Tell us within 48 hours" value={problem} maxLength={1000} onChange={(e) => setProblem(e.target.value)} />
          <Button type="button" variant="ghost" className="min-h-11 w-full" disabled={problem.trim().length < 10}
            onClick={() => void send('club_open_claim', { p_order: order.id, p_kind: 'damaged', p_details: problem })}>Open a claim</Button>
        </>
      ) : null}
      {notice ? <p role="alert" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </div>
  );
}

export function ClubOrders() {
  const [orders, setOrders] = useState<ClubOrder[]>([]);
  const load = useCallback(async () => setOrders((await clubRead(ordersSchema, 'club_my_orders')) ?? []), []);
  useEffect(() => {
    void load();
  }, [load]);
  if (orders.length === 0) return null;
  return (
    <section className={card}>
      <h2 className="text-base font-extrabold text-foreground">Your orders</h2>
      {orders.map((o) => <Order key={o.id} order={o} onChange={() => void load()} />)}
    </section>
  );
}
