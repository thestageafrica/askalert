'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button } from '@askalert/ui';
import { formatNairaFromKobo } from '../lib/format-naira';
import { paymentHref } from '../lib/payment-links';
import { MILESTONE_STEPS, nairaToKobo } from '../lib/club';
import { useAdminStore } from '../lib/admin-store';
import { ActionForm, Rows, clubAdminCall, type Run } from './club-admin-shared';
import { Panel } from './admin-ui';
import { Gate } from './gate';

interface Demand { people: number; units: number; qualified_units: number; needed_units: number; supplier_confirmed: boolean; gate_open: boolean }
interface Order { id: string; units: number; status: string; payment_id: string; total_minor: number | null }
interface Money { money_in: number; refunded: number; spent: number; refunds_due: number; balance: number; reserve_breached: boolean; reconciled: boolean; rows: { kind: string; amount_minor: number; note: string }[] }

const NEXT: Record<string, string[]> = {
  DRAFT: ['INTEREST', 'CANCELLED'], INTEREST: ['GATE_READY', 'CANCELLED'], GATE_READY: ['INTEREST', 'CANCELLED'],
  PAYMENT_OPEN: ['CANCELLED'], LOCKED: ['CANCELLED'], ORDERED: ['CANCELLED'], UNDER_TARGET: ['CANCELLED'],
};

/** One batch: demand, window, shipment steps, orders and, for super admin and finance, its money. */
export function ClubBatchPanel({ batchId, state, run }: { batchId: string; state: string; run: Run }) {
  const { role } = useAdminStore();
  const seesMoney = role === 'super_admin' || role === 'finance';
  const seesOrders = seesMoney || role === 'operations';
  const [demand, setDemand] = useState<Demand | null>(null);
  const [orders, setOrders] = useState<Order[]>([]);
  const [money, setMoney] = useState<Money | null>(null);
  const [evidence, setEvidence] = useState<string | null>(null);

  const load = useCallback(async () => {
    if (role !== 'finance') setDemand((await clubAdminCall('admin_club_demand', { p_batch: batchId })).data as Demand | null);
    if (seesOrders) setOrders(((await clubAdminCall('admin_list_club_orders', { p_batch: batchId })).data as Order[] | null) ?? []);
    if (seesMoney) setMoney((await clubAdminCall('admin_club_batch_money', { p_batch: batchId })).data as Money | null);
  }, [batchId, role, seesMoney, seesOrders]);
  useEffect(() => {
    void load();
  }, [load, state]);

  const act = async (fn: string, args: Record<string, unknown>) => {
    await run(fn, args);
    await load();
  };
  const showEvidence = async (orderId: string) => {
    const res = await clubAdminCall('admin_club_order_evidence', { p_order: orderId });
    setEvidence(res.error ?? JSON.stringify(res.data, null, 2));
  };

  return (
    <Panel title="Batch" description={`State: ${state}`}>
      <div className="space-y-4">
        {demand ? (
          <p className="text-sm">
            {demand.people} interested, {demand.units} units, {demand.qualified_units} at this price of {demand.needed_units} needed.
            Supplier confirmed: {demand.supplier_confirmed ? 'yes' : 'no'}. Gate: {demand.gate_open ? 'met' : 'not met'}.
          </p>
        ) : null}
        <div className="flex flex-wrap gap-2">
          {(state === 'INTEREST' || state === 'GATE_READY') && demand?.gate_open ? (
            <Gate rpc="admin_open_club_window">
              <Button type="button" className="min-h-11" onClick={() => void act('admin_open_club_window', { p_batch: batchId })}>Open payment window</Button>
            </Gate>
          ) : null}
          {(NEXT[state] ?? []).map((to) => (
            <Gate key={to} rpc="admin_move_club_batch">
              <Button type="button" variant="secondary" className="min-h-11" onClick={() => void act('admin_move_club_batch', { p_batch: batchId, p_to: to })}>Move to {to}</Button>
            </Gate>
          ))}
        </div>
        {state === 'PAYMENT_OPEN' ? (
          <ActionForm rpc="admin_close_club_window" button="Close a short window" fields={[{ key: 'rule', label: 'extend, top_up, reduce or cancel' }, { key: 'reason', label: 'Reason' }]}
            send={(v) => act('admin_close_club_window', { p_batch: batchId, p_rule: v.rule?.trim(), p_reason: v.reason })} />
        ) : null}
        {['LOCKED', 'ORDERED', 'IN_TRANSIT', 'ARRIVED_HUB'].includes(state) ? (
          <ActionForm rpc="admin_add_club_milestone" button="Add shipment step"
            fields={[{ key: 'step', label: `Next of: ${MILESTONE_STEPS.join(', ')}` }, { key: 'note', label: 'Note' }, { key: 'from', label: 'New estimate from', type: 'date' }, { key: 'to', label: 'to', type: 'date' }]}
            send={(v) => act('admin_add_club_milestone', { p_batch: batchId, p_milestone: v.step?.trim(), p_note: v.note, p_delivery_from: v.from || null, p_delivery_to: v.to || null })} />
        ) : null}
        {seesOrders ? (
          <Rows empty="No orders." rows={orders.map((o) => ({
            key: o.id,
            text: `${o.units} units, ${o.status}${o.total_minor === null ? '' : `, ${formatNairaFromKobo(o.total_minor)}`}`,
            side: seesMoney ? (
              <>
                <Link className="inline-flex min-h-11 items-center underline" href={paymentHref(o.payment_id)}>Payment</Link>
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => void showEvidence(o.id)}>Evidence</Button>
              </>
            ) : null,
          }))} />
        ) : null}
        {evidence ? <pre className="max-h-80 overflow-auto rounded-xl border border-border p-3 text-xs">{evidence}</pre> : null}
        {state === 'READY' ? (
          <ActionForm rpc="admin_club_collect" button="Confirm pickup" fields={[{ key: 'order', label: 'Order ID' }, { key: 'code', label: 'Pickup code' }]}
            send={(v) => act('admin_club_collect', { p_order: v.order?.trim(), p_code: v.code })} />
        ) : null}
        {money ? (
          <>
            <p className="text-sm">
              In {formatNairaFromKobo(money.money_in)}, refunded {formatNairaFromKobo(money.refunded)}, spent {formatNairaFromKobo(money.spent)},
              refunds due {formatNairaFromKobo(money.refunds_due)}, balance {formatNairaFromKobo(money.balance)}.
              {money.reconciled ? ' Matches the payments.' : ' Does not match the payments.'}
              {money.reserve_breached ? ' Below the refund reserve.' : ''}
            </p>
            <Rows empty="No money yet." rows={money.rows.map((r, i) => ({ key: String(i), text: `${r.kind.replaceAll('_', ' ')}: ${formatNairaFromKobo(r.amount_minor)} ${r.note}` }))} />
            <ActionForm rpc="admin_add_club_cost" button="Record money paid out" fields={[{ key: 'kind', label: 'supplier_payment, cost or adjustment' }, { key: 'amount', label: 'Amount in naira' }, { key: 'note', label: 'Note' }]}
              send={(v) => {
                const amount = nairaToKobo(v.amount ?? '');
                return amount === null ? null : act('admin_add_club_cost', { p_batch: batchId, p_kind: v.kind?.trim(), p_amount_minor: amount, p_note: v.note });
              }} />
          </>
        ) : null}
      </div>
    </Panel>
  );
}
