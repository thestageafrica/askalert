/** Google Places for staff. Every request goes through the `places` server function; nothing it answers is kept in this browser. */
import { z } from 'zod';
import { adminBrowserClient } from './supabase-browser';

const PROBLEMS: Record<string, string> = {
  off: 'This is switched off. A super admin turns it on in Settings, Features.',
  cap: 'This month’s requests are used up, so it has stopped. A super admin can raise the cap in Usage costs and limits, Google Places.',
  person_cap: 'You have used today’s requests. Try again tomorrow.',
  no_key: 'Google is not connected yet. See docs/PLACES_SETUP.md.',
  no_listing: 'This vendor did not pick a Google listing, so there is nothing to check.',
  not_allowed: 'Your role cannot do this.',
  not_found: 'Google no longer has this place.',
  bad_input: 'Type at least 3 letters.',
};
export const placesProblem = (code: string): string => PROBLEMS[code] ?? 'Google did not answer. Try again.';

export async function askPlaces<T>(schema: z.ZodType<T, z.ZodTypeDef, unknown>, body: Record<string, unknown>): Promise<{ data: T | null; error: string | null }> {
  const client = adminBrowserClient();
  if (!client) return { data: null, error: 'Sign in required.' };
  const { data, error } = await client.functions.invoke('places', { body }).catch(() => ({ data: null, error: true }));
  const failed = z.object({ ok: z.literal(false), code: z.string() }).safeParse(data);
  if (failed.success) return { data: null, error: placesProblem(failed.data.code) };
  const good = schema.safeParse(data);
  return error || !good.success ? { data: null, error: placesProblem('') } : { data: good.data, error: null };
}

const place = z.object({ id: z.string(), name: z.string(), where: z.string(), providers: z.array(z.string()) });
export type FoundPlace = z.infer<typeof place>;
export const searchSchema = z.object({ places: z.array(place) });
export const contactSchema = z.object({ phone: z.string().nullable() });
export const checkSchema = z.object({ result: z.enum(['matches', 'does_not_match', 'not_found']), place: z.string().optional(), providers: z.array(z.string()) });

export const OUTCOMES = [
  { value: 'not_called', label: 'Not called yet' }, { value: 'no_answer', label: 'No answer' }, { value: 'interested', label: 'Interested' },
  { value: 'not_interested', label: 'Not interested' }, { value: 'wrong_number', label: 'Wrong number' }, { value: 'closed', label: 'Business has closed' },
];

/** Opens the place itself. Google needs some search words as well; it only uses them when it cannot find the id. */
export const mapsLink = (id: string): string => `https://www.google.com/maps/search/?api=1&query=Lagos&query_place_id=${encodeURIComponent(id)}`;

export const SKU_NAMES: Record<string, string> = { autocomplete: 'Find my business (vendors)', id_only: 'End of a vendor’s search', check: 'Listing check', search: 'Staff search', contact: 'Show contact' };
export const placesUsageSchema = z.object({
  switches: z.record(z.boolean()),
  skus: z.array(z.object({ sku: z.string(), cap: z.number().nullable(), priced: z.boolean(), used: z.number(), est_cost_minor: z.number() })),
  days: z.array(z.object({ day: z.string(), sku: z.string(), requests: z.number() })),
});
export type PlacesUsage = z.infer<typeof placesUsageSchema>;
