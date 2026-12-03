/**
 * Sends the email for a vendor status change (Prompt 73).
 *
 * pg_cron calls this every minute when an email is waiting. It takes the waiting emails from the
 * database, asks the notification router whether each one may go now, and sends it with the same
 * layout and the same senders as the auth emails (Resend, with Brevo as the fallback).
 *
 * The router rules live in packages/core/src/vendor-status-delivery.ts and are bundled into
 * delivery-bundle.js (node scripts/bundle-vendor-status.mjs). The layout and senders are the shared
 * auth-email modules (pnpm emails:sync-edge).
 *
 * Secrets (supabase secrets set): CRON_SHARED_SECRET, RESEND_API_KEY, EMAIL_FROM.
 * Optional: BREVO_API_KEY, EMAIL_LOGO_URL, EMAIL_FALLBACK=brevo|none.
 * SUPABASE_URL and SUPABASE_SERVICE_ROLE_KEY are set by Supabase.
 *
 * Never log email addresses, titles, bodies or links. Counts and codes only.
 * Deploy: pnpm emails:sync-edge && node scripts/bundle-vendor-status.mjs
 *         supabase functions deploy send-vendor-status-email
 * pg_cron calls it with the functions bearer key, so the gateway's JWT check stays on.
 */
import {
  BrevoEmailProvider,
  FallbackEmailProvider,
  renderVendorStatusEmail,
  ResendEmailProvider,
} from '../_shared/auth-email/mod.ts';
import { claimedVendorStatusEmailSchema, planVendorStatusEmail } from './delivery-bundle.js';

const SITE_URL = 'https://www.askalert.com';
const BATCH_SIZE = 20;

function json(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function timingSafeEqualString(a: string, b: string): boolean {
  if (a.length !== b.length) return false;
  let mismatch = 0;
  for (let i = 0; i < a.length; i += 1) {
    mismatch |= a.charCodeAt(i) ^ b.charCodeAt(i);
  }
  return mismatch === 0;
}

function parseFromAddress(from: string): { email: string; name: string } {
  const match = from.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return { name: match[1]!.trim().replaceAll('"', ''), email: match[2]!.trim() };
  }
  return { name: 'AskAlert', email: from };
}

/** Only the pre-deploy check points mail at a local stand-in. Production always uses Resend itself. */
function resendEndpoint(): string | undefined {
  const override = Deno.env.get('RESEND_API_URL') ?? '';
  return override.startsWith('http://127.0.0.1:') ? override : undefined;
}

/** Notes are stored as plain codes. Keep letters, digits and underscores only. */
function noteCode(value: string): string {
  return value.toLowerCase().replace(/[^a-z0-9_]/g, '_').slice(0, 60) || 'unknown';
}

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; data: unknown }>;

function makeRpc(baseUrl: string, serviceKey: string): Rpc {
  return async (name, args) => {
    try {
      const response = await fetch(`${baseUrl}/rest/v1/rpc/${name}`, {
        method: 'POST',
        headers: {
          'content-type': 'application/json',
          apikey: serviceKey,
          authorization: `Bearer ${serviceKey}`,
        },
        body: JSON.stringify(args),
      });
      if (!response.ok) {
        return { ok: false, data: null };
      }
      const text = await response.text();
      return { ok: true, data: text ? JSON.parse(text) : null };
    } catch {
      return { ok: false, data: null };
    }
  };
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return json({ error: 'method_not_allowed' }, 405);
  }

  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const provided =
    request.headers.get('x-askalert-cron-secret') ??
    request.headers.get('authorization')?.replace(/^Bearer\s+/i, '') ??
    '';
  if (!cronSecret || !provided || !timingSafeEqualString(provided, cronSecret)) {
    return json({ error: 'unauthorized' }, 401);
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
  if (!supabaseUrl || !serviceKey || !resendKey) {
    return json({ error: 'not_configured' }, 503);
  }

  const from = Deno.env.get('EMAIL_FROM') ?? 'AskAlert <auth@askalert.com>';
  const brevoKey = Deno.env.get('BREVO_API_KEY') ?? '';
  const fallbackMode = (Deno.env.get('EMAIL_FALLBACK') ?? 'brevo').toLowerCase();
  const logoUrl =
    Deno.env.get('EMAIL_LOGO_URL') ??
    Deno.env.get('NEXT_PUBLIC_EMAIL_LOGO_URL') ??
    `${SITE_URL}/brand/askalert-logo-email.png`;

  const providers = [new ResendEmailProvider(resendKey, from, undefined, resendEndpoint())];
  if (fallbackMode === 'brevo' && brevoKey) {
    const parsed = parseFromAddress(from);
    providers.push(new BrevoEmailProvider(brevoKey, parsed.email, parsed.name));
  }
  const mailer = new FallbackEmailProvider(providers, (info) => {
    console.log(
      JSON.stringify({
        event: 'vendor_status_email_attempt',
        provider: info.provider,
        ok: info.ok,
        errorCode: info.errorCode ?? '',
      }),
    );
  });

  const rpc = makeRpc(supabaseUrl, serviceKey);

  const claimed = await rpc('claim_vendor_status_emails', { p_limit: BATCH_SIZE });
  if (!claimed.ok) {
    return json({ error: 'claim_failed' }, 502);
  }
  const rows = claimedVendorStatusEmailSchema.array().safeParse(claimed.data ?? []);
  if (!rows.success) {
    return json({ error: 'bad_rows' }, 502);
  }

  const counts = { sent: 0, skipped: 0, held: 0, failed: 0 };

  for (const row of rows.data) {
    const finish = (result: string, note: string | null, holdMinutes: number | null = null) =>
      rpc('finish_vendor_status_email', {
        p_outbox_id: row.outbox_id,
        p_result: result,
        p_note: note,
        p_hold_minutes: holdMinutes,
      });

    const plan = planVendorStatusEmail({
      userId: row.user_id,
      preferencesRow: row.preferences,
      emailVerified: row.email_verified && Boolean(row.email),
      emailEnabled: row.email_enabled,
    });

    if (plan.action === 'skip') {
      await finish('skipped', plan.reason);
      counts.skipped += 1;
      continue;
    }
    if (plan.action === 'hold') {
      await finish('hold', 'quiet_hours', plan.afterMinutes);
      counts.held += 1;
      continue;
    }

    const mail = renderVendorStatusEmail({
      kind: row.kind,
      title: row.title,
      body: row.body,
      deepLink: row.url,
      logoUrl,
      siteUrl: SITE_URL,
    });

    const result = await mailer.send({
      to: row.email as string,
      subject: mail.subject,
      html: mail.html,
      text: mail.text,
      idempotencyKey: `vendor_status:${row.outbox_id}`,
    });

    if (result.ok) {
      await finish('sent', noteCode(`sent_${result.provider}`));
      counts.sent += 1;
    } else {
      await finish('failed', noteCode(result.errorCode));
      counts.failed += 1;
    }
  }

  console.log(JSON.stringify({ event: 'vendor_status_email_run', ...counts }));
  return json({ ok: true, ...counts });
});
