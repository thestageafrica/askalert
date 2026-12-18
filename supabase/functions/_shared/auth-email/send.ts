import { isBrandedBody } from './email.ts';
import type { EmailProvider, EmailSendInput, EmailSendResult } from './types.ts';

/**
 * The single function that sends a transactional email. It accepts only a body made by renderEmail (or the auth
 * layout, which carries the same marker). A raw text or hand-written HTML body is refused with `not_branded`.
 * The caller marks the delivery failed with that reason and raises one admin alert per hour.
 */
export const NOT_BRANDED = 'not_branded';

export async function sendEmail(
  provider: EmailProvider,
  input: EmailSendInput,
  onRefused?: (code: typeof NOT_BRANDED) => void | Promise<void>,
): Promise<EmailSendResult> {
  if (!isBrandedBody(input)) {
    if (onRefused) await onRefused(NOT_BRANDED);
    return { ok: false, errorCode: NOT_BRANDED, provider: provider.name };
  }
  return provider.send(input);
}
