/**
 * Every word about the WhatsApp window: the app, the admin page and the bot's one reply. Nothing here may promise that a message will
 * arrive: WhatsApp decides that, and so do the person's own settings.
 */
export type WindowSide = 'buyer' | 'vendor';
export type WindowState = 'open' | 'ending' | 'closed';

export const WINDOW_COPY = {
  /** The text WhatsApp opens with. The person sends it themself. `detectWindowCode` below reads it back. */
  prefill: (code: string) => `Keep my AskAlert alerts on · ${code}`,
  /** The bot's answer to a used, old or wrong code. The answer to a good one is written in Admin, Settings. */
  codeExpired: 'That link has expired. Open AskAlert and tap again.',
  setReply: "You're all set ✓ AskAlert can message you here for the next 24 hours.",
  /** The bot's answer to a bare "Hi", when no chat is waiting for one. */
  hiReply: "You're set. We'll message you here.",
  card: {
    open: { title: 'WhatsApp is open', button: 'Top up to 24 hours' },
    ending: { title: 'WhatsApp closes soon', button: 'Refresh my window' },
    closed: { title: 'WhatsApp is closed', button: 'Reopen on WhatsApp' },
  },
  cardText: {
    vendor: {
      open: 'AskAlert can write to you there about leads and jobs.',
      ending: 'Send us any message to start a new 24 hours.',
      closed: 'New leads and job updates are in the app only until you write to us.',
    },
    buyer: {
      open: 'AskAlert can write to you there about your request.',
      ending: 'Send us any message to start a new 24 hours.',
      closed: 'Updates on your request are in the app only until you write to us.',
    },
  },
  line: { open: (time: string) => `WhatsApp is open until ${time}`, closed: 'WhatsApp is closed', button: { open: 'Top up', ending: 'Refresh', closed: 'Reopen' } },
  left: (text: string) => `${text} left`,
  sheet: {
    vendor: {
      title: 'Want leads on WhatsApp?',
      text: 'WhatsApp only lets us write to you for 24 hours after your last message. Send the message we write for you and the 24 hours start again. It is free and takes one tap.',
    },
    buyer: {
      title: 'Want updates on WhatsApp?',
      text: 'WhatsApp only lets us write to you for 24 hours after your last message. Send the message we write for you and the 24 hours start again. It is free and takes one tap.',
    },
    closedAgo: (hours: number) => (hours < 1 ? 'Window closed less than an hour ago' : `Window closed ${hours} hour${hours === 1 ? '' : 's'} ago`),
    never: 'You have not written to us on WhatsApp yet',
    openUntil: (time: string) => `Window open until ${time}`,
    button: 'Open WhatsApp',
    getting: 'Getting your message ready...',
    failed: 'Could not get your message ready. Try again.',
    retry: 'Try again',
    from: 'Use the WhatsApp number on your account.',
    notNow: 'Not now',
    close: 'Close',
    done: 'Your WhatsApp window is open.',
  },
  chip: { open: (time: string) => `WhatsApp alerts: open until ${time}`, closed: 'WhatsApp alerts: closed' },
  setting: { title: 'Don’t remind me when WhatsApp closes', hint: 'The app stops asking you to write to us. The card on your home screen stays.', failed: 'Could not save. Try again.' },
  admin: {
    title: 'WhatsApp window',
    intro: 'A window is open for 24 hours after a person’s last message to AskAlert. Counts only: no names, numbers or messages.',
    off: 'The card and the pull-up are off. A super admin can turn them on under Feature switches (window_prompt_enabled).',
    openNow: 'Open now',
    accounts: 'Accounts with a verified number',
    mode: 'Reply mode',
    modeUnknown: 'Not known yet',
    day: 'Day',
    open: 'Had an open window',
    opened: 'Tapped the button',
    dismissed: 'Said "Not now"',
    failed: 'Could not load the figures. Try again.',
    settings: 'The waiting times are under Usage costs and limits, WhatsApp window.',
  },
} as const;

/**
 * The pull-up message, read back from WhatsApp: in any case, with other spaces, and with "AskAlert" or "alerts" changed by autocorrect. Null:
 * another message. A code of null: the message without a readable code. Both kinds are kept away from every chat.
 */
export function detectWindowCode(text: string | undefined): { code: string | null } | null {
  const match = /^([\s\S]*?)\bkeep\b[^a-z0-9]*(?:my|me)?[^a-z0-9]*ask[^a-z0-9]*al[a-z]{2,5}[^a-z0-9]*al[a-z]{2,6}(?:[^a-z0-9]s)?[^a-z0-9]*on\b([\s\S]*)$/i.exec((text ?? '').normalize('NFKC').slice(0, 300));
  if (!match) return null;
  const [before, after] = [match[1], match[2]].map((part) => (part ?? '').replace(/[^a-z0-9]/gi, ''));
  // A sentence around it is a person writing, not our message.
  if ((before?.length ?? 0) > 12 || (after?.length ?? 0) > 12) return null;
  const code = (after ?? '').slice(0, 5).toUpperCase();
  return { code: /^[2-9A-HJKMNP-Z]{5}$/.test(code) ? code : null };
}
