/** Emails written by staff in Admin, Mail (migration 541). The database keeps the caps; this sends what it hands out. Logs hold no address and no words. */
import { renderStaffMail } from '../_shared/auth-email/mail.ts';
import { ResendEmailProvider, resendLastEvent } from '../_shared/auth-email/providers/resend.ts';
import { sendEmail } from '../_shared/auth-email/send.ts';
import { resolveNotificationSender } from '../_shared/auth-email/senders.ts';
import { unsubscribeFor } from '../_shared/notification-prefs.ts';

type JobClient = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<{ data: unknown; error: unknown }> };
type Row = { id: string; user_id: string; email: string; first_name: string; code: string; subject: string; body: string; category: 'account' | 'offer'; address: string; fields?: Record<string, string> };

function isRow(value: unknown): value is Row {
  const r = value as Partial<Row> | null;
  return typeof r?.id === 'string' && typeof r.user_id === 'string' && typeof r.email === 'string' && typeof r.subject === 'string' && typeof r.body === 'string' && (r.category === 'account' || r.category === 'offer');
}
/** The provider is busy or the line dropped: try again. Anything else will not get better by itself. */
const again = (code: string): boolean => /_http_(429|5\d\d)$|_timeout$|_network_error$/.test(code);
const pause = (ms: number) => new Promise((resolve) => setTimeout(resolve, ms));

export async function drainStaffMail(client: JobClient, siteUrl: string): Promise<{ sent: number; failed: number; retry: number; checked: number }> {
  const counts = { sent: 0, failed: 0, retry: 0, checked: 0 };
  const key = Deno.env.get('RESEND_API_KEY') ?? '';
  const sender = resolveNotificationSender(Deno.env);
  if (!key || !sender) return counts;
  const claimed = await client.rpc('mail_claim', { p_limit: 12 });
  if (claimed.error || !Array.isArray(claimed.data)) throw new Error('claim_failed');
  const files = `${(Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '')}/storage/v1/object/public/content-media/`;
  const provider = new ResendEmailProvider(key, sender.from);

  for (const row of claimed.data.filter(isRow)) {
    let result: 'sent' | 'failed' | 'retry' = 'failed';
    let reason = '';
    let providerId: string | null = null;
    try {
      const unsub = row.category === 'offer' ? await unsubscribeFor({ allowed: true, group: 'offers', locked: false }, { userId: row.user_id, mode: 'buyer', siteUrl }, Deno.env) : null;
      if (unsub === 'not_configured') throw new Error('unsubscribe_not_set_up');
      const mail = renderStaffMail({ subject: row.subject, body: row.body, category: row.category, fields: { first_name: row.first_name, user_id: row.code, platform_name: 'AskAlert', ...(row.fields ?? {}) }, address: row.address }, {
        logoUrl: Deno.env.get('EMAIL_LOGO_URL') ?? 'https://www.askalert.com/brand/askalert-logo-email.png', siteUrl, supportEmail: sender.supportEmail, imageUrl: (path) => `${files}${path}`, unsubscribeUrl: unsub?.pageUrl,
      });
      const done = await sendEmail(provider, { to: row.email, subject: mail.subject, html: mail.html, text: mail.text, idempotencyKey: `staff_mail:${row.id}`, from: sender.from, replyTo: sender.replyTo, ...(unsub ? { headers: unsub.headers } : {}) });
      if (done.ok) { result = 'sent'; providerId = done.providerId ?? null; }
      else { reason = done.errorCode ?? 'failed'; result = again(reason) ? 'retry' : 'failed'; }
    } catch (error) {
      reason = error instanceof Error && /^[a-z_]{3,40}$/.test(error.message) ? error.message : 'render_failed';
    }
    await client.rpc('mail_finish', { p_id: row.id, p_result: result, p_reason: reason, p_provider_id: providerId });
    counts[result] += 1;
    // Well under the provider's limit of requests a second.
    await pause(550);
  }

  // One look, ten minutes or more after sending, at what became of an email. A key that may only send gets 401: then the list says "Sent" and no more.
  const due = await client.rpc('mail_to_check', { p_limit: 5 });
  for (const item of Array.isArray(due.data) ? (due.data as { id: string; provider_id: string }[]) : []) {
    const event = await resendLastEvent(key, item.provider_id);
    if (event === null) break;
    await client.rpc('mail_checked', { p_id: item.id, p_event: event });
    counts.checked += 1;
    await pause(550);
  }
  return counts;
}
