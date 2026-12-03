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
