import type { AskAlertSupabase } from '@askalert/db';
import { z } from 'zod';
import type { UnitCostSettings, UsageEventType } from '@askalert/core';
import { DEFAULT_UNIT_COSTS } from '@askalert/core';
import { adminRpc } from './admin-rpc';

const usageUserSchema = z.object({
  user_id: z.string(),
  display_name: z.string(),
  audience: z.enum(['buyer', 'vendor']),
  plan_id: z.string(),
  plan_version: z.number().int(),
  usage: z.object({
    requests: z.number().int(),
    relayedMessages: z.number().int(),
    aiSuggestions: z.number().int(),
    leadAlerts: z.number().int(),
    chatMessages: z.number().int().optional(),
  }),
  wallet_balance_minor: z.number().int(),
});

const usageEventSchema = z.object({
  id: z.string(),
  user_id: z.string(),
  type: z.string(),
  units: z.number().int(),
  est_cost_minor: z.number().int(),
  created_at: z.string(),
  request_id: z.string().nullable().optional(),
  mode: z.string().nullable().optional(),
  action: z.string().nullable().optional(),
});

export type RemoteUsageUser = {
  userId: string;
  displayName: string;
  audience: 'buyer' | 'vendor';
  planId: string;
  planVersion: number;
  usage: {
    requests: number;
    relayedMessages: number;
    aiSuggestions: number;
    leadAlerts: number;
  };
  bonusLeadAlerts: number;
  walletBalanceMinor: number;
};

export type RemoteUsageEvent = {
  id: string;
  userId: string;
  type: UsageEventType | string;
  units: number;
  estCostMinor: number;
  createdAt: string;
  requestId?: string;
};

export async function fetchUsageUsers(
  client: AskAlertSupabase,
  query = '',
): Promise<RemoteUsageUser[]> {
  const { data, error } = await adminRpc(client, 'admin_list_usage_users', { p_query: query });
  if (error || data == null) {
    return [];
  }
  const rows = z.array(usageUserSchema).safeParse(data);
  if (!rows.success) {
    return [];
  }
  return rows.data.map((row) => ({
    userId: row.user_id,
    displayName: row.display_name,
    audience: row.audience,
    planId: row.plan_id,
    planVersion: row.plan_version,
    usage: {
      requests: row.usage.requests,
      relayedMessages: row.usage.relayedMessages,
      aiSuggestions: row.usage.aiSuggestions,
      leadAlerts: row.usage.leadAlerts,
    },
    bonusLeadAlerts: 0,
    walletBalanceMinor: row.wallet_balance_minor,
  }));
}

export async function fetchUsageEvents(
  client: AskAlertSupabase,
  input?: { userId?: string; type?: string },
): Promise<RemoteUsageEvent[]> {
  const { data, error } = await adminRpc(client, 'admin_list_usage_events', {
    p_user_id: input?.userId ?? null,
    p_type: input?.type ?? null,
    p_limit: 300,
  });
  if (error || data == null) {
    return [];
  }
  const rows = z.array(usageEventSchema).safeParse(data);
  if (!rows.success) {
    return [];
  }
  return rows.data.map((row) => ({
    id: row.id,
    userId: row.user_id,
    type: row.type,
    units: row.units,
    estCostMinor: row.est_cost_minor,
    createdAt: row.created_at,
    requestId: row.request_id ?? undefined,
  }));
}

export async function grantCreditsRemote(
  client: AskAlertSupabase,
  input: { userId: string; mode: 'buyer' | 'vendor'; amountMinor: number; reason: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await adminRpc<{ ok?: boolean; error?: string }>(
    client,
    'admin_grant_credits',
    {
      p_user_id: input.userId,
      p_mode: input.mode,
      p_amount_credits: input.amountMinor,
      p_reason: input.reason,
    },
  );
  if (error) {
    return { ok: false, error: error.message };
  }
  if (data && data.ok === false) {
    return { ok: false, error: data.error ?? 'Could not grant credits.' };
  }
  return { ok: true };
}

export async function voidCreditsRemote(
  client: AskAlertSupabase,
  input: { userId: string; mode: 'buyer' | 'vendor'; amountMinor: number; reason: string },
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { data, error } = await adminRpc<{ ok?: boolean; error?: string }>(
    client,
    'admin_void_credits',
    {
      p_user_id: input.userId,
      p_mode: input.mode,
      p_amount_credits: input.amountMinor,
      p_reason: input.reason,
    },
  );
  if (error) {
    return { ok: false, error: error.message };
  }
  if (data && data.ok === false) {
    return { ok: false, error: data.error ?? 'Could not void credits.' };
  }
  return { ok: true };
}

export async function fetchUnitCosts(client: AskAlertSupabase): Promise<UnitCostSettings> {
  const { data, error } = await adminRpc<Record<string, number>>(client, 'admin_get_unit_costs');
  if (error || !data || typeof data !== 'object') {
    return DEFAULT_UNIT_COSTS;
  }
  return { costsMinor: data };
}

export async function saveUnitCosts(
  client: AskAlertSupabase,
  costs: UnitCostSettings,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const { error } = await adminRpc(client, 'admin_set_unit_costs', {
    p_costs: costs.costsMinor,
  });
  if (error) {
    return { ok: false, error: error.message };
  }
  return { ok: true };
}
