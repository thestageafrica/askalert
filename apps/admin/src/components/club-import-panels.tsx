'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { formatNairaFromKobo } from '../lib/format-naira';
import { batchesSchema, dollarsToCents, nairaToKobo, type ClubBatches } from '../lib/club';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { ActionForm, Rows, clubAdminCall, type Run } from './club-admin-shared';
import { ClubBatchPanel } from './club-batch-panel';
import { Panel } from './admin-ui';
import { Gate } from './gate';

interface Business { user_id: string; business_name: string; cac_number: string | null; verified: boolean }
interface Claim { id: string; kind: string; details: string; status: string }
interface ProductRequest { id: string; name: string; quantity: number; status: string }
interface Metric { batch_id: string; name: string; state: string; interested: number; payers: number; paid_units: number; target_units: number; hours_to_lock: number | null; refunds: number; claims: number; days_late: number | null; margin_minor: number | null }
interface Rate { rate_kobo_per_usd: number; source: string; at: string }

export function ClubImportPanels({ run, version, filter }: { run: Run; version: number; filter: string }) {
  const shown = (text: string) => text.toLowerCase().includes(filter);
  const { role } = useAdminStore();
  const seesMoney = role === 'super_admin' || role === 'finance';
  const [data, setData] = useState<ClubBatches | null>(null);
  const [claims, setClaims] = useState<Claim[]>([]);
  const [requests, setRequests] = useState<ProductRequest[]>([]);
  const [metrics, setMetrics] = useState<Metric[]>([]);
  const [rates, setRates] = useState<Rate[]>([]);
  const [businesses, setBusinesses] = useState<Business[]>([]);
  const [chosen, setChosen] = useState<string | null>(null);

  const load = useCallback(async () => {
    const parsed = batchesSchema.safeParse((await clubAdminCall('admin_list_club_batches')).data);
    setData(parsed.success ? parsed.data : null);
    // Finance sees the money; claims and requests are for the others.
    if (role !== 'finance') {
      setClaims(((await clubAdminCall('admin_club_claims')).data as Claim[] | null) ?? []);
      setRequests(((await clubAdminCall('admin_club_requests')).data as ProductRequest[] | null) ?? []);
    }
    setMetrics(((await clubAdminCall('admin_club_metrics')).data as Metric[] | null) ?? []);
    if (can(role, 'admin_verify_club_business')) setBusinesses(((await clubAdminCall('admin_list_club_businesses')).data as Business[] | null) ?? []);
    if (seesMoney) setRates(((await clubAdminCall('admin_club_rates')).data as Rate[] | null) ?? []);
  }, [seesMoney, role]);
  useEffect(() => {
    void load();
  }, [load, version]);

  const batch = data?.batches.find((b) => b.id === chosen);
  const change: Run = async (fn, args) => {
    const out = await run(fn, args);
    await load();
    return out;
  };

  return (
    <>
      <Panel title="Batches" description="Choose a batch to work on it.">
        <Rows empty="No batches." rows={(data?.batches ?? []).filter((b) => shown(b.product_name + " " + b.state)).map((b) => ({
          key: b.id,
          text: `${b.product_name} ${b.id}: ${b.state}, target ${b.target_units}${b.price ? `, ${formatNairaFromKobo(b.price.unit_total_minor)} a unit` : ''}`,
          side: <Button type="button" variant="ghost" className="min-h-11" onClick={() => setChosen(b.id)}>Open</Button>,
        }))} />
      </Panel>
      {batch ? <ClubBatchPanel key={batch.id} batchId={batch.id} state={batch.state} run={change} /> : null}

      {can(role, 'admin_save_club_product') ? (
        <Panel title="New supplier, product and batch" description="To change one, type its ID and every field again. Goods costs are in dollars for one unit; local costs and the AskAlert fee are in naira for one unit.">
          <div className="space-y-4">
            <ActionForm rpc="admin_save_club_supplier" button="Save supplier" fields={[{ key: 'id', label: 'ID to change (empty for new)' }, { key: 'name', label: 'Supplier name' }, { key: 'notes', label: 'Notes' }]}
              send={(v) => change('admin_save_club_supplier', { p_id: v.id?.trim() || null, p_name: v.name, p_notes: v.notes })} />
            <ActionForm rpc="admin_save_club_product" button="Save product"
              fields={[{ key: 'id', label: 'ID to change (empty for new)' }, { key: 'name', label: 'Product name' }, { key: 'category', label: 'Category' }, { key: 'description', label: 'Description' }, { key: 'image', label: 'Image address (https)' }, { key: 'max', label: 'Most units per member', initial: '1' }, { key: 'supplier', label: 'Supplier ID' }, { key: 'published', label: 'Published (yes or no)', initial: 'no' }]}
              send={(v) => change('admin_save_club_product', { p_id: v.id?.trim() || null, p_data: { name: v.name, category: v.category, description: v.description, image_url: v.image, max_units: Number(v.max) || 1, supplier_id: v.supplier?.trim() || null, published: v.published?.trim() === 'yes' } })} />
            <Rows empty="No products." rows={[...(data?.products ?? []), ...(data?.suppliers ?? [])].map((p) => ({ key: p.id, text: `${p.name}: ${p.id}` }))} />
            <ActionForm rpc="admin_save_club_batch" button="Save batch"
              fields={[{ key: 'id', label: 'ID to change (empty for new)' }, { key: 'product', label: 'Product ID' }, { key: 'target', label: 'Target units' }, { key: 'goods', label: 'Product cost, USD' }, { key: 'shipping', label: 'Shipping, USD' }, { key: 'duty', label: 'Duty, USD' }, { key: 'handling', label: 'Handling, USD' }, { key: 'local', label: 'Local costs, naira' }, { key: 'fee', label: 'AskAlert fee, naira' }, { key: 'rate', label: 'Naira for one dollar' }, { key: 'source', label: 'Where the rate is from' }, { key: 'buffer', label: 'Rate buffer %', initial: '5' }, { key: 'confirmed', label: 'Supplier confirmed (yes or no)', initial: 'no' }, { key: 'from', label: 'Delivery from', type: 'date' }, { key: 'to', label: 'Delivery to', type: 'date' }]}
              send={(v) => {
                const cents = ['goods', 'shipping', 'duty', 'handling'].map((k) => dollarsToCents(v[k] ?? ''));
                const local = nairaToKobo(v.local ?? '');
                const fee = nairaToKobo(v.fee ?? '');
                const rate = nairaToKobo(v.rate ?? '');
                if (cents.includes(null) || local === null || fee === null || !rate) return null;
                return change('admin_save_club_batch', { p_id: v.id?.trim() || null, p_data: {
                  product_id: v.product?.trim(), target_units: Number(v.target), rate_kobo_per_usd: rate, rate_source: v.source, fx_buffer_pct: Number(v.buffer), supplier_confirmed: v.confirmed?.trim() === 'yes', delivery_from: v.from || null, delivery_to: v.to || null,
                  cost: { product_usd_cents: cents[0], shipping_usd_cents: cents[1], duty_usd_cents: cents[2], handling_usd_cents: cents[3], local_minor: local, fee_minor: fee },
                } });
              }} />
          </div>
        </Panel>
      ) : null}

      {seesMoney ? (
        <Panel title="Exchange rate" description="A new rate changes the price of unpaid batches only.">
          <div className="space-y-3">
            <ActionForm rpc="admin_set_club_rate" button="Set rate" fields={[{ key: 'rate', label: 'Naira for one dollar' }, { key: 'source', label: 'Source' }, { key: 'reason', label: 'Reason' }]}
              send={(v) => {
                const rate = nairaToKobo(v.rate ?? '');
                return rate ? change('admin_set_club_rate', { p_rate: rate, p_source: v.source, p_reason: v.reason }) : null;
              }} />
            <Rows empty="No rate recorded." rows={rates.map((r) => ({ key: r.at, text: `${formatNairaFromKobo(r.rate_kobo_per_usd)} a dollar, ${r.source}, ${r.at.slice(0, 10)}` }))} />
            <ActionForm rpc="admin_save_club_pickup" button="Save pickup details" fields={[{ key: 'info', label: 'Pickup place and hours' }, { key: 'reserve', label: 'Refund reserve %', initial: '10' }]}
              send={(v) => change('admin_save_club_pickup', { p_info: v.info, p_reserve_pct: Number(v.reserve) })} />
          </div>
        </Panel>
      ) : null}

      {role === 'finance' ? null : (<>
      <Panel title="Claims" description="Money back needs a super admin.">
        <Rows empty="No claims." rows={claims.filter((c) => shown(c.kind + " " + c.details + " " + c.status)).map((c) => ({ key: c.id, text: `${c.kind}: ${c.details} (${c.status}) ${c.id}` }))} />
        <ActionForm rpc="admin_move_club_batch" button="Answer a claim" fields={[{ key: 'id', label: 'Claim ID' }, { key: 'outcome', label: 'refunded, replaced or rejected' }, { key: 'amount', label: 'Refund in naira' }]}
          send={(v) => change('admin_club_claims', { p_id: v.id?.trim(), p_outcome: v.outcome?.trim(), p_refund_minor: nairaToKobo(v.amount ?? '') })} />
      </Panel>

      <Panel title="Product requests and businesses">
        <div className="space-y-3">
          <Rows empty="No requests." rows={requests.filter((r) => shown(r.name + " " + r.status)).map((r) => ({
            key: r.id,
            text: `${r.name} × ${r.quantity} (${r.status})`,
            side: ['reviewing', 'planned', 'declined'].map((s) => (
              <Gate key={s} rpc="admin_move_club_batch">
                <Button type="button" variant="ghost" className="min-h-11" onClick={() => void change('admin_club_requests', { p_id: r.id, p_status: s })}>{s}</Button>
              </Gate>
            )),
          }))} />
          <Rows empty="No business details." rows={businesses.filter((b) => shown(b.business_name)).map((b) => ({ key: b.user_id, text: b.business_name + " " + (b.cac_number ?? "") + (b.verified ? " (checked)" : "") + " " + b.user_id }))} />
          <ActionForm rpc="admin_verify_club_business" button="Check a business" fields={[{ key: 'user', label: 'Member ID' }, { key: 'max', label: 'Most units' }, { key: 'reason', label: 'Reason' }]}
            send={(v) => change('admin_verify_club_business', { p_user_id: v.user?.trim(), p_verified: true, p_max_units: Number(v.max) || null, p_reason: v.reason })} />
        </div>
      </Panel>

      </>)}

      <Panel title="Pilot figures">
        <Rows empty="Nothing to measure yet." rows={metrics.filter((m) => shown(m.name + " " + m.state)).map((m) => ({
          key: m.batch_id,
          text: `${m.name} (${m.state}): ${m.interested} interested, ${m.payers} paid, ${m.paid_units}/${m.target_units} units, locked after ${m.hours_to_lock ?? '—'} h, ${m.refunds} refunds, ${m.claims} claims, ${m.days_late ?? '—'} days late${m.margin_minor === null ? '' : `, left over ${formatNairaFromKobo(m.margin_minor)}`}`,
        }))} />
      </Panel>
    </>
  );
}
