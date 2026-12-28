/**
 * The return page's decision, as plain functions.
 *
 * The page Flutterwave sends the buyer back to carries ?payment=<id>&tx_ref=<ref>&status=<word>. All three
 * are hints a buyer (or anyone) can edit. The check below never receives the status word at all. It asks
 * the server about the payment id for the signed-in buyer (reconcile-payment re-reads the transaction from
 * Flutterwave and checks amount, currency, tx_ref and status; buyer_poll_payment_status only reads our row),
 * and shows what the row says. The tx_ref is passed on only as a hint; the server refuses it when it
 * belongs to another payment.
 */

export type ReturnState = {
  status: 'working' | 'paid' | 'pending' | 'failed';
  message: string;
  purpose: string | null;
};

export type ReturnDeps = {
  /** reconcile-payment: server-side verification for this payment id. */
  reconcile: (paymentId: string, txRefHint?: string) => Promise<{ ok: boolean }>;
  /** buyer_poll_payment_status: reads our own row for the signed-in buyer. */
  poll: (
    paymentId: string,
  ) => Promise<{ ok: true; status: { status: string; purpose?: string | null } } | { ok: false }>;
  sleep: (ms: number) => Promise<void>;
  /** Called with each in-between state so the page can show it. */
  onState?: (s: ReturnState) => void;
};

export const POLL_INTERVAL_MS = 3000;
export const MAX_POLLS = 30;
/** Ask the server to verify on the first look, then again every third look while the row is still open. */
export const RECONCILE_EVERY = 3;

export function paidMessage(purpose: string | null): string {
  return purpose === 'inspection_fee'
    ? 'Visit fee confirmed. Your check-in code is ready.'
    : purpose === 'job_balance' || purpose === 'inspection_balance'
      ? 'Job balance confirmed. The job can now proceed.'
      : 'Payment confirmed. Your booking is paid.';
}

export async function checkPaymentReturn(
  deps: ReturnDeps,
  input: { paymentId: string; txRefHint?: string | null; maxPolls?: number },
): Promise<ReturnState> {
  const hint = input.txRefHint?.trim() || undefined;
  const polls = input.maxPolls ?? MAX_POLLS;
  for (let look = 0; look < polls; look += 1) {
    if (look % RECONCILE_EVERY === 0) {
      // A failed reconcile call is not an answer; the row below still is.
      await deps.reconcile(input.paymentId, hint).catch(() => ({ ok: false }));
    }
    const result = await deps.poll(input.paymentId);
    if (!result.ok) {
      return { status: 'pending', message: 'Could not reach the server. Try again in a moment.', purpose: null };
    }
    const { status, purpose = null } = result.status;
    if (status === 'paid') return { status: 'paid', message: paidMessage(purpose), purpose };
    if (status === 'failed' || status === 'refunded') {
      // The row's failed_reason is a database code; the buyer gets plain words.
      return { status: 'failed', message: 'Payment did not go through. Try again from your request.', purpose };
    }
    deps.onState?.({ status: 'working', message: 'Confirming your payment…', purpose });
    await deps.sleep(POLL_INTERVAL_MS);
  }
  return {
    status: 'pending',
    message: 'Still waiting for confirmation from Flutterwave. Check invoices in a moment.',
    purpose: null,
  };
}
