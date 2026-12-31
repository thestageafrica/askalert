/** Who gets a message: the same choice for announcements and for mail. */
import { z } from 'zod';

export const WHO = { everyone: 'Everyone', buyers: 'Buyers', vendors: 'Vendors', club: 'Ivy Club members', people: 'Chosen people', staff: 'Staff only (a test)' } as const;
export type Who = keyof typeof WHO;
const days = z.coerce.number().optional();
export const audienceSchema = z.object({
  who: z.enum(['everyone', 'buyers', 'vendors', 'club', 'people', 'staff']), people: z.array(z.string()).optional(), area: z.string().optional(), category: z.string().optional(), plan: z.string().optional(),
  joined_days: days, inactive_days: days, active_days: days,
});
export type Audience = z.infer<typeof audienceSchema>;
const named = z.array(z.object({ slug: z.string(), name: z.string() }));
export const optionsSchema = z.object({ categories: named, areas: named, plans: named });
export type AudienceOptions = z.infer<typeof optionsSchema>;
export const NO_OPTIONS: AudienceOptions = { categories: [], areas: [], plans: [] };

export const personSchema = z.object({ id: z.string(), name: z.string(), code: z.string(), email: z.string() });
export type Person = z.infer<typeof personSchema>;
export const peopleSchema = z.object({ people: z.array(personSchema), missing: z.array(z.string()) });

export const TIMES = { '': 'Any time', joined_days: 'Joined in the last 7 days', active_days: 'Active in the last 30 days', inactive_days: 'Away for 30 days or more' } as const;
export type TimeRule = keyof typeof TIMES;
export const timeRule = (a: Audience): TimeRule => (a.joined_days ? 'joined_days' : a.active_days ? 'active_days' : a.inactive_days ? 'inactive_days' : '');

export function audienceLine(a: Audience, options: AudienceOptions = NO_OPTIONS): string {
  const name = (list: AudienceOptions['areas'], slug: string) => list.find((x) => x.slug === slug)?.name ?? slug;
  return [
    a.who === 'people' ? `${a.people?.length ?? 0} chosen` : WHO[a.who], a.area ? name(options.areas, a.area) : null, a.category ? name(options.categories, a.category) : null, a.plan ? name(options.plans, a.plan) : null,
    a.joined_days ? `joined in ${a.joined_days} days` : null, a.active_days ? `active ${a.active_days} days` : null, a.inactive_days ? `away ${a.inactive_days} days` : null,
  ].filter(Boolean).join(', ');
}

/** The boxes for a date and time are always Lagos time, whatever the computer is set to. */
export const fromLagos = (local: string): string => (local ? new Date(`${local}:00+01:00`).toISOString() : '');
export const toLagos = (iso: string | null | undefined): string => (iso ? new Date(new Date(iso).getTime() + 3600_000).toISOString().slice(0, 16) : '');
export const lagosTime = (iso: string): string => new Date(iso).toLocaleString('en-GB', { day: 'numeric', month: 'short', hour: 'numeric', minute: '2-digit', hour12: true, timeZone: 'Africa/Lagos' });
