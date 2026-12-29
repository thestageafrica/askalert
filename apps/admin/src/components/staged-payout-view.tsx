'use client';

import Link from 'next/link';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminRpc } from '../lib/admin-rpc';
import { useAdminStore } from '../lib/admin-store';
import { can } from '../lib/permissions';
import { planProblem, stagedPayoutSchema, triggerName, TRIGGERS, type Stage, type StagedPayout, type StagedPlan, type Trigger } from '../lib/staged-payout';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ErrorState, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';

const FIELD = 'min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground';
const PROBLEMS: [string, string][] = [
  ['super_admin_required', 'Only a super admin can change this.'],
  ['reason_required', 'Write why, in at least 5 characters.'],
  ['percent_total', 'The parts must make 100 percent.'],
  ['last_stage_trigger', 'The last part must wait until the job is done.'],
  ['default_must_be_active', 'The plan used by default has to be on.'],
];
const problemText = (message: string) => PROBLEMS.find(([code]) => message.includes(code))?.[1] ?? 'That was not saved. Reload and try again.';
const NEW_STAGES: Stage[] = [{ name: 'When work starts', pct: 40, trigger: 'start' }, { name: 'When the job is done', pct: 60, trigger: 'done' }];
const categoriesSchema = z.array(z.object({ slug: z.string(), name: z.string() }));

/** One plan: its parts, and whether it is on and used by default. */
export function PlanEditor({ plan, reason, busy, onSave }: {
  plan: StagedPlan | null;
  reason: string;
  busy: boolean;
  onSave: (next: { id: string | null; name: string; stages: Stage[]; active: boolean; isDefault: boolean }) => void;
}) {
  const [name, setName] = useState(plan?.name ?? '');
  const [stages, setStages] = useState<Stage[]>(plan?.stages ?? NEW_STAGES);
  const [active, setActive] = useState(plan?.active ?? true);
  const [isDefault, setDefault] = useState(plan?.is_default ?? false);
  const change = (at: number, patch: Partial<Stage>) => setStages((all) => all.map((s, i) => (i === at ? { ...s, ...patch } : s)));
  const problem = planProblem(name, stages);
  return (
    <div className="space-y-3 rounded-2xl border border-border p-4">
      <Input label="Plan name" value={name} maxLength={60} onChange={(e) => setName(e.target.value)} />
      <ol className="space-y-3">
        {stages.map((s, i) => (
          <li key={i} className="grid gap-2 sm:grid-cols-[minmax(0,1fr)_6rem_minmax(0,1.3fr)_auto] sm:items-end">
            <Input label={`Part ${i + 1}`} value={s.name} maxLength={40} onChange={(e) => change(i, { name: e.target.value })} />
            <Input label="Percent" inputMode="numeric" value={String(s.pct || '')} maxLength={2} onChange={(e) => change(i, { pct: Number(e.target.value.replace(/\D/g, '')) })} />
            <label className="text-sm font-semibold">
              Paid
              <select className={FIELD} value={s.trigger} onChange={(e) => change(i, { trigger: e.target.value as Trigger })}>
                {Object.entries(TRIGGERS).map(([value, words]) => <option key={value} value={value}>{words}</option>)}
              </select>
            </label>
            <Button type="button" variant="ghost" className="min-h-11" disabled={stages.length <= 2} aria-label={`Remove part ${i + 1}`} onClick={() => setStages((all) => all.filter((_, x) => x !== i))}>Remove</Button>
          </li>
        ))}
      </ol>
      <div className="flex flex-wrap items-center gap-4 text-sm">
        <Button type="button" variant="secondary" className="min-h-11" disabled={stages.length >= 5} onClick={() => setStages((all) => [...all.slice(0, -1), { name: '', pct: 0, trigger: 'buyer_ok' }, all[all.length - 1]!])}>Add a part</Button>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={active} onChange={(e) => setActive(e.target.checked)} />On</label>
        <label className="flex min-h-11 items-center gap-2"><input type="checkbox" className="size-5" checked={isDefault} onChange={(e) => setDefault(e.target.checked)} />Used when a vendor has not chosen</label>
      </div>
      {problem ? <p className="text-sm font-semibold text-danger">{problem}</p> : null}
      <Button type="button" className="min-h-11" disabled={busy || problem !== null || reason.trim().length < 5} onClick={() => onSave({ id: plan?.id ?? null, name: name.trim(), stages, active, isDefault })}>
        {plan ? 'Save plan' : 'Add plan'}
      </Button>
    </div>
  );
}

export function StagedPayoutView() {
  const { role } = useAdminStore();
  const [data, setData] = useState<StagedPayout | null>(null);
  const [categories, setCategories] = useState<z.infer<typeof categoriesSchema>>([]);
  const [picked, setPicked] = useState<string[]>([]);
  const [failed, setFailed] = useState(false);
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<{ text: string; ok: boolean } | null>(null);
  const [round, setRound] = useState(0);
  const mayEdit = can(role, 'admin_save_staged_plan');

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return setFailed(true);
    const [page, cats] = await Promise.all([adminRpc(sb, 'admin_get_staged_payout'), sb.from('categories').select('slug, name').order('name')]);
    const parsed = stagedPayoutSchema.safeParse(page.data);
    const list = categoriesSchema.safeParse(cats.data);
    if (page.error || !parsed.success || !list.success) return setFailed(true);
    setFailed(false);
    setData(parsed.data);
    setPicked(parsed.data.categories);
    setCategories(list.data);
    setRound((n) => n + 1);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (fn: string, args: Record<string, unknown>) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    const { error } = await adminRpc(sb, fn, { ...args, p_reason: reason.trim() });
    setNotice(error ? { text: problemText(error.message), ok: false } : { text: 'Saved. It applies to quotes sent from now on.', ok: true });
    if (!error) {
      setReason('');
      await load();
    }
    setBusy(false);
  };

  if (failed) return <ErrorState message="Could not load this page. Try again." onRetry={() => void load()} />;
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Payouts" title="Paying in parts" description="The buyer pays once. The vendor is paid in parts as the work moves on. The plan is fixed on the vendor’s quote and on the buyer’s invoice."
        badges={data ? <StatusBadge status={data.on ? 'active' : 'off'}>{data.on ? 'On' : 'Off'}</StatusBadge> : undefined} />
      {!data ? <LoadingRows rows={4} label="Loading" /> : (
        <>
          <Panel title="Switch and amounts">
            <div className="space-y-2 text-sm">
              <p>{data.on ? 'On: new quotes in the categories below, at or above the smallest price, carry a plan.' : 'Off: every new booking is one payment and one payout.'} {data.running} {data.running === 1 ? 'booking still has' : 'bookings still have'} parts to pay. They finish as agreed, whatever the switch says.</p>
              <p>Turn it on or off under <Link className="font-bold underline" href="/settings/">Settings, Features</Link>. The smallest price, the smallest part, the days and who can agree are under <Link className="font-bold underline" href="/usage-costs/">Usage costs and limits</Link>.</p>
              {data.wording_on && !data.on ? <Notice tone="warning">The public wording about paying in stages is on, but paying in parts is off. Turn the wording off, or this on.</Notice> : null}
              {data.on && data.categories.length === 0 ? <Notice tone="warning">No category is chosen, so no quote gets a plan yet.</Notice> : null}
            </div>
          </Panel>
          {mayEdit ? <Input label="Reason for the change" hint="At least 5 characters." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} /> : null}
          {notice ? <Notice tone={notice.ok ? 'success' : 'warning'}>{notice.text}</Notice> : null}
          <Panel title="Categories" description="Only quotes in these categories can be paid in parts.">
            <ul className="grid gap-1 sm:grid-cols-2 lg:grid-cols-3">
              {categories.map((c) => (
                <li key={c.slug}>
                  <label className="flex min-h-11 items-center gap-3 text-sm">
                    <input type="checkbox" className="size-5" disabled={!mayEdit} checked={picked.includes(c.slug)} onChange={(e) => setPicked((all) => (e.target.checked ? [...all, c.slug] : all.filter((s) => s !== c.slug)))} />
                    {c.name}
                  </label>
                </li>
              ))}
            </ul>
            {mayEdit ? <Button type="button" className="mt-3 min-h-11" disabled={busy || reason.trim().length < 5} onClick={() => void save('admin_set_staged_categories', { p_slugs: picked })}>Save categories</Button> : null}
          </Panel>
          <Panel title="Plans" description="A change applies to quotes sent after it. Quotes, invoices and bookings that exist keep their plan.">
            <div className="space-y-4" key={round}>
              {data.plans.map((p) => mayEdit ? (
                <PlanEditor key={p.id} plan={p} reason={reason} busy={busy} onSave={(n) => void save('admin_save_staged_plan', { p_id: n.id, p_name: n.name, p_stages: n.stages, p_active: n.active, p_default: n.isDefault })} />
              ) : (
                <div key={p.id} className="rounded-2xl border border-border p-4 text-sm">
                  <p className="font-extrabold">{p.name}{p.is_default ? ' (default)' : ''}{p.active ? '' : ' (off)'}</p>
                  <ol className="mt-1 list-decimal pl-5">{p.stages.map((s, i) => <li key={i}>{s.name}: {s.pct}%. {triggerName(s.trigger)}</li>)}</ol>
                </div>
              ))}
              {mayEdit ? <PlanEditor plan={null} reason={reason} busy={busy} onSave={(n) => void save('admin_save_staged_plan', { p_id: null, p_name: n.name, p_stages: n.stages, p_active: n.active, p_default: n.isDefault })} /> : null}
            </div>
          </Panel>
          <Panel title="History">
            {data.history.length === 0 ? <p className="text-sm text-muted-foreground">No changes yet.</p> : (
              <ul className="space-y-1 text-sm">
                {data.history.map((h, i) => (
                  <li key={i}>
                    {h.action === 'staged_plan_saved' ? 'Plan saved' : h.action === 'staged_categories_saved' ? 'Categories saved' : 'Switch changed'} by {h.by ?? 'staff'} on {new Date(h.at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' })}: {h.reason ?? 'no reason'}
                  </li>
                ))}
              </ul>
            )}
          </Panel>
        </>
      )}
    </div>
  );
}
