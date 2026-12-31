/**
 * The server refuses what staff have paused, wherever it is asked. One place hears every refusal, so each screen does
 * not need to know about it.
 */
import { pausedNotice } from './account-state';

export const PAUSED = 'askalert:paused';
export const STOPPED = 'askalert:stopped';

/** The words for a refused reply, 'stopped' when the whole account is, or null when it is about something else. */
export function readRefusal(text: string): { stopped: true } | { stopped: false; notice: string } | null {
  if (text.includes('account_paused')) return { stopped: true };
  if (!text.includes('feature_paused')) return null;
  let body: { message?: string; details?: string | null } = { message: 'feature_paused' };
  try {
    body = { ...(JSON.parse(text) as typeof body), message: 'feature_paused' };
  } catch {
    // Not JSON: the reason alone is enough.
  }
  return { stopped: false, notice: pausedNotice(body)! };
}

/** The browser's own fetch, which also tells the app about a refusal. The reply itself is passed on untouched. */
export const listeningFetch: typeof fetch = async (input, init) => {
  const reply = await fetch(input, init);
  if (reply.status >= 400 && reply.status < 500) {
    void reply.clone().text().then((text) => {
      const refusal = readRefusal(text);
      if (refusal) window.dispatchEvent(new CustomEvent(refusal.stopped ? STOPPED : PAUSED, { detail: refusal.stopped ? null : refusal.notice }));
    }).catch(() => undefined);
  }
  return reply;
};
