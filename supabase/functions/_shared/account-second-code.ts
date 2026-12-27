/**
 * The second step for an account with no authenticator: six digits by email (WhatsApp is the LOGIN flow). And what
 * happens to a device when a second step succeeds. No platform imports.
 */
import type { AccountUser, Reply } from './account-security.ts';

export type CodeDeps = {
  issue: (userId: string, code: string) => Promise<boolean>;
  consume: (userId: string, code: string) => Promise<boolean>;
  throttleBegin: (key: string) => Promise<boolean>;
  throttleSuccess: (key: string) => Promise<void>;
  mail: (to: string, kind: 'login_code' | 'new_device', data: { code?: string; device?: string }) => Promise<boolean>;
  newCode: () => string;
};

export async function sendLoginCode(deps: CodeDeps, user: AccountUser): Promise<Reply> {
  const code = deps.newCode();
  if (!(await deps.issue(user.id, code))) return { ok: false, code: 'too_many_sends' };
  return (await deps.mail(user.email, 'login_code', { code })) ? { ok: true } : { ok: false, code: 'email_failed' };
}

export async function checkLoginCode(deps: CodeDeps, user: AccountUser, code: string): Promise<Reply> {
  const key = `code:${user.id}`;
  if (!(await deps.throttleBegin(key))) return { ok: false, code: 'locked' };
  if (!/^\d{6}$/.test(code) || !(await deps.consume(user.id, code))) return { ok: false, code: 'wrong_code' };
  await deps.throttleSuccess(key);
  return { ok: true };
}

export type Visit = { is_new: boolean; had_others: boolean; trusted: boolean };

/** A sign-in from a device not seen before is emailed: always after a second step, else once others are known. */
export async function tellOfNewDevice(deps: CodeDeps, user: AccountUser, visit: Visit | null, device: string, secondStep: boolean): Promise<void> {
  if (visit?.is_new && (secondStep || visit.had_others)) await deps.mail(user.email, 'new_device', { device });
}

/** "Chrome" and "Windows" from the user agent: enough to recognise, nothing that identifies. */
export function deviceLabels(agent: string): { browser: string; os: string } {
  const browser = /Edg\//.test(agent) ? 'Edge' : /OPR\/|Opera/.test(agent) ? 'Opera' : /SamsungBrowser/.test(agent) ? 'Samsung Internet' : /Firefox|FxiOS/.test(agent) ? 'Firefox' : /Chrome|CriOS/.test(agent) ? 'Chrome' : /Safari/.test(agent) ? 'Safari' : 'Browser';
  const os = /Android/.test(agent) ? 'Android' : /iPhone|iPad|iPod/.test(agent) ? 'iOS' : /Windows/.test(agent) ? 'Windows' : /Mac OS X/.test(agent) ? 'macOS' : /Linux/.test(agent) ? 'Linux' : 'Unknown system';
  return { browser, os };
}
