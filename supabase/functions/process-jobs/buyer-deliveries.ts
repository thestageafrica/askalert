/**
 * Prompt 100: drain buyer_update_deliveries for quote milestones.
 * Enqueues WhatsApp outbox rows, invokes send-push, and emails as fallback.
 */
import {
  buildBuyerQuoteCardPayload,
  buyerQuoteOutboxPayload,
  decideBuyerQuoteDelivery,
  isAllowlisted,
  isHeldByQuietHours,
  parseReplyMode,
} from './whatsapp-outbound-bundle.js';

import { raiseJobAlert } from './job-alert.ts';
import { pilotAllowlist } from './pilot-allowlist.ts';
import { VENDOR_OFFER_TEMPLATE, vendorOfferTemplateBlock, vendorOfferTemplateValues } from './vendor-offer-template.ts';
import { publicSiteUrl } from '../_shared/auth-email/confirmation-url.ts';
import { EmailRenderError } from '../_shared/auth-email/email.ts';
import { renderBuyerNoticeEmail } from '../_shared/auth-email/notices.ts';
import { ResendEmailProvider } from '../_shared/auth-email/providers/resend.ts';
import {
  QUOTE_MOMENT_MILESTONES,
  decideQuoteMomentEmail,
  effectiveMilestone,
  type OtherEmailDelivery,
} from '../_shared/auth-email/quote-moment.ts';
import { NOT_BRANDED, sendEmail as sendBrandedEmail } from '../_shared/auth-email/send.ts';
import { resolveNotificationSender } from '../_shared/auth-email/senders.ts';
import { ageInMinutes, callSendPush, classifyPushResponse, decidePush } from '../_shared/push-gate.ts';
import { loadGlobalSwitches, type GlobalSwitches } from '../_shared/global-switches.ts';
import {
  PREF_OFF,
  checkNotificationPref,
  isQuietExempt,
  unsubscribeFor,
  type PrefVerdict,
} from '../_shared/notification-prefs.ts';

// deno-lint-ignore no-explicit-any
type JobClient = any;

type ClaimedDelivery = {
  id: string;
  request_id: string;
  buyer_user_id: string | null;
  milestone: string;
  channel: string;
  title: string;
  body: string;
  payload: Record<string, unknown>;
  notification_id: string | null;
  attempt_count: number;
  buyer_phone: string | null;
  buyer_name: string | null;
  buyer_email: string | null;
  request_ref: string | null;
  whatsapp_identity_id: string | null;
  last_inbound_at: string | null;
  opted_out_at: string | null;
  preferences: {
    channels_by_event?: Record<string, string[]>;
    quiet_hours?: { startHour?: number; endHour?: number };
  } | null;
  quote_options: Array<Record<string, unknown>>;
  free_nudge_used: boolean;
  created_at?: string;
  /** Set by the drain: the notice is one quiet hours never hold (see isQuietExempt). */
  quiet_exempt?: boolean;
  /** Set by the drain: the global switches read for this run (quiet hours per channel, staged wording). */
  switches?: GlobalSwitches;
};

export type BuyerDeliveryDrainResult = {
  claimed: number;
  sent: number;
  skipped: number;
  failed: number;
  held: number;
};

type SafeLog = (fields: Record<string, unknown>) => void;

function siteUrl(): string {
  return publicSiteUrl(Deno.env.get('EMAIL_SITE_URL') ?? Deno.env.get('NEXT_PUBLIC_SITE_URL'));
}

function logoUrl(): string {
  return (
    Deno.env.get('EMAIL_LOGO_URL') ??
    Deno.env.get('NEXT_PUBLIC_EMAIL_LOGO_URL') ??
    `${siteUrl()}/brand/askalert-logo-email.png`
  );
}

/**
 * One email per moment. Six milestones can email when a quote arrives (first_quote, vendor_offer, updated_quote,
 * negotiation_update, quotes_ready, shortlist_ready); the buyer gets the highest-priority one inside the window, see
 * quote-moment.ts. Reads only the request's other email rows. A failed read does not block the email.
 */
async function sameMomentNote(client: JobClient, row: ClaimedDelivery): Promise<'same_moment' | null> {
  const milestone = effectiveMilestone(row.milestone, row.payload);
  if (!(QUOTE_MOMENT_MILESTONES as readonly string[]).includes(milestone)) return null;
  try {
    const { data } = await client
      .from('buyer_update_deliveries')
      .select('id, milestone, status, created_at, payload')
      .eq('request_id', row.request_id)
      .eq('channel', 'email')
      .in('milestone', [...QUOTE_MOMENT_MILESTONES]);
    const others: OtherEmailDelivery[] = (Array.isArray(data) ? data : []).map((d: Record<string, unknown>) => ({
      id: String(d.id),
      milestone: effectiveMilestone(String(d.milestone), (d.payload ?? null) as Record<string, unknown> | null),
      status: String(d.status),
      createdAt: String(d.created_at),
    }));
    const decision = decideQuoteMomentEmail({ id: row.id, milestone, createdAt: new Date().toISOString() }, others);
    return decision.send ? null : decision.note;
  } catch {
    return null;
  }
}

/** The claim's current status code, so the claim update can say what changed. Codes only, never claim text. */
async function loadClaimStatus(client: JobClient, claimId: unknown): Promise<string | null> {
  if (typeof claimId !== 'string' || !/^[0-9a-f-]{36}$/i.test(claimId)) return null;
  try {
    const { data } = await client.from('claims').select('status').eq('id', claimId).maybeSingle();
    return typeof data?.status === 'string' ? data.status : null;
  } catch {
    return null;
  }
}

/** The soonest end of a live quote on this request, for the shortlist reminder. Null when none is known. */
async function loadQuoteValidUntil(client: JobClient, requestId: string): Promise<string | null> {
  try {
    const { data } = await client
      .from('quotes')
      .select('valid_until')
      .eq('request_id', requestId)
      .in('status', ['sent', 'viewed', 'countered'])
      .not('valid_until', 'is', null)
      .order('valid_until', { ascending: true })
      .limit(1);
    const value = Array.isArray(data) ? data[0]?.valid_until : null;
    return typeof value === 'string' ? value : null;
  } catch {
    return null;
  }
}

/** The buyer's own request title for the summary line. Nothing else from the request is read. */
async function loadRequestTitle(client: JobClient, requestId: string): Promise<string | null> {
  try {
    const { data } = await client.from('requests').select('need_payload').eq('id', requestId).maybeSingle();
    const title = data?.need_payload?.title;
    return typeof title === 'string' && title.trim() ? title.trim().slice(0, 120) : null;
  } catch {
    return null;
  }
}

function formatNaira(amountMinor: number): string {
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    maximumFractionDigits: 0,
  }).format(amountMinor / 100);
}

function asClaimed(raw: unknown): ClaimedDelivery[] {
  if (!Array.isArray(raw)) return [];
  return raw.filter((row): row is ClaimedDelivery => {
    if (!row || typeof row !== 'object') return false;
    const r = row as Record<string, unknown>;
    return typeof r.id === 'string' && typeof r.channel === 'string';
  });
}

/**
 * Held for quiet hours? The shared gate decides (the channel's global switch, the exemptions, then the person's own hours).
 * In-app is never held. The drain sets quiet_exempt for payment due, booking confirmed, check-in code, visit reminders and a
 * request the buyer is working on.
 */
function heldByQuietHours(row: ClaimedDelivery, exempt: boolean = row.quiet_exempt === true): boolean {
  if (row.channel !== 'whatsapp' && row.channel !== 'push' && row.channel !== 'email') return false;
  return isHeldByQuietHours({
    channel: row.channel,
    switches: row.switches?.quiet,
    quietHours: row.preferences?.quiet_hours,
    exempt,
  });
}

function minutesUntilQuietEnd(prefs: ClaimedDelivery['preferences']): number {
  const endHour = Number(prefs?.quiet_hours?.endHour ?? 7);
  const now = new Date(
    new Date().toLocaleString('en-US', { timeZone: 'Africa/Lagos' }),
  );
  const end = new Date(now);
  end.setHours(endHour, 0, 0, 0);
  if (end <= now) end.setDate(end.getDate() + 1);
  return Math.max(15, Math.ceil((end.getTime() - now.getTime()) / 60_000));
}

async function finish(
  client: JobClient,
  id: string,
  status: 'sent' | 'failed' | 'skipped' | 'queued',
  reason?: string,
  holdMinutes?: number | null,
  extra?: Record<string, unknown>,
): Promise<void> {
  await client.rpc('finish_buyer_update_delivery', {
    p_id: id,
    p_status: status,
    p_reason: reason ?? null,
    p_hold_minutes: holdMinutes ?? null,
    p_extra: extra ?? {},
  });
}

/**
 * The number the message will be sent to: the WhatsApp identity's, the same one the send gate checks. The account phone
 * on the profile can be written differently (or be another number), so it is only the fallback.
 */
async function deliveryPhone(client: JobClient, row: ClaimedDelivery): Promise<string> {
  if (row.whatsapp_identity_id) {
    const { data } = await client
      .from('whatsapp_identities')
      .select('phone_e164')
      .eq('id', row.whatsapp_identity_id)
      .maybeSingle();
    const phone = data && typeof data.phone_e164 === 'string' ? data.phone_e164.trim() : '';
    if (phone) return phone;
  }
  return row.buyer_phone ?? '';
}

async function consumeWhatsApp(
  client: JobClient,
  userId: string,
  action: 'send_whatsapp_service' | 'send_whatsapp_template',
  idempotencyKey: string,
): Promise<{ allowed: boolean }> {
  const { data, error } = await client.rpc('consume_entitlement', {
    p_user_id: userId,
    p_mode: 'buyer',
    p_action: action,
    p_context: { source: 'buyer_quote_notify' },
    p_idempotency_key: idempotencyKey,
  });
  if (error) return { allowed: false };
  const outcome =
    data && typeof data === 'object' && 'outcome' in data
      ? String((data as { outcome?: string }).outcome)
      : 'allow';
  return { allowed: outcome !== 'block' };
}

function quoteOptionsFromRow(row: ClaimedDelivery) {
  return (row.quote_options ?? []).map((opt) => ({
    quoteId: String(opt.quoteId ?? ''),
    vendorFirstName: String(opt.vendorFirstName ?? 'Vendor'),
    amountMinor: Number(opt.amountMinor ?? 0),
    currency: String(opt.currency ?? 'NGN'),
    rating: opt.rating == null ? null : Number(opt.rating),
    slotLabel: opt.slotLabel == null ? null : String(opt.slotLabel),
    reason: opt.reason == null ? null : String(opt.reason),
  }));
}

async function insertOutbox(
  client: JobClient,
  row: ClaimedDelivery,
  payload: Record<string, unknown>,
  idempotencyKey: string,
  log: SafeLog,
  extra: Record<string, unknown>,
): Promise<'sent' | 'failed'> {
  const { error } = await client.from('whatsapp_outbox').insert({
    identity_id: row.whatsapp_identity_id,
    thread_id: null,
    message_id: null,
    idempotency_key: idempotencyKey,
    payload,
    status: 'queued',
  });
  if (error) {
    const msg = String(error.message ?? '');
    if (/duplicate|unique|idempotency/i.test(msg)) {
      await finish(client, row.id, 'sent', 'already_queued', null, extra);
      return 'sent';
    }
    log({ event: 'buyer_delivery_wa_insert_failed', code: msg.slice(0, 80) });
    await finish(client, row.id, 'failed', 'outbox_insert_failed');
    return 'failed';
  }
  await finish(client, row.id, 'sent', String(extra.reason ?? 'queued_outbox'), null, extra);
  return 'sent';
}

/**
 * Window closed: the approved template askalert_vendor_offer, through the same metering as the other template sends. Not registered or
 * not approved yet: skipped with a reason code, never free-form text outside the window. (One WhatsApp per vendor per request per
 * 10 minutes is applied when the notice is queued; opt-out is checked before this point.)
 */
async function enqueueVendorOfferTemplate(
  client: JobClient,
  row: ClaimedDelivery,
  log: SafeLog,
): Promise<'sent' | 'skipped' | 'failed' | 'held'> {
  const vendorProfileId = typeof row.payload?.vendorProfileId === 'string' ? row.payload.vendorProfileId : null;
  const { data: facts, error } = await client.rpc('vendor_offer_template_facts', {
    p_request_id: row.request_id,
    p_vendor_profile_id: vendorProfileId,
  });
  if (error || !facts) {
    await finish(client, row.id, 'skipped', 'template_facts_unavailable');
    return 'skipped';
  }
  const block = vendorOfferTemplateBlock((facts as { template_status?: unknown }).template_status);
  if (block) {
    await finish(client, row.id, 'skipped', block);
    return 'skipped';
  }
  const values = vendorOfferTemplateValues({
    title: (facts as { title?: unknown }).title,
    businessName: (facts as { business_name?: unknown }).business_name,
    kind: row.payload?.kind,
    updated: row.payload?.updated,
    amountMinor: row.payload?.amountMinor,
  });
  if (!values) {
    await finish(client, row.id, 'skipped', 'template_values_unavailable');
    return 'skipped';
  }
  if (row.buyer_user_id) {
    const meter = await consumeWhatsApp(client, row.buyer_user_id, 'send_whatsapp_template', `buyer-offer:${row.id}:template`);
    if (!meter.allowed) {
      await finish(client, row.id, 'skipped', 'entitlement_blocked');
      return 'skipped';
    }
  }
  return insertOutbox(
    client,
    row,
    {
      channel: 'whatsapp',
      kind: 'template',
      notificationEvent: 'vendor_offer',
      templateName: VENDOR_OFFER_TEMPLATE,
      templateValues: values,
      templateButtonValue: row.request_id,
      requestId: row.request_id,
      deliveryId: row.id,
    },
    `buyer-offer:${row.id}`,
    log,
    { reason: 'vendor_offer_template' },
  );
}

/**
 * A new quote, an updated quote or an inspection offer. Free-form text inside the buyer's 24-hour window; when the
 * window is closed the template above is used (the in-app and push notices already went). The text was written when the offer
 * was recorded (vendor name, request title, kind, total, item count, fee-credit wording); this adds the app link.
 */
async function enqueueVendorOffer(
  client: JobClient,
  row: ClaimedDelivery,
  log: SafeLog,
  env: {
    liveEnabled: boolean;
    replyMode: ReturnType<typeof parseReplyMode>;
    allowlist: Set<string>;
    compareUrl: string;
    phone: string;
  },
): Promise<'sent' | 'skipped' | 'failed' | 'held'> {
  const decision = decideBuyerQuoteDelivery({
    lastInboundAt: row.last_inbound_at,
    whatsappEnabled: true,
    freeNudgeAvailable: false,
    liveEnabled: env.liveEnabled,
    replyMode: env.replyMode,
    phoneE164: env.phone,
    allowlist: env.allowlist,
    quietHours: false,
  });
  if (decision.action === 'skip') {
    await finish(client, row.id, 'skipped', decision.reason);
    return 'skipped';
  }
  if (decision.action !== 'interactive') {
    return enqueueVendorOfferTemplate(client, row, log);
  }
  if (row.buyer_user_id) {
    const meter = await consumeWhatsApp(client, row.buyer_user_id, 'send_whatsapp_service', `buyer-offer:${row.id}`);
    if (!meter.allowed) {
      await finish(client, row.id, 'skipped', 'entitlement_blocked');
      return 'skipped';
    }
  }
  return insertOutbox(
    client,
    row,
    { kind: 'text', body: `${row.body}\n\nView and book: ${env.compareUrl}`, notificationEvent: 'vendor_offer', deliveryId: row.id },
    `buyer-offer:${row.id}`,
    log,
    { reason: 'vendor_offer' },
  );
}

const QUOTE_MILESTONES = new Set([
  'first_quote',
  'quotes_ready',
  'shortlist_ready',
  'negotiation_update',
]);

async function enqueueWhatsApp(
  client: JobClient,
  row: ClaimedDelivery,
  log: SafeLog,
): Promise<'sent' | 'skipped' | 'failed' | 'held'> {
  if (row.opted_out_at) {
    await finish(client, row.id, 'skipped', 'opted_out');
    return 'skipped';
  }
  if (!row.whatsapp_identity_id || !row.buyer_phone) {
    await finish(client, row.id, 'skipped', 'no_identity');
    return 'skipped';
  }
  if (heldByQuietHours(row)) {
    await finish(client, row.id, 'queued', 'quiet_hours', minutesUntilQuietEnd(row.preferences));
    return 'held';
  }

  const liveEnabled = (Deno.env.get('WHATSAPP_LIVE_ENABLED') ?? 'false').toLowerCase() === 'true';
  const replyMode = parseReplyMode(Deno.env.get('WHATSAPP_REPLY_MODE'));
  const allowlist = new Set<string>(await pilotAllowlist());
  // The buyer's request page in the static export: a query-string page, never /app/request/<id>.
  const compareUrl = `${siteUrl()}/app/request/open/?id=${row.request_id}`;
  const phone = await deliveryPhone(client, row);

  if (row.milestone === 'vendor_offer') {
    return enqueueVendorOffer(client, row, log, { liveEnabled, replyMode, allowlist, compareUrl, phone });
  }

  // Status milestones (e.g. request_received): free-form AskAlert ops text, not quote cards.
  if (!QUOTE_MILESTONES.has(row.milestone)) {
    // The same allowlist rule as the quote path and the send gate.
    if (replyMode === 'allowlist' && !isAllowlisted(allowlist, phone)) {
      await finish(client, row.id, 'skipped', 'not_allowlisted');
      return 'skipped';
    }
    const body = [row.title, row.body].filter(Boolean).join('\n\n') || row.body;
    const payload = {
      kind: 'text',
      body: `${body}\n\nOpen: ${compareUrl}`,
      notificationEvent: row.milestone,
      // The sender's outcome is written back to this delivery (migration 433).
      deliveryId: row.id,
    };
    return insertOutbox(
      client,
      row,
      payload,
      `buyer-status:${row.milestone}:${row.id}`,
      log,
      { reason: 'status_text' },
    );
  }

  const options = quoteOptionsFromRow(row);

  // Assume entitled for channel/window choice; consume_entitlement is the source of truth.
  const decision = decideBuyerQuoteDelivery({
    lastInboundAt: row.last_inbound_at,
    whatsappEnabled: true,
    freeNudgeAvailable: !row.free_nudge_used,
    liveEnabled,
    replyMode,
    phoneE164: phone,
    allowlist,
    quietHours: false,
  });

  if (decision.action === 'skip') {
    await finish(client, row.id, 'skipped', decision.reason);
    return 'skipped';
  }

  const templateValues = {
    name: row.buyer_name ?? 'there',
    count: String(Math.max(options.length, 1)),
    request_ref: row.request_ref ?? row.request_id.slice(0, 8),
  };

  if (decision.action === 'interactive') {
    const sentAtMs = Date.now();
    const built = buildBuyerQuoteCardPayload({
      sentAtMs,
      requestId: row.request_id,
      deliveryId: row.id,
      options,
      compareUrl,
      formatMoney: (minor: number) => formatNaira(minor),
    });
    if (row.buyer_user_id) {
      const meter = await consumeWhatsApp(
        client,
        row.buyer_user_id,
        'send_whatsapp_service',
        `buyer-quote:${row.id}:service`,
      );
      if (!meter.allowed) {
        if (row.free_nudge_used) {
          await finish(client, row.id, 'skipped', 'entitlement_blocked');
          return 'skipped';
        }
        const nudgePayload = buyerQuoteOutboxPayload({
          requestId: row.request_id,
          deliveryId: row.id,
          mode: 'template',
          body: row.body,
          templateValues,
          compareUrl,
          freeNudge: true,
        });
        return insertOutbox(client, row, nudgePayload, `buyer-quote-nudge:${row.request_id}`, log, {
          free_nudge: true,
          reason: 'free_nudge',
          quote_ids: built.quoteIds,
        });
      }
    }
    const queued = await insertOutbox(client, row, built.outbox, `buyer-quote:${row.id}`, log, {
      free_nudge: false,
      reason: 'queued_outbox',
      quote_ids: built.quoteIds,
    });
    if (queued === 'sent') {
      // This is now the newest options message for the request: a Choose tap on an older one is refused.
      const ids = built.quoteIds.filter((id: string) => id.length === 36);
      if (ids.length > 0) {
        const { error: listError } = await client.rpc('service_record_quote_list', {
          p_request_id: row.request_id,
          p_quote_ids: ids,
          p_sent_at_ms: sentAtMs,
        });
        if (listError) log({ event: 'buyer_quote_list_record_failed', delivery_id: row.id });
      }
    }
    return queued;
  }

  // Template path (window closed).
  if (row.buyer_user_id) {
    const meter = await consumeWhatsApp(
      client,
      row.buyer_user_id,
      'send_whatsapp_template',
      `buyer-quote:${row.id}:template`,
    );
    if (!meter.allowed) {
      if (row.free_nudge_used) {
        await finish(client, row.id, 'skipped', 'entitlement_blocked');
        return 'skipped';
      }
      const nudgePayload = buyerQuoteOutboxPayload({
        requestId: row.request_id,
        deliveryId: row.id,
        mode: 'template',
        body: row.body,
        templateValues,
        compareUrl,
        freeNudge: true,
      });
      return insertOutbox(client, row, nudgePayload, `buyer-quote-nudge:${row.request_id}`, log, {
        free_nudge: true,
        reason: 'free_nudge',
      });
    }
  }

  const payload = buyerQuoteOutboxPayload({
    requestId: row.request_id,
    deliveryId: row.id,
    mode: 'template',
    body: row.body,
    templateValues,
    compareUrl,
    freeNudge: false,
  });
  return insertOutbox(client, row, payload, `buyer-quote:${row.id}`, log, {
    free_nudge: false,
    reason: 'queued_outbox',
  });
}

async function sendPush(
  client: JobClient,
  row: ClaimedDelivery,
  log: SafeLog,
  pref: PrefVerdict,
): Promise<'sent' | 'skipped' | 'failed' | 'held'> {
  const supabaseUrl = Deno.env.get('SUPABASE_URL') ?? '';
  const cronSecret = Deno.env.get('CRON_SHARED_SECRET') ?? '';
  // The one shared push gate (_shared/push-gate.ts) decides. The buyer drain's own throttles are applied when a notice is queued,
  // so none is passed here; its quiet-hours exemptions and the person's own hours are the same as before.
  const decision = decidePush({
    prefAllowed: pref.allowed,
    locked: pref.locked,
    eventsEnabled: row.switches?.pushEvents !== false,
    ageMinutes: ageInMinutes(row.created_at),
    throttled: false,
    quietHeld: heldByQuietHours(row),
    minutesUntilQuietEnd: minutesUntilQuietEnd(row.preferences),
    hasNotification: Boolean(row.notification_id),
    configured: Boolean(supabaseUrl && cronSecret),
  });
  if (decision.action === 'hold') {
    await finish(client, row.id, 'queued', decision.reason, decision.minutes);
    return 'held';
  }
  if (decision.action === 'skip') {
    await finish(client, row.id, 'skipped', decision.reason);
    return 'skipped';
  }

  const serviceKey = Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '';
  try {
    const { status, body } = await callSendPush({ supabaseUrl, cronSecret, serviceKey }, row.notification_id as string, null);
    const res = { status };
    const outcome = classifyPushResponse(res.status, body);
    if (outcome.kind === 'sent') {
      await finish(client, row.id, 'sent', 'push_sent');
      return 'sent';
    }
    if (outcome.kind === 'skip') {
      await finish(client, row.id, 'skipped', outcome.reason);
      return 'skipped';
    }
    if (outcome.kind === 'retry') {
      await finish(client, row.id, 'failed', outcome.reason);
      return 'failed';
    }
    // A server-side fault (gateway or secret, VAPID key, lookup): retried with a back-off, failed after 5 tries, and
    // one admin alert per hour with the code only.
    log({ event: 'buyer_delivery_push_failed', status: res.status, code: outcome.code });
    await raiseJobAlert(client, 'buyer_push', outcome.code);
    await finish(client, row.id, 'failed', outcome.reason);
    return 'failed';
  } catch (err) {
    const code = err instanceof Error ? err.message : 'push_error';
    log({ event: 'buyer_delivery_push_error', code: code.slice(0, 80) });
    await raiseJobAlert(client, 'buyer_push', 'push_error');
    await finish(client, row.id, 'failed', 'push_error');
    return 'failed';
  }
}

async function sendEmail(
  client: JobClient,
  row: ClaimedDelivery,
  log: SafeLog,
  pref: PrefVerdict,
): Promise<'sent' | 'skipped' | 'failed' | 'held'> {
  if (heldByQuietHours(row)) {
    await finish(client, row.id, 'queued', 'quiet_hours', minutesUntilQuietEnd(row.preferences));
    return 'held';
  }
  const email = (row.buyer_email ?? '').trim();
  if (!email.includes('@')) {
    await finish(client, row.id, 'skipped', 'no_email');
    return 'skipped';
  }

  const key = Deno.env.get('RESEND_API_KEY') ?? '';
  // Notices use the notifications sender, never the sign-in (auth@) address. Not set means nothing is sent.
  const sender = resolveNotificationSender({ get: (name) => Deno.env.get(name) });
  if (!key || !sender) {
    await finish(client, row.id, 'skipped', 'email_not_configured');
    return 'skipped';
  }

  // Every email that can be switched off carries a one-click unsubscribe link and the List-Unsubscribe headers. One that
  // cannot (payment due, account and safety notices) carries neither. No signing secret means no email without the link.
  const unsub = row.buyer_user_id
    ? await unsubscribeFor(pref, { userId: row.buyer_user_id, mode: 'buyer', siteUrl: siteUrl() }, Deno.env)
    : null;
  if (unsub === 'not_configured') {
    log({ event: 'buyer_delivery_email_unsubscribe_not_configured' });
    await finish(client, row.id, 'skipped', 'unsubscribe_not_configured');
    return 'skipped';
  }

  const momentNote = await sameMomentNote(client, row);
  if (momentNote) {
    await finish(client, row.id, 'skipped', momentNote);
    return 'skipped';
  }

  // The link is repaired by the shared link builder: old shapes become /app/request/open/?id=<id>.
  const payload = row.payload ?? {};
  const options = Array.isArray(row.quote_options) ? row.quote_options : [];
  const best = options[0] as Record<string, unknown> | undefined;
  const amountMinor = Number(payload.amountMinor ?? best?.amountMinor);
  const vendorName = typeof payload.vendorName === 'string' ? payload.vendorName : undefined;
  const requestTitle = await loadRequestTitle(client, row.request_id);
  const quoteValidUntil = row.milestone === 'shortlist_reminder' ? await loadQuoteValidUntil(client, row.request_id) : null;
  const claimStatus =
    row.milestone === 'claim_update'
      ? typeof payload.status === 'string'
        ? payload.status
        : await loadClaimStatus(client, payload.claimId)
      : null;
  let mail: ReturnType<typeof renderBuyerNoticeEmail>;
  try {
    mail = renderBuyerNoticeEmail({
      milestone: row.milestone,
      requestId: row.request_id,
      requestTitle,
      quoteTotalMinor: Number.isInteger(amountMinor) && amountMinor > 0 ? amountMinor : null,
      currency: typeof best?.currency === 'string' ? best.currency : 'NGN',
      vendorName,
      quoteCount: options.length || null,
      updated: payload.updated === true,
      offerKind: typeof payload.kind === 'string' ? payload.kind : null,
      quoteValidUntil,
      claimKind: row.milestone === 'claim_update' && typeof payload.kind === 'string' ? payload.kind : null,
      claimStatus,
      path: typeof payload.url === 'string' ? payload.url : null,
      unsubscribeUrl: unsub?.pageUrl ?? null,
      logoUrl: logoUrl(),
      siteUrl: siteUrl(),
      supportEmail: sender.supportEmail,
      staged: row.switches?.stagedWording === true,
    });
  } catch (err) {
    if (err instanceof EmailRenderError) {
      await finish(client, row.id, 'skipped', 'copy_rule');
      return 'skipped';
    }
    throw err;
  }
  try {
    const response = await sendBrandedEmail(
      new ResendEmailProvider(key, sender.from),
      {
        to: email,
        subject: mail.subject,
        html: mail.html,
        text: mail.text,
        idempotencyKey: `buyer_update:${row.id}`,
        from: sender.from,
        replyTo: sender.replyTo,
        ...(unsub ? { headers: unsub.headers } : {}),
      },
      async () => {
        await raiseJobAlert(client, 'buyer_email', NOT_BRANDED);
      },
    );
    if (!response.ok) {
      await finish(client, row.id, 'failed', response.errorCode === NOT_BRANDED ? NOT_BRANDED : 'email_send_failed');
      return 'failed';
    }
    await finish(client, row.id, 'sent', 'email_sent');
    return 'sent';
  } catch (err) {
    const code = err instanceof Error ? err.message : 'email_error';
    log({ event: 'buyer_delivery_email_error', code: code.slice(0, 80) });
    await finish(client, row.id, 'failed', 'email_error');
    return 'failed';
  }
}

/** Claim queued buyer update deliveries and send through push / WhatsApp / email. */
export async function drainBuyerUpdateDeliveries(
  client: JobClient,
  log: SafeLog,
): Promise<BuyerDeliveryDrainResult> {
  const result: BuyerDeliveryDrainResult = {
    claimed: 0,
    sent: 0,
    skipped: 0,
    failed: 0,
    held: 0,
  };

  const claimed = await client.rpc('claim_buyer_update_deliveries', { p_limit: 20 });
  if (claimed.error) {
    log({
      event: 'buyer_delivery_claim_failed',
      code: String(claimed.error.message ?? 'claim_failed').slice(0, 80),
    });
    await raiseJobAlert(client, 'buyer_update_deliveries', 'claim_failed');
    return result;
  }

  const rows = asClaimed(claimed.data);
  result.claimed = rows.length;

  const callRpc = async (fn: string, args: Record<string, unknown>): Promise<unknown> => {
    const { data, error } = await client.rpc(fn, args);
    return error ? null : data;
  };
  // The global switches (quiet hours per channel, staged wording), read at send time and cached up to 60 seconds.
  const switches = rows.length > 0 ? await loadGlobalSwitches(callRpc) : undefined;

  for (const row of rows) {
    let outcome: 'sent' | 'skipped' | 'failed' | 'held' = 'skipped';
    try {
      // The person's own switches for this mode, channel and kind of message. Added on top of every rule below: an opt-out,
      // a muted request, the 24-hour window and the allowlist still apply exactly as before.
      let pref: PrefVerdict = { allowed: true, group: 'locked', locked: true };
      if (row.channel === 'whatsapp' || row.channel === 'push' || row.channel === 'email') {
        pref = await checkNotificationPref(callRpc, {
          userId: row.buyer_user_id,
          mode: 'buyer',
          channel: row.channel,
          kind: row.milestone,
        });
      }
      // A push goes through the shared gate, which also writes pref_off; every other channel is stopped here as always.
      if (!pref.allowed && row.channel !== 'push') {
        await finish(client, row.id, 'skipped', PREF_OFF);
        result.skipped += 1;
        continue;
      }
      // Quiet hours do not hold the notices a buyer needs at once, or anything for a request they are working on.
      row.switches = switches;
      if (pref.allowed && heldByQuietHours(row, false)) {
        row.quiet_exempt = await isQuietExempt(callRpc, {
          requestId: row.request_id,
          buyerUserId: row.buyer_user_id,
          kind: row.milestone,
        });
      }
      if (row.channel === 'whatsapp') {
        outcome = await enqueueWhatsApp(client, row, log);
      } else if (row.channel === 'push') {
        outcome = await sendPush(client, row, log, pref);
      } else if (row.channel === 'email') {
        outcome = await sendEmail(client, row, log, pref);
      } else {
        await finish(client, row.id, 'skipped', 'channel_unsupported');
        outcome = 'skipped';
      }
    } catch (err) {
      const code = err instanceof Error ? err.message : 'drain_error';
      log({ event: 'buyer_delivery_error', code: code.slice(0, 80), id: row.id });
      await finish(client, row.id, 'failed', 'drain_error');
      await raiseJobAlert(client, 'buyer_update_deliveries', 'drain_error');
      outcome = 'failed';
    }

    if (outcome === 'sent') result.sent += 1;
    else if (outcome === 'skipped') result.skipped += 1;
    else if (outcome === 'held') result.held += 1;
    else result.failed += 1;
  }

  return result;
}
