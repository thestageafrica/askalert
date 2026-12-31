/**
 * Payment pages at Flutterwave: open one, and close an old one before a payment is replaced.
 *
 * The rule: never replace a payment whose page may already have been paid. So for every old page of a payment we ask
 * Flutterwave, close the page, and ask once more, because someone can pay between the two.
 *   clear        nothing was paid and every old page is closed
 *   paid         it was paid: the charge is applied to that payment, which stays
 *   late         it was paid after that invoice closed: it is on the late payments list
 *   unreachable  no usable answer: change nothing
 *   opening      a page is being opened in this very moment: change nothing
 *
 * The functions are passed in, so the same code runs in the Edge Functions and, with a simulated Flutterwave, in the database
 * scenarios. Logs carry ids and codes only.
 */
import { applyArgs, readFlwVerify, type FlwVerifyData } from './flw-verify.ts';

const API = 'https://api.flutterwave.com/v3';
/** How long a payment page works. Never longer than the invoice itself. */
const LINK_MINUTES = 60;

export type LinkRow = { id: string; tx_ref: string; checkout_url: string | null };
export type LinkDeps = {
  fetch: typeof fetch;
  key: string;
  rpc: (name: string, args: Record<string, unknown>) => PromiseLike<{ data: unknown; error: { message: string } | null }>;
  log: (fields: Record<string, unknown>) => void;
  /** Runs after a payment was confirmed. */
  confirmed?: (txRef: string, data: FlwVerifyData) => Promise<void>;
};
export type LinkCheck = 'clear' | 'paid' | 'late' | 'unreachable' | 'opening';

type Json = { status?: string; message?: string; data?: unknown };

/** One call to Flutterwave that never throws and never waits longer than 10 seconds. */
async function ask(deps: LinkDeps, path: string, body?: unknown): Promise<{ http: number; json: Json | null }> {
  try {
    const res = await deps.fetch(`${API}${path}`, {
      method: body === undefined ? 'GET' : 'POST',
      headers: { Authorization: `Bearer ${deps.key}`, 'Content-Type': 'application/json', Accept: 'application/json' },
      ...(body === undefined ? {} : { body: JSON.stringify(body) }),
      signal: AbortSignal.timeout(10_000),
    });
    return { http: res.status, json: (await res.json().catch(() => null)) as Json | null };
  } catch {
    return { http: 0, json: null };
  }
}

/** The successful charge on this reference, null when there is none, or 'unreachable'. */
async function paidCharge(deps: LinkDeps, txRef: string): Promise<FlwVerifyData | null | 'unreachable'> {
  const { http, json } = await ask(deps, `/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`);
  if (http === 200 && json?.status === 'success' && json.data) {
    const data = json.data as FlwVerifyData;
    return ['successful', 'completed'].includes(readFlwVerify(data).status) ? data : null;
  }
  // Flutterwave does not know the reference: nobody has started to pay. It says so with 404, or 400 and these words.
  if (http === 404 || (http === 400 && /no transaction|not found/i.test(json?.message ?? ''))) return null;
  return 'unreachable';
}

async function closePage(deps: LinkDeps, url: string): Promise<boolean> {
  const { http, json } = await ask(deps, '/payments/link/disable', { link: url });
  // A page that is already closed, or that Flutterwave no longer knows, cannot be paid either.
  return (http === 200 && json?.status === 'success') || /inactive|invalid link/i.test(json?.message ?? '');
}

/** Checks and closes these old pages of one payment. Stops at the first answer that is not "clear". */
export async function clearOldLinks(deps: LinkDeps, paymentId: string, rows: LinkRow[]): Promise<LinkCheck> {
  for (const row of rows) {
    if (!row.checkout_url) return 'opening';
    let charge = await paidCharge(deps, row.tx_ref);
    if (charge === null) {
      if (!(await closePage(deps, row.checkout_url))) charge = 'unreachable';
      else charge = await paidCharge(deps, row.tx_ref);
    }
    if (charge === 'unreachable') {
      deps.log({ event: 'link_check_unreachable', payment_id: paymentId });
      return 'unreachable';
    }
    if (charge) {
      const reading = readFlwVerify(charge);
      const eventId = `flutterwave:charge.completed:${reading.flwTxId ?? row.tx_ref}`;
      const { data, error } = await deps.rpc('service_apply_flutterwave_charge', applyArgs(reading, row.tx_ref, eventId, paymentId));
      const result = (data ?? {}) as { ok?: boolean; reason?: string };
      deps.log({ event: 'link_check_paid', payment_id: paymentId, ok: result.ok === true, reason: error ? 'apply_error' : (result.reason ?? null) });
      if (error) return 'unreachable';
      if (result.ok) await deps.confirmed?.(row.tx_ref, charge);
      else if (result.reason !== 'late_payment') {
        await deps.rpc('service_record_payment_mismatch', { p_tx_ref: row.tx_ref, p_reason: result.reason ?? 'refused' });
      }
      return result.reason === 'late_payment' ? 'late' : 'paid';
    }
    const { error } = await deps.rpc('service_payment_link_closed', { p_attempt_id: row.id });
    if (error) return 'unreachable';
  }
  return 'clear';
}

/** When the page ends: after an hour, or with the invoice when that is sooner. */
export function linkEnd(now: Date, invoiceEndsAt: string | null): { endsAt: string; fields: { link_expiration: string; configurations: { session_duration: number } } } {
  const hour = now.getTime() + LINK_MINUTES * 60_000;
  // The database writes some times without a zone. They are UTC.
  const invoice = invoiceEndsAt ? Date.parse(/(Z|[+-]\d\d:?\d\d)$/.test(invoiceEndsAt) ? invoiceEndsAt : `${invoiceEndsAt}Z`) : NaN;
  const minutes = Math.max(1, Math.ceil((Math.min(hour, Number.isFinite(invoice) ? invoice : hour) - now.getTime()) / 60_000));
  const ends = new Date(now.getTime() + minutes * 60_000);
  return {
    endsAt: ends.toISOString(),
    fields: {
      // Flutterwave does not say which zone it reads. Lagos time is an hour ahead of UTC, so the page never ends early.
      link_expiration: new Date(ends.getTime() + 3_600_000).toISOString().slice(0, 19),
      configurations: { session_duration: minutes },
    },
  };
}

/**
 * Asks Flutterwave for a payment page with an end time. If the end time itself is refused, the page is asked for once more without
 * it, so a payment is never stopped by it, and staff are told.
 */
export async function openPage(deps: LinkDeps, payload: Record<string, unknown>, end: ReturnType<typeof linkEnd>): Promise<{ link: string | null; endsAt: string | null; http: number }> {
  const linkOf = (json: Json | null) => (json?.status === 'success' ? ((json.data as { link?: string } | undefined)?.link ?? null) : null);
  const first = await ask(deps, '/payments', { ...payload, ...end.fields });
  const link = linkOf(first.json);
  if (link) return { link, endsAt: end.endsAt, http: first.http };
  if (first.http !== 400 && first.http !== 422) return { link: null, endsAt: null, http: first.http };
  const second = await ask(deps, '/payments', payload);
  const plain = linkOf(second.json);
  if (plain) {
    deps.log({ event: 'link_end_time_refused', http_status: first.http });
    await deps.rpc('ops_raise_job_alert', { p_queue: 'payments', p_code: 'link_end_time_refused' });
  }
  return { link: plain, endsAt: null, http: second.http };
}

/** Closes a page nobody should use any more. Best effort: it also ends by itself. */
export const closeUnusedPage = (deps: LinkDeps, url: string): Promise<boolean> => closePage(deps, url);

/** The words the app maps to a message, with the HTTP status they travel on. */
export const LINK_ANSWER: Record<Exclude<LinkCheck, 'clear'>, { code: string; http: number }> = {
  paid: { code: 'link_already_paid', http: 409 },
  late: { code: 'link_paid_late', http: 409 },
  opening: { code: 'link_opening', http: 409 },
  unreachable: { code: 'link_check_unreachable', http: 503 },
};
