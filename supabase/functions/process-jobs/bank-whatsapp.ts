/**
 * The worker side of the vendor's payout account on WhatsApp. It finds the bank from the words the
 * vendor typed, asks the provider whose account it is, compares the name with the verified name,
 * and (only when the name matches) makes the provider account at once but leaves it pending until
 * the vendor taps Yes. The full account number is used for these calls and then dropped: it is not
 * stored, not logged and not returned. Logs hold ids and codes only.
 */
import { findBanks } from '../_shared/bank-match.ts';
import { nameMatch } from '../_shared/bank-match.ts';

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
        const sub = await flw('/subaccounts', key, {
          account_bank: pick.code,
          account_number: input.accountNumber,
          business_name: String(ctx.business_name ?? 'AskAlert vendor'),
          business_mobile: String(ctx.phone ?? ''),
          split_type: 'percentage',
          split_value: 0.1,
        });
        const subRef = typeof sub.data?.subaccount_id === 'string' ? (sub.data.subaccount_id as string) : '';
        if (!sub.ok || !subRef) {
          log({ event: 'bank_wa_subaccount_failed', checkId });
          return { status: 'error' as const };
        }
        const ben = await flw('/beneficiaries', key, {
          account_number: input.accountNumber,
          account_bank: pick.code,
          beneficiary_name: resolved,
        });
        const benId = ben.data?.id;
        await client.rpc('service_vendor_bank_pending_set', {
          p_check_id: checkId,
          p_subaccount_ref: subRef,
          p_beneficiary_ref: ben.ok && (typeof benId === 'number' || typeof benId === 'string') ? String(benId) : null,
        });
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
