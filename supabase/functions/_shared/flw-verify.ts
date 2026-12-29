/**
 * One reading of a Flutterwave verify response, shared by verify-payment, reconcile-payment and the
 * webhook job, so the three never disagree about which field goes where.
 *
 *   providerRef   flw_ref as text; the numeric id as text only when no flw_ref came; otherwise null.
 *                 Never an empty string (payments.provider_ref is unique).
 *   flwTxId       the numeric transaction id, or null. Never derived from providerRef.
 *   fees/settled  evidence only, in kobo. Expected settlement comes from our own split amounts.
 */
export type FlwVerifyData = {
  status?: string;
  amount?: number;
  currency?: string;
  tx_ref?: string;
  flw_ref?: string;
  id?: number;
  app_fee?: number;
  merchant_fee?: number;
  amount_settled?: number;
  payment_type?: string;
  card?: { country?: string; first_6digits?: string; last_4digits?: string; expiry?: string };
  is_local?: boolean;
  stampduty_charge?: number;
};

export type FlwReading = {
  status: string;
  amountMinor: number;
  currency: string;
  txRef: string | null;
  providerRef: string | null;
  flwTxId: number | null;
  appFeeMinor: number | null;
  merchantFeeMinor: number | null;
  settledMinor: number | null;
  /** Only the class of the card's country ('NG' or 'XX'). Card digits, issuer and type are never read here; plug-card.ts turns the digits into a one-way mark. */
  cardCountry: 'NG' | 'XX' | null;
  /** How it was paid, when that was not a card. */
  paymentType: string | null;
  isLocal: boolean | null;
  stampdutyMinor: number | null;
};

function countryClass(v: unknown): 'NG' | 'XX' | null {
  const s = typeof v === 'string' ? v.trim().toUpperCase() : '';
  if (!s) return null;
  return /(^|[^A-Z])(NG|NGA|NIGERIA)([^A-Z]|$)/.test(s) ? 'NG' : 'XX';
}

function toMinor(v: unknown): number | null {
  if (v === null || v === undefined || v === '') return null;
  const n = Number(v);
  return Number.isFinite(n) && n >= 0 ? Math.round(n * 100) : null;
}

export function readFlwVerify(vd: FlwVerifyData): FlwReading {
  const flwRef = typeof vd.flw_ref === 'string' ? vd.flw_ref.trim() : '';
  const idNum = Number(vd.id);
  const flwTxId = Number.isSafeInteger(idNum) && idNum > 0 ? idNum : null;
  const providerRef = flwRef || (flwTxId !== null ? String(flwTxId) : null);
  return {
    status: String(vd.status ?? 'failed').toLowerCase(),
    amountMinor: toMinor(vd.amount) ?? 0,
    currency: String(vd.currency ?? 'NGN').toUpperCase(),
    txRef: typeof vd.tx_ref === 'string' && vd.tx_ref ? vd.tx_ref : null,
    providerRef,
    flwTxId,
    appFeeMinor: toMinor(vd.app_fee),
    merchantFeeMinor: toMinor(vd.merchant_fee),
    settledMinor: toMinor(vd.amount_settled),
    cardCountry: countryClass(vd.card?.country),
    paymentType: typeof vd.payment_type === 'string' && vd.payment_type !== 'card' ? vd.payment_type.slice(0, 30) : null,
    isLocal: typeof vd.is_local === 'boolean' ? vd.is_local : null,
    stampdutyMinor: toMinor(vd.stampduty_charge),
  };
}

/** The named arguments for service_apply_flutterwave_charge that come from a reading. */
export function applyArgs(r: FlwReading, txRef: string, eventId: string, requestedPaymentId?: string) {
  return {
    p_tx_ref: txRef,
    p_provider_ref: r.providerRef,
    p_provider_event_id: eventId,
    p_amount_minor: r.amountMinor,
    p_currency: r.currency,
    p_flw_status: r.status,
    p_flw_tx_id: r.flwTxId,
    p_app_fee_minor: r.appFeeMinor,
    p_merchant_fee_minor: r.merchantFeeMinor,
    p_amount_settled_minor: r.settledMinor,
    p_requested_payment_id: requestedPaymentId ?? null,
    // Sent only when the provider gave them.
    ...(r.cardCountry ? { p_card_country: r.cardCountry } : {}),
    ...(r.paymentType ? { p_payment_type: r.paymentType } : {}),
    ...(r.isLocal !== null ? { p_is_local: r.isLocal } : {}),
    ...(r.stampdutyMinor !== null ? { p_stampduty_minor: r.stampdutyMinor } : {}),
  };
}

/**
 * What the webhook job does with one verify reading. The webhook body is a hint; only the reading
 * Flutterwave gives back for the transaction is believed.
 *
 *   retry   the verify call gave no reading (network, key, 5xx). Change nothing and let the queue deliver again.
 *           The old code applied "failed" here, which marked a paid-at-Flutterwave payment as failed and
 *           acknowledged the job, so the safety net never tried again.
 *   ignore  the reading belongs to another tx_ref than the webhook named. Change nothing.
 *   apply   hand the reading to service_apply_flutterwave_charge, which checks amount and currency
 *           against our own payment row before anything is marked paid.
 */
export type WebhookDecision =
  | { kind: 'apply'; reading: FlwReading; txRef: string }
  | { kind: 'retry'; reason: 'no_reading' }
  | { kind: 'ignore'; reason: 'tx_ref_mismatch' | 'no_tx_ref' };

export function decideWebhookApply(reading: FlwReading | null, webhookTxRef: string): WebhookDecision {
  if (!reading) return { kind: 'retry', reason: 'no_reading' };
  if (webhookTxRef && reading.txRef && reading.txRef !== webhookTxRef) {
    return { kind: 'ignore', reason: 'tx_ref_mismatch' };
  }
  const txRef = webhookTxRef || reading.txRef || '';
  if (!txRef) return { kind: 'ignore', reason: 'no_tx_ref' };
  return { kind: 'apply', reading, txRef };
}

/** The URL that re-reads one transaction: by numeric id when the webhook has it, else by our reference. */
export function verifyUrlFor(flwId: string, txRef: string): string | null {
  if (flwId) return `https://api.flutterwave.com/v3/transactions/${encodeURIComponent(flwId)}/verify`;
  if (txRef) return `https://api.flutterwave.com/v3/transactions/verify_by_reference?tx_ref=${encodeURIComponent(txRef)}`;
  return null;
}
