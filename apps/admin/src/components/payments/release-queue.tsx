'use client';

import { RecordCode, RecordPeople } from '../record-code';
import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { z } from 'zod';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { paymentHref } from '../../lib/payment-links';
import { accountLabel, ledgerBalanced, queueSchema, releasedNote, sinceText, stateLabel, transferBlockText, type QueueRow } from '../../lib/release-queue';
import { moneyProblem, type MoneyProblem } from '../../lib/money-errors';
import { MoneyProblemNotice } from '../money-problem';
import { useAdminStore } from '../../lib/admin-store';
import { PayoutMethod } from './payout-method';
import { ApprovalBox, ApprovalSettings, ApprovalTrail, fetchApprovals } from './payout-approval';
import { needsApproval, openRequest, type Approvals } from '../../lib/payout-approval';
import { feeChangeText, handlingText, type HandlingMap } from '../../lib/payout-handling';
import { fetchPayoutHandling } from '../../lib/fetch-payout-handling';
import {
  ConfirmDialog,
  EmptyState,
  ErrorState,
  FILTER_FIELD_CLASS,
  FilterChips,
  LoadingRows,
  Notice,
  Panel,
  StatusBadge,
} from '../admin-ui';

type Filter = 'all' | 'ready' | 'frozen' | 'failed' | 'approval';
type ReleaseFn = 'admin_release_payout' | 'admin_retry_payout';

const FILTER_OPTIONS: ReadonlyArray<{ value: Filter; label: string }> = [
  { value: 'all', label: 'All' },
  { value: 'ready', label: 'Ready' },
  { value: 'frozen', label: 'Stopped by an issue' },
  { value: 'failed', label: 'Failed' },
  { value: 'approval', label: 'Needs approval' },
];

const day = (iso: string) => new Date(iso).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' });

type Route = 'transfer' | 'manual';

function Row({ row, approvals, lockedUntil, handled, mode, transfersAllowed, defaultRoute, onDone }: { row: QueueRow; approvals: Approvals | null; lockedUntil?: string; handled: HandlingMap; mode: string; transfersAllowed: boolean; defaultRoute: Route; onDone: (message: string) => void }) {
  const [route, setRoute] = useState<Route>('manual');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<MoneyProblem | null>(null);
  const [note, setNote] = useState('');
  const [why, setWhy] = useState('');
  const [bankRef, setBankRef] = useState('');
  const [newFee, setNewFee] = useState('');
  // Changing the payout fee stays with a super admin.
  const mayChangeFee = useAdminStore().role === 'super_admin';
  const [feeWhy, setFeeWhy] = useState('');
  const [feeMessage, setFeeMessage] = useState('');
  const [asking, setAsking] = useState<ReleaseFn | null>(null);

  const act = async (fn: ReleaseFn) => {
    const sb = adminBrowserClient();
    if (!sb) {
      setError({ text: 'Sign in required.' });
      setAsking(null);
      return;
    }
    setBusy(true);
    setError(null);
    const args = fn === 'admin_release_payout' ? { p_payout_id: row.id, p_note: note.trim(), p_route: route } : { p_payout_id: row.id };
    const { data, error: rpcError } = await adminRpc(sb, fn, args);
    setBusy(false);
    setAsking(null);
    if (rpcError) {
      setError(moneyProblem(rpcError.message, { paymentId: row.payment_id }));
      return;
    }
    if ((data as { reason?: string } | null)?.reason === 'below_minimum') {
      onDone('Not sent: it is below the minimum payout and goes out with the next one. The vendor has been told.');
      return;
    }
    if ((data as { status?: string } | null)?.status === 'waiting_approval') {
      onDone('Release requested. A different super admin or finance has to approve it. Nothing has been paid.');
    } else if (fn === 'admin_retry_payout') onDone('Payout is ready to release again.');
    else if ((data as { idempotent?: boolean } | null)?.idempotent) onDone('This payout was already released. Nothing changed.');
    else if ((data as { route?: string } | null)?.route === 'manual') {
      onDone('Released to pay by hand. Send the net amount from your bank, then use “Mark paid manually” on the card.');
    } else onDone('Released. It goes to the vendor’s bank by transfer. The vendor has been told.');
  };

  const run = async (fn: string, args: Record<string, unknown>, done: string) => {
    const sb = adminBrowserClient();
    if (!sb) {
      setError({ text: 'Sign in required.' });
      return;
    }
    setBusy(true);
    setError(null);
    const { data, error: rpcError } = await adminRpc(sb, fn, args);
    setBusy(false);
    if (rpcError) {
      setError(moneyProblem(rpcError.message, { paymentId: row.payment_id }));
      return;
    }
    onDone((data as { reason?: string } | null)?.reason === 'below_minimum' ? 'Not paid: it is below the minimum payout.' : done);
  };
  const canPayByHand = row.state === 'processing' && !row.transfer_sent;
  const waiting = openRequest(approvals, row.id);
  const twoPeople = needsApproval(approvals, Math.max(row.net_minor, row.whole_minor ?? 0));
  const blocked = transferBlockText(row.transfer_block);
  const ask = (chosen: Route) => {
    setRoute(chosen);
    setAsking('admin_release_payout');
  };

  const balanced = ledgerBalanced(row);

  return (
    <li id={`payout-${row.id}`} className="min-w-0 rounded-2xl border border-border/70 bg-card p-4 shadow-sm">
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="truncate font-extrabold">{row.vendor_name ?? 'Vendor'} <RecordCode id={row.vendor_profile_id} /> <RecordPeople id={row.vendor_profile_id} /></p>
          <p className="text-xs capitalize text-muted-foreground">{row.stage?.replaceAll('_', ' ') ?? 'payout'}</p>
          {(row.part_count ?? 1) > 1 ? <p className="text-xs font-semibold">Part {row.part_no} of {row.part_count}: {row.part_name}</p> : null}
        </div>
        <div className="flex flex-col items-end gap-1.5">
          <p className="text-xl font-extrabold tabular-nums">
            {row.payment_id ? (
              <Link href={paymentHref(row.payment_id)} className="inline-flex min-h-11 items-center underline">{formatNairaFromKobo(row.net_minor)}</Link>
            ) : formatNairaFromKobo(row.net_minor)}
          </p>
          <StatusBadge status={row.state}>{waiting ? 'Waiting for second approval' : stateLabel(row)}</StatusBadge>
          {row.state === 'processing' ? <p className="text-xs text-muted-foreground">{sinceText(row.released_at)}</p> : null}
        </div>
      </div>
      {lockedUntil ? (
        <p className="mt-2 text-xs font-semibold">
          Password reset by WhatsApp: the payout account cannot be changed until {day(lockedUntil)}. Check it is the right one before releasing.
        </p>
      ) : null}
      {row.reference ? <p className="mt-2 break-all font-mono text-[11px] text-muted-foreground">{row.reference}</p> : null}
      {row.settlement ? (
        <p className="mt-2 text-xs">
          <span className="text-muted-foreground">Settlement: </span>
          {row.settlement.settled_at ? (
            <span className="font-semibold">Settled {day(row.settlement.settled_at)}{row.settlement.settled_by ? ` by ${row.settlement.settled_by}` : ''}</span>
          ) : row.settlement.waiting ? (
            <>
              <span className="font-semibold">Waiting for settlement</span>{' '}
              <Link href={`/reports/fees/?payment=${encodeURIComponent(row.payment_id ?? '')}`} className="inline-flex min-h-11 items-center font-bold underline">
                Open the Fees report
              </Link>
            </>
          ) : (
            <span className="font-semibold">Not needed for this payment</span>
          )}
        </p>
      ) : null}
      {row.state === 'processing' || row.state === 'failed' ? <p className="mt-1 text-xs">{handlingText(handled[row.id])}</p> : null}
      {feeChangeText(handled[row.id]) ? <p className="mt-1 text-xs">{feeChangeText(handled[row.id])}</p> : null}
      {row.state === 'processing' ? <p className="mt-1 text-xs font-semibold text-muted-foreground">{releasedNote(row, transfersAllowed)}</p> : null}
      <dl className="mt-3 grid grid-cols-3 gap-2 text-xs tabular-nums">
        <div><dt className="text-muted-foreground">Gross</dt><dd className="font-semibold">{formatNairaFromKobo(row.gross_minor)}</dd></div>
        <div><dt className="text-muted-foreground">{row.fee_estimated ? 'Payout fee (expected)' : 'Payout fee'}</dt><dd className="font-semibold">{formatNairaFromKobo(row.payout_fee_minor)}</dd></div>
        <div><dt className="text-muted-foreground">Net to vendor</dt><dd className="font-semibold">{formatNairaFromKobo(row.net_minor)}</dd></div>
      </dl>
      {row.below_minimum ? <p className="mt-1 text-xs font-semibold text-muted-foreground">Below the minimum payout: it goes out with the vendor&apos;s next payout.</p> : null}
      {row.sent_with_another ? <p className="mt-1 text-xs font-semibold text-muted-foreground">Sent inside a later payout.</p> : null}
      {row.carried_in_minor ? <p className="mt-1 text-xs text-muted-foreground">Includes {formatNairaFromKobo(row.carried_in_minor)} carried over.</p> : null}
      {row.failure_reason ? <p className="mt-1 text-xs font-semibold text-danger">Failed: {row.failure_reason}</p> : null}

      <div className="mt-3 overflow-x-auto rounded-xl border border-border/60 aa-scroll">
        <table className="w-full min-w-[18rem] text-xs">
          <caption className="sr-only">Ledger lines for this payment</caption>
          <thead>
            <tr className="bg-card-muted/50 text-left text-muted-foreground">
              <th className="px-3 py-2 font-bold">Ledger line</th>
              <th className="px-3 py-2 text-right font-bold">In</th>
              <th className="px-3 py-2 text-right font-bold">Out</th>
            </tr>
          </thead>
          <tbody>
            {row.ledger.map((l, i) => (
              <tr key={i} className="border-t border-border/50">
                <td className="px-3 py-2">{accountLabel(l.account)}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.debit_minor ? formatNairaFromKobo(l.debit_minor) : ''}</td>
                <td className="px-3 py-2 text-right tabular-nums">{l.credit_minor ? formatNairaFromKobo(l.credit_minor) : ''}</td>
              </tr>
            ))}
          </tbody>
        </table>
      </div>
      <p className={`mt-1.5 text-xs font-semibold ${balanced ? 'text-muted-foreground' : 'text-danger'}`}>
        {balanced ? 'The ledger lines add up.' : 'The ledger lines do not add up. Do not release; check the booking.'}
      </p>

      <div className="mt-3 flex flex-wrap items-center gap-2">
        {row.booking_id ? (
          <Link
            href={`/bookings/detail/?id=${encodeURIComponent(row.booking_id)}`}
            className="inline-flex min-h-11 items-center rounded-full border border-border px-4 text-sm font-bold hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          >
            Open the booking
          </Link>
        ) : null}
        {row.state === 'ready' && !waiting ? (
          <>
            <input
              value={note}
              onChange={(e) => setNote(e.target.value)}
              placeholder="Note (optional)"
              aria-label="Release note"
              className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`}
            />
            <Gate rpc="admin_release_payout"><Button type="button" variant={defaultRoute === 'transfer' ? 'primary' : 'secondary'} disabled={!balanced || blocked !== null} onClick={() => ask('transfer')}>
              {twoPeople ? 'Request release: bank transfer' : 'Release and pay by bank transfer'}
            </Button></Gate>
            <Gate rpc="admin_release_payout"><Button type="button" variant={defaultRoute === 'manual' ? 'primary' : 'secondary'} disabled={!balanced || row.transfer_unconfirmed === true} onClick={() => ask('manual')}>
              {twoPeople ? 'Request release: by hand' : 'Release and pay by hand'}
            </Button></Gate>
          </>
        ) : null}
        {row.state === 'failed' ? (
          <Gate rpc="admin_retry_payout"><Button type="button" variant="secondary" onClick={() => setAsking('admin_retry_payout')}>
            Try again
          </Button></Gate>
        ) : null}
      </div>
      {waiting ? <ApprovalBox request={waiting} onDone={onDone} /> : null}
      <ApprovalTrail requests={approvals?.requests.filter((r) => r.payout_id === row.id && r.status !== 'waiting') ?? []} />
      {row.state === 'ready' && blocked ? <p className="mt-2 text-xs text-muted-foreground">{blocked}</p> : null}
      {row.state === 'ready' && row.transfer_unconfirmed ? (
        <p className="mt-2 text-xs font-semibold text-danger">A transfer may already have gone, so this cannot be paid by hand yet.</p>
      ) : null}
      {row.state === 'waiting' && mode === 'automatic' ? (
        <p className="mt-2 text-xs text-muted-foreground">Release is automatic: this goes out by itself once the booking is done.</p>
      ) : null}
      {row.state === 'processing' && row.transfer_sent ? (
        <Gate rpc="admin_request_payout_status_check"><Button
          type="button"
          variant="secondary"
          className="mt-3"
          loading={busy}
          onClick={() => void run('admin_request_payout_status_check', { p_payout_id: row.id }, 'Asked Flutterwave. The answer shows here within a few minutes.')}
        >
          Check status
        </Button></Gate>
      ) : null}
      {canPayByHand ? (
        <details className="mt-3 border-t border-border/60 pt-2">
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">Mark paid manually</summary>
          <p className="mb-2 text-xs tabular-nums">
            Gross {formatNairaFromKobo(row.gross_minor)} · Payout fee {formatNairaFromKobo(row.payout_fee_minor)} · Net to vendor{' '}
            <span className="font-bold">{formatNairaFromKobo(row.net_minor)}</span>. Send the net amount.
          </p>
          <div className="flex flex-wrap items-end gap-2">
            {mayChangeFee ? (
              <input value={newFee} onChange={(e) => setNewFee(e.target.value)} type="number" min="0" step="0.01" inputMode="decimal" placeholder="Change fee (₦, optional)" aria-label="Changed payout fee in naira" className={`${FILTER_FIELD_CLASS} min-w-32 text-sm`} />
            ) : null}
            {newFee !== '' ? (
              <input value={feeWhy} onChange={(e) => setFeeWhy(e.target.value)} placeholder="Why the fee changes" aria-label="Why the fee changes" className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`} />
            ) : null}
            {newFee !== '' ? (
              <input value={feeMessage} onChange={(e) => setFeeMessage(e.target.value)} maxLength={140} placeholder="Message for the vendor (optional, they see this)" aria-label="Message for the vendor" className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`} />
            ) : null}
            <input value={why} onChange={(e) => setWhy(e.target.value)} placeholder="Reason" aria-label="Reason" className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`} />
            <input value={bankRef} onChange={(e) => setBankRef(e.target.value)} placeholder="Bank transfer reference (not an account number)" aria-label="Bank transfer reference" className={`${FILTER_FIELD_CLASS} min-w-40 flex-1 text-sm`} />
            <Gate rpc="admin_mark_payout_paid_manually"><Button
              type="button"
              variant="secondary"
              loading={busy}
              disabled={why.trim().length < 5 || bankRef.trim().length < 3 || (newFee !== '' && feeWhy.trim().length < 5)}
              onClick={() => void run('admin_mark_payout_paid_manually', {
                p_payout_id: row.id,
                p_reason: why.trim(),
                p_bank_reference: bankRef.trim(),
                ...(newFee !== '' ? { p_fee_override_minor: Math.round(Number(newFee) * 100), p_fee_reason: feeWhy.trim() } : {}),
                ...(newFee !== '' && feeMessage.trim() ? { p_fee_vendor_message: feeMessage.trim() } : {}),
              }, 'Marked paid. The vendor has been told.')}
            >
              Mark paid
            </Button></Gate>
          </div>
        </details>
      ) : null}
      {error ? <MoneyProblemNotice problem={error} className="mt-3" /> : null}

      <ConfirmDialog
        open={asking !== null}
        busy={busy}
        title={asking === 'admin_release_payout' ? (twoPeople ? 'Request this release?' : 'Release this payout?') : 'Make this payout ready again?'}
        description={
          asking === 'admin_release_payout'
            ? `${route === 'transfer' ? 'AskAlert sends this by bank transfer.' : 'You send this yourself, then mark it paid.'} ${formatNairaFromKobo(row.net_minor)} goes to ${row.vendor_name ?? 'the vendor'} (${formatNairaFromKobo(row.gross_minor)} less a ${formatNairaFromKobo(row.payout_fee_minor)} payout fee). ${twoPeople ? 'Nothing is released until a different person approves.' : 'The vendor is told straight away.'}`
            : 'It keeps the same reference, so it cannot pay twice.'
        }
        confirmLabel={asking === 'admin_release_payout' ? (twoPeople ? 'Request release' : route === 'transfer' ? 'Release and send' : 'Release') : 'Make ready'}
        onCancel={() => setAsking(null)}
        onConfirm={() => asking && void act(asking)}
      />
    </li>
  );
}

const todoSchema = z.object({
  released_unpaid: z.number().int(),
  oldest_released_at: z.string().nullable(),
  waiting_settlement: z.number().int(),
  waiting_finish: z.number().int(),
  business_days: z.number().int(),
});
type Todo = z.infer<typeof todoSchema>;

export function ReleaseQueue({ onCounts }: { onCounts?: (counts: { ready: number; frozen: number; failed: number }) => void }) {
  const [filter, setFilter] = useState<Filter>('all');
  const [mode, setMode] = useState('manual');
  const [rows, setRows] = useState<QueueRow[] | null>(null);
  const [failed, setFailed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [transfersAllowed, setTransfersAllowed] = useState(false);
  const [minutes, setMinutes] = useState('15');
  const [minutesProblem, setMinutesProblem] = useState<MoneyProblem | null>(null);
  const [todo, setTodo] = useState<Todo | null>(null);
  const [defaultRoute, setDefaultRoute] = useState<Route>('manual');
  const [version, setVersion] = useState(0);
  const [handled, setHandled] = useState<HandlingMap>({});
  const [locked, setLocked] = useState<ReadonlyMap<string, string>>(new Map());
  const [days, setDays] = useState('2');
  const [approvals, setApprovals] = useState<Approvals | null>(null);
  const loaded = rows !== null;
  // A link to one card: the cards arrive after the page, so scroll once they are here.
  useEffect(() => {
    if (loaded && window.location.hash.startsWith('#payout-')) document.getElementById(window.location.hash.slice(1))?.scrollIntoView();
  }, [loaded]);

  const saveDays = async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { error } = await adminRpc(sb, 'admin_set_payout_business_days', { p_days: Math.round(Number(days)) });
    setMinutesProblem(error ? moneyProblem(error.message) : null);
    if (!error) setNotice('Saved.');
  };

  const saveMinutes = async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    const { error } = await adminRpc(sb, 'admin_set_payout_status_check_minutes', { p_minutes: Math.round(Number(minutes)) });
    setMinutesProblem(error ? moneyProblem(error.message) : null);
    if (!error) setNotice('Saved.');
  };

  const reload = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) return;
    void adminRpc(sb, 'admin_payout_todo', {}).then((r) => {
      const counts = todoSchema.safeParse(r.data);
      if (!counts.success) return;
      setTodo(counts.data);
      setDays(String(counts.data.business_days));
    });
    const { data, error } = await adminRpc(sb, 'admin_list_release_queue', { p_state: filter === 'approval' ? 'all' : filter });
    const parsed = queueSchema.safeParse(data);
    if (error || !parsed.success) {
      setFailed(true);
      setRows([]);
      return;
    }
    setFailed(false);
    setMode(parsed.data.release_mode ?? 'manual');
    setRows(parsed.data.rows);
    void fetchApprovals(parsed.data.rows.map((r) => r.id)).then(setApprovals);
    void fetchPayoutHandling(parsed.data.rows.map((r) => r.id)).then(setHandled);
    void adminRpc(sb, 'admin_payout_locks', {}).then((r) => {
      const locks = z.array(z.object({ vendor_profile_id: z.string(), until: z.string() })).safeParse(r.data);
      if (locks.success) setLocked(new Map(locks.data.map((l) => [l.vendor_profile_id, l.until])));
    });
    setTransfersAllowed(parsed.data.transfers_allowed ?? false);
    setDefaultRoute(parsed.data.default_route ?? 'manual');
    if (parsed.data.status_check_minutes) setMinutes(String(parsed.data.status_check_minutes));
    if (filter === 'all') {
      const count = (state: QueueRow['state']) => parsed.data.rows.filter((r) => r.state === state).length;
      onCounts?.({ ready: count('ready'), frozen: count('frozen'), failed: count('failed') });
    }
  }, [filter, onCounts]);

  useEffect(() => {
    void reload();
  }, [reload]);

  const shown = filter === 'approval' ? (rows ?? []).filter((r) => openRequest(approvals, r.id)) : (rows ?? []);

  return (
    <Panel
      id="release-queue"
      title="Payouts to release"
      description={
        <>
          Release mode is <strong>{mode === 'automatic' ? 'automatic' : 'manual'}</strong> (change it in Settings, Booking
          rules). Check the ledger lines, then release. A payout with an open issue cannot be released.
        </>
      }
    >
      <div className="space-y-4">
        {todo ? (
          <dl className="grid gap-2 text-sm sm:grid-cols-3" aria-label="To do today">
            <div className="rounded-xl border border-border/60 p-3">
              <dt className="text-xs text-muted-foreground">Released, not yet paid</dt>
              <dd className="text-xl font-extrabold tabular-nums">{todo.released_unpaid}</dd>
              {todo.oldest_released_at ? <dd className="text-xs text-muted-foreground">Oldest: {sinceText(todo.oldest_released_at)}</dd> : null}
            </div>
            <div className="rounded-xl border border-border/60 p-3">
              <dt className="text-xs text-muted-foreground">Waiting for settlement</dt>
              <dd className="text-xl font-extrabold tabular-nums">{todo.waiting_settlement}</dd>
            </div>
            <div className="rounded-xl border border-border/60 p-3">
              <dt className="text-xs text-muted-foreground">Waiting for the booking to finish</dt>
              <dd className="text-xl font-extrabold tabular-nums">{todo.waiting_finish}</dd>
            </div>
          </dl>
        ) : null}
        <PayoutMethod version={version} onSaved={() => void reload()} />
        <ApprovalSettings onSaved={() => void reload()} />
        <FilterChips label="Show payouts" value={filter} options={FILTER_OPTIONS} onChange={setFilter} />
        <div className="flex flex-wrap items-end gap-2">
          <label className="text-xs font-medium text-muted-foreground">
            Check sent transfers after (minutes)
            <input type="number" min="1" max="1440" value={minutes} onChange={(e) => setMinutes(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1 w-32 text-sm`} />
          </label>
          <Gate rpc="admin_set_payout_status_check_minutes"><Button type="button" variant="secondary" onClick={() => void saveMinutes()}>Save</Button></Gate>
          <label className="text-xs font-medium text-muted-foreground">
            Business days vendors are told (super admin)
            <input type="number" min="1" max="30" value={days} onChange={(e) => setDays(e.target.value)} className={`${FILTER_FIELD_CLASS} mt-1 w-32 text-sm`} />
          </label>
          <Gate rpc="admin_set_payout_business_days"><Button type="button" variant="secondary" onClick={() => void saveDays()}>Save days</Button></Gate>
        </div>
        {minutesProblem ? <MoneyProblemNotice problem={minutesProblem} /> : null}
        {notice ? <Notice tone="success">{notice}</Notice> : null}
        {failed ? (
          <ErrorState message="Could not load the payouts." onRetry={() => void reload()} />
        ) : rows === null ? (
          <LoadingRows rows={2} label="Loading payouts" />
        ) : shown.length === 0 ? (
          <EmptyState title="Nothing to release" description="Payouts that need a decision show up here." />
        ) : (
          <ul className="grid min-w-0 grid-cols-[minmax(0,1fr)] gap-3 2xl:grid-cols-2">
            {shown.map((r) => (
              <Row
                key={r.id}
                row={r}
                approvals={approvals}
                handled={handled}
                lockedUntil={locked.get(r.vendor_profile_id ?? '')}
                mode={mode}
                transfersAllowed={transfersAllowed}
                defaultRoute={defaultRoute}
                onDone={(m) => {
                  setNotice(m);
                  setVersion((v) => v + 1);
                  void reload();
                }}
              />
            ))}
          </ul>
        )}
      </div>
    </Panel>
  );
}
