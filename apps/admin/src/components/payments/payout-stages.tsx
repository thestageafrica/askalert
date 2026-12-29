'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../../lib/admin-rpc';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { moneyProblem, type MoneyProblem } from '../../lib/money-errors';
import type { PaymentPage } from '../../lib/payment-page';
import { payoutHref } from '../../lib/payment-links';
import type { Tone } from '../../lib/status-tone';
import { canMoveMoney, type AdminRole } from '../../lib/roles';
import { partStateName, triggerName } from '../../lib/staged-payout';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { MoneyProblemNotice } from '../money-problem';
import { Notice, StatusBadge } from '../admin-ui';
import Link from 'next/link';

type Part = PaymentPage['payouts'][number];
const TONE: Record<string, Tone> = { paid: 'success', due: 'warning', processing: 'warning', paused: 'danger', failed: 'danger' };
const when = (iso: string | null | undefined) => (iso ? new Date(iso).toLocaleString('en-NG', { timeZone: 'Africa/Lagos' }) : null);

/**
 * The parts of one vendor payment. A part that is due is released from here to be paid by hand, with the same locks as the Payouts page
 * (second approver, refund not finished, bank checks). Sending by transfer stays on the Payouts page.
 */
export function PayoutStages({ parts, paymentId, role, onDone }: { parts: Part[]; paymentId: string; role: AdminRole; onDone: () => Promise<void> }) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [problem, setProblem] = useState<MoneyProblem | null>(null);
  const mayAct = canMoveMoney(role);
  const ready = note.trim().length >= 5 && !busy;

  const act = async (part: Part) => {
    const sb = adminBrowserClient();
    if (!sb) return;
    setBusy(true);
    setNotice(null);
    setProblem(null);
    const due = part.part_state === 'due';
    const { data, error } = due
      ? await adminRpc(sb, 'admin_release_payout', { p_payout_id: part.id, p_note: note.trim(), p_route: 'manual' })
      : await adminRpc(sb, 'admin_make_part_due', { p_payout_id: part.id, p_reason: note.trim() });
    if (error) setProblem(moneyProblem(error.message, { paymentId }));
    else {
      const r = data as { status?: string; reason?: string } | null;
      setNote('');
      setNotice(
        !due ? 'This part is due now. It can be released.'
          : r?.status === 'waiting_approval' ? 'Release requested. A different super admin or finance has to approve it. Nothing has been paid.'
            : r?.reason === 'below_minimum' ? 'Not sent: it is below the minimum payout and goes out with the next one.'
              : 'Released to pay by hand. Send the net amount from your bank, then use “Mark paid manually” on the Payouts card.',
      );
    }
    await onDone();
    setBusy(false);
  };

  return (
    <div className="space-y-3">
      {mayAct ? <Input label="Reason or note" hint="At least 5 characters. It is kept in the audit log." value={note} maxLength={300} onChange={(e) => setNote(e.target.value)} /> : null}
      <ol className="space-y-3">
        {parts.map((p) => (
          <li key={p.id} className="space-y-2 rounded-2xl border border-border p-3 text-sm">
            <div className="flex flex-wrap items-start justify-between gap-2">
              <p className="font-extrabold">Part {p.part_no} of {p.part_count}: {p.part_name} ({p.part_pct}%)</p>
              <StatusBadge tone={TONE[p.part_state ?? ''] ?? 'neutral'}>{partStateName(p.part_state)}</StatusBadge>
            </div>
            <p className="text-muted-foreground">{triggerName(p.part_trigger)}{when(p.due_at) ? `. Due ${when(p.due_at)}` : ''}{when(p.paid_at) ? `. Paid ${when(p.paid_at)}` : ''}</p>
            <p className="tabular-nums">
              {formatNairaFromKobo(p.amount_minor)}
              {p.figures ? ` less ${formatNairaFromKobo(p.figures.payout_fee_minor)} payout fee: ${formatNairaFromKobo(p.figures.net_minor)} to the vendor` : ''}
            </p>
            {p.waiting_second_person ? <p className="font-semibold">Waiting for a second person to approve.</p> : null}
            <div className="flex flex-wrap items-center gap-3">
              {mayAct && !p.waiting_second_person && (p.part_state === 'due' || p.part_state === 'waiting' || p.part_state === 'waiting_answer') ? (
                <Button type="button" variant="secondary" className="min-h-11" disabled={!ready} onClick={() => void act(p)}>
                  {p.part_state === 'due' ? 'Release this part' : 'Make it due now'}
                </Button>
              ) : null}
              <Link href={payoutHref(p.id)} className="inline-flex min-h-11 items-center font-bold underline">Payouts card</Link>
            </div>
          </li>
        ))}
      </ol>
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {problem ? <MoneyProblemNotice problem={problem} /> : null}
    </div>
  );
}
