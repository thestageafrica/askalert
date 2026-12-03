import { z } from 'zod';

/**
 * Vendor face check (Prompt 71) on the web side. The server rules are in the
 * vendor-identity-check Edge Function. This file only reads its replies and writes
 * plain-English messages. It never sees an ID number, a name or a photo.
 */

export const IDENTITY_CHECK_FUNCTION = 'vendor-identity-check';
export const IDENTITY_RETURN_PARAM = 'identity';
export const IDENTITY_RETURN_VALUE = 'done';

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
};

/** True when Bytid sent the vendor back to the wizard after the liveness check. */
export function returnedFromLiveness(search: string): boolean {
  return new URLSearchParams(search).get(IDENTITY_RETURN_PARAM) === IDENTITY_RETURN_VALUE;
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
  return {
    tone: 'retry',
    text: 'We could not reach the face check right now. Try again in a moment.',
    next: action,
  };
}
