'use client';

import { RecordPeople } from '../record-code';
import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import { countOf } from '@askalert/core';
import { Button, Input } from '@askalert/ui';
import Link from 'next/link';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { paymentHref } from '../../lib/payment-links';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { useAdminStore } from '../../lib/admin-store';
import { canMoveMoney } from '../../lib/roles';
import { ageWords, checkProblem, failedResult, feeBoxHelp, failureWords, refundErrorText, refundQueueSchema, resultWords, type RefundQueue } from '../../lib/refunds';
import { ConfirmDialog, EmptyState, ErrorState, LoadingRows, Notice, Panel, StatGrid, StatTile, StatusBadge } from '../admin-ui';
import { SettingsGroup } from '../usage-settings-panel';

type Row = RefundQueue['open'][number];

/** Approved refunds that have not been sent yet, and the last ones that were. */
export function RefundsPanel() {
  const { role } = useAdminStore();
  const isSuper = role === 'super_admin';
  const canSend = canMoveMoney(role);
  const [queue, setQueue] = useState<RefundQueue | null>(null);
  const [failed, setFailed] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState('');
  const [asking, setAsking] = useState<Row | null>(null);
  const [manual, setManual] = useState<{ paymentId: string; reason: string; reference: string } | null>(null);
  const [release, setRelease] = useState<{ attemptId: string; reason: string } | null>(null);
  const [include, setInclude] = useState(true);
  const [minutes, setMinutes] = useState('30');
  const [why, setWhy] = useState('');

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { data, error } = await adminRpc(sb, 'admin_refund_queue', {});
    const parsed = refundQueueSchema.safeParse(data);
    setFailed(Boolean(error) || !parsed.success);
    if (parsed.success) {
      setQueue(parsed.data);
      setInclude(parsed.data.include_processing_fee);
      setMinutes(String(parsed.data.check_after_minutes));
    }
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  const invoke = async (body: Record<string, unknown>) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setNotice('');
    const { data, error } = await sb.functions.invoke('refund-payment', { body });
    // A lost reply is not a failed send: reload and read the state from the database.
    const said = error ? await failedResult(error) : (data ?? {});
    setNotice(said ? resultWords(said) : 'No reply. Check the state below before doing anything else.');
    await load();
    setBusy(false);
  };

  const call = async (fn: string, args: Record<string, unknown>, done: string) => {
    const sb = adminBrowserClient();
    if (!sb) return false;
    setBusy(true);
    const { error } = await adminRpc(sb, fn, args);
    setNotice(error ? refundErrorText(error.message) : done);
    await load();
    setBusy(false);
    return !error;
  };

  return (
    <Panel id="refunds" title="Refunds to send" description="Approving a refund does not send it. Send it here, or mark it done by hand.">
      <div className="space-y-4">
        {notice ? <Notice tone="info">{notice}</Notice> : null}
        {failed ? (
          <ErrorState message="The refunds could not be loaded." onRetry={() => void load()} />
        ) : !queue ? (
          <LoadingRows rows={2} label="Loading refunds" />
        ) : (
          <>
            <StatGrid>
              <StatTile label="Approved, not yet sent" value={queue.count} tone={queue.count ? 'warning' : 'success'} />
              <StatTile label="Oldest waiting" value={queue.oldest_approved_at ? ageWords(queue.oldest_approved_at) : '—'} />
            </StatGrid>

            {queue.open.length === 0 ? <EmptyState title="Nothing to send" description="Approved refunds show up here." /> : null}
            <ul className="space-y-3">
              {queue.open.map((row) => (
                <li key={row.payment_id} className="space-y-2 rounded-2xl border border-border p-4">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="text-sm font-extrabold tabular-nums">
                      <Link href={paymentHref(row.payment_id)} className="inline-flex min-h-11 items-center underline">{formatNairaFromKobo(row.amount_minor)}</Link>
                      {row.fee_minor > 0 ? <span className="font-normal text-muted-foreground"> (includes {formatNairaFromKobo(row.fee_minor)} processing fee)</span> : null}
                      {row.fee_left_out_minor ? <span className="font-normal text-muted-foreground"> (the {formatNairaFromKobo(row.fee_left_out_minor)} processing fee is not included)</span> : null}
                      {row.two_part_minor ? <span className="font-normal text-muted-foreground"> (includes {formatNairaFromKobo(row.two_part_minor)} two-part payment fee)</span> : null}
                    </p>
                    <StatusBadge tone={row.state === 'sending' ? 'accent' : 'warning'}>{row.state === 'sending' ? 'Sending' : 'Approved'}</StatusBadge>
                  </div>
                  <p className="break-all text-xs text-muted-foreground">
                    Payment {row.payment_ref ?? row.payment_id} <RecordPeople id={row.payment_id} /> · approved {ageWords(row.approved_at)} ago
                    {row.sending_since ? ` · sending for ${ageWords(row.sending_since)}` : ''}
                    {row.provider_status ? ` · Flutterwave: ${row.provider_status}` : ''}
                  </p>
                  {row.state === 'sending' ? (
                    <p className="text-xs text-muted-foreground">
                      {row.checked_at ? `Last checked ${new Date(row.checked_at).toLocaleString('en-NG', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' })}, ${ageWords(row.checked_at)} ago` : 'Not checked yet'}
                    </p>
                  ) : null}
                  {row.state === 'sending' && row.last_error ? <Notice tone="warning">Last check failed: {checkProblem(row.last_error)}</Notice> : null}
                  {row.stale ? <Notice tone="warning">Waiting longer than {countOf(queue.stale_hours ?? 24, 'hour')}. Look at it in the Flutterwave dashboard.</Notice> : null}
                  {row.state === 'approved' && row.last_failure ? <Notice tone="warning">Failed: {failureWords(row.last_failure)}</Notice> : null}

                  <div className="flex flex-wrap gap-2">
                    {row.state === 'approved' && canSend ? (
                      <Button type="button" disabled={busy} onClick={() => setAsking(row)}>Send refund</Button>
                    ) : null}
                    {row.state === 'sending' && row.attempt_id ? (
                      <Gate rpc="refund-payment:check"><Button type="button" variant="secondary" disabled={busy} onClick={() => void invoke({ action: 'check', attempt_id: row.attempt_id })}>Check status</Button></Gate>
                    ) : null}
                    {isSuper && row.can_release && row.attempt_id ? (
                      <Button type="button" variant="ghost" disabled={busy} onClick={() => setRelease({ attemptId: row.attempt_id!, reason: '' })}>Not at Flutterwave: return to Approved</Button>
                    ) : null}
                    {canSend && (row.state === 'approved' || row.can_release) ? (
                      <Button type="button" variant="ghost" disabled={busy} onClick={() => setManual({ paymentId: row.payment_id, reason: '', reference: '' })}>Mark refunded manually</Button>
                    ) : null}
                  </div>

                  {release && release.attemptId === row.attempt_id ? (
                    <div className="space-y-2 rounded-xl bg-card-muted p-3">
                      <Input label="Reason (what you checked in the Flutterwave dashboard)" value={release.reason} maxLength={500} onChange={(e) => setRelease({ ...release, reason: e.target.value })} />
                      <Button type="button" disabled={busy || release.reason.trim().length < 5} onClick={() => void call('admin_release_unsent_refund', { p_attempt_id: release.attemptId, p_reason: release.reason.trim() }, 'It is Approved again.').then((ok) => ok && setRelease(null))}>Return to Approved</Button>
                    </div>
                  ) : null}
                  {manual && manual.paymentId === row.payment_id ? (
                    <div className="space-y-2 rounded-xl bg-card-muted p-3">
                      <p className="text-xs text-muted-foreground">Only after the money has really gone back. The buyer is told at once.</p>
                      <Input label="Reason" value={manual.reason} maxLength={500} onChange={(e) => setManual({ ...manual, reason: e.target.value })} />
                      <Input label="Bank or dashboard reference (not an account number)" value={manual.reference} maxLength={80} onChange={(e) => setManual({ ...manual, reference: e.target.value })} />
                      <Button type="button" disabled={busy || manual.reason.trim().length < 5 || manual.reference.trim().length < 3} onClick={() => void call('admin_mark_refunded_manually', { p_payment_id: manual.paymentId, p_reason: manual.reason.trim(), p_reference: manual.reference.trim() }, 'Marked as refunded. The buyer has been told.').then((ok) => ok && setManual(null))}>Mark refunded</Button>
                    </div>
                  ) : null}
                </li>
              ))}
            </ul>

            {queue.sent.length > 0 ? (
              <details>
                <summary className="min-h-11 cursor-pointer text-sm font-bold">Recently sent ({queue.sent.length})</summary>
                <ul className="space-y-1 text-xs text-muted-foreground">
                  {queue.sent.map((s) => (
                    <li key={s.attempt_id} className="break-all">
                      {formatNairaFromKobo(s.amount_minor)} · fee part {formatNairaFromKobo(s.fee_minor ?? 0)} · Flutterwave fee not returned {formatNairaFromKobo(s.provider_fee_kept_minor ?? 0)} · {s.payment_ref} ·{' '}
                      {s.method === 'manual' ? `by hand, reference ${s.manual_reference}` : 'by Flutterwave'} · {new Date(s.finished_at).toLocaleString('en-NG')}
                    </li>
                  ))}
                </ul>
              </details>
            ) : null}

            <fieldset className="space-y-2 rounded-2xl border border-border p-4" disabled={!isSuper || busy}>
              <legend className="px-1 text-sm font-extrabold">Refund settings (super admin)</legend>
              <label className="flex min-h-11 items-start gap-3 text-sm">
                <input type="checkbox" className="mt-0.5 size-5" checked={include} onChange={(e) => setInclude(e.target.checked)} />
                <span>
                  <span className="block font-semibold">Refund includes the processing fee</span>
                  <span className="block text-muted-foreground">
                    {feeBoxHelp(queue.example, formatNairaFromKobo)}{' '}
                    {queue.example ? `Last payment with a fee: price ${formatNairaFromKobo(queue.example.price_minor)}, processing fee ${formatNairaFromKobo(queue.example.fee_minor)}. Ticked, a full refund sends ${formatNairaFromKobo(queue.example.price_minor + queue.example.fee_minor)}. Not ticked, it sends ${formatNairaFromKobo(queue.example.price_minor)}.` : ''}
                  </span>
                </span>
              </label>
              <Input label="Check a refund that is still Sending after (minutes)" inputMode="numeric" value={minutes} onChange={(e) => setMinutes(e.target.value)} />
              <Input label="Reason for the change" value={why} maxLength={500} onChange={(e) => setWhy(e.target.value)} />
              <Button type="button" disabled={why.trim().length < 5} onClick={() => void call('admin_set_refund_settings', { p_include_processing_fee: include, p_check_after_minutes: Number(minutes), p_reason: why.trim() }, 'Saved.').then((ok) => ok && setWhy(''))}>Save refund settings</Button>
            </fieldset>
            {isSuper ? <SettingsGroup group="refunds" title="Warning time" onChanged={() => void load()} /> : null}
          </>
        )}
      </div>

      <ConfirmDialog
        open={asking !== null}
        busy={busy}
        danger
        title="Send this refund?"
        description={asking ? `${formatNairaFromKobo(asking.amount_minor)}${asking.fee_minor > 0 ? `, including the ${formatNairaFromKobo(asking.fee_minor)} processing fee,` : ''} goes back to the way the buyer paid.${asking.fee_left_out_minor ? ` The ${formatNairaFromKobo(asking.fee_left_out_minor)} processing fee is not included.` : ''} It cannot be undone.` : ''}
        confirmLabel="Send refund"
        onCancel={() => setAsking(null)}
        onConfirm={() => {
          const row = asking;
          setAsking(null);
          if (row) void invoke({ action: 'send', payment_id: row.payment_id });
        }}
      />
    </Panel>
  );
}
