/** Emails for plan notices (migration 374): reminders before a plan ends, and a receipt after each plan or credit purchase. */
import { renderEmail } from '../_shared/auth-email/email.ts';
import { ResendEmailProvider } from '../_shared/auth-email/providers/resend.ts';
import { sendEmail } from '../_shared/auth-email/send.ts';
import { resolveNotificationSender } from '../_shared/auth-email/senders.ts';
import { checkNotificationPref, unsubscribeFor } from '../_shared/notification-prefs.ts';

type RpcResult = { data: unknown; error: unknown };
type JobClient = { rpc: (fn: string, args?: Record<string, unknown>) => PromiseLike<RpcResult> };

type PlanEmail = { id: string; user_id: string; mode: 'buyer' | 'vendor'; kind: 'reminder' | 'nudge' | 'receipt' | 'recruiter' | 'account'; title: string; body: string; path: string; email: string | null };

function isPlanEmail(row: unknown): row is PlanEmail {
  const r = row as Partial<PlanEmail> | null;
  return typeof r?.id === 'string' && typeof r.user_id === 'string' && (r.mode === 'buyer' || r.mode === 'vendor')
    && typeof r.title === 'string' && typeof r.body === 'string' && typeof r.path === 'string';
}

/** Mails that cannot be switched off: a receipt, news about a person's own reward, and a decision about their account. */
const always = (row: PlanEmail) => row.kind === 'receipt' || row.kind === 'recruiter' || row.kind === 'account';
const RECRUITER = { label: 'Recruiter reward', button: 'Open your rewards', footnote: 'You get this because you are an AskAlert recruiter.' };
const ACCOUNT = { label: 'Your account', button: 'Open your account', footnote: 'This email is about your AskAlert account, so it cannot be turned off.' };

/** The mail for one notice. A receipt cannot be switched off, so it has no unsubscribe link. */
export function renderPlanEmail(row: PlanEmail, options: { logoUrl: string; siteUrl: string; supportEmail?: string; unsubscribeUrl?: string }) {
  const receipt = row.kind === 'receipt';
  const own = row.kind === 'recruiter' ? RECRUITER : row.kind === 'account' ? ACCOUNT : null;
  return renderEmail({
    subject: row.title,
    label: own?.label ?? (receipt ? 'Receipt' : 'Your plan'),
    heading: row.title,
    intro: row.body,
    button: { label: own?.button ?? (receipt ? 'Open your receipt' : 'Open your plan'), path: row.path },
    footnote: own?.footnote ?? (receipt ? 'Keep this email for your records.' : 'Your plan does not renew automatically.'),
    manage: row.mode,
    ...options,
  });
}

export async function drainPlanEmails(client: JobClient, siteUrl: string): Promise<{ sent: number; skipped: number; retry: number }> {
  const counts = { sent: 0, skipped: 0, retry: 0 };
  const key = Deno.env.get('RESEND_API_KEY') ?? '';
  const sender = resolveNotificationSender(Deno.env);
  // Nothing is claimed until email is set up, so nothing is lost.
  if (!key || !sender) return counts;
  const claimed = await client.rpc('plan_claim_emails', { p_limit: 20 });
  if (claimed.error || !Array.isArray(claimed.data)) throw new Error('claim_failed');

  for (const row of claimed.data.filter(isPlanEmail)) {
    let result: 'sent' | 'skipped' | 'retry' = 'skipped';
    try {
      const verdict = always(row)
        ? { allowed: true, group: 'locked', locked: true }
        : await checkNotificationPref(async (fn, args) => {
          const r = await client.rpc(fn, args);
          return r.error ? null : r.data;
        }, { userId: row.user_id, mode: row.mode, channel: 'email', kind: 'plan_notice' });
      const unsub = await unsubscribeFor(verdict, { userId: row.user_id, mode: row.mode, siteUrl }, Deno.env);
      if (row.email && verdict.allowed && unsub !== 'not_configured') {
        const mail = renderPlanEmail(row, {
          logoUrl: Deno.env.get('EMAIL_LOGO_URL') ?? 'https://www.askalert.com/brand/askalert-logo-email.png',
          siteUrl,
          supportEmail: sender.supportEmail,
          unsubscribeUrl: unsub?.pageUrl,
        });
        const sent = await sendEmail(new ResendEmailProvider(key, sender.from), {
          to: row.email, subject: mail.subject, html: mail.html, text: mail.text,
          idempotencyKey: `plan_notice:${row.id}`, from: sender.from, replyTo: sender.replyTo,
          ...(unsub ? { headers: unsub.headers } : {}),
        });
        result = sent.ok ? 'sent' : 'retry';
      }
    } catch {
      result = 'retry';
    }
    await client.rpc('plan_finish_email', { p_id: row.id, p_result: result });
    counts[result] += 1;
  }
  return counts;
}
