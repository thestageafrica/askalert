/** What Meta has for each WhatsApp template, next to ours. The comparing is done by the server (admin_live_templates). */
import { z } from 'zod';
import { adminRpc } from './admin-rpc';
import { adminBrowserClient } from './supabase-browser';

const template = z.object({
  live_status: z.string().nullable(),
  live_category: z.string().nullable(),
  live_body: z.string().nullable(),
  /** Null until the first Sync now. */
  live_buttons: z.array(z.object({ type: z.string(), text: z.string(), url: z.string().optional() })).nullable(),
  variable_style: z.string().nullable(),
  our_body: z.string(),
  do_not_use: z.string().nullable(),
  category_differs: z.boolean(),
  differs: z.array(z.string()),
});
export const liveTemplatesSchema = z.object({
  synced_at: z.string().nullable(),
  templates: z.record(template),
  unknown: z.array(z.object({ name: z.string(), language: z.string(), category: z.string().nullable(), status: z.string(), body: z.string().nullable(), synced_at: z.string().nullable().optional() })),
});
export type LiveTemplates = z.infer<typeof liveTemplatesSchema>;
export type LiveTemplateRow = z.infer<typeof template>;

export async function loadLiveTemplates(): Promise<LiveTemplates | null> {
  const sb = adminBrowserClient();
  if (!sb) return null;
  const parsed = liveTemplatesSchema.safeParse((await adminRpc(sb, 'admin_live_templates')).data);
  return parsed.success ? parsed.data : null;
}

/** What staff read first about one template. */
export function liveFlags(row: LiveTemplateRow): string[] {
  if (!row.live_status) return ['Not live in Meta'];
  return [
    ...(row.category_differs ? [`Category is ${(row.live_category ?? 'not known').toLowerCase()} in Meta. Sending is stopped`] : []),
    ...(row.differs.length > 0 ? [`Differs from our text: ${row.differs.join(', ')}`] : []),
  ];
}
