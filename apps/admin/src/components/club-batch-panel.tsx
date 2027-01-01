'use client';

import { peopleCount, countOf } from '@askalert/core';
import { ClubInterestList } from './club-interest-list';
import { useCallback, useEffect, useState, type ReactNode } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { Button, Input, Select } from '@askalert/ui';
import { formatNairaFromKobo } from '../lib/format-naira';
import { paymentHref } from '../lib/payment-links';
import { STATE_NAMES, STEP_NAMES, clubError, nairaToKobo, type ClubBatch, type ClubBatches, type ClubImage, imageSchema } from '../lib/club';
import { can, type AdminAction } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { clubAdminCall } from './club-admin-shared';
import { ImageManager } from './club-images';
import { ClubPreview } from './club-preview';
import { ShipmentEditor } from './club-shipment-form';
import { Notice, Panel, StatGrid, StatTile, StatusBadge } from './admin-ui';
import { Gate } from './gate';

const demandSchema = z.object({ people: z.number(), units: z.number(), qualified_units: z.number(), needed_units: z.coerce.number(), supplier_confirmed: z.boolean(), gate_open: z.boolean() });
const moneySchema = z.object({ money_in: z.number(), refunded: z.number(), spent: z.number(), refunds_due: z.number(), balance: z.number(), reserve_breached: z.boolean(), reconciled: z.boolean(), rows: z.array(z.object({ kind: z.string(), amount_minor: z.number(), note: z.string() })) });
type Act = (fn: string, args: Record<string, unknown>) => Promise<boolean>;

/** A one-button step with its own boxes. */
function Step({ title, rpc, button, onSend, children, ready = true }: { title: string; rpc: AdminAction; button: string; onSend: () => Promise<unknown>; children?: ReactNode; ready?: boolean }) {
  const [busy, setBusy] = useState(false);
  return (
    <form className="space-y-3 rounded-2xl border border-border p-4" onSubmit={(event) => { event.preventDefault(); setBusy(true); void onSend().finally(() => setBusy(false)); }}>
      <h3 className="font-bold">{title}</h3>
      {children ? <div className="grid gap-3 sm:grid-cols-2">{children}</div> : null}
      <Gate rpc={rpc}><Button type="submit" variant="secondary" loading={busy} disabled={!ready}>{button}</Button></Gate>
    </form>
  );
}

function NextSteps({ batch, act }: { batch: ClubBatch; act: Act }) {
  const [note, setNote] = useState('');
  const [from, setFrom] = useState('');
  const [to, setTo] = useState('');
  const [rule, setRule] = useState('extend');
  const [reason, setReason] = useState('');
  const [order, setOrder] = useState('');
  const [code, setCode] = useState('');
  return (
    <>
      {batch.next_step && ['LOCKED', 'ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB'].includes(batch.state) ? (
        <Step title={`Next step: ${STEP_NAMES[batch.next_step] ?? batch.next_step}`} rpc="admin_add_club_milestone" button="Record this step" onSend={async () => {
          if (await act('admin_add_club_milestone', { p_batch: batch.id, p_milestone: batch.next_step, p_note: note, p_delivery_from: from || null, p_delivery_to: to || null })) { setNote(''); setFrom(''); setTo(''); }
        }}>
          <Input label="Note for members (optional)" value={note} maxLength={500} onChange={(event) => setNote(event.target.value)} />
          <span className="hidden sm:block" />
          <Input label="New estimate from" type="date" value={from} onChange={(event) => setFrom(event.target.value)} />
          <Input label="New estimate to" type="date" value={to} onChange={(event) => setTo(event.target.value)} />
        </Step>
      ) : null}
      {batch.window_ended ? (
        <Step title="The payment window has ended and the target was not met" rpc="admin_close_club_window" button="Do this" ready={reason.trim().length >= 5} onSend={() => (rule !== 'cancel' || window.confirm('Cancel this shipment? The price of every order is refunded. The processing fee follows the rule saved on each payment.') ? act('admin_close_club_window', { p_batch: batch.id, p_rule: rule, p_reason: reason }) : Promise.resolve(false))}>
          <Select label="What to do" value={rule} onChange={(event) => setRule(event.target.value)} options={[{ value: 'extend', label: 'Give members more time' }, { value: 'top_up', label: 'AskAlert buys the rest' }, { value: 'reduce', label: 'Order fewer units' }, { value: 'cancel', label: 'Cancel and return payments' }]} />
          <Input label="Reason" value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
        </Step>
      ) : null}
      {batch.state === 'READY' ? (
        <Step title="Hand over an order" rpc="admin_club_collect" button="Confirm pickup" ready={Boolean(order.trim() && code.trim())} onSend={async () => {
          if (await act('admin_club_collect', { p_order: order.trim(), p_code: code.trim() })) { setOrder(''); setCode(''); }
        }}>
          <Input label="Order" hint="Copy it from Orders" value={order} onChange={(event) => setOrder(event.target.value)} />
          <Input label="Pickup code the member shows" value={code} autoComplete="off" onChange={(event) => setCode(event.target.value)} />
        </Step>
      ) : null}
    </>
  );
}

function Money({ batchId, version, act }: { batchId: string; version: number; act: Act }) {
  const [money, setMoney] = useState<z.infer<typeof moneySchema> | null>(null);
  const [kind, setKind] = useState('supplier_payment');
  const [amount, setAmount] = useState('');
  const [note, setNote] = useState('');
  useEffect(() => {
    void clubAdminCall('admin_club_batch_money', { p_batch: batchId }).then((res) => setMoney(moneySchema.safeParse(res.data).data ?? null));
  }, [batchId, version]);
  if (!money) return null;
  return (
    <Panel title="Money" description={money.reconciled ? 'Matches the payments.' : 'Does not match the payments. Check it before paying anyone.'} tone={money.reconciled && !money.reserve_breached ? 'neutral' : 'warning'}>
      <div className="space-y-4">
        <StatGrid>
          <StatTile label="Received" value={formatNairaFromKobo(money.money_in)} />
          <StatTile label="Refunded" value={formatNairaFromKobo(money.refunded)} hint={money.refunds_due ? `${formatNairaFromKobo(money.refunds_due)} still due` : undefined} />
          <StatTile label="Paid out" value={formatNairaFromKobo(money.spent)} />
          <StatTile label="Balance" value={formatNairaFromKobo(money.balance)} tone={money.reserve_breached ? 'danger' : 'neutral'} hint={money.reserve_breached ? 'Below the refund reserve' : undefined} />
        </StatGrid>
        {money.rows.length ? <ul className="divide-y divide-border text-sm">{money.rows.map((r, i) => <li key={i} className="flex justify-between gap-3 py-2"><span>{r.kind.replaceAll('_', ' ')}{r.note ? `: ${r.note}` : ''}</span><span className="tabular-nums">{formatNairaFromKobo(r.amount_minor)}</span></li>)}</ul> : null}
        <Step title="Record money paid out" rpc="admin_add_club_cost" button="Record it" ready={Boolean(nairaToKobo(amount)) && note.trim().length >= 3} onSend={async () => {
          if (await act('admin_add_club_cost', { p_batch: batchId, p_kind: kind, p_amount_minor: nairaToKobo(amount), p_note: note })) { setAmount(''); setNote(''); }
        }}>
          <Select label="Kind" value={kind} onChange={(event) => setKind(event.target.value)} options={[{ value: 'supplier_payment', label: 'Paid to the supplier' }, { value: 'cost', label: 'Other cost' }, { value: 'adjustment', label: 'Correction' }]} />
          <Input label="Amount, naira" inputMode="numeric" value={amount} onChange={(event) => setAmount(event.target.value)} />
          <Input label="Note" value={note} maxLength={300} onChange={(event) => setNote(event.target.value)} />
        </Step>
      </div>
    </Panel>
  );
}

/** One shipment: where it stands, what to do next, its words, pictures and, for super admin and finance, its money. */
export function ClubBatchPanel({ batch, data, onClose, onChange }: { batch: ClubBatch; data: ClubBatches; onClose: () => void; onChange: () => Promise<void> }) {
  const { role } = useAdminStore();
  const [demand, setDemand] = useState<z.infer<typeof demandSchema> | null>(null);
  const [images, setImages] = useState<ClubImage[] | null>(null);
  const [notice, setNotice] = useState<{ text: string; good: boolean } | null>(null);
  const [part, setPart] = useState<'none' | 'edit' | 'preview'>('none');
  const [version, setVersion] = useState(0);
  const edits = can(role, 'admin_save_club_batch');
  const early = batch.state === 'DRAFT' || batch.state === 'INTEREST' || batch.state === 'GATE_READY';

  const load = useCallback(async () => {
    if (role !== 'finance') setDemand(demandSchema.safeParse((await clubAdminCall('admin_club_demand', { p_batch: batch.id })).data).data ?? null);
    if (edits) setImages(z.array(imageSchema).safeParse((await clubAdminCall('admin_club_batch_images', { p_batch: batch.id })).data).data ?? null);
  }, [batch.id, edits, role]);
  useEffect(() => {
    void load();
  }, [load, batch.state, version]);

  const act: Act = async (fn, args) => {
    const res = await clubAdminCall(fn, args);
    const refused = z.object({ ok: z.literal(false) }).safeParse(res.data).success;
    setNotice(res.error ? { text: clubError(res.error), good: false } : refused ? { text: 'Not done. The conditions are not met yet, or the code is wrong.', good: false } : { text: 'Done.', good: true });
    await onChange();
    setVersion((v) => v + 1);
    return !res.error && !refused;
  };
  const move = (to: string, ask?: string) => (!ask || window.confirm(ask)) && void act('admin_move_club_batch', { p_batch: batch.id, p_to: to });
  const live = batch.state !== 'DRAFT' && !batch.hidden;

  return (
    <div className="space-y-5">
      <Panel title={batch.product_name} description={`Shipment ${batch.id.slice(0, 8)}`} actions={<Button type="button" variant="ghost" onClick={onClose}>Back to the list</Button>}>
        <div className="space-y-4">
          <div className="flex flex-wrap gap-2"><StatusBadge tone="accent">{STATE_NAMES[batch.state] ?? batch.state}</StatusBadge>{batch.hidden ? <StatusBadge tone="warning">Not shown to members</StatusBadge> : null}{batch.window_ended ? <StatusBadge tone="danger">Window ended, decide now</StatusBadge> : null}</div>
          <StatGrid>
            <StatTile label="Units paid" value={`${batch.paid_units} of ${batch.target_units}`} />
            <StatTile label="Price of one" value={batch.unit_total_minor === null ? 'Not set' : formatNairaFromKobo(batch.unit_total_minor)} />
            {demand ? <StatTile label="Interested" value={peopleCount(demand.people)} hint={`${countOf(demand.units, 'unit')}, ${demand.qualified_units} at this price`} /> : null}
            {demand ? <StatTile label="Ready for payment" value={demand.gate_open ? 'Yes' : 'Not yet'} hint={`Needs ${countOf(demand.needed_units, 'unit')}${demand.supplier_confirmed ? '' : ' and the supplier’s yes'}`} tone={demand.gate_open ? 'success' : 'neutral'} /> : null}
          </StatGrid>
          {notice ? <Notice tone={notice.good ? 'success' : 'danger'}>{notice.text}</Notice> : null}
          <div className="flex flex-wrap items-center gap-2">
            {live ? <Gate rpc="admin_publish_club_batch"><Button type="button" variant="secondary" disabled={batch.state === 'PAYMENT_OPEN'} onClick={() => window.confirm('Take this shipment off the members’ list? Members who ordered still see it.') && void act('admin_publish_club_batch', { p_batch: batch.id, p_on: false })}>Unpublish</Button></Gate>
              : <Gate rpc="admin_publish_club_batch"><Button type="button" onClick={() => void act('admin_publish_club_batch', { p_batch: batch.id, p_on: true })}>Publish</Button></Gate>}
            {early && batch.state !== 'DRAFT' && demand?.gate_open ? <Gate rpc="admin_open_club_window"><Button type="button" onClick={() => window.confirm('Open payment? Members who showed interest are told.') && void act('admin_open_club_window', { p_batch: batch.id })}>Open payment</Button></Gate> : null}
            {batch.state === 'READY' ? <Gate rpc="admin_move_club_batch"><Button type="button" variant="secondary" onClick={() => move('COMPLETED', 'Close this shipment? Do this once every order is collected.')}>Close the shipment</Button></Gate> : null}
            <Gate rpc="admin_save_club_batch"><Button type="button" variant="secondary" onClick={() => setPart(part === 'edit' ? 'none' : 'edit')}>Edit</Button></Gate>
            {role !== 'finance' ? <Button type="button" variant="secondary" onClick={() => setPart(part === 'preview' ? 'none' : 'preview')}>Preview</Button> : null}
            {['DRAFT', 'INTEREST', 'GATE_READY', 'PAYMENT_OPEN', 'LOCKED', 'ORDERED', 'UNDER_TARGET'].includes(batch.state) ? <Gate rpc="admin_close_club_window"><Button type="button" variant="ghost" onClick={() => move('CANCELLED', 'Cancel this shipment? Members are told and the price of every order is refunded. The processing fee follows the rule saved on each payment.')}>Cancel the shipment</Button></Gate> : null}
          </div>
          {role === 'finance' ? null : <NextSteps batch={batch} act={act} />}
        </div>
      </Panel>
      {part === 'edit' ? <ShipmentEditor key={batch.id} batch={batch} products={data.products} onClose={() => setPart('none')} onSaved={async () => { setNotice({ text: 'Saved.', good: true }); await onChange(); setVersion((v) => v + 1); }} /> : null}
      {part === 'preview' ? <ClubPreview key={version} id={batch.id} onClose={() => setPart('none')} /> : null}
      {images ? <Panel title="Pictures of this shipment" description="Shown before the product’s own pictures. Optional."><ImageManager kind="batch" owner={batch.id} images={images} onChange={load} /></Panel> : null}
      {role === 'finance' ? null : <ClubInterestList key={version} batchId={batch.id} />}
      {data.money ? <Money batchId={batch.id} version={version} act={act} /> : null}
    </div>
  );
}

const evidenceSchema = z.object({
  order: z.object({ units: z.number(), total_minor: z.number(), status: z.string(), terms_version: z.string(), ordered_at: z.string(), paid_at: z.string().nullable() }),
  payment: z.object({ id: z.string(), status: z.string(), invoice_number: z.string().nullable(), receipt_number: z.string().nullable(), amount_minor: z.number() }),
  refunds: z.array(z.object({ amount_minor: z.number(), status: z.string(), at: z.string() })),
  events: z.array(z.object({ to: z.string(), note: z.string().nullable(), at: z.string() })),
});
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });

/** The record of one order, to read or to answer a payment query with. */
export function OrderEvidence({ orderId, onClose }: { orderId: string; onClose: () => void }) {
  const [state, setState] = useState<{ found: z.infer<typeof evidenceSchema> | null; error: string | null } | null>(null);
  useEffect(() => {
    void clubAdminCall('admin_club_order_evidence', { p_order: orderId }).then((res) => {
      const parsed = evidenceSchema.safeParse(res.data);
      setState({ found: parsed.data ?? null, error: parsed.success ? null : clubError(res.error ?? '') });
    });
  }, [orderId]);
  const e = state?.found;
  const facts: [string, ReactNode][] = e ? [
    ['Units', e.order.units], ['Total', formatNairaFromKobo(e.order.total_minor)], ['Status', e.order.status], ['Terms agreed', e.order.terms_version], ['Ordered', when(e.order.ordered_at)], ['Paid', e.order.paid_at ? when(e.order.paid_at) : 'Not paid'],
    ['Invoice', e.payment.invoice_number ?? 'None'], ['Receipt', e.payment.receipt_number ?? 'None'], ['Payment', <Link key="p" className="underline" href={paymentHref(e.payment.id)}>{e.payment.status}</Link>],
  ] : [];
  return (
    <Panel title="Order record" description={orderId} actions={<Button type="button" variant="ghost" onClick={onClose}>Close</Button>}>
      {state?.error ? <Notice tone="danger">{state.error}</Notice> : null}
      {e ? (
        <div className="grid gap-6 text-sm md:grid-cols-2">
          <dl className="divide-y divide-border">{facts.map(([label, value]) => <div key={label} className="flex justify-between gap-4 py-2"><dt className="text-muted-foreground">{label}</dt><dd className="text-right font-semibold">{value}</dd></div>)}</dl>
          <div className="space-y-4">
            <div><h4 className="font-bold">What happened to the shipment</h4><ol className="space-y-1">{e.events.map((v, i) => <li key={i}>{when(v.at)}: {STATE_NAMES[v.to] ?? v.to}{v.note ? `, ${v.note}` : ''}</li>)}</ol></div>
            <div><h4 className="font-bold">Refunds</h4>{e.refunds.length ? <ul>{e.refunds.map((r, i) => <li key={i}>{when(r.at)}: {formatNairaFromKobo(r.amount_minor)}, {r.status}</li>)}</ul> : <p>None.</p>}</div>
          </div>
        </div>
      ) : null}
    </Panel>
  );
}
