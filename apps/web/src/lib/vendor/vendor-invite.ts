/** Invite links for vendors: the first link a browser opens is kept until an account is set up with it. The code says nothing about anyone. */
import { z } from 'zod';
import { getSiteUrl } from '../site';

export const INVITE_KEY = 'askalert.vendor_invite';
const DAY = 86_400_000;
const KEEP_DAYS = 60;
const CODE = /^[A-HJ-NP-Z2-9]{10}$/;
const kept = z.object({ code: z.string().regex(CODE), at: z.string().datetime() });
type Store = Pick<Storage, 'getItem' | 'setItem' | 'removeItem'>;
type Rpc = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };

const browserStore = (): Store | null => {
  try {
    return typeof window === 'undefined' ? null : window.localStorage;
  } catch {
    return null;
  }
};

export function keptInvite(now = Date.now(), store = browserStore()): z.infer<typeof kept> | null {
  try {
    const found = kept.safeParse(JSON.parse(store?.getItem(INVITE_KEY) ?? 'null'));
    return found.success && now - Date.parse(found.data.at) < KEEP_DAYS * DAY ? found.data : null;
  } catch {
    return null;
  }
}

/** Keeps the first link. A later one does not replace it. */
export function rememberInvite(raw: string | null, now = Date.now(), store = browserStore()): boolean {
  const code = (raw ?? '').trim().toUpperCase();
  if (!CODE.test(code)) return false;
  try {
    if (!keptInvite(now, store)) store?.setItem(INVITE_KEY, JSON.stringify({ code, at: new Date(now).toISOString() }));
  } catch {
    // A browser that keeps nothing still opens the page.
  }
  return true;
}

/** Tells the server which link brought this vendor, once there is a profile. Forgets the link when the server has decided. */
export async function claimInvite(client: Rpc, store = browserStore()): Promise<void> {
  const invite = keptInvite(Date.now(), store);
  if (!invite) return;
  const { data, error } = await client.rpc('vendor_invite_claim', { p_code: invite.code, p_touched_at: invite.at });
  const answer = z.object({ ok: z.boolean(), reason: z.string().optional() }).safeParse(data);
  if (error || !answer.success || answer.data.reason === 'no_profile') return;
  store?.removeItem(INVITE_KEY);
}

export const joinLink = (code: string): string => `${getSiteUrl()}/join/?i=${code}`;
export const inviteWords = (code: string): string => `I get jobs from AskAlert in Lagos. Set up as a vendor here: ${joinLink(code)}`;

export const myInvitesSchema = z.object({
  open: z.boolean(), max: z.number().int(), categories: z.array(z.string()).default([]),
  invites: z.array(z.object({ code: z.string(), category: z.string().nullable(), joined: z.boolean(), approved: z.boolean() })),
});
export type MyInvites = z.infer<typeof myInvitesSchema>;
