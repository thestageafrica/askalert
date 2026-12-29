/**
 * The payment sweeper. Every payment that is still waiting for money after 3 minutes (and younger than
 * 24 hours) is looked up at Flutterwave by every tx_ref it has, and a successful answer is applied through
 * the same function the webhook and the return page use. No buyer action is needed.
 *
 * Nothing is believed from here: the answer is Flutterwave's own reading, and
 * service_apply_flutterwave_charge checks amount, currency, status and tx_ref against our row before
 * anything is marked paid. A payment is never marked failed by the sweeper; only a webhook or the
 * buyer's own return page does that.
 *
 * The functions are passed in, so the same code runs in process-jobs and, with a simulated Flutterwave, in
 * the database scenarios. Logs carry ids and codes only.
 */
import { applyArgs, decideWebhookApply, readFlwVerify, type FlwVerifyData } from './flw-verify.ts';

export type SweepDeps = {
  rpc: (name: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
  /** One transaction by our reference. ok:false = no usable answer (network, 5xx); status 404 = Flutterwave does not know it. */
  verifyByReference: (txRef: string) => Promise<{ ok: boolean; status: number; data?: FlwVerifyData }>;
  log: (fields: Record<string, unknown>) => void;
  /** Runs after a payment was confirmed. */
  confirmed?: (txRef: string, data: FlwVerifyData) => Promise<void>;
};

export type SweepResult = {
  checked: number;
  confirmed: number;
  still_waiting: number;
  no_answer: number;
  refused: number;
  apply_errors: number;
};

type Row = { payment_id: string; tx_refs: string[]; status: string };

export async function sweepStuckPayments(deps: SweepDeps): Promise<SweepResult> {
  const out: SweepResult = { checked: 0, confirmed: 0, still_waiting: 0, no_answer: 0, refused: 0, apply_errors: 0 };
  const { data, error } = await deps.rpc('service_payments_to_verify', {});
  if (error) {
    deps.log({ event: 'sweep_list_failed' });
    await deps.rpc('ops_raise_job_alert', { p_queue: 'payments', p_code: 'sweep_list_failed' });
    return out;
  }
  const rows = (Array.isArray(data) ? data : []) as Row[];

  for (const row of rows) {
    out.checked += 1;
    let confirmed = false;
    let answered = false;
    for (const txRef of row.tx_refs ?? []) {
      const res = await deps.verifyByReference(txRef).catch(() => ({ ok: false, status: 0 as number }));
      if (!res.ok || !('data' in res) || !res.data) {
        if (res.status !== 404) deps.log({ event: 'sweep_no_answer', payment_id: row.payment_id, http: res.status });
        continue;
      }
      answered = true;
      const reading = readFlwVerify(res.data);
      const decision = decideWebhookApply(reading, txRef);
      if (decision.kind !== 'apply') {
        deps.log({ event: 'sweep_ignored', payment_id: row.payment_id, reason: decision.reason });
        continue;
      }
      if (reading.status !== 'successful' && reading.status !== 'completed') continue; // waiting, not a verdict
      const eventId = `flutterwave:charge.completed:${reading.flwTxId ?? txRef}`;
      const applied = await deps.rpc(
        'service_apply_flutterwave_charge',
        applyArgs(reading, decision.txRef, eventId, row.payment_id),
      );
      if (applied.error) {
        out.apply_errors += 1;
        // The message is a database error text: it carries codes and names, never a person's data.
        deps.log({ event: 'sweep_apply_error', payment_id: row.payment_id, message: applied.error.message.slice(0, 160) });
        await deps.rpc('ops_raise_job_alert', { p_queue: 'payments', p_code: 'sweep_apply_error' });
        continue;
      }
      const r = (applied.data ?? {}) as { ok?: boolean; reason?: string };
      if (r.ok) {
        confirmed = true;
        await deps.confirmed?.(decision.txRef, res.data);
        break;
      }
      out.refused += 1;
      await deps.rpc('service_record_payment_mismatch', { p_tx_ref: decision.txRef, p_reason: r.reason ?? 'refused' });
      deps.log({ event: 'sweep_refused', payment_id: row.payment_id, reason: r.reason ?? null });
    }
    if (confirmed) out.confirmed += 1;
    else if (answered) out.still_waiting += 1;
    else out.no_answer += 1;
  }
  deps.log({ event: 'sweep_done', ...out });
  return out;
}
