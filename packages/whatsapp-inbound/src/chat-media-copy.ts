import { CHAT_PEOPLE_COPY } from './keywords';

/** What a sender reads on WhatsApp about a photo or voice note for a chat. "Sent" is never said before it is stored. */
type Kind = 'image' | 'voice';
const noun = (kind: Kind) => (kind === 'voice' ? 'voice note' : 'photo');

export const VOICE_PAID_COPY = 'Voice notes are part of paid plans. Please type your message instead.';
export const CHAT_KINDS_COPY = 'Only photos and voice notes can be sent in a chat. That file was not sent.';
export const TEXT_FIRST_COPY = 'Send your message in words first. After that you can send photos in this chat.';

export const mediaOffCopy = (kind: Kind) =>
  `Not sent: a ${noun(kind)} cannot be sent from WhatsApp right now. ${kind === 'image' ? 'Open the chat in the AskAlert app to send it.' : 'Please type your message instead.'}`;

export function mediaStoredCopy(kind: Kind, party: string, units: number | undefined, hidden: boolean): string {
  const cost = units ? ` This uses ${units} of your messages.` : '';
  return `We received your ${noun(kind)}. It is being checked, and we will tell you when it reaches ${party}.${cost}${hidden ? ' We hid contact details in the caption.' : ''}`;
}

export function mediaRefusedCopy(kind: Kind, reason: string | undefined, of: { units?: number; maxSeconds?: number } = {}, planUrl = ''): string {
  if (reason === 'voice_not_in_plan') return VOICE_PAID_COPY;
  const people = CHAT_PEOPLE_COPY[reason ?? ''];
  if (people) return people;
  const why: Record<string, string> = {
    no_allowance: `it uses ${of.units ?? 1} of your messages and you do not have enough left. Upgrade or add credit: ${planUrl}`,
    photo_day_limit: 'you have reached the number of photos for today. Try again tomorrow.',
    photos_off: 'photos are switched off in chats right now.',
    chat_closed: 'that chat is no longer open for messages.',
    too_fast: 'you are sending too fast. Wait a few minutes and try again.',
    caption_refused: 'the caption does not follow the chat rules. Please keep payments and contact details inside AskAlert.',
    too_large: 'the file is too large.',
    wrong_type: 'that kind of file cannot be sent here.',
    too_long: `it is longer than ${of.maxSeconds ?? 60} seconds.`,
  };
  return `Your ${noun(kind)} was not sent: ${why[reason ?? ''] ?? 'we could not get the file. Please send it again.'}`;
}
