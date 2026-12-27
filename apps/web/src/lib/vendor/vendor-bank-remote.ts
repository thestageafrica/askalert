/**
 * Vendor payout account: remote calls.
 * The full account number is sent to the server for one check and is never stored on the device.
 * Security: no PII in logs or storage. Errors are turned into plain codes.
 */
import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';

function remote(client: AskAlertSupabase) {
  return client as unknown as {
    rpc: (name: string, args?: Record<string, unknown>) => Promise<{ data: unknown; error: { message: string } | null }>;
    functions: {
      invoke: (name: string, opts?: { method?: string; body?: unknown }) => Promise<{ data: unknown; error: unknown }>;
    };
  };
}

const stateSchema = z.object({
  identity_ok: z.boolean(),
  account: z
    .object({
      bank_name: z.string(),
      account_name: z.string(),
      last4: z.string(),
      confirmed_at: z.string(),
      paused_until: z.string().nullable().optional(),
    })
    .nullable(),
  review: z
    .object({
      check_id: z.string(),
      status: z.enum(['pending_review', 'approved', 'rejected']),
      bank_name: z.string(),
      last4: z.string(),
      resolved_name: z.string(),
      note: z.string().nullable().optional(),
      expired: z.boolean().optional(),
    })
    .nullable(),
});
export type VendorBankState = z.infer<typeof stateSchema>;

const banksSchema = z.object({ banks: z.array(z.object({ code: z.string(), name: z.string() })) });
const resolveSchema = z.object({
  check_id: z.string(),
  account_name: z.string(),
  match: z.enum(['match', 'review']),
  bank_name: z.string().nullable().optional(),
});
export type BankResolve = z.infer<typeof resolveSchema>;

export type BankResult<T> = { ok: true; data: T } | { ok: false; code: string };

const MESSAGES: Record<string, string> = {
  identity_not_verified: 'Finish your identity check first. Then you can add your account.',
  account_not_found: 'We could not find that account. Check the bank and the number.',
  too_many_checks: 'Too many tries. Please wait an hour and try again.',
  invalid_input: 'Check the bank and enter all 10 digits.',
  check_not_usable: 'This check has expired. Please start again.',
  payout_locked: 'Your password was reset by WhatsApp recently, so the payout account cannot be changed yet. Try again in a few days.',
  number_changed: 'The number is not the one we checked. Please start again.',
  account_changed: 'The account details changed. Please start again.',
  provider_not_configured: 'Account checks are not ready yet. Please try again later.',
  subaccount_failed: 'We could not finish setting up your account. Please try again.',
  wrong_password: 'That password is not right.',
  wrong_email_code: 'That emailed code is not right, or it has expired.',
  wrong_code: 'That two-factor code is not right.',
  wrong_recovery_code: 'That recovery code is not right, or it has been used.',
  locked: 'Too many tries. Wait 15 minutes, then try again.',
  second_step_required: 'Enter your two-factor code first.',
};

export function bankErrorText(code: string): string {
  return MESSAGES[code] ?? 'Something went wrong. Please try again.';
}

async function invoke(client: AskAlertSupabase, body: Record<string, unknown>): Promise<BankResult<unknown>> {
  const { data, error } = await remote(client).functions.invoke('vendor-bank', { method: 'POST', body });
  if (error) {
    const ctx = (error as { context?: Response }).context;
    try {
      const j = (await ctx?.clone().json()) as { code?: string } | undefined;
      if (j?.code) return { ok: false, code: j.code };
    } catch {
      /* fall through */
    }
    return { ok: false, code: 'request_failed' };
  }
  return { ok: true, data };
}

export async function getVendorBankState(client: AskAlertSupabase): Promise<BankResult<VendorBankState>> {
  const { data, error } = await remote(client).rpc('vendor_bank_state');
  const parsed = stateSchema.safeParse(data);
  if (error || !parsed.success) return { ok: false, code: 'state_failed' };
  return { ok: true, data: parsed.data };
}

/** "This was not me": payouts stay paused for a week and the team is told. */
export async function reportBankNotMe(client: AskAlertSupabase): Promise<BankResult<{ paused_until: string }>> {
  const { data, error } = await remote(client).rpc('vendor_bank_report_not_me');
  const parsed = z.object({ paused_until: z.string() }).safeParse(data);
  if (error || !parsed.success) return { ok: false, code: 'request_failed' };
  return { ok: true, data: parsed.data };
}

export async function listBanks(client: AskAlertSupabase): Promise<BankResult<{ code: string; name: string }[]>> {
  const r = await invoke(client, { action: 'banks' });
  if (!r.ok) return r;
  const parsed = banksSchema.safeParse(r.data);
  return parsed.success ? { ok: true, data: parsed.data.banks } : { ok: false, code: 'banks_failed' };
}

export async function resolveBankAccount(
  client: AskAlertSupabase,
  bankCode: string,
  accountNumber: string,
): Promise<BankResult<BankResolve>> {
  const r = await invoke(client, { action: 'resolve', bank_code: bankCode, account_number: accountNumber });
  if (!r.ok) return r;
  const parsed = resolveSchema.safeParse(r.data);
  return parsed.success ? { ok: true, data: parsed.data } : { ok: false, code: 'resolve_failed' };
}

export async function confirmBankAccount(
  client: AskAlertSupabase,
  checkId: string,
  accountNumber: string,
  proof: { password: string; email_code: string; totp: string },
): Promise<BankResult<{ status: 'confirmed' | 'pending_review'; paused_until: string | null }>> {
  const r = await invoke(client, { action: 'confirm', check_id: checkId, account_number: accountNumber, ...proof });
  if (!r.ok) return r;
  const parsed = z
    .object({ status: z.enum(['confirmed', 'pending_review']), paused_until: z.string().nullable().optional() })
    .safeParse(r.data);
  return parsed.success
    ? { ok: true, data: { status: parsed.data.status, paused_until: parsed.data.paused_until ?? null } }
    : { ok: false, code: 'confirm_failed' };
}
