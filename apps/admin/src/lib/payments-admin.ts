import {
  adminLedgerHoldWarning,
  DEFAULT_ESCROW_ROUTER_CONFIG,
  type EscrowRouterConfig,
} from '@askalert/payments/browser';
import type { AdminRpcClient } from '@askalert/db';

type PaymentsRpc = AdminRpcClient;

export type PaymentsAdminState = {
  router: EscrowRouterConfig;
  flutterwaveHoldConfirmed: boolean;
  legalOpinionOnFile: boolean;
  strategyEnabled: boolean;
  sandbox: boolean;
  commissionPct: number;
  processingFeeMinor: number;
  feeBearer: 'platform' | 'vendor';
  redirectBaseUrl: string;
};

export type AdminPaymentRow = {
  id: string;
  purpose: string;
  status: string;
  amount_minor: number;
  currency: string;
  provider: string;
  tx_ref: string | null;
  booking_id: string | null;
  created_at: string;
  paid_at: string | null;
  failed_reason: string | null;
};

export type AdminPayoutRow = {
  id: string;
  vendor_profile_id: string;
  amount_minor: number;
  currency: string;
  status: string;
  created_at: string;
  paid_at: string | null;
  failure_reason: string | null;
};

export type AdminClaimRow = {
  id: string;
  kind: string;
  status: string;
  summary: string;
  outcome: string | null;
  booking_id: string | null;
  created_at: string;
  resolved_at: string | null;
};

export function defaultPaymentsAdminState(): PaymentsAdminState {
  return {
    router: structuredClone(DEFAULT_ESCROW_ROUTER_CONFIG),
    flutterwaveHoldConfirmed: false,
    legalOpinionOnFile: false,
    strategyEnabled: false,
    sandbox: true,
    commissionPct: 10,
    processingFeeMinor: 0,
    feeBearer: 'platform',
    redirectBaseUrl: 'https://www.askalert.com',
  };
}

/** @deprecated localStorage removed in Prompt 88 — kept as no-op for old imports. */
export function loadPaymentsAdminState(): PaymentsAdminState {
  return defaultPaymentsAdminState();
}

/** @deprecated */
export function savePaymentsAdminState(_state: PaymentsAdminState): void {
  // Intentionally empty — settings live in Supabase.
}

export async function fetchPaymentProviderSettings(
  client: PaymentsRpc,
): Promise<PaymentsAdminState> {
  const { data, error } = await client.rpc('admin_get_payment_provider_settings');
  if (error || !data || typeof data !== 'object') {
    return defaultPaymentsAdminState();
  }
  const row = data as Record<string, unknown>;
  return {
    ...defaultPaymentsAdminState(),
    sandbox: Boolean(row.sandbox ?? true),
    strategyEnabled: Boolean(row.staged_strategies_enabled ?? false),
    flutterwaveHoldConfirmed: Boolean(row.flutterwave_hold_confirmed ?? false),
    legalOpinionOnFile: Boolean(row.legal_opinion_on_file ?? false),
    commissionPct: Number(row.commission_pct ?? 10),
    processingFeeMinor: Number(row.processing_fee_minor ?? 0),
    feeBearer: row.fee_bearer === 'vendor' ? 'vendor' : 'platform',
    redirectBaseUrl: String(row.redirect_base_url ?? 'https://www.askalert.com'),
  };
}

export async function savePaymentProviderSettings(
  client: PaymentsRpc,
  state: PaymentsAdminState,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await client.rpc('admin_save_payment_provider_settings', {
    p_patch: {
      sandbox: state.sandbox,
      staged_strategies_enabled: state.strategyEnabled,
      flutterwave_hold_confirmed: state.flutterwaveHoldConfirmed,
      legal_opinion_on_file: state.legalOpinionOnFile,
      commission_pct: state.commissionPct,
      processing_fee_minor: state.processingFeeMinor,
      fee_bearer: state.feeBearer,
      redirect_base_url: state.redirectBaseUrl,
    },
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export async function fetchAdminPayments(
  client: PaymentsRpc,
  status?: string | null,
): Promise<{ rows: AdminPaymentRow[]; total: number }> {
  const { data, error } = await client.rpc('admin_list_payments', {
    p_status: status ?? null,
    p_limit: 100,
    p_offset: 0,
  });
  if (error || !data || typeof data !== 'object') {
    return { rows: [], total: 0 };
  }
  const payload = data as { rows?: AdminPaymentRow[]; total?: number };
  return { rows: payload.rows ?? [], total: payload.total ?? 0 };
}

export async function fetchAdminPayouts(
  client: PaymentsRpc,
  status?: string | null,
): Promise<{ rows: AdminPayoutRow[]; total: number }> {
  const { data, error } = await client.rpc('admin_list_payouts', {
    p_status: status ?? null,
    p_limit: 100,
    p_offset: 0,
  });
  if (error || !data || typeof data !== 'object') {
    return { rows: [], total: 0 };
  }
  const payload = data as { rows?: AdminPayoutRow[]; total?: number };
  return { rows: payload.rows ?? [], total: payload.total ?? 0 };
}

export async function fetchAdminClaims(
  client: PaymentsRpc,
  status?: string | null,
): Promise<{ rows: AdminClaimRow[]; total: number }> {
  const { data, error } = await client.rpc('admin_list_claims', {
    p_status: status ?? null,
    p_limit: 100,
    p_offset: 0,
  });
  if (error || !data || typeof data !== 'object') {
    return { rows: [], total: 0 };
  }
  const payload = data as { rows?: AdminClaimRow[]; total?: number };
  return { rows: payload.rows ?? [], total: payload.total ?? 0 };
}

export async function resolveAdminClaim(
  client: PaymentsRpc,
  input: {
    claimId: string;
    outcome: string;
    note: string;
    amountMinor: number | null;
  },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await client.rpc('admin_resolve_claim', {
    p_claim_id: input.claimId,
    p_outcome: input.outcome,
    p_note: input.note,
    p_amount_minor: input.amountMinor,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}

export { adminLedgerHoldWarning };
