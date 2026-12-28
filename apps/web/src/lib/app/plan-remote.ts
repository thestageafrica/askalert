import { z } from 'zod';
import type { AskAlertSupabase } from '@askalert/db';
import type {
  EntitlementAction,
  EntitlementDecision,
  PlanAudience,
  PurchaseKind,
  UserPlanState,
} from '@askalert/core';
import { emptyUsage, planLimitsSchema } from '@askalert/core';

const planStateSchema = z.object({
  userId: z.string().uuid(),
  mode: z.enum(['buyer', 'vendor']),
  planId: z.string(),
  planSlug: z.string().optional(),
  planName: z.string(),
  planVersion: z.coerce.number().int(),
  status: z.enum(['active', 'expired', 'cancelled']),
  startsAt: z.string(),
  endsAt: z.string().nullish().transform((value) => value ?? ''),
  limits: z.record(z.unknown()).optional(),
  features: z.record(z.unknown()).optional(),
  usage: z
    .object({
      requests: z.coerce.number().int().nonnegative(),
      vendorContacts: z.coerce.number().int().nonnegative().optional(),
      relayedMessages: z.coerce.number().int().nonnegative(),
      aiSuggestions: z.coerce.number().int().nonnegative(),
      whatsappMessages: z.coerce.number().int().nonnegative().optional(),
      leadAlerts: z.coerce.number().int().nonnegative(),
      chatMessages: z.coerce.number().int().nonnegative(),
      autopilotSessions: z.coerce.number().int().nonnegative().optional(),
    })
    .passthrough(),
  bonusLeadAlerts: z.coerce.number().int().nonnegative(),
  walletBalanceMinor: z.coerce.number().int().nonnegative(),
  creditPackMinor: z.coerce.number().int().positive(),
});

export type RemotePlanSnapshot = z.infer<typeof planStateSchema>;

const consumeResultSchema = z.object({
  outcome: z.enum(['allow', 'warn', 'warn_at_80', 'block']),
  reason: z.string().optional().default(''),
  next_step: z.string().optional().default(''),
  remaining: z.number().int().optional(),
  limit: z.number().int().optional(),
  credits_spent: z.number().int().optional(),
  credit_balance: z.number().int().optional(),
  action: z.string().optional(),
  idempotent: z.boolean().optional(),
});

function remote(client: AskAlertSupabase) {
  return client as unknown as {
    rpc: (
      fn: string,
      args?: Record<string, unknown>,
    ) => Promise<{ data: unknown; error: { message: string } | null }>;
  };
}

export function snapshotToUserPlanState(snapshot: RemotePlanSnapshot): UserPlanState {
  const usage = emptyUsage();
  usage.requests = snapshot.usage.requests;
  usage.vendorContacts = snapshot.usage.vendorContacts ?? 0;
  usage.relayedMessages = snapshot.usage.relayedMessages;
  usage.aiSuggestions = snapshot.usage.aiSuggestions;
  usage.whatsappMessages = snapshot.usage.whatsappMessages ?? 0;
  usage.leadAlerts = snapshot.usage.leadAlerts;
  usage.chatMessages = snapshot.usage.chatMessages;
  const limits = planLimitsSchema.strip().safeParse(snapshot.limits);
  return {
    userId: snapshot.userId,
    audience: snapshot.mode,
    planId: snapshot.planId,
    planVersion: snapshot.planVersion,
    status: snapshot.status,
    startsAt: snapshot.startsAt,
    endsAt: snapshot.endsAt,
    usage,
    bonusLeadAlerts: snapshot.bonusLeadAlerts,
    ...(snapshot.limits && limits.success ? { limits: limits.data } : {}),
  };
}

export async function fetchMyPlanState(
  client: AskAlertSupabase,
  mode: PlanAudience,
): Promise<RemotePlanSnapshot | null> {
  const { data, error } = await remote(client).rpc('get_my_plan_state', { p_mode: mode });
  if (error || data == null) {
    return null;
  }
  const parsed = planStateSchema.safeParse(data);
  return parsed.success ? parsed.data : null;
}

export async function consumeEntitlementRemote(
  client: AskAlertSupabase,
  input: {
    userId: string;
    mode: PlanAudience;
    action: EntitlementAction | string;
    context?: Record<string, unknown>;
    idempotencyKey: string;
  },
): Promise<EntitlementDecision> {
  const { data, error } = await remote(client).rpc('consume_entitlement', {
    p_user_id: input.userId,
    p_mode: input.mode,
    p_action: input.action,
    p_context: input.context ?? {},
    p_idempotency_key: input.idempotencyKey,
  });
  if (error) {
    return {
      outcome: 'block',
      remaining: 0,
      limit: 0,
      reason: 'We could not check your plan just now.',
      nextStep: 'Try again in a moment.',
    };
  }
  const parsed = consumeResultSchema.safeParse(data);
  if (!parsed.success) {
    return {
      outcome: 'block',
      remaining: 0,
      limit: 0,
      reason: 'We could not check your plan just now.',
      nextStep: 'Try again in a moment.',
    };
  }
  const row = parsed.data;
  const outcome =
    row.outcome === 'warn' || row.outcome === 'warn_at_80'
      ? 'warn_at_80'
      : row.outcome === 'block'
        ? 'block'
        : 'allow';
  if (outcome === 'allow') {
    return {
      outcome: 'allow',
      remaining: row.remaining,
      limit: row.limit,
    };
  }
  return {
    outcome,
    remaining: row.remaining ?? 0,
    limit: row.limit ?? 0,
    reason: row.reason || 'Plan limit reached.',
    nextStep: row.next_step || 'Top up or upgrade.',
  };
}

/** Map PurchaseKind (core domain) to the SQL p_kind the DB function expects. */
function toSqlKind(kind: PurchaseKind): 'buyer_starter' | 'vendor_pro' | 'credit_topup' {
  if (kind === 'starter_pass') return 'buyer_starter';
  // 'credit_pack' → 'credit_topup'
  return 'credit_topup';
}

export async function initiateRemotePlanPayment(
  client: AskAlertSupabase,
  kind: PurchaseKind,
): Promise<
  | { ok: true; paymentId: string; amountMinor: number; sandbox: boolean }
  | { ok: false; error: string }
> {
  const sqlKind = toSqlKind(kind);
  const idempotencyKey =
    typeof crypto !== 'undefined' && 'randomUUID' in crypto
      ? `plan:${sqlKind}:${crypto.randomUUID()}`
      : `plan:${sqlKind}:${Date.now()}`;
  const { data, error } = await remote(client).rpc('buyer_initiate_plan_payment', {
    p_kind: sqlKind,
    p_idempotency_key: idempotencyKey,
  });
  if (error) {
    if (error.message?.includes('invalid_kind')) {
      return { ok: false, error: 'This purchase type is not available.' };
    }
    return { ok: false, error: 'Payments are not configured yet. Please try again later.' };
  }
  const parsed = z
    .object({
      payment_id: z.string().uuid(),
      amount_minor: z.number().int().nonnegative(),
      sandbox: z.boolean().optional(),
    })
    .safeParse(data);
  if (!parsed.success) {
    return { ok: false, error: 'Plan purchase started, but the reply could not be read.' };
  }
  return {
    ok: true,
    paymentId: parsed.data.payment_id,
    amountMinor: parsed.data.amount_minor,
    sandbox: parsed.data.sandbox ?? true,
  };
}

export async function sandboxCompletePlanPurchase(
  client: AskAlertSupabase,
  kind: PurchaseKind,
  mode: PlanAudience,
): Promise<RemotePlanSnapshot | null> {
  const { data, error } = await remote(client).rpc('sandbox_complete_plan_purchase', {
    p_kind: kind,
    p_mode: mode,
  });
  if (error || data == null || typeof data !== 'object') {
    return null;
  }
  const state = (data as { state?: unknown }).state;
  const parsed = planStateSchema.safeParse(state);
  return parsed.success ? parsed.data : null;
}
