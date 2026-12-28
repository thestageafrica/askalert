/** What the second-step and Security screens decide, apart from how they look. */

export const CODE_LENGTH = 6;

export type Boxes = { value: string; focus: number; complete: boolean };

const digitsOnly = (text: string): string => text.replace(/\D/g, '');

/** Typing, pasting or autofill in box `index`. A whole code fills all six wherever it lands. */
export function typeDigits(value: string, index: number, input: string): Boxes {
  const added = digitsOnly(input);
  if (!added) return { value, focus: index, complete: false };
  const at = added.length >= CODE_LENGTH ? 0 : Math.min(index, value.length);
  const next = (value.slice(0, at) + added + value.slice(at + added.length)).slice(0, CODE_LENGTH);
  return { value: next, focus: Math.min(at + added.length, CODE_LENGTH - 1), complete: next.length === CODE_LENGTH && next !== value };
}

/** Backspace empties this box, or, from an empty box, goes back and empties the one before. */
export function eraseDigit(value: string, index: number): Boxes {
  const at = index < value.length ? index : value.length - 1;
  if (at < 0) return { value, focus: 0, complete: false };
  const last = at === value.length - 1;
  return { value: value.slice(0, at) + value.slice(at + 1), focus: index < value.length && last ? at : Math.max(at - (index < value.length ? 1 : 0), 0), complete: false };
}

export function countdown(seconds: number): string {
  const left = Math.max(0, Math.ceil(seconds));
  return `${Math.floor(left / 60)}:${String(left % 60).padStart(2, '0')}`;
}

/** For screen readers: changes once a minute, not once a second. */
export function countdownAnnouncement(seconds: number): string {
  if (seconds <= 0) return 'The code has expired.';
  const minutes = Math.ceil(seconds / 60);
  return minutes <= 1 ? 'The code expires in less than a minute.' : `The code expires in about ${minutes} minutes.`;
}

export const secondsUntil = (deadline: number, now: number): number => Math.max(0, Math.ceil((deadline - now) / 1000));

/** The server gives a WhatsApp code five minutes. */
export const WHATSAPP_CODE_SECONDS = 300;

/** How long "Send a new code" waits: a minute after a send, ten after the limit of three is reached. */
export const resendWaitSeconds = (code: string | undefined): number => (code === 'too_many_sends' ? 600 : code === undefined || code === 'wait' ? 60 : 0);

export type Method = 'email' | 'whatsapp' | 'totp';

/** An account with an authenticator passes with it; any other by email, or WhatsApp if it has a verified number. */
export const methodsFor = (need: 'totp' | 'code', whatsapp: boolean): Method[] =>
  need === 'totp' ? ['totp'] : whatsapp ? ['email', 'whatsapp'] : ['email'];

export type ChallengeState = { method: Method; recovery: boolean; remember: boolean; code: string };
export type ChallengeAction =
  | { type: 'method'; method: Method }
  | { type: 'recovery'; on: boolean }
  | { type: 'remember'; on: boolean }
  | { type: 'code'; value: string };

export const startChallenge = (need: 'totp' | 'code'): ChallengeState => ({ method: need === 'totp' ? 'totp' : 'email', recovery: false, remember: false, code: '' });

/** Changing method or field clears what was typed, and never the choice to remember this device. */
export function challengeReducer(state: ChallengeState, action: ChallengeAction): ChallengeState {
  if (action.type === 'method') return { ...state, method: action.method, recovery: false, code: '' };
  if (action.type === 'recovery') return { ...state, recovery: action.on, code: '' };
  if (action.type === 'remember') return { ...state, remember: action.on };
  return { ...state, code: action.value };
}

export type Check = { key: 'password' | 'two-factor' | 'whatsapp' | 'recovery'; label: string; done: boolean | null };

/** The four rows of "Your account protection". null is still loading. */
export function protectionChecks(input: { password: boolean | null; twoFactor: boolean | null; whatsapp: boolean; unsavedCodes: boolean }): Check[] {
  return [
    { key: 'password', label: 'Password set', done: input.password },
    { key: 'two-factor', label: 'Two-factor on', done: input.twoFactor },
    { key: 'whatsapp', label: 'WhatsApp number verified', done: input.whatsapp },
    // Codes are made when two-factor is turned on. While they are on screen, unticked, they are not saved yet.
    { key: 'recovery', label: 'Recovery codes saved', done: input.twoFactor === null ? null : input.twoFactor && !input.unsavedCodes },
  ];
}

export async function copyText(text: string, clipboard: Pick<Clipboard, 'writeText'> | undefined = globalThis.navigator?.clipboard): Promise<boolean> {
  try {
    if (!clipboard) return false;
    await clipboard.writeText(text);
    return true;
  } catch {
    return false;
  }
}
