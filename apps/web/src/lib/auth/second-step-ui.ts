/** What the second-step and Security screens decide, apart from how they look. */

export { CODE_LENGTH, eraseDigit, typeDigits, type Boxes } from '@askalert/ui';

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
