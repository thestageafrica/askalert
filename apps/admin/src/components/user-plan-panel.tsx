'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { formatNairaFromKobo } from '../lib/format-naira';
import { PLAN_STATUS, planProblem, userPlanSchema, type UserPlan } from '../lib/plan-catalog';
import { can } from '../lib/permissions';
import { useAdminStore } from '../lib/admin-store';
import { adminBrowserClient } from '../lib/supabase-browser';
import { ConfirmDialog, LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';
import { Gate } from './gate';
import { PlanRefundPanel } from './plan-refund-panel';
import { WalletLedgerList } from './wallet-ledger';

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });
type Ask = { title: string; description: string; label: string; danger?: boolean; fn: string; args: Record<string, unknown> };

/** One person's plan and credit on one side: what they have, what they had, and the super admin's changes. */
export function UserPlanPanel({ userId, mode, onChanged }: { userId: string; mode: 'buyer' | 'vendor'; onChanged: () => void }) {
  const { role } = useAdminStore();
  const [data, setData] = useState<UserPlan | null>(null);
  const [failed, setFailed] = useState(false);
  const [reason, setReason] = useState('');
  const [days, setDays] = useState('7');
  const [naira, setNaira] = useState('');
  const [notice, setNotice] = useState<{ ok: boolean; text: string } | null>(null);
  const [ask, setAsk] = useState<Ask | null>(null);
  const [busy, setBusy] = useState(false);
  const [version, setVersion] = useState(0);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setFailed(true);
    const res = await adminRpc(client, 'admin_user_plan', { p_user_id: userId, p_mode: mode });
    const parsed = userPlanSchema.safeParse(res.data);
    setFailed(!parsed.success);
    if (parsed.success) setData(parsed.data);
  }, [userId, mode]);
  useEffect(() => {
    void load();
  }, [load]);

  async function run(action: Ask) {
    const client = adminBrowserClient();
    if (!client) return;
    setBusy(true);
    const res = await adminRpc(client, action.fn, { p_user_id: userId, p_mode: mode, ...action.args, p_reason: reason.trim() });
    setBusy(false);
    setAsk(null);
    setNotice(res.error ? { ok: false, text: planProblem(res.error.message) } : { ok: true, text: 'Saved. The person was told in the app.' });
    if (res.error) return;
    setReason('');
    setNaira('');
    setVersion((n) => n + 1);
    await load();
    onChanged();
  }

  const current = data?.rows.find((r) => r.status === 'active' && !r.free);
  const ready = reason.trim().length >= 10 && !busy;
  const dayCount = /^\d{1,3}$/.test(days.trim()) ? Number(days) : 0;
  const amount = /^-?\d{1,6}$/.test(naira.trim()) ? Number(naira) * 100 : 0;
  const side = mode === 'buyer' ? 'Buyer' : 'Vendor';

  return (
    <Panel id={`plan-${mode}`} title={`${side} plan and credit`} description="Every change needs a reason and is recorded with your name.">
      <div className="space-y-4">
        {failed ? <Notice tone="warning">Could not read this plan.</Notice> : null}
        {notice ? <Notice tone={notice.ok ? 'success' : 'warning'}>{notice.text}</Notice> : null}
        {data === null ? (failed ? null : <LoadingRows rows={2} label="Loading the plan" />) : (
          <>
            <p className="text-sm">
              {current ? <><strong>{current.plan}</strong>, {current.ends_at ? `ends ${day(current.ends_at)}` : 'legacy, no end date'}</> : <strong>Free allowance</strong>}
              <span className="block text-muted-foreground">Credit: {formatNairaFromKobo(data.balance_minor)}</span>
            </p>
            <details className="rounded-xl border border-border p-3">
              <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">Plan history</summary>
              <ul className="space-y-2 text-sm">
                {data.rows.map((r) => (
                  <li key={r.id} className="border-t border-border py-2">
                    <span className="flex flex-wrap items-center gap-2 font-semibold">{r.plan}<StatusBadge tone={r.status === 'active' ? 'success' : 'neutral'}>{PLAN_STATUS[r.status] ?? r.status}</StatusBadge></span>
                    <span className="block text-xs text-muted-foreground">
                      {day(r.starts_at)} to {r.ends_at ? day(r.ends_at) : 'no end date'}
                      {r.term_months ? ` · ${r.term_months} month${r.term_months === 1 ? '' : 's'}` : ''}
                      {r.price_paid_minor === null ? '' : ` · paid ${formatNairaFromKobo(r.price_paid_minor)}`}
                    </span>
                    {r.payment_id && can(role, 'admin_refund_plan') ? <RefundPlan paymentId={r.payment_id} onChanged={() => { void load(); onChanged(); }} /> : null}
                    {r.ended_reason ? <span className="block text-xs">Reason: {r.ended_reason}{r.ended_by ? ` (staff ${r.ended_by.slice(0, 8)})` : ''}</span> : null}
                  </li>
                ))}
              </ul>
            </details>
            <WalletLedgerList key={version} userId={userId} mode={mode} />
          </>
        )}
        <Gate rpc="admin_extend_plan">
          <div className="space-y-3 border-t border-border pt-3">
            <Input label="Reason" hint="At least 10 characters. Audited." value={reason} maxLength={300} onChange={(e) => setReason(e.target.value)} />
            <div className="flex flex-wrap items-end gap-2">
              <Input label="Days to add" inputMode="numeric" value={days} disabled={!current} onChange={(e) => setDays(e.target.value)} />
              <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || !current || dayCount < 1 || dayCount > 365}
                onClick={() => setAsk({ title: 'Extend this plan?', description: `${dayCount} days are added to the end date.`, label: 'Extend plan', fn: 'admin_extend_plan', args: { p_days: dayCount } })}>
                Extend by days
              </Button>
              <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || !current}
                onClick={() => setAsk({ title: 'End this plan now?', description: 'The person goes to the free allowance at once, and a renewal already paid for ends too. No money is returned.', label: 'End now', danger: true, fn: 'admin_end_plan', args: {} })}>
                End now
              </Button>
            </div>
            <div className="flex flex-wrap items-end gap-2">
              <Input label="Credit change (₦)" hint="Use a minus sign to take credit away." value={naira} onChange={(e) => setNaira(e.target.value)} />
              <Button type="button" variant="secondary" className="min-h-11" disabled={!ready || amount === 0}
                onClick={() => setAsk({ title: 'Change this credit?', description: `${formatNairaFromKobo(Math.abs(amount))} is ${amount > 0 ? 'added to' : 'taken from'} the ${mode} credit.`, label: 'Adjust credit', danger: amount < 0, fn: 'admin_adjust_credit', args: { p_amount_minor: amount } })}>
                Adjust credit
              </Button>
            </div>
          </div>
        </Gate>
      </div>
      <ConfirmDialog open={ask !== null} title={ask?.title ?? ''} description={ask?.description ?? ''} confirmLabel={ask?.label ?? ''} danger={ask?.danger} busy={busy}
        onConfirm={() => { if (ask) void run(ask); }} onCancel={() => setAsk(null)} />
    </Panel>
  );
}

/** The check runs, and is recorded, only when someone opens it. */
function RefundPlan({ paymentId, onChanged }: { paymentId: string; onChanged: () => void }) {
  const [open, setOpen] = useState(false);
  return (
    <details className="mt-1 rounded-xl border border-border px-3" onToggle={(e) => setOpen(e.currentTarget.open)}>
      <summary className="flex min-h-11 cursor-pointer items-center font-semibold">Refund plan</summary>
      {open ? <div className="pb-3"><PlanRefundPanel paymentId={paymentId} onChanged={onChanged} /></div> : null}
    </details>
  );
}
