/**
 * newsletter: the public newsletter box on the website, with a double opt-in (H22, migration 555). Switch newsletter_enabled, off.
 *   POST {"action":"subscribe","email":"...","source":"footer"|"app_launch","captcha_token":"..."}  -> {"ok":true}
 *        Turnstile first. The answer is the same for a new address and a known one, so the box says nothing about who is on the list.
 *   POST {"action":"confirm","id":"<uuid>","token":"..."}   -> {"ok":true,"code":"confirmed"|"already"} or {"ok":false,"code":...}
 *        The link in the email opens /newsletter/ on the site, which posts this. A GET changes nothing, so a link scanner cannot confirm.
 *   POST {"action":"check"} with a super admin's session   -> {"ready":bool,"missing":[...]}
 *        Checks the unsubscribe secret and the mail sender and records the result: the switch cannot go on without a fresh "ready".
 * Only the secret's hash is stored. Logs hold codes only: never an address, a token or an id.
 */
import { jsonCors, preflight } from '../_shared/cors.ts';
import { clientIp, logOutcome, rpc, serviceClient, verifyTurnstile } from '../_shared/account-env.ts';
import { renderEmail } from '../_shared/auth-email/email.ts';
import { addressOf, resolveNotificationSender } from '../_shared/auth-email/senders.ts';
import { sendEmail } from '../_shared/auth-email/send.ts';
import type { EmailProvider } from '../_shared/auth-email/types.ts';
import { BrevoEmailProvider } from '../_shared/auth-email/providers/brevo.ts';
import { FallbackEmailProvider } from '../_shared/auth-email/providers/fallback.ts';
import { ResendEmailProvider } from '../_shared/auth-email/providers/resend.ts';
import { signUnsubscribeToken, unsubscribeHeaders, unsubscribeLinks } from '../_shared/auth-email/unsubscribe.ts';

const SITE = (Deno.env.get('PUBLIC_SITE_URL') ?? 'https://www.askalert.com').replace(/\/$/, '');
const EMAIL = /^[a-z0-9._%+-]+@[a-z0-9.-]+\.[a-z]{2,}$/;
const UUID = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
const text = (value: unknown, max: number) => (typeof value === 'string' ? value.slice(0, max) : '');

async function sha256(value: string): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value));
  return Array.from(new Uint8Array(digest), (b) => b.toString(16).padStart(2, '0')).join('');
}

function randomToken(): string {
  const bytes = crypto.getRandomValues(new Uint8Array(32));
  return btoa(String.fromCharCode(...bytes)).replace(/\+/g, '-').replace(/\//g, '_').replace(/=+$/, '');
}

/** What must be set before one email can go out. Names only, never values. */
export function missingMailSetup(get: (name: string) => string | undefined): string[] {
  const missing: string[] = [];
  if (!get('UNSUBSCRIBE_SECRET')) missing.push('UNSUBSCRIBE_SECRET');
  if (!get('SUPABASE_URL')) missing.push('SUPABASE_URL');
  if (!resolveNotificationSender({ get })) missing.push('notification sender');
  if (!get('RESEND_API_KEY') && !get('BREVO_API_KEY')) missing.push('RESEND_API_KEY or BREVO_API_KEY');
  return missing;
}

async function sendConfirmation(to: string, id: string, token: string, company: { legal_name: string; office_address: string }): Promise<boolean> {
  const sender = resolveNotificationSender(Deno.env);
  const secret = Deno.env.get('UNSUBSCRIBE_SECRET') ?? '';
  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  if (!sender || !secret || !supabaseUrl || !company.office_address) return false;
  const unsub = unsubscribeLinks(await signUnsubscribeToken({ uid: id, mode: 'buyer', group: 'newsletter' }, secret), SITE, `${supabaseUrl}/functions/v1`);
  const mail = renderEmail({
    subject: 'Please confirm your email for AskAlert news',
    label: 'AskAlert news',
    heading: 'One tap to confirm',
    intro: 'Someone, hopefully you, asked for AskAlert launch news and tips at this address. Tap the button to confirm. If it was not you, ignore this email and nothing more is sent.',
    button: { label: 'Confirm my email', absoluteUrl: `${SITE}/newsletter/?i=${encodeURIComponent(id)}&t=${encodeURIComponent(token)}` },
    footnote: `The link works for 7 days. We email rarely. ${company.legal_name}, ${company.office_address}.`,
    unsubscribeUrl: unsub.pageUrl,
    logoUrl: Deno.env.get('EMAIL_LOGO_URL') ?? `${SITE}/brand/askalert-logo-email.png`,
    siteUrl: SITE,
    supportEmail: sender.supportEmail,
  });
  const providers: EmailProvider[] = [new ResendEmailProvider(Deno.env.get('RESEND_API_KEY') ?? '', sender.from)];
  const brevo = Deno.env.get('BREVO_API_KEY') ?? '';
  if (brevo) providers.push(new BrevoEmailProvider(brevo, addressOf(sender.from) ?? '', 'AskAlert'));
  const result = await sendEmail(new FallbackEmailProvider(providers, () => undefined), {
    to,
    subject: mail.subject,
    html: mail.html,
    text: mail.text,
    from: sender.from,
    replyTo: sender.replyTo,
    headers: unsubscribeHeaders(unsub.oneClickUrl),
    idempotencyKey: `newsletter:${id}:${(await sha256(token)).slice(0, 16)}`,
  });
  return result.ok;
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ ok: false, code: 'method_not_allowed' }, 405, req);
  const started = Date.now();
  const body = (await req.json().catch(() => ({}))) as Record<string, unknown>;
  const action = text(body.action, 20);
  try {
    const admin = serviceClient();

    if (action === 'check') {
      const token = (req.headers.get('authorization') ?? '').replace(/^Bearer\s+/i, '');
      const { data, error } = await admin.auth.getUser(token);
      if (error || !data.user) return jsonCors({ ok: false, code: 'not_signed_in' }, 401, req);
      const { data: roles } = await admin.from('user_roles').select('role').eq('user_id', data.user.id).eq('status', 'active');
      if (!(roles ?? []).some((r: { role: string }) => r.role === 'admin_super')) return jsonCors({ ok: false, code: 'permission_denied' }, 403, req);
      const missing = missingMailSetup((name) => Deno.env.get(name));
      await rpc(admin, 'service_newsletter_mail_checked', { p_ready: missing.length === 0, p_missing: missing });
      logOutcome('newsletter', missing.length ? 'check_missing' : 'check_ready', started);
      return jsonCors({ ok: true, ready: missing.length === 0, missing }, 200, req);
    }

    if (action === 'confirm') {
      const id = text(body.id, 40);
      const token = text(body.token, 100);
      if (!UUID.test(id) || token.length < 20) return jsonCors({ ok: false, code: 'not_found' }, 200, req);
      const reply = await rpc<{ ok: boolean; code: string }>(admin, 'service_newsletter_confirm', { p_id: id, p_hash: await sha256(token) });
      logOutcome('newsletter', `confirm_${reply.code}`, started);
      return jsonCors(reply, 200, req);
    }

    if (action === 'subscribe') {
      const email = text(body.email, 254).trim().toLowerCase();
      const source = text(body.source, 20);
      if (!EMAIL.test(email)) return jsonCors({ ok: false, code: 'email_invalid' }, 200, req);
      if (!(await verifyTurnstile(text(body.captcha_token, 4096), clientIp(req)))) return jsonCors({ ok: false, code: 'captcha' }, 200, req);
      const ready = await rpc<{ on: boolean; legal_name: string; office_address: string }>(admin, 'service_newsletter_ready', {});
      if (!ready.on || !ready.office_address || missingMailSetup((name) => Deno.env.get(name)).length) {
        logOutcome('newsletter', 'not_ready', started);
        return jsonCors({ ok: false, code: 'not_open' }, 200, req);
      }
      const token = randomToken();
      const row = await rpc<{ id: string; status: string; send: boolean }>(admin, 'service_newsletter_subscribe', { p_email: email, p_source: source, p_hash: await sha256(token) });
      if (row.send) {
        const sent = await sendConfirmation(email, row.id, token, ready);
        logOutcome('newsletter', sent ? 'sent' : 'send_failed', started);
        if (!sent) return jsonCors({ ok: false, code: 'failed' }, 200, req);
      } else {
        logOutcome('newsletter', `subscribe_${row.status}`, started);
      }
      return jsonCors({ ok: true }, 200, req);
    }

    return jsonCors({ ok: false, code: 'unknown_action' }, 400, req);
  } catch {
    logOutcome('newsletter', 'error', started);
    return jsonCors({ ok: false, code: 'failed' }, 500, req);
  }
});
