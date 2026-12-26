/**
 * Sending and checking refunds. The database decides who may send and records every answer; this talks to Flutterwave.
 *
 * Flutterwave (v3) has no idempotency key and no field for our own reference, so the attempt reference is written in
 * the refund's `comments` and looked for there. Anything unclear (timeout, 5xx) leaves the attempt 'sending': it is
 * checked, never resent by itself. Only IDs and error codes are logged.
 */

export type RefundAttempt = {
  attempt_id: string;
  payment_id: string;
  state: string;
  reference: string;
  amount_minor: number;
  provider_refund_id: string | null;
  created_at: string;
  provider: string;
  flw_tx_id: string | null;
  earlier: Array<{ reference: string; created_at: string }>;
};

export type RefundDeps = {
  /** A service-role RPC call that throws on error. */
  rpc: (fn: string, args: Record<string, unknown>) => Promise<unknown>;
  fetch: typeof fetch;
  key: string;
  now?: () => Date;
};

const BASE = 'https://api.flutterwave.com/v3';
const TIMEOUT_MS = 20_000;
const MAX_PAGES = 20;

type Found = { id: string; status: string };
type Lookup = { complete: boolean; found: Found | null };

async function call(deps: RefundDeps, url: string, init: RequestInit = {}) {
  const res = await deps.fetch(url, {
    ...init,
    headers: { Authorization: `Bearer ${deps.key}`, 'content-type': 'application/json' },
    signal: AbortSignal.timeout(TIMEOUT_MS),
  });
  const body = (await res.json().catch(() => null)) as Record<string, unknown> | null;
  return { res, body };
}

function day(date: Date): string {
  return date.toISOString().slice(0, 10);
}

/** Look through every refund since a date for one of our references. `complete` is false unless every page was read. */
export async function findByReference(deps: RefundDeps, references: string[], since: string): Promise<Lookup> {
  const from = day(new Date(new Date(since).getTime() - 86_400_000));
  const to = day(new Date((deps.now?.() ?? new Date()).getTime() + 86_400_000));
  try {
    for (let page = 1; page <= MAX_PAGES; page += 1) {
      const { res, body } = await call(deps, `${BASE}/refunds?from=${from}&to=${to}&page=${page}`);
      if (!res.ok || body?.status !== 'success' || !Array.isArray(body.data)) break;
      for (const row of body.data as Array<Record<string, unknown>>) {
        const comment = String(row.comment ?? row.comments ?? '');
        const status = String(row.status ?? '');
        if (status !== 'failed' && references.some((r) => comment.includes(r))) {
          return { complete: true, found: { id: String(row.id ?? ''), status } };
        }
      }
      const info = (body.meta as { page_info?: { current_page?: number; total_pages?: number } } | undefined)?.page_info;
      const total = Number(info?.total_pages ?? Number.NaN);
      // Without page numbers, or if the page asked for is not the one returned, we cannot know we saw everything.
      if (!Number.isFinite(total) || (total > 0 && Number(info?.current_page) !== page)) break;
      if (page >= total) return { complete: true, found: null };
    }
  } catch {
    // Unreachable: nothing was learned.
  }
  return { complete: false, found: null };
}

async function record(deps: RefundDeps, attemptId: string, found: Found): Promise<Record<string, unknown>> {
  return (await deps.rpc('service_refund_provider_status', {
    p_attempt_id: attemptId,
    p_provider_refund_id: found.id || null,
    p_status: found.status,
  })) as Record<string, unknown>;
}

async function refuse(deps: RefundDeps, attemptId: string, reason: string) {
  await deps.rpc('service_refund_send_failed', { p_attempt_id: attemptId, p_reason: reason });
  return { ok: false, state: 'approved', code: 'send_failed', reason };
}

/** Send one claimed attempt. Call only with what admin_claim_refund_send returned for this press. */
export async function sendRefund(deps: RefundDeps, attempt: RefundAttempt): Promise<Record<string, unknown>> {
  if (attempt.provider === 'sandbox') {
    await record(deps, attempt.attempt_id, { id: `sandbox_${attempt.attempt_id}`, status: 'completed-offline' });
    return { ok: true, state: 'sent' };
  }
  const txId = Number(attempt.flw_tx_id ?? 0);
  if (!deps.key || !Number.isSafeInteger(txId) || txId <= 0) return refuse(deps, attempt.attempt_id, 'provider_not_ready');

  // An earlier attempt may have reached the provider after all. Adopt it instead of sending again.
  if (attempt.earlier.length > 0) {
    const since = attempt.earlier.map((e) => e.created_at).sort()[0]!;
    const seen = await findByReference(deps, attempt.earlier.map((e) => e.reference), since);
    if (seen.found) {
      const result = await record(deps, attempt.attempt_id, seen.found);
      return { ok: true, state: result.state, adopted: true };
    }
    if (!seen.complete) return refuse(deps, attempt.attempt_id, 'could_not_check_provider_before_resending');
  }

  try {
    const { res, body } = await call(deps, `${BASE}/transactions/${txId}/refund`, {
      method: 'POST',
      // Flutterwave takes naira; our amount is whole kobo.
      body: JSON.stringify({ amount: attempt.amount_minor / 100, comments: attempt.reference }),
    });
    if (res.ok && body?.status === 'success') {
      const data = (body.data ?? {}) as { id?: number | string; status?: string };
      const result = await record(deps, attempt.attempt_id, { id: String(data.id ?? ''), status: String(data.status ?? 'pending') });
      return { ok: true, state: result.state };
    }
    // A clear "no". 408, 409 and 429 do not say whether it was taken.
    if (res.status >= 400 && res.status < 500 && ![408, 409, 429].includes(res.status) && body?.status === 'error') {
      return refuse(deps, attempt.attempt_id, String(body.message ?? 'provider_rejected').replace(/\d{7,}/g, '#').slice(0, 200));
    }
  } catch {
    // Timeout or network trouble: the request may have arrived.
  }
  console.error(JSON.stringify({ event: 'refund_send_unknown', attempt_id: attempt.attempt_id }));
  return { ok: false, state: 'sending', code: 'no_clear_answer' };
}

/** Ask the provider what became of one attempt. Never sends. */
export async function checkRefund(deps: RefundDeps, attempt: RefundAttempt): Promise<Record<string, unknown>> {
  if (attempt.state === 'sent') return { ok: true, state: 'sent' };
  if (!deps.key) return { ok: false, state: attempt.state, code: 'provider_not_ready' };
  if (attempt.provider_refund_id) {
    try {
      const { res, body } = await call(deps, `${BASE}/refunds/${encodeURIComponent(attempt.provider_refund_id)}`);
      const data = (body?.data ?? {}) as { status?: string };
      if (res.ok && body?.status === 'success' && data.status) {
        const result = await record(deps, attempt.attempt_id, { id: attempt.provider_refund_id, status: data.status });
        return { ok: true, state: result.state, provider_status: data.status };
      }
    } catch {
      // Unreachable: try again later.
    }
    await deps.rpc('service_refund_checked', { p_attempt_id: attempt.attempt_id, p_not_found: false });
    return { ok: false, state: attempt.state, code: 'could_not_check' };
  }
  const seen = await findByReference(deps, [attempt.reference], attempt.created_at);
  if (seen.found) {
    const result = await record(deps, attempt.attempt_id, seen.found);
    return { ok: true, state: result.state, provider_status: seen.found.status };
  }
  await deps.rpc('service_refund_checked', { p_attempt_id: attempt.attempt_id, p_not_found: seen.complete });
  return { ok: seen.complete, state: attempt.state, code: seen.complete ? 'not_found_at_provider' : 'could_not_check' };
}

/** The refund id in a refund webhook, in either spelling. Nothing else in the message is believed. */
export function refundIdFromWebhook(payload: Record<string, unknown>): string {
  const data = (payload.data && typeof payload.data === 'object' ? payload.data : payload) as Record<string, unknown>;
  const id = String(data.id ?? '');
  return /^\d{1,15}$/.test(id) ? id : '';
}
