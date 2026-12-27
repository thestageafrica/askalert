/**
 * The worker side of the vendor's payout account on WhatsApp. It finds the bank from the words the
 * vendor typed, asks the provider whose account it is, compares the name with the verified name,
 * and (only when the name matches) makes the provider account at once but leaves it pending until
 * the vendor taps Yes. The full account number is used for these calls and then dropped: it is not
 * stored, not logged and not returned. Logs hold ids and codes only.
 */
import { findBanks } from '../_shared/bank-match.ts';
import { nameMatch } from '../_shared/bank-match.ts';
import { buildSubaccountBody } from '../_shared/bank-subaccount.ts';

import { raiseJobAlert } from './job-alert.ts';

// deno-lint-ignore no-explicit-any
type JobClient = any;
type SafeLog = (fields: Record<string, unknown>) => void;
type Json = Record<string, unknown>;

const FLW = 'https://api.flutterwave.com/v3';

async function flw(path: string, key: string, body: Json): Promise<{ ok: boolean; data: Json | null; httpStatus: number; reason: string }> {
  try {
    const res = await fetch(`${FLW}${path}`, {
      method: 'POST',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: JSON.stringify(body),
      signal: AbortSignal.timeout(20_000),
    });
    const j = (await res.json().catch(() => null)) as Json | null;
    const reason = typeof j?.message === 'string' ? (j.message as string).replace(/[0-9]/g, '#').slice(0, 120) : '';
    return { ok: res.ok && j?.status === 'success', data: (j?.data as Json | null) ?? null, httpStatus: res.status, reason };
  } catch {
    return { ok: false, data: null, httpStatus: 0, reason: 'network_error' };
  }
}

async function flwGet(path: string, key: string): Promise<unknown> {
  try {
    const res = await fetch(`${FLW}${path}`, { headers: { Authorization: `Bearer ${key}` }, signal: AbortSignal.timeout(20_000) });
    const j = (await res.json().catch(() => null)) as Json | null;
    return res.ok && j?.status === 'success' ? j.data : null;
  } catch {
    return null;
  }
}

export function createBankDeps(client: JobClient, log: SafeLog, siteUrl: string) {
  const keyFor = async (): Promise<string> => {
    const { data: settings } = await client.from('payment_provider_settings').select('sandbox').limit(1).maybeSingle();
    return settings?.sandbox ?? true
      ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
      : (Deno.env.get('FLW_SECRET_KEY') ?? '');
  };

  return {
    siteUrl,

    isVendor: async (userId: string): Promise<boolean> => {
      const ctx = await client.rpc('service_vendor_bank_context', { p_user_id: userId });
      return !ctx.error && (ctx.data as Json | null)?.vendor === true;
    },

    resolve: async (input: { userId: string; bankText: string; accountNumber: string }) => {
      const ctxRes = await client.rpc('service_vendor_bank_context', { p_user_id: input.userId });
      const ctx = ctxRes.data as Json | null;
      if (ctxRes.error || !ctx || ctx.vendor !== true) return { status: 'not_a_vendor' as const };
      if (ctx.identity_ok !== true) return { status: 'identity_not_verified' as const };

      const key = await keyFor();
      if (!key) return { status: 'error' as const };

      let { data: banks } = await client.from('ng_banks').select('code, name');
      if (!banks || banks.length === 0) {
        // The list is filled by the app's bank screen; if nobody has opened it yet, fetch it here.
        const list = await flwGet('/banks/NG', key);
        const clean = (Array.isArray(list) ? (list as { code?: string; name?: string }[]) : [])
          .filter((b) => typeof b.code === 'string' && typeof b.name === 'string')
          .map((b) => ({ code: b.code as string, name: b.name as string, fetched_at: new Date().toISOString() }));
        if (clean.length > 0) {
          await client.from('ng_banks').upsert(clean, { onConflict: 'code' });
          banks = clean;
        }
      }
      const found = findBanks((banks ?? []) as { code: string; name: string }[], input.bankText, 5);
      if (found.length === 0) return { status: 'bank_not_found' as const };
      const exact = found.filter((b) => b.name.toLowerCase() === input.bankText.toLowerCase());
      const pick = exact.length === 1 ? exact[0]! : found.length === 1 ? found[0]! : null;
      if (!pick) return { status: 'several_banks' as const, names: found.map((b) => b.name) };

      const r = await flw('/accounts/resolve', key, { account_number: input.accountNumber, account_bank: pick.code });
      const resolved = typeof r.data?.account_name === 'string' ? (r.data.account_name as string) : '';
      if (!r.ok || !resolved) {
        log({ event: 'bank_resolve_failed', httpStatus: r.httpStatus, reason: r.reason, bankCode: pick.code });
        return r.httpStatus === 401 || r.httpStatus === 403 ? { status: 'error' as const } : { status: 'account_not_found' as const };
      }

      const m = nameMatch(resolved, (ctx.verified_names as string[]) ?? []);
      const rec = await client.rpc('service_vendor_bank_record_check', {
        p_vendor_profile_id: ctx.vendor_profile_id,
        p_bank_code: pick.code,
        p_bank_name: pick.name,
        p_last4: input.accountNumber.slice(-4),
        p_resolved_name: resolved,
        p_name_match: m.result,
        p_score: m.score,
      });
      if (rec.error) {
        return String(rec.error.message ?? '').includes('too_many_checks')
          ? { status: 'too_many_checks' as const }
          : { status: 'error' as const };
      }
      const checkId = String(rec.data);

      // Only a matching name gets a provider account, and it stays pending until the vendor says yes.
      if (m.result === 'match') {
        const sub = await flw('/subaccounts', key, buildSubaccountBody(ctx, pick.code, input.accountNumber));
        const subRef = typeof sub.data?.subaccount_id === 'string' ? (sub.data.subaccount_id as string) : '';
        if (!sub.ok || !subRef) {
          log({ event: 'bank_wa_subaccount_failed', checkId, httpStatus: sub.httpStatus, reason: sub.reason });
          return { status: 'error' as const };
        }
        const ben = await flw('/beneficiaries', key, {
          account_number: input.accountNumber,
          account_bank: pick.code,
          beneficiary_name: resolved,
        });
        const benId = ben.data?.id;
        const pending = await client.rpc('service_vendor_bank_pending_set', {
          p_check_id: checkId,
          p_subaccount_ref: subRef,
          p_beneficiary_ref: ben.ok && (typeof benId === 'number' || typeof benId === 'string') ? String(benId) : null,
        });
        if (pending.error) {
          await raiseJobAlert(client, 'bank_accounts', 'pending_not_saved');
          return { status: 'error' as const };
        }
      }
      return {
        status: 'ok' as const,
        checkId,
        accountName: resolved,
        bankName: pick.name,
        last4: input.accountNumber.slice(-4),
        match: m.result as 'match' | 'review',
      };
    },

    describeApproved: async (input: { userId: string; checkId: string }) => {
      const got = await client.rpc('service_vendor_bank_get_check', { p_user_id: input.userId, p_check_id: input.checkId });
      const c = got.data as Json | null;
      if (!c || c.usable !== true || c.status !== 'approved') return null;
      return { bankName: String(c.bank_name ?? 'bank'), last4: String(c.last4 ?? '') };
    },

    // Same steps as the app's confirm: the number must be the approved one, then the provider account is made.
    finish: async (input: { userId: string; checkId: string; accountNumber: string }) => {
      const got = await client.rpc('service_vendor_bank_get_check', { p_user_id: input.userId, p_check_id: input.checkId });
      const c = got.data as Json | null;
      if (!c || c.usable !== true || c.status !== 'approved') return { status: 'check_not_usable' as const };
      if (input.accountNumber.slice(-4) !== c.last4) return { status: 'number_changed' as const };
      const ctxRes = await client.rpc('service_vendor_bank_context', { p_user_id: input.userId });
      const ctx = ctxRes.data as Json | null;
      if (!ctx || ctx.vendor !== true) return { status: 'error' as const };
      if (ctx.identity_ok !== true) return { status: 'identity_not_verified' as const };
      if ((await client.rpc('payout_lock_until', { p_user_id: input.userId })).data) return { status: 'payout_locked' as const };
      const key = await keyFor();
      if (!key) return { status: 'error' as const };
      const again = await flw('/accounts/resolve', key, { account_number: input.accountNumber, account_bank: String(c.bank_code) });
      if (!again.ok || again.data?.account_name !== c.resolved_name) return { status: 'account_changed' as const };
      const sub = await flw('/subaccounts', key, buildSubaccountBody(ctx, String(c.bank_code), input.accountNumber));
      const ref = typeof sub.data?.subaccount_id === 'string' ? (sub.data.subaccount_id as string) : '';
      if (!sub.ok || !ref) {
        log({ event: 'bank_wa_subaccount_failed', checkId: input.checkId, httpStatus: sub.httpStatus, reason: sub.reason });
        return { status: 'error' as const };
      }
      const done = await client.rpc('service_vendor_bank_confirm', { p_check_id: input.checkId, p_subaccount_ref: ref });
      if (done.error) {
        return String(done.error.message ?? '').includes('identity_not_verified')
          ? { status: 'identity_not_verified' as const }
          : { status: 'check_not_usable' as const };
      }
      const ben = await flw('/beneficiaries', key, {
        account_number: input.accountNumber,
        account_bank: String(c.bank_code),
        beneficiary_name: String(c.resolved_name ?? ''),
      });
      const benId = ben.data?.id;
      if (ben.ok && (typeof benId === 'number' || typeof benId === 'string')) {
        const saved = await client.rpc('service_vendor_bank_set_beneficiary', { p_user_id: input.userId, p_ref: String(benId) });
        if (saved.error) await raiseJobAlert(client, 'bank_accounts', 'beneficiary_not_saved');
      } else {
        // Without it a transfer to this account is refused.
        await raiseJobAlert(client, 'bank_accounts', 'beneficiary_not_created');
      }
      return { status: 'confirmed' as const, changed: (done.data as Json | null)?.changed === true };
    },

    answer: async (input: { userId: string; checkId: string; yes: boolean }) => {
      const { data, error } = await client.rpc('service_vendor_bank_answer', {
        p_user_id: input.userId,
        p_check_id: input.checkId,
        p_yes: input.yes,
      });
      if (error || !data) return { status: 'error' as const };
      const row = data as Json;
      return {
        status: String(row.status) as 'confirmed' | 'discarded' | 'pending_review' | 'expired' | 'identity_not_verified' | 'not_found',
        changed: row.changed === true,
        pausedUntil: typeof row.paused_until === 'string' ? row.paused_until : null,
      };
    },
  };
}

type Notice = {
  check_id: string;
  decision: 'approved' | 'rejected';
  bank_name: string | null;
  last4: string | null;
  identity_id: string | null;
  last_inbound_at: string | null;
  opted_out_at: string | null;
};

/**
 * Tells the vendor on WhatsApp what the admin decided about the account they sent there. The message is
 * free-form, so it goes only inside the 24-hour window; otherwise it waits until the vendor next writes.
 * Logs hold ids only.
 */
export async function drainBankDecisions(client: JobClient, log: SafeLog): Promise<{ claimed: number; sent: number }> {
  const claimed = await client.rpc('service_vendor_bank_notice_claim', { p_limit: 20 });
  if (claimed.error) {
    log({ event: 'bank_notice_claim_failed', code: String(claimed.error.message ?? '').slice(0, 80) });
    await raiseJobAlert(client, 'bank_decisions', 'claim_failed');
    return { claimed: 0, sent: 0 };
  }
  const rows = (Array.isArray(claimed.data) ? claimed.data : []) as Notice[];
  let sent = 0;
  for (const n of rows) {
    try {
      if (!n.identity_id || n.opted_out_at) {
        await client.rpc('service_vendor_bank_notice_done', { p_check_id: n.check_id });
        continue;
      }
      const lastIn = n.last_inbound_at ? Date.parse(n.last_inbound_at) : 0;
      if (Date.now() - lastIn > 23 * 3600 * 1000) continue; // outside the window: wait for the vendor's next message
      const label = `${n.bank_name ?? 'bank'} account ending ${n.last4 ?? ''}`;
      const payload =
        n.decision === 'approved'
          ? {
              channel: 'whatsapp',
              kind: 'buttons',
              body: `Good news: your ${label} was approved. Tap Finish to complete your payout account.`,
              buttons: [{ id: `bank:finish:${n.check_id}`, title: 'Finish' }],
            }
          : {
              channel: 'whatsapp',
              kind: 'text',
              body: `We could not approve your ${label}. Send "add bank" to try another account, or open the app for details.`,
            };
      const ins = await client
        .from('whatsapp_outbox')
        .upsert({ identity_id: n.identity_id, idempotency_key: `bank_decision:${n.check_id}`, payload, status: 'queued' }, { onConflict: 'idempotency_key', ignoreDuplicates: true });
      if (ins.error) throw new Error(String(ins.error.message));
      await client.rpc('service_vendor_bank_notice_done', { p_check_id: n.check_id });
      sent += 1;
    } catch (err) {
      log({ event: 'bank_notice_failed', checkId: n.check_id, code: (err instanceof Error ? err.message : 'failed').slice(0, 80) });
      await raiseJobAlert(client, 'bank_decisions', 'send_failed');
    }
  }
  return { claimed: rows.length, sent };
}
