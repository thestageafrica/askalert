import { z } from 'zod';

/**
 * Vendor face check (Prompts 71 and 76) on the web side. The server rules are in the
 * vendor-identity-check Edge Function. This file only reads its replies and structured
 * error codes and writes plain-English messages. It never sees an ID number, a name or a photo.
 */

export const IDENTITY_CHECK_FUNCTION = 'vendor-identity-check';
export const IDENTITY_RETURN_PARAM = 'identity';
export const IDENTITY_RETURN_VALUE = 'done';
export const IDENTITY_CONSENT_VERSION = '2026-12-v1';

export type IdentityAction = 'start' | 'check';

export const IDENTITY_RESULTS = [
  'started',
  'skipped',
  'already_matched',
  'matched',
  'mismatch_retry',
  'mismatch',
  'retries_used',
  'manual',
  'no_inputs',
  'liveness_pending',
  'liveness_failed',
] as const;

export const IDENTITY_ERROR_CODES = [
  'not_signed_in',
  'rate_limited',
  'cost_cap_reached',
  'provider_unavailable',
  'provider_rejected',
  'session_expired',
  'config_missing',
  'env_mismatch',
  'camera_blocked',
  'no_profile',
  'not_ready',
  'unknown',
] as const;

export type IdentityErrorCode = (typeof IDENTITY_ERROR_CODES)[number];

const httpsUrl = z
  .string()
  .url()
  .refine((value) => value.startsWith('https://'), 'The face check link must use https.');

/** Only a known result word, or a hosted https link, is accepted from the server. */
export const identityReplySchema = z.object({
  result: z.enum(IDENTITY_RESULTS).optional(),
  url: httpsUrl.optional(),
});

export type IdentityReply = z.infer<typeof identityReplySchema>;

export type IdentityMessage = {
  tone: 'good' | 'wait' | 'retry' | 'info';
  text: string;
  /** The button to show next, if the vendor needs to act again. */
  next: IdentityAction | null;
  /** Show a support contact hint alongside the message. */
  showSupport?: boolean;
};

/** True when Bytid sent the vendor back to the wizard after the liveness check. */
export function returnedFromLiveness(search: string): boolean {
  return new URLSearchParams(search).get(IDENTITY_RETURN_PARAM) === IDENTITY_RETURN_VALUE;
}

const errorCodeSet: ReadonlySet<string> = new Set(IDENTITY_ERROR_CODES);

function normalizeErrorCode(raw: unknown): IdentityErrorCode | null {
  if (typeof raw !== 'string') return null;
  const code = raw.trim().toLowerCase();
  if (code === 'not_configured') return 'config_missing';
  if (errorCodeSet.has(code)) return code as IdentityErrorCode;
  return null;
}

/**
 * Reads the structured `{ error: "<code>" }` code from a Supabase `functions.invoke` result.
 * Supabase puts non-2xx JSON payloads inside `error.context` (a `Response` object).
 */
export async function extractIdentityErrorCode(
  error: unknown,
  data?: unknown,
): Promise<IdentityErrorCode> {
  if (data && typeof data === 'object' && 'error' in data) {
    const code = normalizeErrorCode((data as { error?: unknown }).error);
    if (code) return code;
  }

  if (error && typeof error === 'object') {
    const ctx = (error as { context?: unknown }).context;
    if (ctx && typeof ctx === 'object' && typeof (ctx as Response).clone === 'function') {
      try {
        const body = (await (ctx as Response).clone().json()) as { error?: unknown } | null;
        const code = normalizeErrorCode(body?.error);
        if (code) return code;
      } catch {
        // Non-JSON error body; fall back to HTTP status mapping below.
      }
      const status = (ctx as Response).status;
      if (status === 401) return 'not_signed_in';
      if (status === 429) return 'rate_limited';
      if (status === 502) return 'provider_unavailable';
      if (status === 503) return 'config_missing';
    }
    const msg = (error as { message?: unknown }).message;
    if (typeof msg === 'string') {
      const lower = msg.toLowerCase();
      if (lower.includes('401') || lower.includes('unauthorized')) return 'not_signed_in';
      if (lower.includes('429')) return 'rate_limited';
    }
  }

  return 'unknown';
}

/**
 * Plain English for each structured error code, with a clear next step for the vendor.
 */
export function identityMessageForError(
  code: IdentityErrorCode,
  action: IdentityAction,
): IdentityMessage {
  switch (code) {
    case 'not_signed_in':
      return {
        tone: 'retry',
        text: 'Your sign-in session expired. Sign in again, then restart the face check.',
        next: null,
      };
    case 'rate_limited':
      return {
        tone: 'wait',
        text: 'You have tried the face check several times in a row. Please wait an hour and try again, or contact support if you need help.',
        next: null,
        showSupport: true,
      };
    case 'cost_cap_reached':
      return {
        tone: 'wait',
        text: 'You have reached the maximum number of automated face checks on this account. Contact AskAlert support so our team can verify you by hand.',
        next: null,
        showSupport: true,
      };
    case 'provider_unavailable':
      return {
        tone: 'retry',
        text: 'Our face check partner (BytID) is temporarily unavailable. Try again in a moment, or contact support if this keeps happening.',
        next: action,
        showSupport: true,
      };
    case 'provider_rejected':
      return {
        tone: 'retry',
        text: 'Our face check partner could not start this check right now. Make sure your ID number is saved, try once more, or contact support for a manual check.',
        next: action,
        showSupport: true,
      };
    case 'session_expired':
      return {
        tone: 'retry',
        text: 'Your camera check timed out before finishing. Start a fresh face check.',
        next: 'start',
      };
    case 'config_missing':
    case 'env_mismatch':
      return {
        tone: 'wait',
        text: 'Automated face checks are temporarily paused while our team finishes setup. Contact support so our team can verify your profile by hand.',
        next: null,
        showSupport: true,
      };
    case 'camera_blocked':
      return {
        tone: 'retry',
        text: 'Camera access is blocked in your browser. Tap the lock icon beside the web address, set Camera to Allow, reload this page, and start the face check again.',
        next: 'start',
      };
    case 'no_profile':
      return {
        tone: 'info',
        text: 'Save your details in the Who you are step first, then start the face check.',
        next: null,
      };
    case 'not_ready':
      return {
        tone: 'info',
        text: 'Your profile is already with our team, so you do not need to run the face check right now.',
        next: null,
      };
    case 'unknown':
      return {
        tone: 'retry',
        text: 'We could not reach the face check right now. Try again in a moment.',
        next: action,
        showSupport: true,
      };
  }
}

/**
 * Plain English for each result word. The vendor is never told they were rejected.
 * `action` is what was just tried, so an unexpected reply asks the vendor to try that again.
 */
export function identityMessageFor(
  result: IdentityReply['result'],
  action: IdentityAction,
): IdentityMessage {
  switch (result) {
    case 'matched':
      return {
        tone: 'good',
        text: 'Your face check passed. You do not need to do it again.',
        next: null,
      };
    case 'already_matched':
      return {
        tone: 'good',
        text: 'You have already passed your face check. You do not need to do it again.',
        next: null,
      };
    case 'mismatch_retry':
      return {
        tone: 'retry',
        text: 'We could not match your face to your ID. You can try once more. Use good light and look straight at the camera.',
        next: 'start',
      };
    case 'mismatch':
    case 'retries_used':
      return {
        tone: 'wait',
        text: 'We could not match your face to your ID. Our team will check by hand. You can still submit your profile.',
        next: null,
      };
    case 'manual':
      return {
        tone: 'wait',
        text: 'Our team will check your face by hand. You can go on and submit your profile.',
        next: null,
      };
    case 'liveness_pending':
      return {
        tone: 'wait',
        text: 'Your face check is still being processed. Try again in a moment.',
        next: 'check',
      };
    case 'liveness_failed':
      return {
        tone: 'retry',
        text: 'The face check did not finish. Start it again.',
        next: 'start',
      };
    case 'no_inputs':
      return {
        tone: 'info',
        text: 'Add your ID number in the Who you are step first. Then start the face check.',
        next: null,
      };
    case 'skipped':
      return { tone: 'info', text: 'Face checks are not needed right now.', next: null };
    case 'started':
    case undefined:
      return identityErrorMessage(action);
  }
}

/**
 * The face check status the server will hold after this reply, or the current one if the reply
 * did not change it. Used so the app can show the new result without a reload.
 */
export function identityStatusAfter(
  result: IdentityReply['result'],
  current: string,
): string {
  switch (result) {
    case 'matched':
    case 'already_matched':
      return 'matched';
    case 'manual':
      return 'manual';
    case 'mismatch_retry':
      return 'mismatch';
    case 'mismatch':
    case 'retries_used':
      return 'mismatch_final';
    default:
      return current;
  }
}

/**
 * What to show for a status the server already holds, such as after a reload.
 * Returns null when the vendor has not tried yet.
 */
export function identityMessageForStatus(status: string): IdentityMessage | null {
  switch (status) {
    case 'matched':
      return identityMessageFor('already_matched', 'start');
    case 'manual':
      return identityMessageFor('manual', 'start');
    case 'mismatch':
      return identityMessageFor('mismatch_retry', 'start');
    case 'mismatch_final':
      return identityMessageFor('retries_used', 'start');
    default:
      return null;
  }
}

/** Shown when the request fails or the reply is not one we understand. */
export function identityErrorMessage(action: IdentityAction): IdentityMessage {
  return identityMessageForError('unknown', action);
}
