/** Announcements in the app: asked for once, kept for the visit, and never shown while someone pays, chats or fills in a request. */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';

const card = z.object({ id: z.string(), title: z.string(), body: z.string(), image: z.string().nullable(), alt: z.string(), button: z.string(), url: z.string().nullable(), offer: z.boolean() });
const answer = z.object({ banner: card.nullable(), popup: card.nullable() });
export type AnnouncementCard = z.infer<typeof card>;
export type Announcements = z.infer<typeof answer>;
const NONE: Announcements = { banner: null, popup: null };
const FRESH_MS = 30 * 60 * 1000;
const KEY = 'askalert.announcements';
const POPUP_KEY = 'askalert.announcements.popup';

/** Paying, chatting, writing a request or settling an account: nothing may get in the way. */
export const mayInterrupt = (path: string): boolean => !['/checkout', '/app/payment', '/app/book', '/app/chat', '/vendor/chat', '/app/ask', '/app/new', '/app/request/', '/app/disputes', '/vendor/disputes', '/vendor/onboarding', '/app/become-a-vendor', '/app/account', '/vendor/account', '/app/credits', '/app/plan', '/vendor/credits', '/vendor/plan', '/vendor/quotes', '/auth', '/leaving'].some((start) => path.startsWith(start));

const remote = () => authClient() as unknown as SupabaseClient | null;

export async function loadAnnouncements(mode: 'buyer' | 'vendor'): Promise<Announcements> {
  const key = `${KEY}.${mode}`;
  try {
    const kept = JSON.parse(window.sessionStorage.getItem(key) ?? 'null') as { at?: number; data?: unknown } | null;
    const known = answer.safeParse(kept?.data);
    if (kept?.at && Date.now() - kept.at < FRESH_MS && known.success) return known.data;
  } catch {
    // Storage can be off. Ask again.
  }
  const reply = await remote()?.rpc('my_announcements', { p_mode: mode }).then((r) => r, () => null);
  const parsed = answer.safeParse(reply?.data);
  if (!parsed.success) return NONE;
  keep(mode, parsed.data);
  return parsed.data;
}

export function keep(mode: 'buyer' | 'vendor', data: Announcements): void {
  try {
    window.sessionStorage.setItem(`${KEY}.${mode}`, JSON.stringify({ at: Date.now(), data }));
  } catch {
    // Only a convenience.
  }
}

/** One popup at most for each visit, whatever the server says. */
export function takePopupTurn(): boolean {
  try {
    if (window.sessionStorage.getItem(POPUP_KEY)) return false;
    window.sessionStorage.setItem(POPUP_KEY, '1');
    return true;
  } catch {
    return false;
  }
}

export async function tapAnnouncement(id: string, what: 'popup' | 'seen' | 'clicked' | 'closed'): Promise<void> {
  await remote()?.rpc('announcement_tap', { p_id: id, p_what: what }).then(() => undefined, () => undefined);
}

const leavingSchema = z.discriminatedUnion('found', [z.object({ found: z.literal(false) }), z.object({ found: z.literal(true), url: z.string().regex(/^https:\/\//), site: z.string(), known: z.boolean() })]);
export type Leaving = z.infer<typeof leavingSchema>;
export async function loadLeaving(id: string): Promise<Leaving> {
  const reply = await remote()?.rpc('announcement_leaving', { p_id: id }).then((r) => r, () => null);
  const parsed = leavingSchema.safeParse(reply?.data);
  return parsed.success ? parsed.data : { found: false };
}

const offersSchema = z.object({ email: z.boolean(), whatsapp: z.boolean() });
export type Offers = z.infer<typeof offersSchema>;
/** How often we may write, from the setting the sender obeys. Empty until it is read, so no wrong number is shown. */
export const offersCap = (days: number | null): string => (days === null ? '' : days === 1 ? 'At most one a day.' : `At most one every ${days} days.`);
export async function loadOffers(): Promise<Offers | null> {
  const reply = await remote()?.rpc('my_offers').then((r) => r, () => null);
  const parsed = offersSchema.safeParse(reply?.data);
  return parsed.success ? parsed.data : null;
}
export async function saveOffers(channel: keyof Offers, on: boolean): Promise<Offers | null> {
  const reply = await remote()?.rpc('set_my_offers', { p_channel: channel, p_on: on }).then((r) => r, () => null);
  const parsed = offersSchema.safeParse(reply?.data);
  return parsed.success ? parsed.data : null;
}

export const contentImage = (path: string): string => `${process.env.NEXT_PUBLIC_SUPABASE_URL ?? ''}/storage/v1/object/public/content-media/${path}`;
