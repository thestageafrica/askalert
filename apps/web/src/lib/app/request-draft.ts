/**
 * An unfinished request. It holds a budget and maybe an address, so it is never put in browser storage: it stays in memory while the
 * app is open, and on the server (only its owner can read it) for the next visit.
 */
import type { SupabaseClient } from '@supabase/supabase-js';
import { z } from 'zod';
import { authClient } from '../auth/supabase-auth';
import { BUYER_REQUEST_STEPS, buyerRequestItemSchema, emptyBuyerRequestDraft, type BuyerRequestDraft } from './buyer-request';

const values = z.record(z.union([z.string(), z.number(), z.boolean()]));
/** Looser than the check before sending: a draft may have gaps. */
const draftSchema = z.object({
  catalogVersion: z.number().int().nonnegative(),
  categorySlug: z.string().min(1).max(80),
  typeSlug: z.string().max(80),
  items: z.array(buyerRequestItemSchema.extend({ quantity: z.number().nonnegative() })).max(30),
  attributes: values,
  startDate: z.string().max(10),
  endDate: z.string().max(10),
  startTime: z.string().max(8),
  stateSlug: z.string().max(80),
  locationSlug: z.string().max(120),
  venueText: z.string().max(240),
  budgetMinMinor: z.number().int().nonnegative().nullable(),
  budgetMaxMinor: z.number().int().nonnegative().nullable(),
  involvement: z.enum(['match', 'relay', 'assist', 'autopilot']),
  currentStep: z.enum(BUYER_REQUEST_STEPS),
  updatedAt: z.string(),
  startedAt: z.string().optional(),
  askVendor: z.string().uuid().optional(),
});

let kept: { userId: string; draft: BuyerRequestDraft } | null = null;

export function readDraft(value: unknown): BuyerRequestDraft | null {
  const parsed = draftSchema.safeParse(value);
  return parsed.success ? emptyBuyerRequestDraft(parsed.data) : null;
}

/** Something was answered, so there is something to come back to. */
export const worthKeeping = (draft: BuyerRequestDraft): boolean => Boolean(draft.typeSlug || draft.items.length > 0);

const table = () => (authClient() as unknown as SupabaseClient | null)?.from('request_drafts') ?? null;

export async function loadDraft(userId: string): Promise<BuyerRequestDraft | null> {
  if (kept?.userId === userId) return kept.draft;
  const res = await table()?.select('body').eq('user_id', userId).maybeSingle();
  return res && !res.error ? readDraft((res.data as { body?: unknown } | null)?.body) : null;
}

export function keepDraft(userId: string, draft: BuyerRequestDraft): void {
  kept = { userId, draft };
}

/** False when the server did not take it; it is still in memory. */
export async function saveDraft(userId: string, draft: BuyerRequestDraft): Promise<boolean> {
  keepDraft(userId, draft);
  if (!worthKeeping(draft)) return true;
  const res = await table()?.upsert({ user_id: userId, body: draft }, { onConflict: 'user_id' });
  return Boolean(res && !res.error);
}

export async function dropDraft(userId: string): Promise<void> {
  kept = null;
  await table()?.delete().eq('user_id', userId);
}

/** On sign-out: the next person at this device must not see it. */
export function forgetDraft(): void {
  kept = null;
}
