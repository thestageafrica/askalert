'use client';

import {
  createContext,
  useCallback,
  useContext,
  useEffect,
  useMemo,
  useState,
  type ReactNode,
} from 'react';
import {
  checkEntitlement,
  createFreeSubscription,
  getActivePlan,
  getPlanById,
  MOCK_CREDIT_PACK_MINOR,
  recordUsage,
  DEFAULT_UNIT_COSTS,
  type EntitlementAction,
  type EntitlementDecision,
  type PlanAudience,
  type PurchaseKind,
  type UserPlanState,
} from '@askalert/core';
import { useAuth } from '../auth/auth-provider';
import { loadAppLimits } from './app-limits';
import { webBrowserClient, webSupabaseEnabled } from '../supabase-browser';
import {
  consumeEntitlementRemote,
  fetchMyPlanState,
  sandboxCompletePlanPurchase,
  snapshotToUserPlanState,
  type RemotePlanSnapshot,
} from './plan-remote';

type ConsumeResult = {
  decision: EntitlementDecision;
  blocked: boolean;
};

type EntitlementCheckContext = {
  vendorsOnRequest?: number;
  serviceAreaCount?: number;
  kind?: string;
  tokens?: number;
  minutes?: number;
  requestId?: string;
};

type PlanStore = {
  state: UserPlanState;
  planName: string;
  walletBalanceMinor: number;
  creditPackMinor: number;
  /** True only when running without Supabase (local demo). */
  usingMockFallback: boolean;
  ready: boolean;
  /** Non-null when the server returned an error after retrying. */
  fetchError: string | null;
  refresh: () => Promise<void>;
  check: (
    action: EntitlementAction,
    context?: number | EntitlementCheckContext,
  ) => EntitlementDecision;
  consume: (
    action: EntitlementAction,
    context?: number | EntitlementCheckContext,
  ) => Promise<ConsumeResult>;
  buyStarter: () => void;
  buyCreditPack: () => void;
  completePurchase: (kind: PurchaseKind) => void | Promise<void>;
};

const PlanStoreContext = createContext<PlanStore | null>(null);

function normalizeContext(
  context?: number | EntitlementCheckContext,
): EntitlementCheckContext {
  if (typeof context === 'number') {
    return { vendorsOnRequest: context };
  }
  return context ?? {};
}

function usageTypeFor(action: EntitlementAction, audience: PlanAudience) {
  switch (action) {
    case 'start_request':
      return 'request' as const;
    case 'contact_vendors':
      return 'vendor_contact' as const;
    case 'relay_message':
      return audience === 'vendor' ? ('chat_message' as const) : ('relay_message' as const);
    case 'ai_suggestion':
      return 'ai_suggestion' as const;
    case 'send_whatsapp':
      return audience === 'vendor' ? ('lead_alert' as const) : ('wa_service' as const);
    case 'select_service_area':
      return null;
    default: {
      const _exhaustive: never = action;
      return _exhaustive;
    }
  }
}

function applySnapshot(
  snapshot: RemotePlanSnapshot,
  setState: (s: UserPlanState) => void,
  setWallet: (n: number) => void,
  setPack: (n: number) => void,
  setPlanName: (n: string) => void,
) {
  setState(snapshotToUserPlanState(snapshot));
  setWallet(snapshot.walletBalanceMinor);
  setPack(snapshot.creditPackMinor);
  setPlanName(snapshot.planName);
}

export function PlanStoreProvider({
  children,
  audience = 'buyer',
}: {
  children: ReactNode;
  audience?: PlanAudience;
}) {
  const { user, supabaseConfigured, ready: authReady } = useAuth();
  const supabaseOn = webSupabaseEnabled() && supabaseConfigured;
  const [state, setState] = useState<UserPlanState>(() =>
    createFreeSubscription({
      userId: audience === 'vendor' ? 'demo-vendor' : 'demo-buyer',
      audience,
    }),
  );
  const [walletBalanceMinor, setWalletBalanceMinor] = useState(0);
  const [creditPackMinor, setCreditPackMinor] = useState(MOCK_CREDIT_PACK_MINOR);
  const [planNameOverride, setPlanNameOverride] = useState<string | null>(null);
  const [ready, setReady] = useState(!supabaseOn);
  const [fetchError, setFetchError] = useState<string | null>(null);

  useEffect(() => {
    if (supabaseOn && user?.id) void loadAppLimits();
  }, [supabaseOn, user?.id]);

  const plan = getActivePlan(state) ?? getPlanById(state.planId);
  const planName = planNameOverride ?? plan?.name ?? 'Free';
  const usingMockFallback = !supabaseOn;

  const refresh = useCallback(async () => {
    if (!supabaseOn || !user?.id) {
      setReady(true);
      return;
    }
    const client = webBrowserClient();
    if (!client) {
      setReady(true);
      return;
    }
    let snapshot = await fetchMyPlanState(client, audience);
    if (!snapshot) {
      // Session may have expired; refresh once and retry.
      await client.auth.refreshSession();
      snapshot = await fetchMyPlanState(client, audience);
    }
    if (snapshot) {
      applySnapshot(
        snapshot,
        setState,
        setWalletBalanceMinor,
        setCreditPackMinor,
        setPlanNameOverride,
      );
      setFetchError(null);
    } else {
      setFetchError("Couldn't load your plan. Pull to refresh.");
    }
    setReady(true);
  }, [audience, supabaseOn, user?.id]);

  useEffect(() => {
    if (!authReady) {
      return;
    }
    void refresh();
  }, [authReady, refresh]);

  const check = useCallback(
    (action: EntitlementAction, context?: number | EntitlementCheckContext) =>
      checkEntitlement(state, action, normalizeContext(context)),
    [state],
  );

  const consume = useCallback(
    async (
      action: EntitlementAction,
      context?: number | EntitlementCheckContext,
    ): Promise<ConsumeResult> => {
      const ctx = normalizeContext(context);
      if (supabaseOn && user?.id) {
        const client = webBrowserClient();
        if (!client) {
          return {
            decision: {
              outcome: 'block',
              remaining: 0,
              limit: 0,
              reason: 'Supabase is not ready.',
              nextStep: 'Refresh and try again.',
            },
            blocked: true,
          };
        }
        const key = `ui:${action}:${user.id}:${Date.now()}:${Math.random().toString(36).slice(2, 10)}`;
        const decision = await consumeEntitlementRemote(client, {
          userId: user.id,
          mode: audience,
          action,
          context: {
            vendorsOnRequest: ctx.vendorsOnRequest,
            serviceAreaCount: ctx.serviceAreaCount,
            kind: ctx.kind,
            tokens: ctx.tokens,
            minutes: ctx.minutes,
            request_id: ctx.requestId,
          },
          idempotencyKey: key,
        });
        await refresh();
        return { decision, blocked: decision.outcome === 'block' };
      }

      const decision = checkEntitlement(state, action, ctx);
      if (decision.outcome === 'block') {
        return { decision, blocked: true };
      }
      const usageType = usageTypeFor(action, state.audience);
      if (!usageType) {
        return { decision, blocked: false };
      }
      const { state: next } = recordUsage({
        state,
        type: usageType,
        settings: DEFAULT_UNIT_COSTS,
      });
      setState(next);
      return { decision, blocked: false };
    },
    [audience, refresh, state, supabaseOn, user?.id],
  );

  const completePurchase = useCallback(
    async (kind: PurchaseKind) => {
      if (supabaseOn && user?.id) {
        const client = webBrowserClient();
        if (!client) {
          return;
        }
        const snapshot = await sandboxCompletePlanPurchase(client, kind, audience);
        if (snapshot) {
          applySnapshot(
            snapshot,
            setState,
            setWalletBalanceMinor,
            setCreditPackMinor,
            setPlanNameOverride,
          );
        } else {
          await refresh();
        }
        return;
      }
      // Local demo only when Supabase is off.
      if (kind === 'credit_pack') {
        setWalletBalanceMinor((balance) => balance + creditPackMinor);
        return;
      }
      const starter = getPlanById('plan_buyer_starter');
      if (!starter) {
        return;
      }
      const now = new Date();
      const ends = new Date(now.getTime());
      ends.setUTCDate(ends.getUTCDate() + starter.periodDays);
      setState({
        ...state,
        audience: 'buyer',
        planId: starter.id,
        planVersion: state.planVersion + 1,
        status: 'active',
        startsAt: now.toISOString(),
        endsAt: ends.toISOString(),
      });
      setPlanNameOverride(starter.name);
    },
    [audience, creditPackMinor, refresh, state, supabaseOn, user?.id],
  );

  const buyStarter = useCallback(() => {
    void completePurchase('starter_pass');
  }, [completePurchase]);

  const buyCreditPack = useCallback(() => {
    void completePurchase('credit_pack');
  }, [completePurchase]);

  const value = useMemo(
    () => ({
      state,
      planName,
      walletBalanceMinor,
      creditPackMinor,
      usingMockFallback,
      ready,
      fetchError,
      refresh,
      check,
      consume,
      buyStarter,
      buyCreditPack,
      completePurchase,
    }),
    [
      state,
      planName,
      walletBalanceMinor,
      creditPackMinor,
      usingMockFallback,
      ready,
      fetchError,
      refresh,
      check,
      consume,
      buyStarter,
      buyCreditPack,
      completePurchase,
    ],
  );

  return <PlanStoreContext.Provider value={value}>{children}</PlanStoreContext.Provider>;
}

export function usePlanStore(): PlanStore {
  const ctx = useContext(PlanStoreContext);
  if (!ctx) {
    throw new Error('usePlanStore must be used within PlanStoreProvider');
  }
  return ctx;
}
