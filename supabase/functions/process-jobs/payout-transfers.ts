/**
 * Sends vendor payouts by transfer (the staged path). It runs only while the database says the path
 * is allowed (payout_transfers_allowed), takes due payouts through a lease, sends each one with the
 * reference the database chose, and reports the outcome. The final answer comes from the webhook.
 *
 * A refusal by the provider is a definite failure (the next try uses a new reference). A timeout or
 * a server error is unclear (the next try keeps the same reference, so the provider rejects a second
 * send). A duplicate-reference answer means the first send went through. Nothing here ever refunds
 * the buyer. Logs hold ids and codes only: no names, numbers or amounts.
 */
// deno-lint-ignore no-explicit-any
type JobClient = any;
type SafeLog = (fields: Record<string, unknown>) => void;

type Claimed = {
  payout_id: string;
  send_reference: string;
  amount_minor: number;
  beneficiary_ref: string | null;
  attempts: number;
};

export type PayoutTransferResult = { claimed: number; queued: number; paid: number; retried: number; failed: number };

type Outcome = { outcome: 'queued' | 'paid' | 'definite' | 'unclear'; providerId?: string; code?: string; feeMinor?: number };

/** The transfer's own fee as the provider reports it, in kobo. */
function feeMinorOf(data: Record<string, unknown> | null): number | undefined {
  const fee = data?.fee;
  return typeof fee === 'number' && fee >= 0 ? Math.round(fee * 100) : undefined;
}

export function transferOutcome(status: number, body: Record<string, unknown> | null): Outcome {
  const data = (body?.data ?? null) as Record<string, unknown> | null;
  const message = String(body?.message ?? '').toLowerCase();
  if (status >= 200 && status < 300 && body?.status === 'success') {
    const state = String(data?.status ?? '').toUpperCase();
    const providerId = data?.id != null ? String(data.id) : undefined;
    const feeMinor = feeMinorOf(data);
    const fee = feeMinor === undefined ? {} : { feeMinor };
    if (state === 'SUCCESSFUL') return { outcome: 'paid', providerId, ...fee };
    if (state === 'FAILED') return { outcome: 'definite', providerId, code: 'provider_failed' };
    return { outcome: 'queued', providerId, ...fee };
  }
  if (message.includes('duplicate')) return { outcome: 'queued', providerId: 'duplicate' };
  if (status === 401 || status === 403) return { outcome: 'unclear', code: 'provider_auth' };
  if (status === 429 || status >= 500 || status === 0) return { outcome: 'unclear', code: status === 0 ? 'timeout' : `provider_${status}` };
  return { outcome: 'definite', code: `provider_${status}` };
}

export async function runPayoutTransfers(client: JobClient, log: SafeLog): Promise<PayoutTransferResult> {
  const result: PayoutTransferResult = { claimed: 0, queued: 0, paid: 0, retried: 0, failed: 0 };
  const claimed = await client.rpc('service_payout_transfer_claim', { p_limit: 10, p_lease_seconds: 120 });
  if (claimed.error) {
    log({ event: 'payout_transfer_claim_failed', code: String(claimed.error.message ?? '').slice(0, 80) });
    return result;
  }
  const rows = (Array.isArray(claimed.data) ? claimed.data : []) as Claimed[];
  result.claimed = rows.length;
  if (rows.length === 0) return result;

  const { data: settings } = await client.from('payment_provider_settings').select('sandbox').eq('id', 'default').maybeSingle();
  const sandbox = settings?.sandbox ?? true;
  const key = sandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
    : (Deno.env.get('FLW_SECRET_KEY') ?? '');

  for (const row of rows) {
    let out: Outcome;
    if (!row.beneficiary_ref) {
      out = { outcome: 'definite', code: 'no_destination' };
    } else if (!key) {
      out = { outcome: 'unclear', code: 'provider_not_configured' };
    } else {
      try {
        const res = await fetch('https://api.flutterwave.com/v3/transfers', {
          method: 'POST',
          headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
          body: JSON.stringify({
            beneficiary: Number(row.beneficiary_ref),
            amount: row.amount_minor / 100,
            currency: 'NGN',
            reference: row.send_reference,
            narration: 'AskAlert payout',
          }),
          signal: AbortSignal.timeout(20_000),
        });
        const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
        out = transferOutcome(res.status, body);
      } catch {
        out = { outcome: 'unclear', code: 'timeout' };
      }
    }
    if (out.feeMinor !== undefined) {
      await client.rpc('service_record_payout_actual_fee', { p_reference: row.send_reference, p_fee_minor: out.feeMinor });
    }
    const done = await client.rpc('service_payout_transfer_result', {
      p_payout_id: row.payout_id,
      p_outcome: out.outcome,
      p_provider_id: out.providerId ?? null,
      p_error_code: out.code ?? null,
    });
    if (done.error) {
      log({ event: 'payout_transfer_report_failed', payoutId: row.payout_id, code: String(done.error.message ?? '').slice(0, 80) });
      continue;
    }
    const state = String((done.data as Record<string, unknown> | null)?.status ?? '');
    if (out.outcome === 'queued') result.queued += 1;
    else if (out.outcome === 'paid') result.paid += 1;
    else if (state === 'failed') result.failed += 1;
    else result.retried += 1;
    log({ event: 'payout_transfer_attempt', payoutId: row.payout_id, outcome: out.outcome, code: out.code ?? null });
  }
  return result;
}
