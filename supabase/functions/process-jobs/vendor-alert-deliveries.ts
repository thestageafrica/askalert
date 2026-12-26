/**
 * Safety alerts to vendors on WhatsApp (today: the payout account was changed).
 * The approved template always carries the message, so the 24-hour window and quiet hours do not
 * matter. An opt-out is respected. Logs hold ids and codes only, never names, numbers or text.
 */
import {
  decideVendorAlertDelivery,
  vendorAlertTemplatePayload,
  vendorAlertValues,
} from './whatsapp-outbound-bundle.js';

import { greetingNameFor } from '../_shared/recipient-name.ts';
import { PREF_OFF, checkNotificationPref, recordPrefSkip, type RpcData } from '../_shared/notification-prefs.ts';

import { raiseJobAlert } from './job-alert.ts';

// deno-lint-ignore no-explicit-any
type JobClient = any;
type SafeLog = (fields: Record<string, unknown>) => void;

type Claimed = {
  alert_id: string;
  kind: 'bank_changed';
  user_id: string;
  identity_id: string | null;
  opted_out_at: string | null;
  first_name: string | null;
  business_name?: string | null;
  params: { last4?: string; until?: string } | null;
};

export type VendorAlertDrainResult = { claimed: number; queued: number; skipped: number; failed: number };

export async function drainVendorAlerts(client: JobClient, log: SafeLog): Promise<VendorAlertDrainResult> {
  const result: VendorAlertDrainResult = { claimed: 0, queued: 0, skipped: 0, failed: 0 };
  const claimed = await client.rpc('vendor_wa_alert_claim', { p_limit: 20, p_lease_seconds: 120 });
  if (claimed.error) {
    log({ event: 'vendor_alert_claim_failed', code: String(claimed.error.message ?? '').slice(0, 80) });
    await raiseJobAlert(client, 'vendor_alerts', 'claim_failed');
    return result;
  }
  const rows = (Array.isArray(claimed.data) ? claimed.data : []) as Claimed[];
  result.claimed = rows.length;

  const callRpc: RpcData = async (fn, args) => {
    const { data, error } = await client.rpc(fn, args);
    return error ? null : data;
  };

  for (const row of rows) {
    try {
      // A payout-account change is an account and safety notice: it is locked, so this check never blocks it. It is here so
      // that any alert kind added later is checked the same way.
      const pref = await checkNotificationPref(callRpc, { userId: row.user_id, mode: 'vendor', channel: 'whatsapp', kind: 'account' });
      if (!pref.allowed) {
        await recordPrefSkip(callRpc, { userId: row.user_id, mode: 'vendor', channel: 'whatsapp', kind: 'account', ref: row.alert_id });
        result.skipped += 1;
        await client.rpc('vendor_wa_alert_complete', { p_alert_id: row.alert_id, p_status: 'skipped', p_reason: PREF_OFF });
        continue;
      }
      const decision = decideVendorAlertDelivery({ identityId: row.identity_id, optedOutAt: row.opted_out_at });
      if (decision.action === 'skip') {
        result.skipped += 1;
        await client.rpc('vendor_wa_alert_complete', { p_alert_id: row.alert_id, p_status: 'skipped', p_reason: decision.reason });
        continue;
      }
      const values = vendorAlertValues(row.kind, {
        firstName: greetingNameFor({ role: 'vendor', business_name: row.business_name }),
        last4: row.params?.last4 ?? null,
        until: row.params?.until ?? null,
      });
      const payload = vendorAlertTemplatePayload({ alertId: row.alert_id, kind: row.kind, values });
      const inserted = await client.from('whatsapp_outbox').upsert(
        {
          identity_id: row.identity_id,
          idempotency_key: `vendor_alert:${row.alert_id}`,
          payload,
          status: 'queued',
        },
        { onConflict: 'idempotency_key', ignoreDuplicates: true },
      );
      if (inserted.error) throw new Error(String(inserted.error.message));
      result.queued += 1;
      await client.rpc('vendor_wa_alert_complete', { p_alert_id: row.alert_id, p_status: 'done', p_reason: null });
    } catch (err) {
      result.failed += 1;
      log({ event: 'vendor_alert_failed', alertId: row.alert_id, code: (err instanceof Error ? err.message : 'failed').slice(0, 80) });
      await client.rpc('vendor_wa_alert_complete', { p_alert_id: row.alert_id, p_status: 'queued', p_reason: 'retry' });
    }
  }
  return result;
}
