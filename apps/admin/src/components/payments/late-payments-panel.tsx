'use client';

import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Input } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { moneyProblem } from '../../lib/money-errors';
import { bookingHref, paymentHref } from '../../lib/payment-links';
import { statusLabel } from '../../lib/status-tone';
import { Gate } from '../gate';
import { EmptyState, ErrorState, LoadingRows, Notice, Panel, StatusBadge } from '../admin-ui';

const charge = z.object({ id: z.string(), payment_id: z.string(), pay_number: z.string(), flw_number: z.string().nullable(), amount_minor: z.number().int() });
const schema = z.object({
  open: z.array(charge.extend({ reason: z.enum(['closed', 'already_paid', 'taken_twice']), received_at: z.string(), payment_status: z.string() })),
  returned: z.array(charge.extend({ returned_at: z.string(), return_reference: z.string() })),
  twice: z.array(z.object({
    id: z.string(), booking_id: z.string(), created_at: z.string(),
    payments: z.array(z.object({ id: z.string(), pay_number: z.string(), amount_minor: z.number().int(), status: z.string() })),
  })),
});
type Late = z.infer<typeof schema>;

const WHY: Record<Late['open'][number]['reason'], string> = {
  closed: 'The invoice was already closed when the money came in.',
  already_paid: 'Another payment for the same part of the booking was already paid.',
  taken_twice: 'The same payment was paid a second time.',
};
const when = (iso: string) => new Date(/(Z|[+-]\d\d:?\d\d)$/.test(iso) ? iso : `${iso}Z`).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' });
const anchor = 'inline-flex min-h-11 items-center underline';

/** Money that must go back by hand, and bookings with two paid payments. Neither ever moved a booking or paid a vendor. */
export function LatePaymentsPanel() {
  const [data, setData] = useState<Late | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [form, setForm] = useState<{ id: string; reference: string; note: string } | null>(null);

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data: raw, error } = await adminRpc(sb, 'admin_late_payments', {});
    const parsed = schema.safeParse(raw);
    setFailed(Boolean(error) || !parsed.success);
    if (parsed.success) setData(parsed.data);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const save = async (fn: string, args: Record<string, unknown>, done: string) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    const { error } = await adminRpc(sb, fn, args);
    setNotice(error ? moneyProblem(error.message).text : done);
    if (!error) setForm(null);
    await load();
    setBusy(false);
  };

  const open = (id: string) => setForm({ id, reference: '', note: '' });

  return (
    <Panel id="late-payments" title="Late payments" description="Money that came in after its invoice closed. It did not pay for anything, so it goes back to the buyer.">
      <div className="space-y-4">
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {failed ? (
          <ErrorState message="The late payments could not be loaded." onRetry={() => void load()} />
        ) : !data ? (
          <LoadingRows rows={2} label="Loading late payments" />
        ) : (
          <>
            {data.twice.map((t) => (
              <section key={t.id} className="space-y-2 rounded-2xl border border-border p-4" aria-label="Booking paid twice">
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-extrabold">Two payments for one booking are marked paid</p>
                  <StatusBadge tone="danger">Payouts wait</StatusBadge>
                </div>
                <ul className="text-sm">
                  {t.payments.map((p) => (
                    <li key={p.id}><Link href={paymentHref(p.id)} className={anchor}>{p.pay_number}</Link> · {formatNairaFromKobo(p.amount_minor)} · {statusLabel(p.status)}</li>
                  ))}
                </ul>
                <p className="text-xs text-muted-foreground">
                  Noticed {when(t.created_at)}. Refund the extra payment first, then clear this. <Link href={bookingHref(t.booking_id) ?? '/bookings/'} className={anchor}>Open the booking</Link>
                </p>
                <Gate rpc="admin_clear_paid_twice">
                  {form?.id === t.id ? (
                    <div className="space-y-2 rounded-xl bg-card-muted p-3">
                      <Input label="What you checked and did" value={form.note} maxLength={500} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                      <Button type="button" disabled={busy || form.note.trim().length < 5} onClick={() => void save('admin_clear_paid_twice', { p_id: t.id, p_note: form.note.trim() }, 'Cleared. Payouts for this booking can go on.')}>Clear and let payouts go on</Button>
                    </div>
                  ) : (
                    <Button type="button" variant="secondary" disabled={busy} onClick={() => open(t.id)}>Clear this</Button>
                  )}
                </Gate>
              </section>
            ))}

            {data.open.length === 0 && data.twice.length === 0 ? <EmptyState title="Nothing to return" description="Money that comes in late shows up here." /> : null}
            <ul className="space-y-3">
              {data.open.map((row) => (
                <li key={row.id} className="space-y-2 rounded-2xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-extrabold tabular-nums">
                      {formatNairaFromKobo(row.amount_minor)} · <Link href={paymentHref(row.payment_id)} className={anchor}>{row.pay_number}</Link>
                    </p>
                    <StatusBadge tone="warning">To return</StatusBadge>
                  </div>
                  <p className="break-all text-xs text-muted-foreground">
                    Flutterwave number {row.flw_number ?? 'not given'} · came in {when(row.received_at)} · payment is {statusLabel(row.payment_status).toLowerCase()}. {WHY[row.reason]}
                  </p>
                  <Gate rpc="admin_record_late_return">
                    {form?.id === row.id ? (
                      <div className="space-y-2 rounded-xl bg-card-muted p-3">
                        <ol className="list-decimal space-y-1 pl-5 text-sm">
                          <li>In the Flutterwave dashboard open Transactions and search for {row.flw_number ?? row.pay_number}.</li>
                          <li>Check that the amount is {formatNairaFromKobo(row.amount_minor)}, then refund it there.</li>
                          <li>Write the refund number here. This page sends no money.</li>
                        </ol>
                        <Input label="Flutterwave refund number (not an account number)" value={form.reference} maxLength={80} onChange={(e) => setForm({ ...form, reference: e.target.value })} />
                        <Input label="Note" value={form.note} maxLength={500} onChange={(e) => setForm({ ...form, note: e.target.value })} />
                        <Button type="button" disabled={busy || form.reference.trim().length < 3 || form.note.trim().length < 5} onClick={() => void save('admin_record_late_return', { p_late_id: row.id, p_reference: form.reference.trim(), p_note: form.note.trim() }, 'Recorded as returned.')}>Record the refund</Button>
                      </div>
                    ) : (
                      <Button type="button" disabled={busy} onClick={() => open(row.id)}>Refund this in Flutterwave and record it</Button>
                    )}
                  </Gate>
                </li>
              ))}
            </ul>

            {data.returned.length > 0 ? (
              <details>
                <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">Returned ({data.returned.length})</summary>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {data.returned.map((r) => (
                    <li key={r.id} className="break-all">{formatNairaFromKobo(r.amount_minor)} · {r.pay_number} · refund number {r.return_reference} · {when(r.returned_at)}</li>
                  ))}
                </ul>
              </details>
            ) : null}
          </>
        )}
      </div>
    </Panel>
  );
}
