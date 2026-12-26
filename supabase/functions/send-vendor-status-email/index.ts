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
 * Review results (submitted, needs_info, approved, ...) and every other vendor notice (new lead, lead reminder, buyer
 * message, quote accepted, booking, visit reminder, payout, plan and allowance) go through this one queue and the same
 * rules: one row per notice, leased, back-off, five tries, a provider key per row. The body always comes from
 * renderEmail, and the one sendEmail refuses anything else (not_branded, one admin alert per hour).
 *
 * Secrets (supabase secrets set): CRON_SHARED_SECRET, RESEND_API_KEY, EMAIL_NOTIFICATIONS_FROM, EMAIL_REPLY_TO.
 * Optional: SUPPORT_EMAIL, BREVO_API_KEY, EMAIL_LOGO_URL, EMAIL_FALLBACK=brevo|none.
 * EMAIL_FROM (the auth@ address) is for sign-in mail only and is never used here.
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
  NOT_BRANDED,
  renderVendorEventEmail,
  renderVendorStatusEmail,
  resolveNotificationSender,
  ResendEmailProvider,
  sendEmail,
} from '../_shared/auth-email/mod.ts';
import { claimedVendorStatusEmailSchema, isHeldByQuietHours, planVendorStatusEmail } from './delivery-bundle.js';
import { loadGlobalSwitches } from '../_shared/global-switches.ts';
import { PREF_OFF, checkNotificationPref, unsubscribeFor } from '../_shared/notification-prefs.ts';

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

type Rpc = (name: string, args: Record<string, unknown>) => Promise<{ ok: boolean; data: unknown; code?: string }>;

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
        // The database error code only (for example 40P01), never its message.
        const body = (await response.json().catch(() => null)) as { code?: unknown } | null;
        const code = typeof body?.code === 'string' ? body.code.replace(/[^A-Za-z0-9_]/g, '').slice(0, 20) : String(response.status);
        return { ok: false, data: null, code };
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

  const sender = resolveNotificationSender({ get: (name) => Deno.env.get(name) });
  if (!sender) {
    return json({ error: 'sender_not_configured' }, 503);
  }
  const from = sender.from;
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
  const STATUS_KINDS = new Set(['submitted', 'needs_info', 'approved', 'reinstated', 'rejected', 'suspended']);

  const claimed = await rpc('claim_vendor_status_emails', { p_limit: BATCH_SIZE });
  if (!claimed.ok) {
    console.log(JSON.stringify({ event: 'vendor_status_email_claim_failed', code: claimed.code ?? 'unknown' }));
    await rpc('ops_raise_job_alert', { p_queue: 'vendor_email', p_code: 'claim_failed' });
    return json({ error: 'claim_failed' }, 502);
  }
  const rows = claimedVendorStatusEmailSchema.array().safeParse(claimed.data ?? []);
  if (!rows.success) {
    return json({ error: 'bad_rows' }, 502);
  }

  const counts = { sent: 0, skipped: 0, held: 0, failed: 0 };
  // The global switches (email quiet hours, staged wording), read at send time and cached up to 60 seconds.
  const switches = rows.data.length > 0
    ? await loadGlobalSwitches(async (fn, args) => {
        const r = await rpc(fn, args);
        return r.ok ? r.data : null;
      })
    : null;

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
      notificationType: STATUS_KINDS.has(row.kind) ? 'vendor_status' : 'vendor_event',
      // The shared gate: the email switch, the exemptions (a confirmed booking and a visit reminder), then this vendor's own hours.
      // When it says the notice is not held, the router's own quiet-hours wait is ignored.
      ignoreQuietHours: !isHeldByQuietHours({
        channel: 'email',
        switches: switches?.quiet,
        quietHours: (row.preferences as { quiet_hours?: { startHour?: unknown; endHour?: unknown } } | null)?.quiet_hours ?? null,
        exempt: row.kind === 'booking_confirmed' || row.kind === 'visit_reminder',
      }),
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

    // The vendor's own email switches (vendor mode). Review results are account notices: locked, never blocked, no unsubscribe
    // link. Every other vendor email can be switched off and carries the one-click unsubscribe link and headers.
    const isEvent = !STATUS_KINDS.has(row.kind);
    let unsub: Awaited<ReturnType<typeof unsubscribeFor>> = null;
    if (isEvent) {
      const verdict = await checkNotificationPref(
        async (fn, args) => {
          const r = await rpc(fn, args);
          return r.ok ? r.data : null;
        },
        { userId: row.user_id, mode: 'vendor', channel: 'email', kind: row.kind },
      );
      if (!verdict.allowed) {
        await finish('skipped', PREF_OFF);
        counts.skipped += 1;
        continue;
      }
      unsub = await unsubscribeFor(verdict, { userId: row.user_id, mode: 'vendor', siteUrl: SITE_URL }, Deno.env);
      if (unsub === 'not_configured') {
        await finish('skipped', 'unsubscribe_not_configured');
        counts.skipped += 1;
        continue;
      }
    }

    // The facts for a vendor event email (service, area, time left, buyer first name ...). Looked up by the database, which
    // leaves out the buyer's budget, contact details and message text. A failed lookup sends the email without them.
    let facts: unknown = null;
    if (!STATUS_KINDS.has(row.kind)) {
      const looked = await rpc('vendor_event_email_facts', { p_outbox_id: row.outbox_id });
      facts = looked.ok ? looked.data : null;
      if (!looked.ok) await rpc('ops_raise_job_alert', { p_queue: 'vendor_email', p_code: 'facts_failed' });
    }

    let mail: { subject: string; html: string; text: string };
    try {
      mail = STATUS_KINDS.has(row.kind)
        ? renderVendorStatusEmail({
            kind: row.kind as Parameters<typeof renderVendorStatusEmail>[0]['kind'],
            title: row.title,
            body: row.body,
            deepLink: row.url,
            logoUrl,
            siteUrl: SITE_URL,
            supportEmail: sender.supportEmail,
            staged: switches?.stagedWording === true,
          })
        : renderVendorEventEmail({
            kind: row.kind,
            title: row.title,
            body: row.body,
            path: row.url,
            facts,
            unsubscribeUrl: unsub?.pageUrl ?? null,
            logoUrl,
            siteUrl: SITE_URL,
            supportEmail: sender.supportEmail,
            staged: switches?.stagedWording === true,
          });
    } catch {
      // The notice text breaks a copy rule (for example it contains banned wording). Nothing is sent.
      await finish('skipped', 'copy_rule');
      await rpc('ops_raise_job_alert', { p_queue: 'vendor_email', p_code: 'copy_rule' });
      counts.skipped += 1;
      continue;
    }

    const result = await sendEmail(
      mailer,
      {
        to: row.email as string,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        idempotencyKey: `vendor_status:${row.outbox_id}`,
        from: sender.from,
        replyTo: sender.replyTo,
        ...(unsub ? { headers: unsub.headers } : {}),
      },
      async () => {
        await rpc('ops_raise_job_alert', { p_queue: 'vendor_email', p_code: NOT_BRANDED });
      },
    );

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
