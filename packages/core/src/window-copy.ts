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
    open: { title: 'WhatsApp is on', button: 'Top up to 24 hours' },
    ending: { title: 'WhatsApp is about to switch off', button: 'Keep chat open' },
    closed: { title: 'WhatsApp alerts are off', button: 'Turn on WhatsApp alerts' },
  },
  cardText: {
    vendor: {
      open: 'AskAlert can message you here about leads and jobs',
      ending: 'One tap gives you a new 24 hours of leads and job updates',
      closed: "One tap and we'll keep telling you about leads and jobs on WhatsApp",
    },
    buyer: {
      open: 'AskAlert can message you here about your request',
      ending: 'One tap gives you a new 24 hours of updates on your request',
      closed: "One tap and we'll keep telling you about your request on WhatsApp",
    },
  },
  strip: { vendor: 'Updates on leads and jobs', buyer: 'Updates on your request' },
  line: { open: (time: string) => `WhatsApp is on until ${time}`, closed: 'WhatsApp alerts are off', button: { open: 'Top up', ending: 'Keep chat open', closed: 'Turn on' } },
  left: (text: string) => `${text} left`,
  notNow: 'Not now',
  sheet: {
    vendor: { title: 'Get leads on WhatsApp', steps: ['Tap send in WhatsApp', 'We confirm', 'You get leads and job updates for 24 hours'] },
    buyer: { title: 'Get updates on WhatsApp', steps: ['Tap send in WhatsApp', 'We confirm', 'You get updates for 24 hours'] },
    closedAgo: (hours: number) => (hours < 1 ? 'Switched off less than an hour ago' : `Switched off ${hours} hour${hours === 1 ? '' : 's'} ago`),
    never: 'You have not written to us on WhatsApp yet',
    openUntil: (time: string) => `On until ${time}`,
    message: 'The message you send',
    button: 'Open WhatsApp',
    getting: 'Getting your message ready...',
    failed: 'Could not get your message ready. Try again.',
    retry: 'Try again',
    from: 'Free. Use the WhatsApp number on your account.',
    notNow: 'Not now',
    done: "You're all set",
    doneText: 'AskAlert can message you on WhatsApp',
    close: 'Done',
  },
  chip: { open: (time: string) => `WhatsApp alerts: open until ${time}`, closed: 'WhatsApp alerts: off' },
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
