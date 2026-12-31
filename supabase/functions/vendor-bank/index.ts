/**
 * vendor-bank: the vendor's payout account.
 *   action "banks"   → the bank list (cached in ng_banks, refreshed weekly)
 *   action "resolve" → asks Flutterwave who owns bank + account number, compares with the verified
 *                      name, saves a short-lived check (last four digits only), returns the name
 *   action "confirm" → the vendor says "yes, that is mine". Matching name → subaccount + saved.
 *                      Different name → goes to an admin. An admin-approved check finishes here.
 *
 * Security: JWT verified; the vendor is found from the token, never from the body. The full account
 * number is used for one call and never stored. Never log names, numbers or bodies: ids and codes only.
 * The subaccount is made only after the identity check has matched (the database refuses otherwise).
 */
import { createClient } from 'https://esm.sh/@supabase/supabase-js@2.49.1';
import { preflight, jsonCors } from '../_shared/cors.ts';
import { verifyUser } from '../_shared/auth.ts';
import { freshCheck } from '../_shared/account-mfa.ts';
import { mfaDeps } from '../_shared/account-mfa-env.ts';
import { noteBank } from '../_shared/trust.ts';
import { verifiedFactor } from '../_shared/second-step.ts';
import { nameMatch } from '../_shared/bank-match.ts';
import { buildSubaccountBody } from '../_shared/bank-subaccount.ts';

const FLW = 'https://api.flutterwave.com/v3';
const BANK_REFRESH_MS = 7 * 24 * 3600 * 1000;

type Json = Record<string, unknown>;

function flwKey(sandbox: boolean): string {
  return sandbox
    ? (Deno.env.get('FLW_SECRET_KEY_TEST') ?? Deno.env.get('FLW_SECRET_KEY') ?? '')
    : (Deno.env.get('FLW_SECRET_KEY') ?? '');
}

async function flw(path: string, key: string, body?: Json): Promise<{ ok: boolean; data: Json | null; httpStatus: number; reason: string }> {
  try {
    const res = await fetch(`${FLW}${path}`, {
      method: body ? 'POST' : 'GET',
      headers: { Authorization: `Bearer ${key}`, 'Content-Type': 'application/json' },
      body: body ? JSON.stringify(body) : undefined,
    });
    const j = (await res.json().catch(() => null)) as Json | null;
    // The provider's reason, with any digits removed, so a log can say why without holding an account number.
    const reason = typeof j?.message === 'string' ? (j.message as string).replace(/[0-9]/g, '#').slice(0, 120) : '';
    return { ok: res.ok && j?.status === 'success', data: (j?.data as Json | null) ?? null, httpStatus: res.status, reason };
  } catch {
    return { ok: false, data: null, httpStatus: 0, reason: 'network_error' };
  }
}

Deno.serve(async (req: Request) => {
  if (req.method === 'OPTIONS') return preflight(req);
  if (req.method !== 'POST') return jsonCors({ code: 'method_not_allowed' }, 405, req);

  const auth = await verifyUser(req);
  if (!auth.ok) return auth.response;

  const body = (await req.json().catch(() => ({}))) as Json;
  const action = typeof body.action === 'string' ? body.action : '';

  const admin = createClient(Deno.env.get('SUPABASE_URL') ?? '', Deno.env.get('SUPABASE_SERVICE_ROLE_KEY') ?? '', {
    auth: { persistSession: false },
  });

  const ctxRes = await admin.rpc('service_vendor_bank_context', { p_user_id: auth.userId });
  const ctx = ctxRes.data as Json | null;
  if (ctxRes.error || !ctx || ctx.vendor !== true) {
    return jsonCors({ code: 'not_a_vendor' }, 403, req);
  }

  const { data: settings } = await admin.from('payment_provider_settings').select('sandbox').limit(1).maybeSingle();
  const key = flwKey(settings?.sandbox ?? true);

  if (action === 'banks') {
    const { data: rows } = await admin.from('ng_banks').select('code, name, fetched_at');
    const newest = Math.max(0, ...(rows ?? []).map((r: { fetched_at: string }) => Date.parse(r.fetched_at)));
    if ((rows ?? []).length === 0 || Date.now() - newest > BANK_REFRESH_MS) {
      const r = key ? await flw('/banks/NG', key) : { ok: false, data: null, httpStatus: 0, reason: 'no_key' };
      if (!r.ok) console.log(JSON.stringify({ event: 'bank_list_failed', httpStatus: r.httpStatus, reason: r.reason, hasKey: Boolean(key) }));
      const list = Array.isArray(r.data) ? (r.data as { code?: string; name?: string }[]) : [];
      const clean = list
        .filter((b) => typeof b.code === 'string' && typeof b.name === 'string')
        .map((b) => ({ code: b.code as string, name: b.name as string, fetched_at: new Date().toISOString() }));
      if (r.ok && clean.length > 0) {
        await admin.from('ng_banks').upsert(clean, { onConflict: 'code' });
        return jsonCors({ banks: clean.map(({ code, name }) => ({ code, name })) }, 200, req);
      }
    }
    return jsonCors({ banks: (rows ?? []).map((b: { code: string; name: string }) => ({ code: b.code, name: b.name })) }, 200, req);
  }

  if (action === 'resolve') {
    if (ctx.identity_ok !== true) return jsonCors({ code: 'identity_not_verified' }, 409, req);
    const bankCode = typeof body.bank_code === 'string' ? body.bank_code.trim() : '';
    const account = typeof body.account_number === 'string' ? body.account_number.trim() : '';
    if (!/^[0-9]{2,6}$/.test(bankCode) || !/^[0-9]{10}$/.test(account)) {
      return jsonCors({ code: 'invalid_input' }, 400, req);
    }
    if (!key) return jsonCors({ code: 'provider_not_configured' }, 503, req);
    const { data: bank } = await admin.from('ng_banks').select('name').eq('code', bankCode).maybeSingle();
    const r = await flw('/accounts/resolve', key, { account_number: account, account_bank: bankCode });
    const resolved = typeof r.data?.account_name === 'string' ? (r.data.account_name as string) : '';
    if (!r.ok || !resolved) {
      console.log(JSON.stringify({ event: 'bank_resolve_failed', httpStatus: r.httpStatus, reason: r.reason, bankCode, sandbox: settings?.sandbox ?? true }));
      if (r.httpStatus === 401 || r.httpStatus === 403) return jsonCors({ code: 'provider_not_configured' }, 503, req);
      return jsonCors({ code: 'account_not_found' }, 422, req);
    }
    const names = (ctx.verified_names as string[]) ?? [];
    const m = nameMatch(resolved, names);
    const rec = await admin.rpc('service_vendor_bank_record_check', {
      p_vendor_profile_id: ctx.vendor_profile_id,
      p_bank_code: bankCode,
      p_bank_name: bank?.name ?? bankCode,
      p_last4: account.slice(-4),
      p_resolved_name: resolved,
      p_name_match: m.result,
      p_score: m.score,
    });
    if (rec.error) {
      const tooMany = String(rec.error.message).includes('too_many_checks');
      return jsonCors({ code: tooMany ? 'too_many_checks' : 'check_failed' }, tooMany ? 429 : 500, req);
    }
    return jsonCors({ check_id: rec.data, account_name: resolved, match: m.result, bank_name: bank?.name ?? null }, 200, req);
  }

  if (action === 'confirm') {
    const checkId = typeof body.check_id === 'string' ? body.check_id : '';
    const account = typeof body.account_number === 'string' ? body.account_number.trim() : '';
    if (!/^[0-9a-f-]{36}$/.test(checkId) || !/^[0-9]{10}$/.test(account)) {
      return jsonCors({ code: 'invalid_input' }, 400, req);
    }
    const got = await admin.rpc('service_vendor_bank_get_check', { p_user_id: auth.userId, p_check_id: checkId });
    const c = got.data as Json | null;
    if (!c || c.usable !== true) return jsonCors({ code: 'check_not_usable' }, 409, req);
    if (account.slice(-4) !== c.last4) return jsonCors({ code: 'number_changed' }, 409, req);
    if (ctx.identity_ok !== true) return jsonCors({ code: 'identity_not_verified' }, 409, req);

    // No new payout account for a while after a password reset by WhatsApp.
    if ((await admin.rpc('payout_lock_until', { p_user_id: auth.userId })).data) return jsonCors({ code: 'payout_locked' }, 409, req);

    // Where the money goes: the person proves themselves again, with two-factor where it is on.
    const text = (value: unknown) => (typeof value === 'string' ? value.trim() : '');
    const proof = await freshCheck(mfaDeps(admin, auth.token), { id: auth.userId, email: auth.email }, verifiedFactor(auth.user), {
      password: typeof body.password === 'string' ? body.password : '',
      emailCode: text(body.email_code),
      totp: text(body.totp),
    });
    if (!proof.ok) return jsonCors({ code: proof.code }, 403, req);

    // A different name waits for an admin; the number is not kept.
    if (c.status === 'resolved' && c.name_match !== 'match') {
      const q = await admin.rpc('service_vendor_bank_queue_review', { p_check_id: checkId });
      if (q.error) return jsonCors({ code: 'check_not_usable' }, 409, req);
      return jsonCors({ status: 'pending_review' }, 200, req);
    }

    if (!key) return jsonCors({ code: 'provider_not_configured' }, 503, req);
    // The number is checked again so an approved check cannot be used with a different account.
    const again = await flw('/accounts/resolve', key, { account_number: account, account_bank: c.bank_code });
    if (!again.ok || again.data?.account_name !== c.resolved_name) {
      return jsonCors({ code: 'account_changed' }, 409, req);
    }
    const sub = await flw('/subaccounts', key, buildSubaccountBody(ctx, String(c.bank_code), account));
    const ref = typeof sub.data?.subaccount_id === 'string' ? (sub.data.subaccount_id as string) : '';
    if (!sub.ok || !ref) {
      // Why, without any number or name: the provider's reason has its digits masked.
      console.log(JSON.stringify({
        event: 'bank_subaccount_failed', checkId, httpStatus: sub.httpStatus, reason: sub.reason,
        sandbox: settings?.sandbox ?? true, hasPhone: Boolean(ctx.phone),
      }));
      return jsonCors({ code: 'subaccount_failed' }, 502, req);
    }

    const done = await admin.rpc('service_vendor_bank_confirm', { p_check_id: checkId, p_subaccount_ref: ref });
    if (!done.error) await noteBank(admin, auth.userId, String(c.bank_code), account);
    if (done.error) {
      const msg = String(done.error.message);
      const code = msg.includes('identity_not_verified') ? 'identity_not_verified' : 'confirm_failed';
      return jsonCors({ code }, 409, req);
    }
    // The provider's handle for later transfers, so the account number is never kept. Best effort.
    const ben = await flw('/beneficiaries', key, { account_number: account, account_bank: c.bank_code, beneficiary_name: String(c.resolved_name ?? '') });
    const benId = ben.data?.id;
    if (ben.ok && (typeof benId === 'number' || typeof benId === 'string')) {
      await admin.rpc('service_vendor_bank_set_beneficiary', { p_user_id: auth.userId, p_ref: String(benId) });
    }
    const out = done.data as Json;
    return jsonCors({ status: 'confirmed', changed: out.changed === true, paused_until: out.paused_until ?? null }, 200, req);
  }

  return jsonCors({ code: 'unknown_action' }, 400, req);
});
