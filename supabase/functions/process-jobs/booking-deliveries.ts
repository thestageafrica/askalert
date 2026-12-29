/**
 * Prompt 134: tell people about booking events on WhatsApp.
 *
 * Reads booking_wa_claim (each person's own get_booking_plan, taken for that person), writes
 * the message with the shared words, signs the buttons, and queues one whatsapp_outbox row per
 * person. The outbox worker applies the send gate (opt-out, allowlist, window, template registry,
 * masking, usage), so nothing here sends directly. If WhatsApp cannot take it, the in-app
 * notification and push already exist for the same event, so nothing is lost.
 * In a person's quiet hours the row waits until they end; payment and safety notices do not wait.
 */
import {
  BOOKING_BUTTON_TTL_MS,
  bookingInteractivePayload,
  bookingRulesFor,
  bookingTemplateFor,
  bookingTemplateValues,
  buttonTitle,
  composeBookingMessage,
  recipientAmountMinor,
  decideBookingDelivery,
  isHeldByQuietHours,
  nextQuietHoursEnd,
  signBookingButton,
} from './whatsapp-outbound-bundle.js';

import { checkNotificationPref, recordPrefSkip, type RpcData } from '../_shared/notification-prefs.ts';
import { loadGlobalSwitches } from '../_shared/global-switches.ts';
import { greetingNameFor } from '../_shared/recipient-name.ts';

import { raiseJobAlert } from './job-alert.ts';

// deno-lint-ignore no-explicit-any
type JobClient = any;
type SafeLog = (fields: Record<string, unknown>) => void;

export type BookingDrainResult = { claimed: number; queued: number; skipped: number; failed: number };

type Recipient = {
  role: 'buyer' | 'vendor';
  user_id: string;
  identity_id: string;
  last_inbound_at: string | null;
  opted_out_at: string | null;
  // The buyer's own first name; null for a vendor recipient, who is greeted by the business name below.
  first_name: string | null;
  business_name?: string | null;
  // deno-lint-ignore no-explicit-any
  plan: any | null;
};

type Claimed = {
  queue_id: string;
  booking_id: string;
  event_key: string;
  event: { id: string; actor_role?: string | null; amount_minor?: number | null; meta?: Record<string, unknown> | null; at: string };
  vendor_name: string | null;
  service_name?: string | null;
  request_id?: string | null;
  recipients: Recipient[];
};

/**
 * The preference kind of a booking message. Payment notices and receipts are not switchable (they stay locked), a reminder is
 * a reminder, everything else about a booking is "Booking and payments".
 */
export function prefKindForBookingRule(ruleKind: string): string {
  if (/payment|paid|receipt|refund|dispute|claim|safety/i.test(ruleKind)) return 'payment_due';
  if (/remind/i.test(ruleKind)) return 'visit_reminder';
  return 'booking_update';
}

export async function drainBookingWhatsApp(
  client: JobClient,
  log: SafeLog,
  siteUrl: string,
): Promise<BookingDrainResult> {
  const result: BookingDrainResult = { claimed: 0, queued: 0, skipped: 0, failed: 0 };
  const secret = Deno.env.get('BOOKING_BUTTON_SECRET') ?? '';
  if (!secret) {
    // Without the signing secret no button can be made safely; leave the queue untouched.
    return result;
  }

  const claimed = await client.rpc('booking_wa_claim', { p_limit: 20, p_lease_seconds: 120 });
  if (claimed.error) {
    log({ event: 'booking_wa_claim_failed', code: String(claimed.error.message ?? '').slice(0, 80) });
    await raiseJobAlert(client, 'booking_wa', 'claim_failed');
    return result;
  }
  const rows = (Array.isArray(claimed.data) ? claimed.data : []) as Claimed[];
  result.claimed = rows.length;
  const callRpc: RpcData = async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    return error ? null : data;
  };
  // Quiet hours per channel: a super admin's switch, read at send time and cached up to 60 seconds.
  const switches = rows.length > 0 ? await loadGlobalSwitches(callRpc) : null;
  // Vendor copies of the templates whose button opens the buyer area: used only where a super admin marked the copy approved;
  // without it a vendor has no template, never one that opens a buyer page.
  const vendorCopies = rows.length > 0 ? ((await callRpc('wa_vendor_template_flags', {})) as Record<string, boolean> | null) : null;

  for (const row of rows) {
    let ok = true;
    for (const r of row.recipients ?? []) {
      const rule = bookingRulesFor(row.event_key, r.role);
      if (!rule || !r.plan) {
        result.skipped += 1;
        continue;
      }
      try {
        // The person's own WhatsApp switches for this mode and kind of message, on top of the rules below.
        const prefKind = prefKindForBookingRule(String(rule.kind));
        const pref = await checkNotificationPref(callRpc, { userId: r.user_id, mode: r.role, channel: 'whatsapp', kind: prefKind });
        if (!pref.allowed) {
          await recordPrefSkip(callRpc, { userId: r.user_id, mode: r.role, channel: 'whatsapp', kind: prefKind, ref: row.event.id });
          result.skipped += 1;
          continue;
        }
        // The shared gate: the WhatsApp switch, then this person's own hours (21:00 to 07:00 unless they chose others). The fixed
        // hours that stood here are gone.
        const personHours = switches?.quiet.whatsapp === false ? null : await callRpc('notification_person_quiet_hours', { p_user_id: r.user_id });
        let quiet = isHeldByQuietHours({ channel: 'whatsapp', switches: switches?.quiet, quietHours: personHours as { startHour?: unknown; endHour?: unknown } | null });
        if (quiet && !rule.urgent) {
          // Payment due and visit reminders are not held by quiet hours; neither is anything on a request the buyer is working on.
          const quietKind = String(rule.kind) === 'payment_due' ? 'payment_due' : /^visit_reminder/.test(String(row.event_key)) ? 'visit_reminder' : String(rule.kind);
          if (quietKind === 'payment_due' || quietKind === 'visit_reminder') quiet = false;
          else if (r.role === 'buyer') {
            const exempt = await callRpc('notification_quiet_exempt_for_booking', { p_booking_id: row.booking_id, p_buyer_user_id: r.user_id, p_kind: quietKind });
            if ((exempt as { exempt?: boolean } | null)?.exempt === true) quiet = false;
          }
        }
        const hours = personHours as { startHour?: number; endHour?: number } | null;
        const decision = decideBookingDelivery({
          lastInboundAt: r.last_inbound_at,
          optedOutAt: r.opted_out_at,
          quietHours: quiet,
          quietEndsAt: quiet ? nextQuietHoursEnd(new Date(), { startHour: Number(hours?.startHour ?? 21), endHour: Number(hours?.endHour ?? 7) }) : null,
          urgent: Boolean(rule.urgent),
          kind: rule.kind,
          role: r.role,
          approvedVendorCopies: vendorCopies,
        });
        if (decision.action === 'skip') {
          result.skipped += 1;
          continue;
        }

        const message = composeBookingMessage({
          plan: r.plan,
          role: r.role,
          eventKey: row.event_key,
          event: row.event,
          vendorName: row.vendor_name,
          firstName: greetingNameFor(r),
          serviceName: row.service_name ?? null,
          appUrl: siteUrl,
        });
        // An info note outside the window has no template, and a change for someone with nothing
        // to do is not worth a message.
        if (message.infoOnly && rule.kind !== 'info' && rule.kind !== 'payment_received' && rule.kind !== 'booking_paid' && rule.kind !== 'inspection_paid') {
          result.skipped += 1;
          continue;
        }

        const expiresAtMs = Date.now() + BOOKING_BUTTON_TTL_MS;
        const buttons: Array<{ id: string; title: string }> = [];
        for (const action of message.actions) {
          buttons.push({
            id: await signBookingButton(secret, r.user_id, {
              bookingId: row.booking_id,
              action: action.key,
              stateVersion: r.plan.state_version,
              expiresAtMs,
            }),
            title: buttonTitle(action),
          });
        }

        const template = bookingTemplateFor(rule.kind, r.role, vendorCopies);
        const values = template
          ? bookingTemplateValues({
              kind: rule.kind,
              plan: r.plan,
              firstName: greetingNameFor(r),
              vendorName: row.vendor_name,
              serviceName: row.service_name ?? null,
              amountMinor: recipientAmountMinor(r.plan, row.event, r.role),
              visitAt: r.plan.visit_scheduled_at ?? null,
            })
          : undefined;

        const payload = bookingInteractivePayload({
          body: message.body,
          buttons,
          bookingId: row.booking_id,
          eventId: row.event.id,
          kind: rule.kind,
          templateName: template?.name,
          templateEvent: template?.event,
          templateValues: values,
          templateButtonValue: (r.role === 'vendor' ? row.booking_id : row.request_id) ?? undefined,
        });

        const inserted = await client.from('whatsapp_outbox').upsert(
          {
            identity_id: r.identity_id,
            idempotency_key: `booking:${row.event.id}:${r.role}`,
            // Held by quiet hours: sent when they end, or dropped by the claim after the longest wait an admin set.
            payload: decision.notBefore ? { ...payload, quietHeld: true } : payload,
            not_before: decision.notBefore ?? null,
            status: 'queued',
          },
          { onConflict: 'idempotency_key', ignoreDuplicates: true },
        );
        if (inserted.error) throw new Error(String(inserted.error.message));
        result.queued += 1;
      } catch (err) {
        ok = false;
        result.failed += 1;
        log({
          event: 'booking_wa_compose_failed',
          queueId: row.queue_id,
          role: r.role,
          code: (err instanceof Error ? err.message : 'failed').slice(0, 80),
        });
      }
    }
    await client.rpc('booking_wa_complete', { p_queue_id: row.queue_id, p_ok: ok });
  }
  return result;
}
