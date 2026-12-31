export type KeywordAction =
  | 'stop'
  | 'start'
  | 'menu'
  | 'help'
  | 'restart'
  | 'cancel'
  | 'human'
  | 'account'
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
  if (normalized === 'LINK' || normalized === 'ACCOUNT' || normalized === 'MY ACCOUNT' || normalized === 'CREATE MY ACCOUNT') {
    return 'account';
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

/** BLOCK, UNBLOCK or REPORT, the whole message. About one person in a chat, so it never opts anyone out of WhatsApp. */
export function detectChatWord(text: string | undefined): 'block' | 'unblock' | 'report' | null {
  const match = /^\s*(block|unblock|report)\s*[.!]?\s*$/i.exec(text ?? '');
  return match ? (match[1]!.toLowerCase() as 'block' | 'unblock' | 'report') : null;
}

export type ChatWordResult = 'blocked' | 'already' | 'unblocked' | 'not_blocked' | 'reported' | 'limit' | 'pick' | 'none';

export function chatWordReply(word: 'block' | 'unblock' | 'report', result: Exclude<ChatWordResult, 'none'>): string {
  switch (result) {
    case 'blocked':
      return 'Done. You will not get chat messages from this person any more. Your bookings, payments and refunds continue. Reply UNBLOCK to undo this, or REPORT to tell our team.';
    case 'already':
      return 'You have already blocked this person. Reply UNBLOCK to undo this.';
    case 'unblocked':
      return 'Done. You and this person can chat again.';
    case 'not_blocked':
      return 'You have not blocked this person.';
    case 'reported':
      return 'Thank you. Our team will look at this chat. The other person is not told. To stop messages from this person, reply BLOCK.';
    case 'limit':
      return `You have reached the limit for today. Please use Help in the AskAlert app if you need to ${word === 'report' ? 'report' : 'block'} someone else.`;
    case 'pick':
      return `Who is this about? Swipe right on a message from that person and reply ${word.toUpperCase()}.`;
  }
}

/** Why a chat message was not sent, when it is about the two people. The web app says the same. */
export const CHAT_PEOPLE_COPY: Record<string, string> = {
  chat_unavailable: 'This person is not available to chat.',
  chat_blocked_by_you: 'You blocked this person, so this was not sent. Reply UNBLOCK to chat again.',
  chat_sender_paused: 'Your chat is paused by our team, so this was not sent. Your bookings and payments continue. Contact us from Help in the AskAlert app.',
  feature_paused: 'This is paused on your account, so it was not sent. Open Account in the AskAlert app to see until when, and to ask us to look again.',
  account_paused: 'This person is not available to chat.',
};

export function helpBody(role: 'buyer' | 'vendor' = 'buyer'): string {
  const chat =
    role === 'vendor'
      ? [
          '• Answer a buyer: tap Reply on their message, swipe-reply to it, or just type. If two buyers wrote at about the same time I will ask which chat.',
          '• New lead: tap Quote, Ask or Decline on the alert.',
        ]
      : [
          '• Answer a vendor: tap Reply on their message, swipe-reply to it, or just type. If two vendors wrote at about the same time I will ask which chat.',
          '• New request: tell me what you need.',
        ];
  return [
    'AskAlert on WhatsApp',
    ...chat,
    '• MENU: main options. It also brings the assistant back after a support chat.',
    '• HELP: this message.',
    '• CONTINUE or CANCEL: finish or drop an unfinished request.',
    '• RESTART: start a new request.',
    '• SUPPORT (or HUMAN, AGENT): talk to a person.',
    '• BLOCK or REPORT: swipe a chat message and reply with the word. UNBLOCK undoes a block.',
    '• STOP / START: opt out or back in.',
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

/** "LOGIN 482 913", the whole message. */
export function detectLoginCode(text: string | undefined): string | null {
  const match = /^\s*LOGIN[\s:]*(\d{3})[\s-]?(\d{3})\s*$/i.exec(text ?? '');
  return match ? `${match[1]}${match[2]}` : null;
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
