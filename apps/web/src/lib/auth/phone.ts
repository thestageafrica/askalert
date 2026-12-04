import { parsePhoneNumberFromString } from 'libphonenumber-js';

export const PHONE_TAKEN_MESSAGE =
  'This WhatsApp number is already linked to an AskAlert account. Sign in instead, or contact support.';

/** Validate and normalise a Nigerian (or international) phone to E.164. */
export function toE164Phone(raw: string, defaultCountry: 'NG' = 'NG'): string | null {
  const trimmed = raw.trim();
  if (!trimmed) {
    return null;
  }
  const parsed = parsePhoneNumberFromString(trimmed, defaultCountry);
  if (!parsed || !parsed.isValid()) {
    return null;
  }
  return parsed.format('E.164');
}

export function phoneHintError(raw: string): string | null {
  if (!raw.trim()) {
    return 'Add your WhatsApp number.';
  }
  if (!toE164Phone(raw)) {
    return 'Enter a valid Nigerian number, like 0803 123 4567.';
  }
  return null;
}

/**
 * Masks an E.164 number for safe display, e.g. +2348012347303 -> +234 80•• ••• 7303.
 * Returns null if no valid number is supplied. Never returns a placeholder number.
 */
export function maskPhoneE164(phoneE164: string | null | undefined): string | null {
  const clean = (phoneE164 ?? '').trim();
  if (!clean || !clean.startsWith('+') || clean.length < 8) {
    return null;
  }
  const last4 = clean.slice(-4);
  if (clean.startsWith('+234') && clean.length >= 13) {
    const prefix2 = clean.slice(4, 6);
    return `+234 ${prefix2}•• ••• ${last4}`;
  }
  return `${clean.slice(0, 4)} •••• ${last4}`;
}

/** AskAlert official WhatsApp number (digits only) for wa.me verification links. */
export function askAlertWhatsAppDigits(): string {
  const configured =
    (typeof process !== 'undefined' &&
      (process.env.NEXT_PUBLIC_WHATSAPP_NUMBER ||
        process.env.NEXT_PUBLIC_ASKALERT_WHATSAPP_NUMBER)) ||
    '';
  const digits = configured.replace(/[^0-9]/g, '');
  if (digits && digits !== '2348000000000') {
    return digits;
  }
  return '2348026047303';
}

/** Builds a wa.me deep link prefilled with "VERIFY AA-XXXXXX". */
export function buildWhatsAppVerifyUrl(code: string, destinationDigits?: string): string {
  const digits = (destinationDigits ?? askAlertWhatsAppDigits()).replace(/[^0-9]/g, '');
  const message = `VERIFY ${code.trim().toUpperCase()}`;
  return `https://wa.me/${digits}?text=${encodeURIComponent(message)}`;
}

/** Plain-English text for phone verification RPC errors. */
export function describePhoneVerifyError(raw: string | null | undefined): string {
  const msg = (raw ?? '').toLowerCase();
  if (msg.includes('phone_already_verified') || msg.includes('verified_phones_active_phone')) {
    return PHONE_TAKEN_MESSAGE;
  }
  if (msg.includes('rate_limited')) {
    return 'Too many tries right now. Please wait an hour and try again.';
  }
  if (msg.includes('invalid_phone')) {
    return 'Enter a valid Nigerian WhatsApp number, like 0803 123 4567.';
  }
  if (msg.includes('not_signed_in')) {
    return 'Your sign-in session expired. Sign in again to verify your number.';
  }
  return 'We could not start WhatsApp verification right now. Try again in a moment.';
}

/** Map Postgres unique-violation text to a clear product message. */
export function phoneUniqueErrorMessage(raw: string | null | undefined): string | null {
  if (!raw) {
    return null;
  }
  const lower = raw.toLowerCase();
  if (
    lower.includes('profiles_phone_e164_unique') ||
    lower.includes('profiles_verified_phone_e164_unique') ||
    lower.includes('verified_phones_active_phone_uidx') ||
    lower.includes('phone_already_verified') ||
    (lower.includes('phone_e164') && lower.includes('duplicate')) ||
    (lower.includes('unique constraint') && lower.includes('phone'))
  ) {
    return PHONE_TAKEN_MESSAGE;
  }
  return null;
}

type RpcResult<T> = {
  data: T | null;
  error: { message: string } | null;
};

/**
 * Typed bridge for Prompt 77 phone-verification RPCs until generated Database types include them.
 * Keeps `this` bound to the Supabase client instance.
 */
export async function callPhoneRpc<T = unknown>(
  client: unknown,
  fn:
    | 'request_phone_verification'
    | 'phone_verification_status'
    | 'cancel_phone_verification'
    | 'set_vendor_whatsapp_alerts'
    | 'inspect_whatsapp_claim_token'
    | 'redeem_whatsapp_claim_token'
    | 'set_whatsapp_marketing_optin',
  args?: Record<string, unknown>,
): Promise<RpcResult<T>> {
  return (
    client as {
      rpc: (name: string, params?: Record<string, unknown>) => Promise<RpcResult<T>>;
    }
  ).rpc(fn, args);
}
