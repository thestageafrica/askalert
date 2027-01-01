/**
 * Processes pending pgmq jobs + WhatsApp outbox (Prompt 51 + 52).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { createClaudeFreeTextClient } from './claude-client.ts';
import { sendHeldRelays } from './undo-drain.ts';
import { createSupabaseWhatsAppStore } from './supabase-store.ts';
import {
  applyArgs, decideWebhookApply, readFlwVerify, verifyUrlFor,
  type FlwReading, type FlwVerifyData,
} from '../_shared/flw-verify.ts';
import { notePayerCard } from '../_shared/plug-card.ts';
import { sweepStuckPayments } from '../_shared/flw-sweep.ts';
import { createSupabaseOutboxStore } from './outbox-store.ts';
import {
  assertLogSafe,
  openWhatsAppUserId,
  parseReplyMode,
  processWhatsAppWebhookJob,
  syncPublishedCatalog,
  syncServiceSwitches,
} from './whatsapp-bundle.js';
import {
  allowlistPhones,
  buildCtaUrlMessage,
  buildTemplateMessage,
  buildTextMessage,
  getPhoneNumberHealth,
  META_TEMPLATE_FIELDS,
  parseLiveTemplates,
  parseMetaTemplateSync,
  collectMetaTemplates,
  unregisteredTemplateNames,
  planTemplateTestSend,
  postWhatsAppGraph,
  processWhatsAppOutboxBatch,
} from './whatsapp-outbound-bundle.js';
import { createWhatsAppMediaRuntime, loadMediaConfig, purgeExpiredMessageMedia } from './media-runtime.ts';
import { purgeRemovedChatPhotos, purgeRemovedClubImages, purgeRemovedWorkPhotos } from './chat-photo-runtime.ts';
import { deleteOldIdentityFiles } from './identity-file-runtime.ts';
import { reportRetiredSecrets } from './retired-secrets.ts';
import { runScanVendorDocumentJob } from './vendor-scan-runtime.ts';
import { runProcessAvatarJob } from './process-avatar-runtime.ts';
import { runDeleteVisitPhotoJob, runScanVisitPhotoJob } from './visit-photo-runtime.ts';
import { runScanCasePhotoJob } from './case-photo-runtime.ts';
import { drainBuyerUpdateDeliveries } from './buyer-deliveries.ts';
import { drainPushEvents } from './push-events.ts';
import { BUILD_COMMIT } from './build-info.ts';
import { raiseJobAlert } from './job-alert.ts';
import { phoneHashSecret, pilotAllowlist } from './pilot-allowlist.ts';
import { HANDLED_JOB_TYPES } from './job-types.ts';
import { drainBookingWhatsApp } from './booking-deliveries.ts';
import { drainPlanEmails } from './plan-emails.ts';
import { pingIndex } from './index-ping.ts';
import { drainAdminPush } from './admin-push.ts';
import { drainStaffMail } from './staff-mail.ts';
import { drainVendorAlerts } from './vendor-alert-deliveries.ts';
import { runPayoutStatusChecks, runPayoutTransfers } from './payout-transfers.ts';
import { createBankDeps, drainBankDecisions } from './bank-whatsapp.ts';
import { publicSiteUrl } from '../_shared/auth-email/confirmation-url.ts';
import { renderEmail } from '../_shared/auth-email/email.ts';
import { ResendEmailProvider } from '../_shared/auth-email/providers/resend.ts';
import { NOT_BRANDED, sendEmail as sendBrandedEmail } from '../_shared/auth-email/send.ts';
import { resolveNotificationSender } from '../_shared/auth-email/senders.ts';
import { refundWebhook } from '../_shared/flw-refunds.ts';
import { staffPassed } from '../_shared/auth.ts';
import { sendAccountMail } from '../_shared/account-mail-send.ts';
import { fetchJson, runPrizeDraws } from '../_shared/prize-draw.ts';
import { bls12_381 } from '@noble/curves/bls12-381';
import { drandVerifier } from '../_shared/drand-verify.ts';
import { readKeys, tendPrizeKeys } from '../_shared/prize-vault.ts';
import { signInHook } from './sign-in-hook.ts';

const SITE_URL = publicSiteUrl(
  Deno.env.get('EMAIL_SITE_URL') ?? Deno.env.get('NEXT_PUBLIC_SITE_URL')
).replace(/\/$/, '');
const BATCH_SIZE = 10;
const MAX_ATTEMPTS = 5;
/** A job type this deploy does not know yet waits this long, then is tried again. It is never dead-lettered for that. */
const UNKNOWN_TYPE_RETRY_SECONDS = 15 * 60;
/** Longer than a scan can take, including waiting for the scanner to wake. */
const SCAN_HOLD_SECONDS = 300;

declare const EdgeRuntime: { waitUntil(promise: Promise<unknown>): void } | undefined;

/** One scan job from start to queue clean-up. Never rejects. */
/** Puts a job back for another try. The old message is acknowledged only when the new one is in the queue. */
// deno-lint-ignore no-explicit-any
async function requeueJob(client: any, msgId: unknown, payload: Record<string, unknown>): Promise<void> {
  const { error } = await client.rpc('enqueue_job', { p_payload: payload });
  if (error) {
    await raiseJobAlert(client, 'askalert_jobs', 'requeue_failed');
    return;
  }
  await client.rpc('ack_askalert_job', { p_msg_id: msgId });
}

/** A job that has used up its tries: kept in the dead letter list and said out loud. */
// deno-lint-ignore no-explicit-any
async function giveUpJob(client: any, msgId: unknown, payload: Record<string, unknown>, code: string, attempts: number): Promise<void> {
  const { error } = await client.rpc('dead_letter_askalert_job', {
    p_msg_id: msgId,
    p_payload: payload,
    p_error_code: code.slice(0, 120),
    p_attempts: attempts,
  });
  await raiseJobAlert(client, 'askalert_jobs', error ? 'dead_letter_failed' : 'job_gave_up');
}

async function runScanJob(
  client: any,
  msgId: unknown,
  jobType: string,
  message: Record<string, unknown>,
  payload: Record<string, unknown>,
  attempts: number,
): Promise<void> {
  try {
    const attempt = { number: attempts, max: MAX_ATTEMPTS };
    if (jobType === 'scan_visit_photo') {
      const outcome = await runScanVisitPhotoJob(client, String(message.check_id ?? ''), attempt);
      safeLog({ event: 'visit_photo_scan', state: outcome.state });
    } else if (jobType === 'scan_case_photo') {
      const outcome = await runScanCasePhotoJob(client, String(message.photo_id ?? ''), attempt);
      safeLog({ event: 'case_photo_scan', state: outcome.state });
    } else {
      const outcome = await runScanVendorDocumentJob(client, String(message.document_id ?? ''), attempt);
      if (outcome.state === 'retry') throw new Error(outcome.reason ?? 'scanner_error');
      safeLog({ event: 'vendor_document_scan', state: outcome.state, reason: outcome.reason });
    }
    await client.rpc('ack_askalert_job', { p_msg_id: msgId });
  } catch (err) {
    const code = err instanceof Error ? err.message : 'job_error';
    safeLog({ event: 'job_error', code: code.slice(0, 80), attempts });
    if (attempts >= MAX_ATTEMPTS) {
      await giveUpJob(client, msgId, payload, code, attempts);
    } else {
      await requeueJob(client, msgId, payload);
    }
  }
}
const ADMIN_DESK_URL = (
  Deno.env.get('ADMIN_DESK_URL') ??
  Deno.env.get('NEXT_PUBLIC_ADMIN_URL') ??
  'https://admin.askalert.com'
).replace(/\/$/, '');

const ALLOWED_ORIGINS = new Set([
  ADMIN_DESK_URL,
  'https://admin.askalert.com',
  'https://www.askalert.com',
  'https://askalert.com',
  'http://localhost:3000',
  'http://localhost:3001',
  'http://127.0.0.1:3000',
  'http://127.0.0.1:3001',
  'http://localhost:3100',
]);

function corsHeaders(req?: Request): Record<string, string> {
  const origin = req?.headers.get('origin')?.trim() ?? '';
  const allow = origin && ALLOWED_ORIGINS.has(origin) ? origin : ADMIN_DESK_URL;
  return {
    'Access-Control-Allow-Origin': allow,
    'Access-Control-Allow-Headers':
      'authorization, apikey, x-client-info, x-supabase-api-version, content-type, x-askalert-cron-secret',
    'Access-Control-Allow-Methods': 'GET, POST, OPTIONS',
    Vary: 'Origin',
  };
}

function json(data: unknown, status = 200, req?: Request): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: { ...corsHeaders(req), 'content-type': 'application/json' },
  });
}

async function verifyAdminJwt(
  authHeader: string | null,
  supabaseUrl: string,
  serviceKey: string,
): Promise<{ ok: boolean; userId: string | null }> {
  if (!authHeader || !authHeader.startsWith('Bearer ') || !supabaseUrl || !serviceKey) {
    return { ok: false, userId: null };
  }
  const token = authHeader.slice(7).trim();
  if (!token) return { ok: false, userId: null };
  const client = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  const { data: userData, error: userError } = await client.auth.getUser(token);
  if (userError || !userData?.user?.id || !(await staffPassed({ user: userData.user, token }))) {
    return { ok: false, userId: null };
  }
  const { data: roleRow } = await client
    .from('user_roles')
    .select('role')
    .eq('user_id', userData.user.id)
    .eq('status', 'active')
    .in('role', ['admin_super', 'admin_operations', 'admin_support', 'admin_readonly'])
    .limit(1)
    .maybeSingle();
  return { ok: Boolean(roleRow), userId: userData.user.id };
}

type TemplateButtonRecord =
  | { type: 'url'; text: string; url: string }
  | { type: 'quick_reply'; text: string };

/** Reads the `buttons` jsonb column, ignoring anything that is not a well-formed button. */
function parseTemplateButtons(raw: unknown): TemplateButtonRecord[] {
  if (!Array.isArray(raw)) return [];
  const buttons: TemplateButtonRecord[] = [];
  for (const item of raw) {
    if (!item || typeof item !== 'object') continue;
    const row = item as Record<string, unknown>;
    const text = typeof row.text === 'string' ? row.text.trim() : '';
    if (!text) continue;
    if (row.type === 'url' && typeof row.url === 'string' && row.url.trim()) {
      buttons.push({ type: 'url', text, url: row.url.trim() });
    } else if (row.type === 'quick_reply') {
      buttons.push({ type: 'quick_reply', text });
    }
  }
  return buttons;
}

const CATALOG_CHECK_EVERY_MS = 30_000;
let lastCatalogCheck = 0;

/**
 * Brings this function's copy of the catalog and areas up to the newest published version.
 * It checks the version at most every 30 seconds, and only downloads when it moved. If Supabase
 * cannot be reached, the copy from the last good sync stays in use.
 */
async function syncCatalogForWhatsApp(client: JobClient): Promise<void> {
  const now = Date.now();
  if (now - lastCatalogCheck < CATALOG_CHECK_EVERY_MS) return;
  lastCatalogCheck = now;
  try {
    const result = await syncPublishedCatalog(client as never, { surface: 'whatsapp' });
    if (result.changed || result.offline) {
      safeLog({
        event: 'catalog_sync',
        catalog_version: result.catalogVersion,
        geo_version: result.geoVersion,
        changed: result.changed,
        offline: result.offline,
      });
    }
  } catch {
    // Sync never blocks a buyer message.
  }
}


/** Tells the database who can get an answer, so the app never asks someone to write to a number that will not reply. */
let lastReachSync = 0;
async function syncReplyReach(client: JobClient, config: Awaited<ReturnType<typeof loadWhatsAppConfig>>): Promise<void> {
  if (Date.now() - lastReachSync < 10 * 60_000) return;
  const { error } = await client.rpc('record_whatsapp_reach', { p_mode: config.liveEnabled ? config.replyMode : 'off', p_keys: allowlistPhones(config.allowlist) } as never);
  if (error) safeLog({ event: 'reply_reach_error', code: error.code ?? 'unknown' });
  else lastReachSync = Date.now();
}

function safeLog(fields: Record<string, unknown>): void {
  console.log(JSON.stringify(assertLogSafe(fields)));
}

async function loadWhatsAppConfig() {
  return {
    phoneNumberId: Deno.env.get('WHATSAPP_PHONE_NUMBER_ID') ?? '',
    phoneHashSecret: phoneHashSecret(),
    liveEnabled: (Deno.env.get('WHATSAPP_LIVE_ENABLED') ?? 'false').toLowerCase() === 'true',
    replyMode: parseReplyMode(Deno.env.get('WHATSAPP_REPLY_MODE')),
    allowlist: await pilotAllowlist(),
    inboundRatePerMinute: Number(Deno.env.get('WHATSAPP_INBOUND_RATE_PER_MINUTE') ?? '20'),
    siteUrl: publicSiteUrl(Deno.env.get('EMAIL_SITE_URL') ?? Deno.env.get('NEXT_PUBLIC_SITE_URL')),
    mediaDownload: (Deno.env.get('WHATSAPP_MEDIA_DOWNLOAD') ?? 'false').toLowerCase() === 'true',
    // Default false: request quota must be enforced. Legacy "true" only meant
    // capture without a paid WhatsApp *chat* plan; that is handled by gating on
    // start_request, not by skipping the gate.
    pilotCaptureOverride: (Deno.env.get('WHATSAPP_PILOT_CAPTURE') ?? 'false').toLowerCase() === 'true',
    questionExpiryMinutes: Number(Deno.env.get('WHATSAPP_QUESTION_EXPIRY_MINUTES')) || 120,
    firstContactEnabled: true,
  };
}

async function loadSendGateAndGraph() {
  const config = await loadWhatsAppConfig();
  return {
    liveEnabled: config.liveEnabled,
    replyMode: config.replyMode,
    allowlist: config.allowlist,
    graph: {
      accessToken: Deno.env.get('WHATSAPP_ACCESS_TOKEN') ?? '',
      graphVersion: Deno.env.get('WHATSAPP_GRAPH_VERSION') ?? 'v21.0',
      phoneNumberId: config.phoneNumberId,
    },
  };
}

type JobClient = ReturnType<typeof createClient>;

type EscalationEmailRow = {
  id: string;
  toEmail: string;
  subject: string;
  body: string;
  threadId?: string;
  phoneLast4?: string;
  profileName?: string;
  requestId?: string;
  deskStatus?: string;
  lastInboundPreview?: string | null;
};

function isEscalationEmail(value: unknown): value is EscalationEmailRow {
  if (typeof value !== 'object' || value == null) return false;
  const row = value as Record<string, unknown>;
  return (
    typeof row.id === 'string' &&
    typeof row.toEmail === 'string' &&
    typeof row.subject === 'string' &&
    typeof row.body === 'string'
  );
}

function buildEscalationMail(row: EscalationEmailRow, supportEmail: string): { html: string; text: string; subject: string } {
  // Without a chat it is not about one buyer: a health warning, or requests that need a match.
  if (!row.threadId) {
    const site = 'https://www.askalert.com';
    return renderEmail({
      subject: row.subject, label: 'Staff alert', heading: row.subject, intro: row.body, summary: [],
      button: { label: 'Open the admin app', absoluteUrl: `${ADMIN_DESK_URL}/` },
      footnote: 'You get this because you are AskAlert staff.',
      logoUrl: Deno.env.get('EMAIL_LOGO_URL') ?? Deno.env.get('NEXT_PUBLIC_EMAIL_LOGO_URL') ?? `${site}/brand/askalert-logo-email.png`,
      siteUrl: site, supportEmail, preheader: row.body,
    });
  }
  const last4 = (row.phoneLast4 ?? '').padStart(4, '·').slice(-4);
  const phone = last4 === 'user' ? 'username account' : `··${last4}`;
  const name = row.profileName?.trim() || 'Buyer';
  const threadId = row.threadId ?? '';
  const deepLink = threadId
    ? `${ADMIN_DESK_URL}/whatsapp/?thread=${encodeURIComponent(threadId)}`
    : `${ADMIN_DESK_URL}/whatsapp/`;
  const requestLine = row.requestId ? `Request ${row.requestId}.` : '';
  const preview = row.lastInboundPreview?.trim();
  const intro = [
    `${name} (${phone}) is still waiting on WhatsApp.`,
    row.body,
    requestLine,
    threadId ? `Thread ${threadId}.` : '',
    preview ? `Latest inbound: ${preview}` : '',
  ]
    .filter((line) => line && line.trim().length > 0)
    .join(' ');

  const siteUrl = 'https://www.askalert.com';
  const logoUrl =
    Deno.env.get('EMAIL_LOGO_URL') ??
    Deno.env.get('NEXT_PUBLIC_EMAIL_LOGO_URL') ??
    `${siteUrl}/brand/askalert-logo-email.png`;

  const subjectPhone = /^\d{4}$/.test(last4) ? ` ${phone}` : '';
  const mail = renderEmail({
    subject: row.subject.includes('··') ? row.subject : `${row.subject}${subjectPhone}`,
    label: 'Desk alert',
    heading: 'A buyer is still waiting',
    intro,
    summary: [{ label: 'Buyer', value: phone }],
    button: { label: 'Open this chat', absoluteUrl: deepLink },
    footnote:
      'This alert was sent because a human WhatsApp request passed the desk waiting limit. Reply from the Live WhatsApp desk.',
    logoUrl,
    siteUrl,
    supportEmail: supportEmail,
    preheader: `Buyer ${phone} is waiting on the AskAlert desk`,
  });
  return mail;
}

async function drainEscalationEmails(client: JobClient): Promise<{ sent: number; skipped: number }> {
  const pending = await client.rpc('desk_pending_escalation_emails');
  if (pending.error || !Array.isArray(pending.data)) return { sent: 0, skipped: 0 };
  const key = Deno.env.get('RESEND_API_KEY') ?? '';
  // Desk alerts use the notifications sender too. The sign-in (auth@) address is never used for them.
  const sender = resolveNotificationSender({ get: (name) => Deno.env.get(name) });
  let sent = 0;
  let skipped = 0;
  for (const row of pending.data) {
    if (!isEscalationEmail(row)) continue;
    let status: 'sent' | 'skipped' = 'skipped';
    if (key && sender && row.toEmail.includes('@')) {
      const mail = buildEscalationMail(row, sender.supportEmail);
      const result = await sendBrandedEmail(
        new ResendEmailProvider(key, sender.from),
        {
          to: row.toEmail,
          subject: mail.subject,
          html: mail.html,
          text: mail.text,
          idempotencyKey: `desk_escalation:${row.id}`,
          from: sender.from,
          replyTo: sender.replyTo,
        },
        async () => {
          await raiseJobAlert(client, 'desk_email', NOT_BRANDED);
        },
      );
      if (result.ok) status = 'sent';
    }
    await client.rpc('desk_mark_escalation_sent', { p_id: row.id, p_status: status });
    if (status === 'sent') sent += 1;
    else skipped += 1;
  }
  return { sent, skipped };
}

function readQualityRating(health: unknown): { ok: boolean; rating: string } {
  if (typeof health !== 'object' || health == null) return { ok: false, rating: '' };
  const row = health as Record<string, unknown>;
  return {
    ok: row.ok === true,
    rating: typeof row.qualityRating === 'string' ? row.qualityRating.toUpperCase() : '',
  };
}

async function runDeskMaintenance(client: JobClient): Promise<Record<string, unknown>> {
  const summary: Record<string, unknown> = {};
  // The desk check itself runs every 5 minutes from its own schedule (migration 530), not here.
  try {
    const watchdogs = await client.rpc('watchdog_run_detectors');
    summary.watchdogs = watchdogs.error
      ? { ok: false }
      : { ok: true, ...(watchdogs.data as object) };
  } catch {
    summary.watchdogs = { ok: false };
  }
  // Once a week (Lagos Monday): write the weekly loop summary.
  try {
    const lagosDay = new Intl.DateTimeFormat('en-GB', {
      timeZone: 'Africa/Lagos',
      weekday: 'short',
    }).format(new Date());
    if (lagosDay === 'Mon') {
      const weekly = await client.rpc('watchdog_weekly_summary');
      summary.weekly = weekly.error ? { ok: false } : { ok: true };
    }
  } catch {
    summary.weekly = { ok: false };
  }
  try {
    summary.emails = await drainEscalationEmails(client);
  } catch {
    summary.emails = { ok: false };
  }
  try {
    summary.mediaRetention = await purgeExpiredMessageMedia(client as never);
  } catch {
    summary.mediaRetention = { ok: false };
  }
  try {
    summary.chatPhotoRetention = await purgeRemovedChatPhotos(client as never);
    summary.clubImageRetention = await purgeRemovedClubImages(client as never);
    summary.workPhotoRetention = await purgeRemovedWorkPhotos(client as never);
  } catch {
    summary.chatPhotoRetention = { ok: false };
  }
  try {
    summary.identityFiles = await deleteOldIdentityFiles(client as never);
  } catch {
    summary.identityFiles = { ok: false };
  }
  try {
    summary.prizeDraws = await runPrizeDraws({ rpc: (name, args) => client.rpc(name, args), get: fetchJson, signed: drandVerifier(bls12_381), mail: (to) => sendAccountMail(to, 'prize_winner') });
  } catch {
    summary.prizeDraws = { ok: false };
  }
  try {
    summary.prizeKeys = await tendPrizeKeys((name, args) => client.rpc(name, args), readKeys((name) => Deno.env.get(name)));
  } catch {
    summary.prizeKeys = { ok: false };
  }
  try {
    summary.retiredSecrets = await reportRetiredSecrets(client as never, (name) => Deno.env.get(name));
  } catch {
    summary.retiredSecrets = { ok: false };
  }
  try {
    const gate = await loadSendGateAndGraph();
    if (gate.graph.accessToken && gate.graph.phoneNumberId) {
      const health: unknown = await getPhoneNumberHealth(gate.graph);
      const quality = readQualityRating(health);
      if (quality.ok && (quality.rating === 'YELLOW' || quality.rating === 'RED' || quality.rating === 'FLAGGED')) {
        const day = new Date().toISOString().slice(0, 10);
        await client.rpc('notify_admins', {
          p_type: 'token_or_quality_alert',
          p_title: 'WhatsApp quality needs attention',
          p_body: `Quality rating is ${quality.rating}. Check the WhatsApp account in Meta.`,
          p_severity: quality.rating === 'YELLOW' ? 'warn' : 'critical',
          p_entity_type: 'whatsapp_phone',
          p_entity_id: null,
          p_deep_link: '/whatsapp',
          p_dedupe_key: `quality:${quality.rating}:${day}`,
          p_audience: 'all',
        });
        summary.quality = quality.rating;
      }
    }
  } catch {
    summary.quality = 'unavailable';
  }
  return summary;
}

async function handleFlutterwaveWebhookJob(
  client: ReturnType<typeof createClient>,
  message: Record<string, unknown>,
): Promise<void> {
  const payload =
    message.payload && typeof message.payload === 'object'
      ? (message.payload as Record<string, unknown>)
      : {};
  // The Worker names a refund message that arrived without a name; that name is on the job, not in the message.
  const eventName = String(payload.event ?? payload.event_type ?? message.event ?? '');
  const data =
    payload.data && typeof payload.data === 'object'
      ? (payload.data as Record<string, unknown>)
      : {};

  const txRef = String(data.tx_ref ?? '');
  const flwId = String(data.id ?? '');
  const providerRef = String(flwId || (data.flw_ref ?? ''));
  const eventId = String(message.event_id ?? payload.id ?? `${txRef}:${providerRef}`);

  if (
    eventName === 'charge.completed' ||
    eventName === 'charge.failed' ||
    eventName === 'charge.refunded'
  ) {
    if (!txRef && !flwId) {
      await raiseJobAlert(client, 'payments', 'webhook_without_reference');
      return;
    }

    // Re-verify via Flutterwave API — never trust webhook payload amounts. By numeric id when the
    // webhook has one, else by our own reference.
    let reading: FlwReading | null = null;
    let verified: FlwVerifyData | undefined;
    const verifyUrl = verifyUrlFor(flwId, txRef);

    if (verifyUrl) {
      // Use sandbox key when payment_provider_settings.sandbox = true.
      // Verifying a sandbox transaction with the live key returns a failure.
      const { data: providerSettings } = await client
        .from('payment_provider_settings')
        .select('sandbox')
        .eq('id', 'default')
        .maybeSingle();
      const isSandbox = providerSettings?.sandbox ?? true;
      const flwKey = isSandbox
        ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
        : (Deno.env.get('FLW_SECRET_KEY') ?? '');

      if (flwKey) {
        try {
          const verifyRes = await fetch(verifyUrl, { headers: { Authorization: `Bearer ${flwKey}` } });
          if (verifyRes.ok) {
            const verifyJson = (await verifyRes.json()) as {
              status?: string;
              data?: FlwVerifyData;
            };
            verified = verifyJson.data;
            if (verified) reading = readFlwVerify(verified);
          }
        } catch {
          // FLW verify unreachable: no reading, handled below.
        }
      }
    }

    const decision = decideWebhookApply(reading, txRef);
    if (decision.kind === 'retry') {
      // Nothing was read from Flutterwave, so nothing is known. Do not mark the payment failed and do
      // not acknowledge the job: the queue delivers it again, and the return page can still confirm.
      safeLog({ event: 'flw_webhook_no_reading', has_flw_id: Boolean(flwId), has_tx_ref: Boolean(txRef) });
      throw new Error('flutterwave_verify_unavailable');
    }
    if (decision.kind === 'ignore') {
      safeLog({ event: 'flw_webhook_ignored', reason: decision.reason });
      return;
    }

    // Same reading as verify-payment and reconcile.
    const { data: applied, error: payError } = await client.rpc(
      'service_apply_flutterwave_charge',
      applyArgs(decision.reading, decision.txRef, eventId),
    );
    if (payError) {
      throw new Error(payError.message ?? 'flutterwave_charge_apply_failed');
    }
    // A refusal (amount_mismatch, payment_not_found, flw_status_not_successful) used to vanish here.
    const result = (applied ?? {}) as { ok?: boolean; reason?: string };
    safeLog({ event: 'flw_webhook_applied', ok: result.ok === true, reason: result.reason ?? null, flw_status: decision.reading.status });
    if (result.ok === true) await notePayerCard((name, args) => client.rpc(name, args), decision.txRef, verified);
    // Money was taken and nothing was marked paid: keep it on the Health page and tell an admin.
    if (result.ok !== true && ['successful', 'completed'].includes(String(decision.reading.status))) {
      await client.rpc('service_record_payment_mismatch', { p_tx_ref: decision.txRef, p_reason: result.reason ?? 'refused' });
    }
  } else if (
    eventName === 'transfer.completed' ||
    eventName === 'transfer.failed'
  ) {
    // A transfer's final answer: the payout is paid once, or retried with a new reference.
    const transferRef = String(data.reference ?? '');
    const transferStatus = String(data.status ?? (eventName === 'transfer.failed' ? 'FAILED' : 'SUCCESSFUL'));
    if (transferRef) {
      const { error: transferError } = await client.rpc('service_payout_transfer_event', {
        p_reference: transferRef,
        p_status: transferStatus,
        p_provider_id: data.id != null ? String(data.id) : null,
      });
      if (transferError) throw new Error(transferError.message ?? 'payout_transfer_event_failed');
    }
  } else if (eventName.startsWith('refund.')) {
    // Only the refund id is taken from the message; the status is read from Flutterwave. A repeat changes nothing.
    const { data: providerSettings } = await client
      .from('payment_provider_settings')
      .select('sandbox')
      .eq('id', 'default')
      .maybeSingle();
    const key = (providerSettings?.sandbox ?? true)
      ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
      : (Deno.env.get('FLW_SECRET_KEY') ?? '');
    const outcome = await refundWebhook(
      {
        fetch,
        key,
        rpc: async (fn, args) => {
          const { data: out, error } = await client.rpc(fn, args);
          if (error) throw new Error(error.message);
          return out;
        },
      },
      payload,
    );
    safeLog({ event: 'flw_refund_webhook', outcome });
  } else {
    safeLog({ event: 'flw_unknown_event', eventName });
  }
}

Deno.serve(async (request) => {
  if (request.method === 'OPTIONS') {
    return new Response('ok', { status: 200, headers: corsHeaders(request) });
  }
  if (request.method !== 'POST' && request.method !== 'GET') {
    return json({ error: 'method_not_allowed' }, 405, request);
  }

  const url = new URL(request.url);
  const isHealth = url.searchParams.get('health') === '1';
  const isSyncTemplates = url.searchParams.get('sync_templates') === '1' && request.method === 'POST';
  const isTestSend = url.searchParams.get('test_send') === '1' && request.method === 'POST';

  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  const provided = request.headers.get('x-askalert-cron-secret');
  const auth = request.headers.get('authorization');
  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  let authorized =
    (cronSecret && provided === cronSecret) ||
    (serviceKey && auth === `Bearer ${serviceKey}`);

  let adminUserId: string | null = null;
  if (!authorized && (isHealth || isSyncTemplates || isTestSend)) {
    const adminCheck = await verifyAdminJwt(auth, supabaseUrl, serviceKey);
    if (adminCheck.ok) {
      authorized = true;
      adminUserId = adminCheck.userId;
    }
  }

  if (!authorized) {
    return json({ error: 'unauthorized' }, 401, request);
  }

  // The push events queue. The enqueue trigger on notifications posts here with ?push_events=1 (through call_edge_function) so an
  // allowlisted event goes out within seconds; every normal cycle below drains the same queue too. Authorised above.
  if (url.searchParams.get('push_events') === '1') {
    if (!supabaseUrl || !serviceKey) return json({ error: 'server_misconfigured' }, 500, request);
    const pushClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    try {
      return json({ ok: true, pushEvents: await drainPushEvents(pushClient, safeLog) }, 200, request);
    } catch (err) {
      const code = err instanceof Error ? err.message : 'push_event_error';
      safeLog({ event: 'push_event_drain_error', code: code.slice(0, 80) });
      return json({ ok: false, error: 'push_event_drain_error' }, 500, request);
    }
  }

  // The payment sweeper. The cron jobs 'reconcile-stuck-payments' and 'reconcile-processing-payments' post here
  // with ?reconcile=1 and ?reconcile_processing=1. Authorised above, so only the cron secret or the service key.
  if (url.searchParams.get('reconcile') === '1' || url.searchParams.get('reconcile_processing') === '1') {
    if (!supabaseUrl || !serviceKey) return json({ error: 'server_misconfigured' }, 500, request);
    const sweepClient = createClient(supabaseUrl, serviceKey, { auth: { persistSession: false, autoRefreshToken: false } });
    const { data: modeRow } = await sweepClient.from('payment_provider_settings').select('sandbox').eq('id', 'default').maybeSingle();
    const sandboxMode = modeRow?.sandbox ?? true;
    const sweepKey = sandboxMode
      ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
      : (Deno.env.get('FLW_SECRET_KEY') ?? '');
    if (!sweepKey) {
      safeLog({ event: 'sweep_no_key', sandbox: sandboxMode });
      return json({ ok: false, error: 'payments_not_configured' }, 503, request);
    }
    const result = await sweepStuckPayments({
      rpc: async (name, args) => {
        const r = await sweepClient.rpc(name, args);
        return { data: r.data, error: r.error ? { message: r.error.message } : null };
      },
      verifyByReference: async (txRef) => {
        const verifyUrl = verifyUrlFor('', txRef);
        if (!verifyUrl) return { ok: false, status: 0 };
        const res = await fetch(verifyUrl, { headers: { Authorization: `Bearer ${sweepKey}` } });
        if (!res.ok) return { ok: false, status: res.status };
        const j = (await res.json()) as { data?: FlwVerifyData };
        return { ok: true, status: res.status, data: j.data };
      },
      log: safeLog,
      confirmed: (txRef, data) => notePayerCard((name, args) => sweepClient.rpc(name, args), txRef, data),
    });
    return json({ ok: true, ...result }, 200, request);
  }

  if (isHealth) {
    const gate = await loadSendGateAndGraph();
    const graph = gate.graph;
    const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
    const client =
      supabaseUrl && serviceKey
        ? createClient(supabaseUrl, serviceKey, {
            auth: { persistSession: false, autoRefreshToken: false },
          })
        : null;

    let ops: Record<string, unknown> = {};
    if (client) {
      const since = new Date(Date.now() - 24 * 60 * 60 * 1000).toISOString();
      const [webhook, outboxFailed, outboxSent, dead] = await Promise.all([
        client
          .from('webhook_events')
          .select('received_at')
          .eq('source', 'whatsapp')
          .order('received_at', { ascending: false })
          .limit(1)
          .maybeSingle(),
        client
          .from('whatsapp_outbox')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'failed')
          .gte('created_at', since),
        client
          .from('whatsapp_outbox')
          .select('id', { count: 'exact', head: true })
          .eq('status', 'sent')
          .gte('created_at', since),
        client.from('job_dead_letters').select('id', { count: 'exact', head: true }),
      ]);
      ops = {
        lastWebhookAt: webhook.data?.received_at ?? null,
        outboxFailed24h: outboxFailed.count ?? 0,
        outboxSent24h: outboxSent.count ?? 0,
        deadLetterCount: dead.count ?? 0,
      };
    }

    if (!graph.accessToken || !graph.phoneNumberId) {
      return json({
        ok: false,
        version: BUILD_COMMIT,
        error: 'whatsapp_credentials_missing',
        rollout: {
          liveEnabled: gate.liveEnabled,
          replyMode: gate.replyMode,
          allowlistCount: gate.allowlist.length,
        },
        ops,
      }, 200, request);
    }
    const health = await getPhoneNumberHealth(graph);
    let templates: unknown = null;
    if (client) {
      const { data } = await client
        .from('whatsapp_templates')
        .select('name, status, last_synced_at, send_count, failure_count')
        .order('name');
      templates = data ?? [];
    }
    return json({
      ok: health.ok,
      version: BUILD_COMMIT,
      jobTypes: HANDLED_JOB_TYPES,
      health,
      rollout: {
        liveEnabled: gate.liveEnabled,
        replyMode: gate.replyMode,
        allowlistCount: gate.allowlist.length,
      },
      ops,
      templates,
    }, 200, request);
  }

  if (isSyncTemplates) {
    const wabaId = Deno.env.get('WHATSAPP_WABA_ID') ?? '';
    const token = Deno.env.get('WHATSAPP_ACCESS_TOKEN') ?? '';
    const graphVersion = Deno.env.get('WHATSAPP_GRAPH_VERSION') ?? 'v21.0';
    if (!wabaId || !token) {
      return json({ ok: false, error: 'waba_or_token_missing' }, 200, request);
    }
    if (!supabaseUrl || !serviceKey) {
      return json({ error: 'server_misconfigured' }, 500, request);
    }
    const client = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });
    // Every page of Meta's list, not only the first (Meta pages it; the old single request missed the rest).
    let metaError: string | null = null;
    const collected = await collectMetaTemplates(async (pageUrl: string) => {
      const res = await fetch(pageUrl, { headers: { Authorization: `Bearer ${token}` } });
      const body = (await res.json().catch(() => null)) as {
        data?: Array<{ name?: string; language?: string; status?: string; id?: string; rejected_reason?: string }>;
        paging?: { next?: string };
        error?: { message?: string };
      } | null;
      if (!res.ok) {
        metaError = body?.error?.message ?? 'meta_sync_failed';
        return {};
      }
      return body ?? {};
    }, `https://graph.facebook.com/${graphVersion}/${wabaId}/message_templates?fields=${META_TEMPLATE_FIELDS}&limit=100`);
    if (metaError) return json({ ok: false, error: metaError }, 200, request);
    const patches = parseMetaTemplateSync(collected.nodes);
    // Only rows that exist are counted as updated; a Meta template with no registry row is reported by name instead.
    const { data: registryRows } = await client.from('whatsapp_templates').select('name, language_code');
    const registry = (registryRows ?? []).map((r: { name: string; language_code: string }) => ({ name: String(r.name), languageCode: String(r.language_code) }));
    const unregistered = unregisteredTemplateNames(patches, registry);
    // Keeps every live text, category, button and variable style, and sets our statuses. A changed category stops the template.
    const { data: updated, error: saveError } = await client.rpc('record_live_templates', { p_rows: parseLiveTemplates(collected.nodes), p_complete: collected.complete });
    if (saveError) return json({ ok: false, error: 'live_templates_not_saved' }, 200, request);
    return json({ ok: true, updated, patches: patches.length, pages: collected.pages, complete: collected.complete, unregistered }, 200, request);
  }

  if (isTestSend) {
    if (!supabaseUrl || !serviceKey) {
      return json({ ok: false, error: 'server_misconfigured' }, 500, request);
    }
    const payload = (await request.json().catch(() => null)) as {
      templateName?: string;
      toPhoneE164?: string;
      variables?: Record<string, string>;
      windowOverride?: 'inside_24h' | 'outside_24h';
      marketingOptIn?: boolean;
      buttonValue?: string;
    } | null;

    const templateName = String(payload?.templateName ?? '').trim();
    const rawPhone = String(payload?.toPhoneE164 ?? '').trim();
    const digits = rawPhone.replace(/\D/g, '');
    const windowOverride =
      payload?.windowOverride === 'inside_24h' ? 'inside_24h' : 'outside_24h';
    const variables =
      payload?.variables && typeof payload.variables === 'object' ? payload.variables : {};

    if (!templateName || digits.length < 10 || digits.length > 15) {
      return json({ ok: false, error: 'invalid_test_send_input' }, 400, request);
    }

    const client = createClient(supabaseUrl, serviceKey, {
      auth: { persistSession: false, autoRefreshToken: false },
    });

    const { data: tplRow, error: tplErr } = await client
      .from('whatsapp_templates')
      .select('*')
      .eq('name', templateName)
      .eq('language_code', 'en')
      .maybeSingle();

    if (tplErr || !tplRow) {
      return json({ ok: false, error: 'template_not_found' }, 404, request);
    }

    const plan = planTemplateTestSend({
      template: {
        name: String(tplRow.name),
        languageCode: String(tplRow.language_code ?? 'en'),
        category: tplRow.category === 'MARKETING' ? 'MARKETING' : 'UTILITY',
        body: String(tplRow.body ?? ''),
        variableNames: Array.isArray(tplRow.variable_names)
          ? tplRow.variable_names.map((v: unknown) => String(v))
          : [],
        buttons: parseTemplateButtons(tplRow.buttons),
        exampleValues:
          tplRow.example_values && typeof tplRow.example_values === 'object'
            ? (tplRow.example_values as Record<string, string>)
            : {},
        audience:
          tplRow.audience === 'vendor' || tplRow.audience === 'both'
            ? tplRow.audience
            : 'buyer',
        notificationEvent: tplRow.notification_event
          ? String(tplRow.notification_event)
          : null,
        status: String(tplRow.status ?? 'draft') as
          | 'draft'
          | 'submitted'
          | 'approved'
          | 'rejected'
          | 'paused'
          | 'disabled',
      },
      variables,
      windowOverride,
      marketingOptIn: Boolean(payload?.marketingOptIn),
      buttonValue: typeof payload?.buttonValue === 'string' ? payload.buttonValue : undefined,
    });

    if (!plan.ok) {
      return json(
        {
          ok: false,
          error: plan.error,
          renderedText: plan.renderedText,
          simulatedLastInboundAt: plan.simulatedLastInboundAt,
          estimatedCostMinor: plan.estimatedCostMinor,
          currency: plan.currency,
          deliveryStatus: 'blocked',
        },
        200,
        request,
      );
    }

    const gate = await loadSendGateAndGraph();
    const allowlisted =
      gate.replyMode === 'live' || gate.allowlist.includes(digits);

    if (!allowlisted) {
      return json(
        {
          ok: false,
          error: 'recipient_not_allowlisted',
          mode: plan.mode,
          renderedText: plan.renderedText,
          simulatedLastInboundAt: plan.simulatedLastInboundAt,
          estimatedCostMinor: plan.estimatedCostMinor,
          currency: plan.currency,
          deliveryStatus: 'blocked_allowlist',
        },
        200,
        request,
      );
    }

    if (!gate.liveEnabled || gate.replyMode === 'shadow' || gate.replyMode === 'off') {
      return json(
        {
          ok: true,
          mode: plan.mode,
          renderedText: plan.renderedText,
          simulatedLastInboundAt: plan.simulatedLastInboundAt,
          estimatedCostMinor: plan.estimatedCostMinor,
          currency: plan.currency,
          deliveryStatus: 'shadow_dry_run',
          providerWamid: null,
          reason: plan.reason,
        },
        200,
        request,
      );
    }

    if (!gate.graph.accessToken || !gate.graph.phoneNumberId) {
      return json(
        {
          ok: false,
          error: 'whatsapp_credentials_missing',
          mode: plan.mode,
          renderedText: plan.renderedText,
          simulatedLastInboundAt: plan.simulatedLastInboundAt,
          estimatedCostMinor: plan.estimatedCostMinor,
          currency: plan.currency,
          deliveryStatus: 'failed',
        },
        200,
        request,
      );
    }

    // The bundle is JavaScript, so its result shapes are written out here.
    const cta = (plan as { cta?: { displayText: string; url: string } }).cta;
    const built = (
      plan.mode === 'free_form'
        ? cta
          ? buildCtaUrlMessage(digits, plan.renderedText, cta.displayText, cta.url)
          : buildTextMessage(digits, plan.renderedText)
        : buildTemplateMessage(
            digits,
            String(tplRow.name),
            String(tplRow.language_code ?? 'en'),
            plan.components,
          )
    ) as { ok: boolean; error?: string; payload?: unknown };

    if (!built.ok) {
      return json(
        {
          ok: false,
          error: built.error,
          mode: plan.mode,
          renderedText: plan.renderedText,
          simulatedLastInboundAt: plan.simulatedLastInboundAt,
          estimatedCostMinor: plan.estimatedCostMinor,
          currency: plan.currency,
          deliveryStatus: 'failed',
        },
        200,
        request,
      );
    }

    const sendRes = (await postWhatsAppGraph(gate.graph, built.payload as never)) as {
      ok: boolean;
      wamid?: string;
      errorCode?: string;
      errorMessage?: string;
    };

    // Record usage cost in usage_events (non-fatal) and update template counters.
    try {
      await client.from('usage_events').insert({
        user_id: adminUserId,
        kind: plan.mode === 'template' ? 'wa_template' : 'wa_service',
        units: 1,
        est_cost_minor: plan.estimatedCostMinor,
      });
    } catch {
      // Non-fatal if usage_events schema differs in an older environment.
    }

    if (sendRes.ok) {
      await client
        .from('whatsapp_templates')
        .update({ send_count: Number(tplRow.send_count ?? 0) + 1 })
        .eq('id', tplRow.id);
      safeLog({
        event: 'template_test_send_ok',
        templateName,
        mode: plan.mode,
        windowOverride,
        costMinor: plan.estimatedCostMinor,
      });
      return json(
        {
          ok: true,
          mode: plan.mode,
          renderedText: plan.renderedText,
          simulatedLastInboundAt: plan.simulatedLastInboundAt,
          estimatedCostMinor: plan.estimatedCostMinor,
          currency: plan.currency,
          deliveryStatus: 'accepted_by_meta',
          providerWamid: sendRes.wamid ?? null,
          reason: plan.reason,
        },
        200,
        request,
      );
    }

    await client
      .from('whatsapp_templates')
      .update({ failure_count: Number(tplRow.failure_count ?? 0) + 1 })
      .eq('id', tplRow.id);

    safeLog({
      event: 'template_test_send_failed',
      templateName,
      mode: plan.mode,
      windowOverride,
      errorCode: sendRes.errorCode ?? 'graph_error',
    });
    return json(
      {
        ok: false,
        error: sendRes.errorMessage ?? sendRes.errorCode ?? 'graph_send_failed',
        mode: plan.mode,
        renderedText: plan.renderedText,
        simulatedLastInboundAt: plan.simulatedLastInboundAt,
        estimatedCostMinor: plan.estimatedCostMinor,
        currency: plan.currency,
        deliveryStatus: 'failed',
        providerWamid: null,
      },
      200,
      request,
    );
  }

  if (!supabaseUrl || !serviceKey) {
    return json({ error: 'server_misconfigured' }, 500, request);
  }

  const client = createClient(supabaseUrl, serviceKey, {
    auth: { persistSession: false, autoRefreshToken: false },
  });
  await syncReplyReach(client as never, await loadWhatsAppConfig());

  const { data: rows, error } = await client.rpc('claim_askalert_jobs', {
    p_batch_size: BATCH_SIZE,
    p_vt_seconds: 60,
  });

  let processed = 0;
  let deadLettered = 0;
  let whatsapp = 0;
  let claimed = 0;

  if (error) {
    const fallback = await client.rpc('process_askalert_job_batch', {
      p_batch_size: BATCH_SIZE,
      p_max_attempts: MAX_ATTEMPTS,
    });
    await raiseJobAlert(client, 'askalert_jobs', 'claim_failed');
    if (fallback.error) {
      const desk = await runDeskMaintenance(client as never);
      return json(
        {
          ok: false,
          error: 'batch_rpc_unavailable',
          code: error.code,
          hint: 'Apply migrations including claim_askalert_jobs',
          desk,
        },
        200,
      );
    }
  } else {
    const jobs = (rows ?? []) as Array<{
      msg_id: number;
      message: Record<string, unknown>;
    }>;
    claimed = jobs.length;
    // Reads the newest published catalog and areas before any list is built.
    if (jobs.length > 0) {
      await syncCatalogForWhatsApp(client as never);
      // Read every time: a switch must take effect at once. A failed read keeps the last one (at start: off).
      await syncServiceSwitches(client as never).catch(() => undefined);
    }
    const config = await loadWhatsAppConfig();
    const store: ReturnType<typeof createSupabaseWhatsAppStore> & { booking?: unknown; bank?: unknown; signIn?: unknown } =
      createSupabaseWhatsAppStore(client as never, safeLog);
    store.signIn = signInHook(client as never);
    // Prompt 134: booking buttons. Without the signing secret no booking button is ever accepted.
    const bookingSecret = Deno.env.get('BOOKING_BUTTON_SECRET') ?? '';
    if (bookingSecret) {
      store.booking = {
        secret: bookingSecret,
        siteUrl: config.siteUrl,
        fees: async (paymentId: string) => {
          const { data } = await client.rpc('get_payment_processing', { p_payment_id: paymentId });
          const options = (data as { options?: { group: string; total_minor: number; refund_line?: string | null }[] } | null)?.options ?? [];
          const local = options.find((o) => o.group === 'local');
          if (!local) return null;
          return { localTotalMinor: local.total_minor, internationalTotalMinor: options.find((o) => o.group === 'international')?.total_minor ?? null, refundLine: local.refund_line ?? null };
        },
        apply: async (input: {
          userId: string; bookingId: string; action: string; stateVersion: number; tokenHash: string;
          input?: Record<string, unknown>;
        }) => {
          const { data, error } = await client.rpc('booking_wa_apply', {
            p_user_id: input.userId,
            p_booking_id: input.bookingId,
            p_action: input.action,
            p_state_version: input.stateVersion,
            p_token_hash: input.tokenHash,
            p_input: input.input ?? {},
          });
          if (error || !data) return { status: 'error', code: 'failed' };
          return data;
        },
        quote: {
          options: async (userId: string, leadId: string) => {
            const { data, error } = await client.rpc('booking_wa_quote_options', { p_user_id: userId, p_lead_id: leadId });
            if (error || !data) return { status: 'error', code: 'failed' };
            return data;
          },
          send: async (input: { userId: string; leadId: string; type: string; amountMinor: number; breakdown: Record<string, unknown>; tokenHash: string }) => {
            const { data, error } = await client.rpc('booking_wa_send_quote', {
              p_user_id: input.userId,
              p_lead_id: input.leadId,
              p_type: input.type,
              p_amount_minor: input.amountMinor,
              p_breakdown: input.breakdown,
              p_token_hash: input.tokenHash,
            });
            if (error || !data) return { status: 'error', code: 'failed' };
            return data;
          },
        },
      };
    }
    store.bank = createBankDeps(client, safeLog, config.siteUrl);
    const claude = createClaudeFreeTextClient(client as never);
    const gateForMedia = await loadSendGateAndGraph();
    const mediaRuntime =
      gateForMedia.graph.accessToken && gateForMedia.graph.phoneNumberId
        ? createWhatsAppMediaRuntime(client as never, gateForMedia.graph, (userId) =>
            store.loadPlanState(userId),
            await loadMediaConfig(client as never),
          )
        : null;

    const scans: Promise<void>[] = [];

    for (const job of jobs) {
      const message = job.message ?? {};
      const jobType = String(message.type ?? '');
      const attempts = Number(message.attempts ?? 0) + 1;
      const payloadWithAttempts = { ...message, attempts };

      try {
        if (jobType === 'webhook_event' && message.source === 'whatsapp') {
          const eventIds = Array.isArray(message.eventIds)
            ? (message.eventIds as string[])
            : [];
          const result = await processWhatsAppWebhookJob({
            config,
            payload: message.payload,
            eventIds,
            store,
            claude,
            media: config.mediaDownload ? mediaRuntime : null,
          });

          if (result.deadLetter) {
            await giveUpJob(client, job.msg_id, payloadWithAttempts, result.errorCode ?? 'whatsapp_process_failed', attempts);
            deadLettered += 1;
          } else if (!result.ok && attempts >= MAX_ATTEMPTS) {
            await giveUpJob(client, job.msg_id, payloadWithAttempts, result.errorCode ?? 'whatsapp_process_failed', attempts);
            deadLettered += 1;
          } else if (!result.ok) {
            await requeueJob(client, job.msg_id, payloadWithAttempts);
            safeLog({ event: 'whatsapp_retry', attempts, code: result.errorCode });
          } else {
            await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
            processed += 1;
            whatsapp += 1;
          }
        } else if (jobType === 'webhook_event') {
          const source = String(message.source ?? '');
          if (source === 'flutterwave') {
            await handleFlutterwaveWebhookJob(client as never, message);
          } else {
            await raiseJobAlert(client, `webhook_${source}`, 'event_not_handled');
          }
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else if (
          jobType === 'mission_tick' ||
          jobType === 'mission_nudge' ||
          jobType === 'mission_expire'
        ) {
          const { data: missionResult, error: missionError } = await client.rpc(
            'process_mission_job',
            { p_payload: message },
          );
          if (
            missionError ||
            (missionResult && (missionResult as { ok?: boolean }).ok === false)
          ) {
            throw new Error(missionError?.message ?? 'mission_job_failed');
          }
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else if (jobType === 'buyer_feedback_tick') {
          const { error: feedbackError } = await client.rpc(
            'request_run_shortlist_reminders',
            {},
          );
          if (feedbackError) {
            throw new Error(feedbackError.message ?? 'buyer_feedback_tick_failed');
          }
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else if (jobType === 'scan_vendor_document' || jobType === 'scan_visit_photo' || jobType === 'scan_case_photo') {
          // A stopped scanner takes a while to wake. The scan runs beside the other jobs, with its
          // queue message hidden until it is finished.
          const { error: holdError } = await client.rpc('extend_askalert_job', {
            p_msg_id: job.msg_id,
            p_vt_seconds: SCAN_HOLD_SECONDS,
          });
          if (holdError) throw new Error('extend_job_failed');
          scans.push(
            runScanJob(client, job.msg_id, jobType, message, payloadWithAttempts, attempts),
          );
          processed += 1;
        } else if (jobType === 'delete_visit_photo') {
          await runDeleteVisitPhotoJob(client as never, String(message.check_id ?? ''));
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else if (jobType === 'process_avatar') {
          const avatarId = String(message.avatar_id ?? '');
          if (!avatarId) throw new Error('process_avatar_missing_id');
          const outcome = await runProcessAvatarJob(client, avatarId);
          if (outcome.state === 'retry') {
            throw new Error(outcome.reason ?? 'process_avatar_retry');
          }
          safeLog({
            event: 'process_avatar',
            state: outcome.state,
            reason: outcome.reason,
            avatar_id: avatarId.slice(0, 8),
          });
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else if (jobType === 'request_second_wave') {
          const reqId = String(message.requestId ?? '');
          if (!reqId) throw new Error('request_second_wave_missing_request_id');
          const { error: waveErr } = await client.rpc('request_run_second_wave', {
            p_request_id: reqId,
          });
          if (waveErr) throw new Error(waveErr.message ?? 'request_second_wave_failed');
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else if (jobType === 'request_escalate' || jobType === 'request_nudge') {
          // 6 hours: an admin alert when the request is still open with no quote. 42 hours: an in-app notice to the buyer
          // under the same test. Each is done once however many times the job runs.
          const reqId = String(message.requestId ?? '');
          if (!reqId) throw new Error(jobType + '_missing_request_id');
          const { error: timerErr } = await client.rpc(
            jobType === 'request_escalate' ? 'request_run_escalate' : 'request_run_nudge',
            { p_request_id: reqId },
          );
          if (timerErr) throw new Error(timerErr.message ?? jobType + '_failed');
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else if (jobType === 'payment_reminder') {
          // 30 minutes and 24 hours after a booking is chosen: a reminder if it is still unpaid. Does nothing once paid,
          // skipped or cancelled, and is safe to run twice.
          const reqId = String(message.requestId ?? '');
          if (!reqId) throw new Error('payment_reminder_missing_request_id');
          const idOrNull = (value: unknown) => (typeof value === 'string' && value ? value : null);
          const { error: remErr } = await client.rpc('payment_reminder_run', {
            p_request_id: reqId,
            p_booking_id: idOrNull(message.bookingId),
            p_inspection_booking_id: idOrNull(message.inspectionBookingId),
            p_which: String(message.which ?? '30m').slice(0, 8),
          });
          if (remErr) throw new Error(remErr.message ?? 'payment_reminder_failed');
          await client.rpc('ack_askalert_job', { p_msg_id: job.msg_id });
          processed += 1;
        } else {
          throw new Error('unknown_job_type');
        }
      } catch (err) {
        const code = err instanceof Error ? err.message : 'job_error';
        safeLog({ event: 'job_error', code: code.slice(0, 80), attempts });
        if (code === 'unknown_job_type') {
          // Probably a type enqueued by a migration that is live before this function is. Say so loudly, keep the job,
          // and hide it for a while instead of counting an attempt: it must still be there once the type is deployed.
          safeLog({ event: 'unknown_job_type', type: jobType.slice(0, 60), handled: HANDLED_JOB_TYPES.length });
          await raiseJobAlert(client, 'askalert_jobs', 'unknown_job_type');
          await client.rpc('extend_askalert_job', { p_msg_id: job.msg_id, p_vt_seconds: UNKNOWN_TYPE_RETRY_SECONDS });
          continue;
        }
        if (attempts >= MAX_ATTEMPTS) {
          await giveUpJob(client, job.msg_id, payloadWithAttempts, code, attempts);
          deadLettered += 1;
        } else {
          await requeueJob(client, job.msg_id, payloadWithAttempts);
        }
      }
    }

    // Answer now and let the scans finish afterwards.
    if (scans.length > 0) {
      const all = Promise.all(scans);
      if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(all);
      else await all;
    }
  }

  // Prompt 52: drain WhatsApp outbox (send / shadow / skip)
  let outbox: unknown = null;
  let drainAgain: (() => Promise<unknown>) | null = null;
  try {
    const gate = await loadSendGateAndGraph();
    const { data: userIdSend } = await client.from('feature_switches').select('enabled').eq('key', 'whatsapp_bsuid_send').maybeSingle();
    const outboxStore = createSupabaseOutboxStore(
      client as never, safeLog,
      userIdSend?.enabled === true ? (sealed) => openWhatsAppUserId(sealed, phoneHashSecret()) : undefined,
    );
    const outboundMedia =
      gate.graph.accessToken && gate.graph.phoneNumberId
        ? createWhatsAppMediaRuntime(client as never, gate.graph, async () => null, await loadMediaConfig(client as never))
        : null;
    const sendingStore = outboundMedia
      ? { ...outboxStore, preparePayload: (row: { payload: Record<string, unknown> }) => outboundMedia.preparePayload(row) }
      : outboxStore;
    if (gate.graph.accessToken && gate.graph.phoneNumberId) {
      drainAgain = () => processWhatsAppOutboxBatch(sendingStore, {
        liveEnabled: gate.liveEnabled,
        replyMode: gate.replyMode,
        allowlist: gate.allowlist,
        graph: gate.graph,
      });
      outbox = await drainAgain();
    } else {
      outbox = { skipped: true, reason: 'whatsapp_credentials_missing' };
    }
  } catch (err) {
    const code = err instanceof Error ? err.message : 'outbox_error';
    safeLog({ event: 'outbox_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'whatsapp_outbox', 'drain_error');
    outbox = { ok: false, error: code.slice(0, 120) };
  }

  // Prompt 100: drain buyer quote update deliveries (push / WA / email).
  let buyerDeliveries: unknown = null;
  try {
    buyerDeliveries = await drainBuyerUpdateDeliveries(client, safeLog);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'buyer_delivery_error';
    safeLog({ event: 'buyer_delivery_drain_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'buyer_update_deliveries', 'drain_error');
    buyerDeliveries = { ok: false, error: code.slice(0, 120) };
  }

  // Push for allowlisted events (vendor and the added buyer events), through the same shared gate as the buyer drain.
  let pushEvents: unknown = null;
  try {
    pushEvents = await drainPushEvents(client, safeLog);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'push_event_error';
    safeLog({ event: 'push_event_drain_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'push_events', 'drain_error');
    pushEvents = { ok: false, error: code.slice(0, 120) };
  }

  // Prompt 134: booking events to WhatsApp (buttons inside the window, template outside).
  let bookingWhatsApp: unknown = null;
  try {
    bookingWhatsApp = await drainBookingWhatsApp(client, safeLog, SITE_URL);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'booking_wa_error';
    safeLog({ event: 'booking_wa_drain_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'booking_wa', 'drain_error');
    bookingWhatsApp = { ok: false, error: code.slice(0, 120) };
  }

  // Plan reminders and purchase receipts by email.
  let planEmails: unknown = null;
  try {
    planEmails = await drainPlanEmails(client, SITE_URL);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'plan_email_error';
    safeLog({ event: 'plan_email_drain_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'plan_emails', 'drain_error');
    planEmails = { ok: false, error: code.slice(0, 120) };
  }

  // Emails that staff wrote in Admin, Mail.
  let staffMail: unknown = null;
  try {
    staffMail = await drainStaffMail(client, SITE_URL);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'staff_mail_error';
    safeLog({ event: 'staff_mail_drain_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'staff_mail', 'drain_error');
    staffMail = { ok: false, error: code.slice(0, 120) };
  }

  // New, moved and removed posts, told to Bing while staff saved a key. Never in the way of anything else.
  await pingIndex(client, SITE_URL).catch(() => safeLog({ event: 'index_ping_error', code: 'not_sent' }));

  // Push notices for staff. They are in the bell either way.
  await drainAdminPush(client as never, (name) => Deno.env.get(name)).catch(() => safeLog({ event: 'admin_push_error', code: 'not_sent' }));

  // Safety alerts to vendors (payout account changed).
  let vendorAlerts: unknown = null;
  try {
    vendorAlerts = await drainVendorAlerts(client, safeLog);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'vendor_alert_error';
    safeLog({ event: 'vendor_alert_drain_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'vendor_alerts', 'drain_error');
    vendorAlerts = { ok: false, error: code.slice(0, 120) };
  }

  // Admin decisions on a bank account the vendor sent on WhatsApp.
  let bankDecisions: unknown = null;
  try {
    bankDecisions = await drainBankDecisions(client, safeLog);
  } catch (err) {
    safeLog({ event: 'bank_decision_drain_error', code: (err instanceof Error ? err.message : 'error').slice(0, 80) });
    await raiseJobAlert(client, 'bank_decisions', 'drain_error');
  }

  // Payouts by transfer (only while the staged path is allowed; otherwise nothing is claimed).
  let payoutTransfers: unknown = null;
  try {
    payoutTransfers = await runPayoutTransfers(client, safeLog);
    await runPayoutStatusChecks(client, safeLog);
  } catch (err) {
    const code = err instanceof Error ? err.message : 'payout_transfer_error';
    safeLog({ event: 'payout_transfer_run_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'payout_transfers', 'drain_error');
    payoutTransfers = { ok: false, error: code.slice(0, 120) };
  }

  const desk = await runDeskMaintenance(client as never);
  const failedSteps = Object.entries(desk).filter(([, v]) => (v as { ok?: boolean } | null)?.ok === false);
  for (const [step] of failedSteps) await raiseJobAlert(client, 'desk_maintenance', `${step}_failed`);

  // The Health page reads this: the worker got to the end.
  await client.rpc('service_heartbeat', { p_name: 'process-jobs' });

  // Chat messages in their seconds to cancel: this run waits for them after it has answered.
  if (drainAgain) {
    const held = sendHeldRelays({
      drain: drainAgain,
      nextDue: async () => {
        const { data, error } = await client.rpc('whatsapp_relay_next_due');
        return error || typeof data !== 'number' ? null : data;
      },
    }).catch(() => safeLog({ event: 'held_relays_error' }));
    if (typeof EdgeRuntime !== 'undefined') EdgeRuntime.waitUntil(held);
    else await held;
  }

  return json({
    ok: true,
    processed,
    deadLettered,
    whatsapp,
    claimed,
    outbox,
    buyerDeliveries,
    pushEvents,
    bookingWhatsApp,
    planEmails,
    staffMail,
    vendorAlerts,
    payoutTransfers,
    bankDecisions,
    desk,
  });
});
