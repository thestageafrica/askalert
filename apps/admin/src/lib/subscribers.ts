/** Admin, Subscribers: the newsletter list from admin_newsletter_subscribers (migration 555). Opening and downloading it are both recorded. */
import { z } from 'zod';
import { csvCell } from './payout-handling';

export const subscriberListSchema = z.object({
  counts: z.object({ confirmed: z.number().int(), pending: z.number().int(), unsubscribed: z.number().int(), app_launch: z.number().int() }),
  total: z.number().int(),
  rows: z.array(z.object({
    id: z.string(),
    email: z.string(),
    source: z.string(),
    status: z.enum(['pending', 'confirmed', 'unsubscribed']),
    consented_at: z.string().nullable(),
    confirmed_at: z.string().nullable(),
    unsubscribed_at: z.string().nullable(),
  })),
});
export type SubscriberList = z.infer<typeof subscriberListSchema>;

export const SOURCE_NAMES: Record<string, string> = { footer: 'Footer box', app_launch: 'App launch news', blog: 'Blog', other: 'Other' };
export const STATUS_NAMES: Record<string, string> = { pending: 'Waiting for the link', confirmed: 'Confirmed', unsubscribed: 'Unsubscribed' };

/** Email, where it came from, status and dates. A cell that starts with = + - or @ is made plain text by csvCell. */
export function subscribersCsv(rows: SubscriberList['rows']): string {
  const head = ['Email', 'Source', 'Status', 'Agreed', 'Confirmed', 'Unsubscribed'];
  const body = rows.map((r) => [r.email, SOURCE_NAMES[r.source] ?? r.source, STATUS_NAMES[r.status] ?? r.status, r.consented_at ?? '', r.confirmed_at ?? '', r.unsubscribed_at ?? ''].map(csvCell).join(','));
  return [head.map(csvCell).join(','), ...body].join('\r\n');
}
