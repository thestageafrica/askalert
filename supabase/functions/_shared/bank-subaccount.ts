/**
 * The body for Flutterwave's POST /subaccounts, shared by the web (vendor-bank) and WhatsApp
 * (process-jobs) payout flows so they never drift apart.
 * Flutterwave requires business_email ("business_email is required"); the vendor's own email is used
 * when we hold one, otherwise the support address. business_mobile is sent only when we hold a number.
 */
export const SUBACCOUNT_FALLBACK_EMAIL = 'support@askalert.com';

export function buildSubaccountBody(
  ctx: Record<string, unknown>,
  bankCode: string,
  accountNumber: string,
): Record<string, unknown> {
  const email = typeof ctx.email === 'string' && ctx.email.includes('@') ? ctx.email.trim() : SUBACCOUNT_FALLBACK_EMAIL;
  const phone = typeof ctx.phone === 'string' ? ctx.phone.trim() : '';
  return {
    account_bank: bankCode,
    account_number: accountNumber,
    business_name: String(ctx.business_name ?? 'AskAlert vendor'),
    business_email: email,
    ...(phone ? { business_mobile: phone } : {}),
    split_type: 'percentage',
    split_value: 0.1,
  };
}
