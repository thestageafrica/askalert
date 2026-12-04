export type KeywordAction =
  | 'stop'
  | 'start'
  | 'menu'
  | 'help'
  | 'restart'
  | 'cancel'
  | 'human'
  | null;

/** Whole-message keywords only (case-insensitive, trimmed). */
export function detectCommandKeyword(text: string | undefined): KeywordAction {
  if (!text) {
    return null;
  }
  const normalized = text.trim().toUpperCase().replace(/\s+/g, ' ');
  if (normalized === 'STOP' || normalized === 'UNSUBSCRIBE') {
    return 'stop';
  }
  if (normalized === 'START' || normalized === 'SUBSCRIBE') {
    return 'start';
  }
  if (normalized === 'MENU') {
    return 'menu';
  }
  if (normalized === 'HELP') {
    return 'help';
  }
  if (normalized === 'RESTART') {
    return 'restart';
  }
  if (normalized === 'CANCEL') {
    return 'cancel';
  }
  if (normalized === 'HUMAN' || normalized === 'AGENT' || normalized === 'SUPPORT') {
    return 'human';
  }
  return null;
}

/** @deprecated use detectCommandKeyword */
export function detectOptKeyword(text: string | undefined): 'stop' | 'start' | null {
  const action = detectCommandKeyword(text);
  if (action === 'stop' || action === 'start') {
    return action;
  }
  return null;
}

export function helpBody(): string {
  return [
    'AskAlert WhatsApp commands:',
    '• MENU — main options',
    '• HELP — this message',
    '• RESTART — start a new request',
    '• CANCEL — cancel the current draft',
    '• HUMAN — talk to a person',
    '• STOP / START — opt out or back in',
    '',
    'Tell me what you need, or tap a list option.',
  ].join('\n');
}

export function menuBody(): string {
  return 'Choose: start a new request (send what you need), HELP for commands, or HUMAN for a person.';
}

export function humanAckBody(): string {
  return 'A person from AskAlert will take over this chat. The bot is paused here. Reply START if you opted out earlier, or wait for our reply.';
}

/**
 * Detects a one-time WhatsApp activation code like "VERIFY AA-7K3M9Q".
 * Tolerates lowercase, extra words, and spaces or missing hyphen after AA.
 */
export function detectPhoneVerifyCode(text: string | undefined): string | null {
  if (!text) return null;
  const match = /\bVERIFY\b[\s:]*AA[\s-]?([A-Z0-9]{6})\b/i.exec(text);
  if (!match?.[1]) return null;
  return `AA-${match[1].toUpperCase()}`;
}

export type PhoneVerifyOutcome =
  | 'verified'
  | 'already_processed'
  | 'not_found'
  | 'expired'
  | 'too_many_attempts'
  | 'number_mismatch'
  | 'already_verified_elsewhere'
  | 'rate_limited'
  | 'invalid_phone';

export function phoneVerifyReplyBody(
  outcome: PhoneVerifyOutcome,
  meta?: { senderAvailable?: boolean; mergedRequests?: number },
): string {
  switch (outcome) {
    case 'verified':
      return meta?.mergedRequests && meta.mergedRequests > 0
        ? `Your WhatsApp number is verified on AskAlert, and we linked ${meta.mergedRequests} previous request${meta.mergedRequests === 1 ? '' : 's'} to your account. Return to AskAlert to continue.`
        : 'Your WhatsApp number is verified on AskAlert. Return to AskAlert to continue.';
    case 'expired':
      return 'That verification code has expired. Go back to AskAlert and tap Resend to get a fresh code.';
    case 'too_many_attempts':
      return 'Too many tries on that code. Go back to AskAlert and request a new verification code.';
    case 'number_mismatch':
      return meta?.senderAvailable
        ? 'This WhatsApp number does not match the number you entered on AskAlert. Go back to AskAlert and choose "Use this WhatsApp number instead", or send the code from the number you typed.'
        : 'This WhatsApp number does not match the number you entered on AskAlert. Send the code from the number you typed, or contact support@askalert.com.';
    case 'already_verified_elsewhere':
      return 'This WhatsApp number is already linked to an AskAlert account. Sign in to that account instead, or contact support@askalert.com.';
    case 'rate_limited':
      return 'Too many verification attempts right now. Please wait an hour and try again.';
    case 'not_found':
    case 'invalid_phone':
    case 'already_processed':
      return 'We could not match that verification code. Check the code on AskAlert or request a fresh one.';
  }
}
