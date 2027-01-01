/**
 * Checkout page remote calls.
 * - createPaymentInvoice: creates a pending_payment row + issues PAY number
 * - getPaymentInvoice: returns buyer-safe invoice view
 * - cancelPaymentInvoice: cancels an unpaid invoice
 * - initiatePaymentAttempt: calls initiate-payment edge fn → Flutterwave URL
 *
 * Money rule: all amounts are integer kobo from the server. Never send amounts from client.
 * Security: no PII in logs, no personal data in localStorage.
 */

import { z } from 'zod';
import { jobQuoteSchema } from './app/job-quote';
import { planSchema } from './app/payout-parts';
import { linkProblem, rpcAfterLinkCheck } from './app/link-check';
import type { AskAlertSupabase } from '@askalert/db';

function remote(client: AskAlertSupabase) {
  return client as unknown as {
    rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
    functions: {
      invoke: (name: string, opts?: { method?: string; body?: unknown }) => Promise<{ data: unknown; error: unknown }>;
    };
  };
}

// ── Schemas ──────────────────────────────────────────────────────────────────

const lineItemSchema = z.object({
  label:       z.string(),
  unit_minor:  z.number().int().nonnegative(),
  quantity:    z.number().int().positive(),
  total_minor: z.number().int().nonnegative(),
});

const breakdownSchema = z.object({
  purpose:          z.string(),
  line_items:       z.array(lineItemSchema),
  subtotal_minor:   z.number().int().nonnegative(),
  discount_minor:   z.number().int().nonnegative().default(0),
  upgrade_credit_minor: z.number().int().nonnegative().optional(),
  reward_discount_minor: z.number().int().nonnegative().optional(),
  vat_enabled:      z.boolean(),
  vat_pct:          z.number(),
  vat_inclusive:    z.boolean().default(false),
  vat_minor:        z.number().int().nonnegative().default(0),
  vat_label:        z.string().optional(),
  net_minor:        z.number().int().nonnegative(),
  staged_fee_minor: z.number().int().nonnegative().default(0),
  staged_fee_vat_minor: z.number().int().nonnegative().default(0),
  total_minor:      z.number().int().nonnegative(),
  currency:         z.string().default('NGN'),
  for_label:        z.string().optional(),
  billed_to_label:  z.string().optional(),
  computed_at:      z.string().optional(),
  /** How the vendor is paid, when the buyer chose two parts. */
  payout_plan:      planSchema.nullable().optional(),
});

export type BreakdownSnapshot = z.infer<typeof breakdownSchema>;

const invoiceSchema = z.object({
  id:                   z.string().uuid(),
  pay_number:           z.string().nullable().optional(),
  invoice_number:       z.string().nullable().optional(),
  receipt_number:       z.string().nullable().optional(),
  purpose:              z.string(),
  status:               z.string(),
  expires_at:           z.string().nullable().optional(),
  cancelled_at:         z.string().nullable().optional(),
  paid_at:              z.string().nullable().optional(),
  created_at:           z.string().optional(),
  audience:             z.string().optional(),
  /** The side it was bought on, for the way back. Missing until migration 378 is applied. */
  side:                 z.enum(['buyer', 'vendor']).optional(),
  breakdown:            breakdownSchema.nullable().optional(),
  attempt_status:       z.string().nullable().optional(),
  attempt_created_at:   z.string().nullable().optional(),
  checkout_url:         z.string().nullable().optional(),
  is_expired:           z.boolean().optional(),
  booking_id:           z.string().uuid().nullable().optional(),
  request_id:           z.string().uuid().nullable().optional(),
  request_ref:          z.string().nullable().optional(),
  service_label:        z.string().nullable().optional(),
  /** Why the invoice can no longer be paid: refunded, partly_refunded or booking_closed. */
  lock_reason:          z.string().nullable().optional(),
  /** A plan that was refunded: how much, and whether the money has gone back yet. */
  plan_refund:          z.object({ amount_minor: z.number().int(), words: z.string().optional(), sent: z.boolean(), at: z.string() }).optional(),
  job_quote:            jobQuoteSchema.nullable().optional(),
  /** Set once paid, for the payer: the processing fee and what was actually charged. */
  processing_fee_minor: z.number().int().nonnegative().optional(),
  paid_total_minor:     z.number().int().nonnegative().optional(),
  /** What happens to that fee on a refund, by the rule saved on this payment. */
  processing_refund_line: z.string().nullish(),
  /** An Ivy Club order that is, or was, charged in dollars. The invoice itself stays in naira. */
  dollar:               z.object({ usd_cents: z.number().int(), naira_minor: z.number().int(), rate_minor: z.number().int(), rate_date: z.string() }).optional(),
  job_price_minor:      z.number().int().nullable().optional(),
  credited_fee_minor:   z.number().int().nullable().optional(),
  extra_total_minor:    z.number().int().nullable().optional(),
  /** Money that came in after this invoice closed. */
  late_payment:         z.object({ amount_minor: z.number().int(), returned: z.boolean() }).optional(),
  extra_work:           z.array(z.object({
    id:              z.string(),
    amount_minor:    z.number().int(),
    reason:          z.string(),
    status:          z.string(),
    approved_by:     z.enum(['buyer', 'admin']).nullable().optional(),
    new_total_minor: z.number().int(),
  })).optional(),
  vendor_receive:       z.object({
    amount_minor:        z.number().int(),
    commission_minor:    z.number().int(),
    vat_minor:           z.number().int(),
    vendor_amount_minor: z.number().int(),
  }).optional(),
});

export type PaymentInvoice = z.infer<typeof invoiceSchema>;

/** The one figure the headline, the total row and the success screen show, with the fee line inside it. */
export function invoiceTotals(invoice: Pick<PaymentInvoice, 'breakdown' | 'paid_total_minor' | 'processing_fee_minor'>): {
  totalMinor: number;
  feeMinor: number;
} {
  return {
    totalMinor: invoice.paid_total_minor ?? invoice.breakdown?.total_minor ?? 0,
    feeMinor: invoice.paid_total_minor === undefined ? 0 : (invoice.processing_fee_minor ?? 0),
  };
}

// ── createPaymentInvoice ──────────────────────────────────────────────────────

export async function createPaymentInvoice(
  client: AskAlertSupabase,
  purpose: string,
  refIds: Record<string, string> = {},
  mode: 'buyer' | 'vendor' = 'buyer',
): Promise<{ ok: true; paymentId: string; payNumber: string; totalMinor: number } | { ok: false; error: string }> {
  const { data, error } = await rpcAfterLinkCheck(client, 'create_payment_invoice', {
    p_purpose: purpose,
    p_ref_ids: refIds,
    p_mode: mode,
  });
  if (error) {
    const link = linkProblem(error.message);
    if (link) return { ok: false, error: link.text };
    if (error.message?.includes('invalid_purpose')) return { ok: false, error: 'This payment type is not available.' };
    if (error.message?.includes('pack_unavailable')) return { ok: false, error: 'That pack is no longer offered. Choose another.' };
    if (error.message?.includes('invalid_amount'))  return { ok: false, error: 'Could not compute payment amount.' };
    if (error.message?.includes('booking_not_found')) return { ok: false, error: 'Booking not found.' };
    if (error.message?.includes('inspection_not_found')) return { ok: false, error: 'Inspection not found.' };
    return { ok: false, error: 'Could not create payment invoice. Please try again.' };
  }
  const parsed = z.object({
    payment_id:  z.string().uuid(),
    pay_number:  z.string(),
    total_minor: z.number().int().nonnegative(),
  }).safeParse(data);
  if (!parsed.success) return { ok: false, error: 'Invoice created but response unreadable.' };
  return { ok: true, paymentId: parsed.data.payment_id, payNumber: parsed.data.pay_number, totalMinor: parsed.data.total_minor };
}

// ── getPaymentInvoice ─────────────────────────────────────────────────────────

export async function getPaymentInvoice(
  client: AskAlertSupabase,
  paymentId: string,
): Promise<{ ok: true; invoice: PaymentInvoice } | { ok: false; error: string; code: string }> {
  const { data, error } = await remote(client).rpc('get_payment_invoice', {
    p_payment_id: paymentId,
  });
  if (error) {
    const code = error.message?.includes('invoice_not_found') ? 'not_found'
               : error.message?.includes('invoice_forbidden')  ? 'forbidden'
               : error.message?.includes('not_signed_in')       ? 'not_signed_in'
               : 'unknown';
    return { ok: false, error: 'Could not load invoice.', code };
  }
  const parsed = invoiceSchema.safeParse(data);
  if (!parsed.success) return { ok: false, error: 'Invoice data unreadable.', code: 'parse_error' };
  return { ok: true, invoice: parsed.data };
}

// ── renewExpiredPayment ───────────────────────────────────────────────────────
// A fresh invoice for the same stage after one expired.

export async function renewExpiredPayment(
  client: AskAlertSupabase,
  paymentId: string,
): Promise<{ ok: true; paymentId: string } | { ok: false; error: string }> {
  const { data, error } = await rpcAfterLinkCheck(client, 'renew_expired_payment', { p_payment_id: paymentId });
  if (error) {
    const link = linkProblem(error.message);
    if (link) return { ok: false, error: link.text };
    if (error.message?.includes('already_paid')) return { ok: false, error: 'This was already paid.' };
    if (error.message?.includes('payment_not_allowed_now')) return { ok: false, error: 'This payment is not due any more.' };
    return { ok: false, error: 'Could not make a new invoice. Please try again.' };
  }
  const parsed = z.object({ payment_id: z.string().uuid() }).safeParse(data);
  return parsed.success ? { ok: true, paymentId: parsed.data.payment_id } : { ok: false, error: 'Could not make a new invoice. Please try again.' };
}

// ── cancelPaymentInvoice ──────────────────────────────────────────────────────

export async function cancelPaymentInvoice(
  client: AskAlertSupabase,
  paymentId: string,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await rpcAfterLinkCheck(client, 'cancel_payment_invoice', {
    p_payment_id: paymentId,
  });
  if (error) {
    const link = linkProblem(error.message);
    if (link) return { ok: false, error: link.text };
    if (error.message?.includes('invoice_not_cancellable')) return { ok: false, error: 'This invoice cannot be cancelled.' };
    return { ok: false, error: 'Could not cancel invoice.' };
  }
  return { ok: true };
}

// ── reconcilePayment ──────────────────────────────────────────────────────────
// The single entry point for resolving a payment's state.
// Called by: checkout return redirect, Check again button, Pay again (after stale).
// Never trusts the URL status parameter — always confirms from the server.

export type ReconcileOutcome = 'paid' | 'pending_payment' | 'processing' | 'already_paid' | 'no_attempt';

export async function reconcilePayment(
  client: AskAlertSupabase,
  paymentId: string,
  txRef?: string,
): Promise<
  | { ok: true; outcome: ReconcileOutcome; status: string; receiptNumber: string | null; invoiceNumber: string | null; attemptAgeSeconds: number | null }
  | { ok: false; error: string; code: string }
> {
  const { data, error } = await remote(client).functions.invoke('reconcile-payment', {
    method: 'POST',
    body: { payment_id: paymentId, ...(txRef ? { tx_ref: txRef } : {}) },
  });
  if (error) {
    const ctx = (error as unknown as { context?: Response }).context;
    const httpStatus = ctx?.status ?? 0;
    if (httpStatus === 401 || httpStatus === 403) {
      return { ok: false, error: 'Please sign in again.', code: 'not_signed_in' };
    }
    return { ok: false, error: 'Could not verify payment. Please try again.', code: 'reconcile_error' };
  }
  const body = data as {
    ok?: boolean; outcome?: string; status?: string;
    receipt_number?: string | null; invoice_number?: string | null;
    attempt_age_seconds?: number | null;
    code?: string; message?: string;
  } | null;
  if (!body?.ok) {
    const code = body?.code ?? 'reconcile_rejected';
    if (code === 'payment_not_reconcilable') {
      return { ok: false, error: 'This invoice is no longer payable.', code };
    }
    return { ok: false, error: body?.message ?? 'Payment verification failed.', code };
  }
  return {
    ok:                true,
    outcome:           (body.outcome ?? 'processing') as ReconcileOutcome,
    status:            body.status ?? 'processing',
    receiptNumber:     body.receipt_number ?? null,
    invoiceNumber:     body.invoice_number ?? null,
    attemptAgeSeconds: body.attempt_age_seconds ?? null,
  };
}

// ── verifyPaymentAttempt (alias for backward compat) ──────────────────────────
// @deprecated Use reconcilePayment instead.
export async function verifyPaymentAttempt(
  client: AskAlertSupabase,
  paymentId: string,
  txRef: string,
): Promise<{ ok: true; status: string; receiptNumber: string | null; invoiceNumber: string | null; idempotent: boolean } | { ok: false; error: string; code: string }> {
  const result = await reconcilePayment(client, paymentId, txRef || undefined);
  if (!result.ok) return result;
  return {
    ok:            true,
    status:        result.status,
    receiptNumber: result.receiptNumber,
    invoiceNumber: result.invoiceNumber,
    idempotent:    result.outcome === 'already_paid',
  };
}

// ── initiatePaymentAttempt ────────────────────────────────────────────────────
// Called by the checkout page Pay button. Calls the initiate-payment edge fn.

export async function initiatePaymentAttempt(
  client: AskAlertSupabase,
  paymentId: string,
  methodGroup: 'local' | 'international' = 'local',
): Promise<{ ok: true; checkoutUrl: string } | { ok: false; error: string; code: string }> {
  const { data, error } = await remote(client).functions.invoke('initiate-payment', {
    method: 'POST',
    body: { payment_id: paymentId, method_group: methodGroup },
  });
  if (error) {
    const ctx = (error as unknown as { context?: Response }).context;
    const httpStatus = ctx?.status ?? 0;
    let code = '';
    let responseStatus = '';
    try {
      const body = ctx ? (await ctx.clone().json() as { code?: string; status?: string }) : {};
      code = body?.code ?? '';
      responseStatus = body?.status ?? '';
    } catch { /* non-JSON */ }
    if (httpStatus === 401 || code === 'no_token' || code === 'invalid_token') {
      return { ok: false, error: 'Please sign in again.', code: 'not_signed_in' };
    }
    const link = linkProblem(code);
    if (link) return { ok: false, error: link.text, code };
    if (code === 'invoice_expired') return { ok: false, error: 'This invoice has expired.', code: 'invoice_expired' };
    if (code === 'payment_not_pending') {
      // pending_payment = valid invoice but edge fn rejected it (outdated deploy) → retryable
      if (responseStatus === 'pending_payment' || responseStatus === 'pending') {
        return { ok: false, error: 'Payment service is temporarily unavailable — please try again.', code: 'payment_not_pending' };
      }
      const terminalMsg: Record<string, string> = {
        paid:       'This invoice has already been paid.',
        cancelled:  'This invoice has been cancelled.',
        expired:    'This invoice has expired.',
        processing: 'Your payment is being processed — please wait.',
      };
      return { ok: false, error: terminalMsg[responseStatus] ?? 'This invoice is no longer payable.', code: 'payment_not_pending' };
    }
    if (code === 'payments_not_configured') return { ok: false, error: 'Payments are not available yet.', code: 'payments_not_configured' };
    if (code === 'flutterwave_error') return { ok: false, error: 'Could not connect to Flutterwave. Please try again.', code: 'flutterwave_error' };
    return { ok: false, error: 'Could not start checkout. Please try again.', code: code || 'unknown' };
  }
  const body = data as { checkout_url?: string } | null;
  if (!body?.checkout_url) return { ok: false, error: 'Checkout URL missing from response.', code: 'missing_url' };
  return { ok: true, checkoutUrl: body.checkout_url };
}
