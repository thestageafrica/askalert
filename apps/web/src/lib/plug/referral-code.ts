/**
 * Referral codes on this side of the server. A code is only ever in the input it was typed in and in one request body. What stays is a ticket,
 * a random ID that works once and for a day.
 */
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { deviceId } from '../auth/account-security';
import { authClient } from '../auth/supabase-auth';

export type SignUpSide = 'buyer' | 'vendor';
const replySchema = z.object({ ok: z.boolean(), code: z.string().optional(), ticket: z.string().uuid().optional(), on: z.boolean().optional(), bonus_minor: z.number().int().optional() });
/** `error` is what the Turnstile helper reads to know whether to ask for a new check. */
type Reply = z.infer<typeof replySchema> & { error: string | null };

export const CODE_LENGTH = 8;
export const CODE_APPLIED = 'Code applied.';
export const CODE_INVALID = "That code isn't valid. You can still sign up.";
export const INVITE_APPLIED = 'Invite applied';

/** What was typed or pasted, as a code: capitals, no spaces or dashes. A pasted invite link gives its last part. */
export function cleanCode(text: string): string {
  const last = /\/p\/([^/?#\s]+)/i.exec(text)?.[1] ?? text;
  return last.toUpperCase().replace(/[^A-Z0-9]/g, '').slice(0, CODE_LENGTH);
}
export const groupCode = (code: string): string => (code.length > 4 ? `${code.slice(0, 4)} ${code.slice(4)}` : code);
export const signUpSide = (next: string): SignUpSide => (next.startsWith('/vendor/') ? 'vendor' : 'buyer');

const client = () => authClient() as unknown as SupabaseClient | null;
async function call(action: string, fields: Record<string, string> = {}): Promise<Reply> {
  const { data, error } = (await client()?.functions.invoke('plug-code', { body: { action, device: deviceId(), ...fields } })) ?? { data: null, error: true };
  const parsed = replySchema.safeParse(data);
  if (error || !parsed.success) return { ok: false, code: 'failed', error: 'failed' };
  return { ...parsed.data, error: parsed.data.ok ? null : (parsed.data.code ?? 'failed') };
}

/** Whether the field shows, and what the new person gets. Off when the server cannot say. */
export async function loadOffer(): Promise<{ on: boolean; bonusMinor: number }> {
  const reply = await call('offer').catch(() => null);
  return { on: reply?.on === true, bonusMinor: reply?.bonus_minor ?? 0 };
}
export const checkCode = (code: string, captchaToken: string | undefined, mode: SignUpSide): Promise<Reply> =>
  call('check', { code: cleanCode(code), captcha_token: captchaToken ?? '', mode });
export const enterLateCode = (code: string, captchaToken: string | undefined): Promise<Reply> =>
  call('late', { code: cleanCode(code), captcha_token: captchaToken ?? '' });

export function lateMessage(code: string | undefined): string {
  if (code === 'not_usable') return "This code can't be used for your account.";
  if (code === 'too_late') return 'The time to enter a code has passed.';
  return codeMessage(code).replace(' You can still sign up.', '');
}
export function codeMessage(code: string | undefined): string {
  if (code === 'rate_limited') return 'Too many tries. Wait an hour, or go on without a code.';
  if (code === 'captcha') return 'We could not check that you are a person. Try again.';
  if (code === 'failed') return 'We could not check the code. You can still sign up.';
  return CODE_INVALID;
}

/** This browser opened an invite link. The cookie itself cannot be read here. */
export async function hasInvite(): Promise<boolean> {
  try {
    const res = await fetch('/p/state', { cache: 'no-store' });
    return res.ok && ((await res.json()) as { invited?: unknown }).invited === true;
  } catch {
    return false;
  }
}
export async function inviteTicket(mode: SignUpSide): Promise<string | null> {
  try {
    const res = await fetch('/p/ticket', { method: 'POST', headers: { 'content-type': 'application/json' }, body: JSON.stringify({ mode }) });
    return z.object({ ticket: z.string().uuid() }).parse(await res.json()).ticket;
  } catch {
    return null;
  }
}

/** A Google sign-up leaves the site and comes back, so its ticket waits in this tab. */
const TICKET_KEY = 'askalert.plug.ticket';
export function keepTicket(ticket: string | null): void {
  try {
    if (ticket) window.sessionStorage.setItem(TICKET_KEY, ticket);
    else window.sessionStorage.removeItem(TICKET_KEY);
  } catch {
    // Private mode without storage: the code can still be entered under Account.
  }
}
/** Never throws and never keeps anyone waiting long: signing in matters more. */
export async function claimKeptTicket(): Promise<void> {
  try {
    const ticket = window.sessionStorage.getItem(TICKET_KEY);
    if (!ticket) return;
    keepTicket(null);
    const claim = client()?.rpc('my_plug_claim', { p_ticket: ticket });
    await Promise.race([claim, new Promise((resolve) => window.setTimeout(resolve, 3000))]);
  } catch {
    // The sign-in goes on without it.
  }
}

const entrySchema = z.object({ open: z.boolean(), applied: z.boolean(), until: z.string().nullish(), bonus_minor: z.number().int().optional() });
export type LateEntry = z.infer<typeof entrySchema>;
export async function loadLateEntry(): Promise<LateEntry | null> {
  const { data } = (await client()?.rpc('my_plug_entry')) ?? { data: null };
  const parsed = entrySchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}
