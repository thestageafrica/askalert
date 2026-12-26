/**
 * Supabase Auth "Send Email" Hook.
 *
 * Verifies standardwebhooks signatures, renders branded templates from
 * packages/emails, and sends via Resend (HTTP) with optional Brevo HTTP fallback.
 * Do not use SMTP from this function.
 *
 * Secrets (supabase secrets set):
 *   SEND_EMAIL_HOOK_SECRET, RESEND_API_KEY, EMAIL_FROM
 * Optional: BREVO_API_KEY, EMAIL_LOGO_URL, EMAIL_SITE_URL, EMAIL_FALLBACK=brevo|none
 *
 * Deploy: supabase functions deploy send-auth-email --no-verify-jwt
 */
import {
  BrevoEmailProvider,
  FallbackEmailProvider,
  mapActionToTemplate,
  renderAuthEmails,
  ResendEmailProvider,
  sendEmail,
  verifySendEmailHook,
} from '../_shared/auth-email/mod.ts';

const STARTED = Date.now();

function json(data: unknown, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { 'content-type': 'application/json' },
  });
}

function logCount(event: string, fields: Record<string, string | number | boolean>) {
  // Never log emails, tokens, or raw payloads.
  console.log(JSON.stringify({ event, ...fields, ms: Date.now() - STARTED }));
}

function headerMap(headers: Headers): Record<string, string> {
  const out: Record<string, string> = {};
  headers.forEach((value, key) => {
    out[key] = value;
  });
  return out;
}

function parseFromAddress(from: string): { email: string; name: string } {
  const match = from.match(/^(.*?)\s*<([^>]+)>$/);
  if (match) {
    return { name: match[1]!.trim().replaceAll('"', ''), email: match[2]!.trim() };
  }
  return { name: 'AskAlert', email: from };
}

/** Counts for the Health page: sent or failed, nothing about who. Never delays or fails the sign-in email. */
async function recordOutcome(ok: boolean): Promise<void> {
  const url = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  const key = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  if (!url || !key) return;
  try {
    const res = await fetch(`${url}/rest/v1/rpc/service_record_auth_email`, {
      method: 'POST',
      headers: { 'content-type': 'application/json', apikey: key, authorization: `Bearer ${key}` },
      body: JSON.stringify({ p_ok: ok }),
      signal: AbortSignal.timeout(1500),
    });
    if (!res.ok) logCount('auth_email_record_failed', { status: res.status });
  } catch {
    logCount('auth_email_record_failed', { status: 0 });
  }
}

Deno.serve(async (request) => {
  if (request.method !== 'POST') {
    return json({ error: { message: 'method_not_allowed' } }, 405);
  }

  const rawBody = await request.text();
  const secret = Deno.env.get('SEND_EMAIL_HOOK_SECRET') ?? '';
  const verified = verifySendEmailHook({
    secret,
    rawBody,
    headers: headerMap(request.headers),
  });

  if (!verified.ok) {
    logCount('auth_email_hook_reject', { errorCode: verified.errorCode });
    return json({ error: { http_code: 401, message: verified.errorCode } }, 401);
  }

  const action = mapActionToTemplate(verified.payload.email_data.email_action_type);
  if (!action) {
    logCount('auth_email_hook_reject', { errorCode: 'unknown_action' });
    return json({ error: { http_code: 400, message: 'unknown_action' } }, 400);
  }

  const supabaseUrl = (Deno.env.get('SUPABASE_URL') ?? '').replace(/\/$/, '');
  // Never use SITE_URL / Auth payload hosts — they are often *.supabase.co.
  const siteUrl = 'https://www.askalert.com';
  const logoUrl =
    Deno.env.get('EMAIL_LOGO_URL') ??
    Deno.env.get('NEXT_PUBLIC_EMAIL_LOGO_URL') ??
    `${siteUrl}/brand/askalert-logo-email.png`;
  const from = Deno.env.get('EMAIL_FROM') ?? 'AskAlert <auth@askalert.com>';
  const resendKey = Deno.env.get('RESEND_API_KEY') ?? '';
  const brevoKey = Deno.env.get('BREVO_API_KEY') ?? '';
  const fallbackMode = (Deno.env.get('EMAIL_FALLBACK') ?? 'brevo').toLowerCase();

  const mails = renderAuthEmails(verified.payload, {
    supabaseUrl,
    siteUrl,
    logoUrl,
  });

  const providers = [new ResendEmailProvider(resendKey, from)];
  if (fallbackMode === 'brevo' && brevoKey) {
    const parsed = parseFromAddress(from);
    providers.push(new BrevoEmailProvider(brevoKey, parsed.email, parsed.name));
  }

  const mailer = new FallbackEmailProvider(providers, (info) => {
    logCount('auth_email_provider_attempt', {
      provider: info.provider,
      ok: info.ok,
      errorCode: info.errorCode ?? '',
      action,
    });
  });

  let sent = 0;
  for (const mail of mails) {
    // Never ship the local send-test prefix in production subjects.
    const subject = mail.subject.replace(/^\[AskAlert test\]\s*/i, '').trim() || mail.subject;
    // Sign-in mail only: it keeps the auth@ sender (EMAIL_FROM). Notices use EMAIL_NOTIFICATIONS_FROM elsewhere.
    const result = await sendEmail(
      mailer,
      {
        to: mail.to,
        subject,
        html: mail.html,
        text: mail.text,
        idempotencyKey: mail.idempotencyKey,
      },
      () => logCount('auth_email_refused', { errorCode: 'not_branded', action }),
    );
    if (!result.ok) {
      logCount('auth_email_send_failed', {
        action,
        errorCode: result.errorCode,
        provider: result.provider,
        sent,
      });
      await recordOutcome(false);
      return json(
        {
          error: {
            http_code: 500,
            message: result.errorCode,
          },
        },
        500,
      );
    }
    sent += 1;
    logCount('auth_email_sent', {
      action,
      provider: result.provider,
      sent,
    });
  }

  await recordOutcome(true);
  // Empty 200 marks success for the Auth hook.
  return json({});
});
