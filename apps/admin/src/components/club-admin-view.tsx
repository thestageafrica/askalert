'use client';

import { countOf } from '@askalert/core';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { STATE_NAMES, batchesSchema, clubError, overviewSchema, type ClubBatch, type ClubBatches, type ClubOverview } from '../lib/club';
import { formatNairaFromKobo } from '../lib/format-naira';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { clubAdminCall } from './club-admin-shared';
import { ClubBatchPanel } from './club-batch-panel';
import { ExportInterestAccess, ExportInterestList, ExportOpenNotice } from './club-export-interest';
import { ClubGroupsPanel } from './club-groups';
import { ClubLists } from './club-lists';
import { ClubProducts } from './club-products';
import { ClubFigures, ClubHub, ClubRate, ClubSettings, ClubTesters } from './club-settings-panels';
import { ShipmentEditor } from './club-shipment-form';
import { ClubBusinessesPanel, ClubClaimsPanel, ClubRequestsPanel, ClubReviewsPanel } from './club-words';
import { EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';
import { Gate } from './gate';

type Side = 'import' | 'export';
type Part = 'shipments' | 'products' | 'orders' | 'requests' | 'reviews' | 'members' | 'groups' | 'interest' | 'settings';
const NAMES: Record<Part, string> = { shipments: 'Shipments', products: 'Products', orders: 'Orders', requests: 'Requests', reviews: 'Reviews and problems', members: 'Members', groups: 'WhatsApp groups', interest: 'Interest', settings: 'Settings' };

/** The parts a role gets. Finance sees the money of shipments and orders, and no shop pages. */
export function clubParts(role: Parameters<typeof can>[0], side: Side): Part[] {
  if (role === 'finance') return side === 'import' ? ['shipments', 'orders', 'settings'] : [];
  const boss: Part[] = can(role, 'admin_save_club_settings') ? ['settings'] : [];
  return side === 'import' ? ['shipments', 'products', 'orders', 'requests', 'reviews', 'members', 'groups', ...boss] : ['products', 'interest', 'members', 'groups', ...boss];
}

function Shipments({ data, onChange }: { data: ClubBatches; onChange: () => Promise<void> }) {
  const [open, setOpen] = useState<string | null>(null);
  const [making, setMaking] = useState(false);
  const [stage, setStage] = useState('all');
  const [notice, setNotice] = useState<string | null>(null);
  const batch = data.batches.find((b) => b.id === open);
  if (batch) return <ClubBatchPanel key={batch.id} batch={batch} data={data} onClose={() => setOpen(null)} onChange={onChange} />;
  if (making) return <ShipmentEditor batch={null} products={data.products} onClose={() => setMaking(false)} onSaved={async (id) => { await onChange(); setMaking(false); setOpen(id); }} />;
  const copy = async (b: ClubBatch) => {
    const res = await clubAdminCall('admin_duplicate_club', { p_kind: 'batch', p_id: b.id });
    setNotice(res.error ? clubError(res.error) : 'Copied as a draft with the same price and no dates.');
    if (!res.error) await onChange();
  };
  const stages = ['all', ...new Set(data.batches.map((b) => b.stage))];
  // A demonstration product never reaches a member who is not on the Testers list, whatever its stage.
  const demos = new Set(data.products.filter((p) => p.demo).map((p) => p.id));
  const rows = data.batches.filter((b) => stage === 'all' || b.stage === stage);
  return (
    <>
      <Panel title="Shipments" actions={<Gate rpc="admin_save_club_price_claim"><Button type="button" onClick={() => setMaking(true)}>New shipment</Button></Gate>}>
        <div className="space-y-4">
          <FilterChips label="Stage" value={stage} onChange={setStage} options={stages.map((value) => ({ value, label: value === 'all' ? 'All' : value.replaceAll('_', ' ').replace(/^./, (c) => c.toUpperCase()), count: value === 'all' ? data.batches.length : data.batches.filter((b) => b.stage === value).length }))} />
          {notice ? <Notice>{notice}</Notice> : null}
          {rows.length === 0 ? <EmptyState title="No shipments here" description="A super admin makes the first one, with its costs. After that, operations can duplicate it." /> : (
            <ul className="space-y-3">
              {rows.map((b) => (
                <li key={b.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border p-4">
                  <div className="min-w-0 space-y-1 text-sm">
                    <p className="font-extrabold">{b.product_name}</p>
                    <p className="text-muted-foreground">{b.paid_units} of {b.target_units} units paid{b.unit_total_minor === null ? '' : ` · ${formatNairaFromKobo(b.unit_total_minor)} each`}</p>
                    <p className="flex flex-wrap gap-2"><StatusBadge tone="accent">{STATE_NAMES[b.state] ?? b.state}</StatusBadge>{b.hidden ? <StatusBadge tone="warning">Not shown</StatusBadge> : null}{demos.has(b.product_id) ? <StatusBadge tone="warning">Demonstration: only testers see it</StatusBadge> : null}{b.window_ended ? <StatusBadge tone="danger">Window ended, decide now</StatusBadge> : null}</p>
                  </div>
                  <div className="flex flex-wrap gap-2"><Button type="button" variant="secondary" onClick={() => setOpen(b.id)}>Open</Button><Gate rpc="admin_duplicate_club"><Button type="button" variant="ghost" onClick={() => void copy(b)}>Duplicate</Button></Gate></div>
                </li>
              ))}
            </ul>
          )}
        </div>
      </Panel>
      <ClubFigures />
    </>
  );
}

/** One Club area. Import is the buyer side, Export the vendor side; both are laid out the same way. */
export function ClubAdminView() {
  const { role } = useAdminStore();
  const [side, setSide] = useState<Side>('import');
  const [part, setPart] = useState<Part>('shipments');
  const [overview, setOverview] = useState<ClubOverview | null>(null);
  const [data, setData] = useState<ClubBatches | null>(null);
  const [error, setError] = useState<string | null>(null);

  const load = useCallback(async () => {
    const [top, list] = await Promise.all([clubAdminCall('admin_club_overview', { p_side: side }), clubAdminCall('admin_list_club_batches')]);
    const a = overviewSchema.safeParse(top.data);
    const b = batchesSchema.safeParse(list.data);
    if (a.success) setOverview(a.data);
    if (b.success) setData(b.data);
    setError(a.success && b.success ? null : clubError(top.error ?? list.error ?? ''));
  }, [side]);
  useEffect(() => {
    void load();
  }, [load]);

  const base = clubParts(role, side);
  const parts: Part[] = overview?.export_list && !base.includes('interest') ? ['interest', ...base] : base;
  const now = parts.includes(part) ? part : parts[0];
  const boss = can(role, 'admin_save_club_settings');

  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Members" title="Ivy Club" description="Import is bought in buyer mode. Export is vendor mode. Turn the club on under Settings, Features.">
        {overview ? <p className="text-sm font-semibold">{countOf(overview.members, 'member')}. Joining is {overview.join_fee_minor === 0 ? 'free' : formatNairaFromKobo(overview.join_fee_minor)}.</p> : null}
      </PageHeader>
      <div role="group" aria-label="Side" className="flex gap-2">
        {(['import', 'export'] as const).map((s) => <Button key={s} type="button" aria-pressed={side === s} variant={side === s ? 'primary' : 'secondary'} onClick={() => { setOverview(null); setSide(s); }}>{s === 'import' ? 'Import' : 'Export'}</Button>)}
      </div>
      {parts.length > 1 && now ? <FilterChips label="Part of the club" value={now} onChange={setPart} options={parts.map((value) => ({ value, label: NAMES[value] }))} /> : null}
      {overview && overview.waiting_for_link > 0 && parts.includes('groups') ? <Notice tone="warning">Members waiting for a group link: {overview.waiting_for_link}. Add a link under WhatsApp groups.</Notice> : null}
      {error ? <ErrorState message={error} onRetry={() => void load()} /> : null}
      {!data || !overview ? (error ? null : <LoadingRows />) : (
        <div key={`${side}:${now}`} className="space-y-5">
          {!now ? <EmptyState title="Nothing for your role here" /> : null}
          {now === 'shipments' ? <Shipments data={data} onChange={load} /> : null}
          {now === 'products' ? <ClubProducts side={side} data={data} onChange={load} /> : null}
          {now === 'orders' || now === 'members' ? <ClubLists kind={now} data={data} side={side} /> : null}
          {now === 'groups' ? <ClubGroupsPanel side={side} onChange={load} /> : null}
          {now === 'requests' ? <><ClubRequestsPanel />{can(role, 'admin_verify_club_business') ? <ClubBusinessesPanel /> : null}</> : null}
          {now === 'reviews' ? <><ClubClaimsPanel /><ClubReviewsPanel /></> : null}
          {now === 'interest' ? (
            <>
            <Panel title="Export interest" description="Counts only. No names are shown.">
              {overview.export_interest.length ? <ul className="divide-y divide-border text-sm">{overview.export_interest.map((r) => <li key={`${r.role}:${r.category}:${r.state}`} className="flex justify-between gap-3 py-2"><span>{r.category}, {r.state} ({r.role === 'exporter' ? 'Exporter' : 'Producer'})</span><span className="font-bold tabular-nums">{r.people}</span></li>)}</ul> : <EmptyState title="No interest yet" />}
            </Panel>
            {overview.export_list ? <><ExportInterestList /><ExportOpenNotice who="buyer" /></> : null}
            {can(role, 'admin_export_open_notice') ? <><ExportOpenNotice who="vendor" /><ExportInterestAccess /></> : null}
            </>
          ) : null}
          {now === 'settings' ? <>{boss ? <ClubSettings side={side} overview={overview} onSaved={load} /> : null}{boss && side === 'import' ? <ClubHub hub={overview.hub} onSaved={load} /> : null}{side === 'import' ? <ClubRate edits={boss} onSaved={load} /> : null}{boss ? <ClubTesters count={overview.testers} onSaved={load} /> : null}</> : null}
        </div>
      )}
    </div>
  );
}
