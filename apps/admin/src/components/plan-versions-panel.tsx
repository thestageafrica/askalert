'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { formatNairaFromKobo } from '../lib/format-naira';
import { limitFields, type PlanVersion } from '../lib/plan-catalog';
import { ConfirmDialog, Panel, StatusBadge } from './admin-ui';
import { Gate } from './gate';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
const figures = (v: PlanVersion) => limitFields(v.mode)
  .filter(({ key }) => v.limits[key] !== undefined)
  .map(({ key, label }) => `${label}: ${typeof v.limits[key] === 'boolean' ? (v.limits[key] ? 'yes' : 'no') : String(v.limits[key])}`)
  .join(', ');

/** Every published version of each plan, newest first. A super admin can publish an old one again. */
export function PlanVersionsPanel({ versions, editable, ready, change }: {
  versions: PlanVersion[]; editable: boolean; ready: boolean; change: (fn: string, args: Record<string, unknown>) => void;
}) {
  const [picked, setPicked] = useState<PlanVersion | null>(null);
  const plans = [...new Map(versions.map((v) => [v.plan_id, v.name]))];
  const latest = (id: string) => versions.find((v) => v.plan_id === id && v.current)?.version;
  return (
    <Panel title="Plan versions" description="Every change to a plan’s price or allowances is a new version. Restoring an old one publishes its figures again, for new purchases only. Plans people already have stay as they are.">
      {editable && !ready ? <p className="mb-2 text-sm text-muted-foreground">To restore a version, first write the reason at the top of this page.</p> : null}
      <div className="space-y-2">
        {plans.map(([id, name]) => (
          <details key={id} className="rounded-xl border border-border p-3">
            <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">{name}</summary>
            <ul className="space-y-2 text-sm">
              {versions.filter((v) => v.plan_id === id).map((v) => (
                <li key={v.version} className="space-y-2 rounded-xl border border-border p-3">
                  <p className="flex flex-wrap items-center gap-2 font-semibold">Version {v.version}, {v.price_minor === null ? 'price not recorded' : `${formatNairaFromKobo(v.price_minor)} a month`} {v.current ? <StatusBadge tone="success">On sale now</StatusBadge> : null}</p>
                  <p className="text-muted-foreground">{figures(v)}</p>
                  <p className="text-xs text-muted-foreground">{day(v.at)}{v.note ? `: ${v.note}` : ''}</p>
                  {editable && !v.current ? (
                    <Gate rpc="admin_restore_plan_version">
                      <Button type="button" variant="secondary" className="min-h-11" disabled={!ready} onClick={() => setPicked(v)}>Restore this version</Button>
                    </Gate>
                  ) : null}
                </li>
              ))}
            </ul>
          </details>
        ))}
      </div>
      <ConfirmDialog open={picked !== null} title={picked ? `Restore ${picked.name} version ${picked.version}?` : ''} confirmLabel="Restore this version"
        description={picked ? `${picked.price_minor === null ? 'The price stays as it is today, because the price of this version was not recorded.' : `New purchases will cost ${formatNairaFromKobo(picked.price_minor)} a month.`} ${figures(picked)}. Plans people already have do not change.` : ''}
        onCancel={() => setPicked(null)}
        onConfirm={() => {
          if (picked) change('admin_restore_plan_version', { p_plan_id: picked.plan_id, p_version: picked.version, p_base_version: latest(picked.plan_id) });
          setPicked(null);
        }} />
    </Panel>
  );
}
