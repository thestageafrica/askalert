'use client';

/**
 * Prices and limits a super admin sets in Admin → Usage costs and limits, so the app shows the number the server checks.
 * Until they are read (or when they cannot be) a limit is null: the app leaves the number out and the server decides.
 */
import { useSyncExternalStore } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { authClient } from '../auth/supabase-auth';

const limitsSchema = z.record(z.number().int());
type LimitKey =
  | 'announcement_whatsapp_days' | 'quiet_start_hour' | 'quiet_end_hour' | 'quiet_hours_on'
  | 'case_photo_mb' | 'club_claim_images' | 'club_image_mb' | 'club_request_images' | 'club_review_images' | 'chat_photo_mb' | 'chat_photos_per_chat' | 'credit_pack_preferred' | 'extra_chat_message' | 'home_vendors_max'
  | 'min_vendor_price' | 'portfolio_image_mb' | 'profile_photo_kb' | 'vendor_document_mb' | 'vendor_max_service_areas' | 'vendor_older_days';

const FRESH_MS = 60_000;
let limits: Record<string, number> = {};
let readAt = 0;
const listeners = new Set<() => void>();

export function setAppLimits(value: unknown): void {
  const parsed = limitsSchema.safeParse(value);
  if (!parsed.success) return;
  limits = parsed.data;
  readAt = Date.now();
  listeners.forEach((tell) => tell());
}

/** Reads the limits again when the last reading is over a minute old. Never throws. */
export async function loadAppLimits(): Promise<void> {
  if (Date.now() - readAt < FRESH_MS) return;
  const client = authClient() as unknown as SupabaseClient | null;
  if (!client) return;
  const { data, error } = await client.rpc('app_limits');
  if (!error) setAppLimits(data);
}

export const appLimit = (key: LimitKey): number | null => limits[key] ?? null;

/** Is this file over a megabyte limit? False while the limit is not known. */
export function overMb(bytes: number, key: LimitKey): boolean {
  const mb = appLimit(key);
  return mb !== null && bytes > mb * 1024 * 1024;
}

const subscribe = (tell: () => void) => {
  listeners.add(tell);
  return () => void listeners.delete(tell);
};
export const useAppLimit = (key: LimitKey): number | null => useSyncExternalStore(subscribe, () => appLimit(key), () => null);
