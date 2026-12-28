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
  DEFAULT_UNIT_COSTS,
  listPlans,
  type UnitCostSettings,
  type UsageEventType,
} from '@askalert/core';
import {
  getLiveVersion,
  planFromCatalogue,
  publishPlanVersion,
  rollbackPlanVersion,
  type AdminPlanRecord,
  type PlanDraftInput,
} from './plan-admin';
import { fetchPlans, publishPlanRemote } from './plans-remote';
import { useAdminAuth } from './admin-auth';
import {
  fetchUnitCosts,
  fetchUsageEvents,
  fetchUsageUsers,
  grantCreditsRemote,
  saveUnitCosts,
  voidCreditsRemote,
} from './billing-remote';
import { adminBrowserClient, adminSupabaseEnabled } from './supabase-browser';

export type MockUsageEvent = {
  id: string;
  userId: string;
  type: UsageEventType;
  units: number;
  estCostMinor: number;
  createdAt: string;
  requestId?: string;
};

export type MockUsageUser = {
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

export type AuditEntry = {
  id: string;
  at: string;
  actorRole: string;
  action: string;
  reason: string;
  meta?: Record<string, string | number>;
};

export type CostAlertThresholds = {
  dailyCostMinor: number;
  userCostMinor: number;
};

type BillingAdminStore = {
  plans: AdminPlanRecord[];
  users: MockUsageUser[];
  events: MockUsageEvent[];
  unitCosts: UnitCostSettings;
  thresholds: CostAlertThresholds;
  auditLog: AuditEntry[];
  publishPlan: (planId: string, draft: PlanDraftInput) => Promise<{ ok: true } | { ok: false; error: string }>;
  rollbackPlan: (planId: string, version: number, reason: string) => Promise<{ ok: true } | { ok: false; error: string }>;
  /** False when the saved plans could not be read: what is shown is then only the starting catalogue. */
  plansLoaded: boolean;
  grantCredit: (input: {
    userId: string;
    amountMinor: number;
    reason: string;
    actorRole: string;
  }) => Promise<{ ok: true } | { ok: false; error: string }> | { ok: true } | { ok: false; error: string };
  voidCredit: (input: {
    userId: string;
    amountMinor: number;
    reason: string;
    actorRole: string;
  }) => Promise<{ ok: true } | { ok: false; error: string }> | { ok: true } | { ok: false; error: string };
  refreshBilling: () => Promise<void>;
  setUnitCosts: (next: UnitCostSettings) => void;
  setThresholds: (next: CostAlertThresholds) => void;
  liveFromServer: boolean;
};

const BillingContext = createContext<BillingAdminStore | null>(null);

function seedUsers(): MockUsageUser[] {
  return [
    {
      userId: 'buyer-ada',
      displayName: 'Ada Buyer',
      audience: 'buyer',
      planId: 'plan_buyer_free',
      planVersion: 1,
      usage: { requests: 2, relayedMessages: 18, aiSuggestions: 4, leadAlerts: 0 },
      bonusLeadAlerts: 0,
      walletBalanceMinor: 0,
    },
    {
      userId: 'buyer-chi',
      displayName: 'Chioma Starter',
      audience: 'buyer',
      planId: 'plan_buyer_starter',
      planVersion: 1,
      usage: { requests: 3, relayedMessages: 40, aiSuggestions: 12, leadAlerts: 0 },
      bonusLeadAlerts: 0,
      walletBalanceMinor: 50_000,
    },
    {
      userId: 'vendor-nest',
      displayName: 'Lagos Nest',
      audience: 'vendor',
      planId: 'plan_vendor_free',
      planVersion: 1,
      usage: { requests: 0, relayedMessages: 0, aiSuggestions: 0, leadAlerts: 20 },
      bonusLeadAlerts: 0,
      walletBalanceMinor: 0,
    },
  ];
}

function seedEvents(): MockUsageEvent[] {
  const day = (offset: number, hour: number) => {
    const d = new Date('2026-11-24T00:00:00.000Z');
    d.setUTCDate(d.getUTCDate() - offset);
    d.setUTCHours(hour, 0, 0, 0);
    return d.toISOString();
  };
  return [
    {
      id: 'ue1',
      userId: 'buyer-ada',
      type: 'ai_suggestion',
      units: 2,
      estCostMinor: 400,
      createdAt: day(0, 9),
    },
    {
      id: 'ue2',
      userId: 'buyer-ada',
      type: 'wa_service',
      units: 1,
      estCostMinor: 350,
      createdAt: day(0, 11),
    },
    {
      id: 'ue3',
      userId: 'buyer-chi',
      type: 'sms',
      units: 1,
      estCostMinor: 500,
      createdAt: day(1, 14),
    },
    {
      id: 'ue4',
      userId: 'buyer-chi',
      type: 'stt',
      units: 3,
      estCostMinor: 450,
      createdAt: day(1, 16),
    },
    {
      id: 'ue5',
      userId: 'vendor-nest',
      type: 'places',
      units: 2,
      estCostMinor: 200,
      createdAt: day(2, 10),
    },
    {
      id: 'ue6',
      userId: 'buyer-chi',
      type: 'ai_tokens',
      units: 20,
      estCostMinor: 1000,
      createdAt: day(2, 12),
    },
    {
      id: 'ue7',
      userId: 'buyer-ada',
      type: 'request',
      units: 1,
      estCostMinor: 0,
      createdAt: day(0, 8),
      requestId: 'req_demo',
    },
  ];
}

export function BillingAdminProvider({ children }: { children: ReactNode }) {
  const { supabaseConfigured, ready: authReady } = useAdminAuth();
  const liveFromServer = adminSupabaseEnabled() && supabaseConfigured;
  const [plans, setPlans] = useState<AdminPlanRecord[]>(() =>
    listPlans(true).map(planFromCatalogue),
  );
  const [plansLoaded, setPlansLoaded] = useState(false);
  const [users, setUsers] = useState(seedUsers);
  const [events, setEvents] = useState(seedEvents);
  const [unitCosts, setUnitCostsState] = useState<UnitCostSettings>(DEFAULT_UNIT_COSTS);
  const [thresholds, setThresholds] = useState<CostAlertThresholds>({
    dailyCostMinor: 50_000,
    userCostMinor: 20_000,
  });
  const [auditLog, setAuditLog] = useState<AuditEntry[]>([]);

  const refreshBilling = useCallback(async () => {
    if (!liveFromServer) {
      return;
    }
    const client = adminBrowserClient();
    if (!client) {
      return;
    }
    const saved = await fetchPlans(client);
    if (saved) {
      setPlans(saved);
      setPlansLoaded(true);
    }
    const [nextUsers, nextEvents, nextCosts] = await Promise.all([
      fetchUsageUsers(client),
      fetchUsageEvents(client),
      fetchUnitCosts(client),
    ]);
    if (nextUsers.length > 0) {
      setUsers(nextUsers);
    } else {
      setUsers([]);
    }
    setEvents(
      nextEvents.map((event) => ({
        id: event.id,
        userId: event.userId,
        type: event.type as UsageEventType,
        units: event.units,
        estCostMinor: event.estCostMinor,
        createdAt: event.createdAt,
        requestId: event.requestId,
      })),
    );
    setUnitCostsState(nextCosts);
  }, [liveFromServer]);

  useEffect(() => {
    if (!authReady || !liveFromServer) {
      return;
    }
    void refreshBilling();
  }, [authReady, liveFromServer, refreshBilling]);

  const publishPlan = useCallback(async (planId: string, draft: PlanDraftInput) => {
    const target = plans.find((plan) => plan.id === planId);
    if (!target) {
      return { ok: false as const, error: 'Plan not found' };
    }
    const result = publishPlanVersion(target, draft);
    if (!result.ok) {
      return { ok: false as const, error: result.error };
    }
    if (liveFromServer) {
      const client = adminBrowserClient();
      if (!client || !plansLoaded) return { ok: false as const, error: 'The saved plans are not loaded. Reload the page.' };
      const saved = await publishPlanRemote(client, planId, target.currentVersion, draft);
      if (saved.ok) await refreshBilling();
      return saved;
    }
    setPlans((current) =>
      current.map((item) => (item.id === planId ? result.plan : item)),
    );
    return { ok: true as const };
  }, [plans, plansLoaded, liveFromServer, refreshBilling]);

  const rollbackPlan = useCallback(async (planId: string, version: number, reason: string) => {
    // Saved plans keep every version: going back publishes the old figures again as the newest one.
    if (liveFromServer) {
      const target = plans.find((plan) => plan.id === planId);
      const old = target?.versions.find((item) => item.version === version);
      if (!target || !old) return { ok: false as const, error: 'Version not found' };
      return publishPlan(planId, {
        slug: target.slug, audience: target.audience, name: target.name, disabled: target.disabled, currency: 'NGN',
        priceMinor: old.priceMinor, periodDays: old.periodDays, limits: old.limits, features: old.features, changeNote: reason,
      });
    }
    try {
      setPlans((current) =>
        current.map((plan) =>
          plan.id === planId ? rollbackPlanVersion(plan, version) : plan,
        ),
      );
      return { ok: true as const };
    } catch (error) {
      return {
        ok: false as const,
        error: error instanceof Error ? error.message : 'Could not roll back',
      };
    }
  }, [liveFromServer, plans, publishPlan]);

  const grantCredit = useCallback(
    async (input: {
      userId: string;
      amountMinor: number;
      reason: string;
      actorRole: string;
    }) => {
      const reason = input.reason.trim();
      if (reason.length < 3) {
        return { ok: false as const, error: 'A reason is required.' };
      }
      if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
        return { ok: false as const, error: 'Credit must be a positive Naira amount.' };
      }
      const user = users.find((item) => item.userId === input.userId);
      if (!user && !liveFromServer) {
        return { ok: false as const, error: 'User not found.' };
      }
      if (liveFromServer) {
        const client = adminBrowserClient();
        if (!client) {
          return { ok: false as const, error: 'Supabase is not ready.' };
        }
        const result = await grantCreditsRemote(client, {
          userId: input.userId,
          mode: user?.audience ?? 'buyer',
          amountMinor: input.amountMinor,
          reason,
        });
        if (!result.ok) {
          return result;
        }
        setAuditLog((current) => [
          {
            id: `audit_${Date.now()}`,
            at: new Date().toISOString(),
            actorRole: input.actorRole,
            action: 'grant_credit',
            reason,
            meta: { userId: input.userId, amountMinor: input.amountMinor },
          },
          ...current,
        ]);
        await refreshBilling();
        return { ok: true as const };
      }
      setUsers((current) =>
        current.map((item) =>
          item.userId === input.userId
            ? {
                ...item,
                walletBalanceMinor: item.walletBalanceMinor + input.amountMinor,
                bonusLeadAlerts:
                  item.audience === 'vendor'
                    ? item.bonusLeadAlerts + Math.floor(input.amountMinor / 10_000)
                    : item.bonusLeadAlerts,
              }
            : item,
        ),
      );
      setAuditLog((current) => [
        {
          id: `audit_${Date.now()}`,
          at: new Date().toISOString(),
          actorRole: input.actorRole,
          action: 'grant_credit',
          reason,
          meta: { userId: input.userId, amountMinor: input.amountMinor },
        },
        ...current,
      ]);
      return { ok: true as const };
    },
    [liveFromServer, refreshBilling, users],
  );

  const voidCredit = useCallback(
    async (input: {
      userId: string;
      amountMinor: number;
      reason: string;
      actorRole: string;
    }) => {
      const reason = input.reason.trim();
      if (reason.length < 3) {
        return { ok: false as const, error: 'A reason is required.' };
      }
      if (!Number.isInteger(input.amountMinor) || input.amountMinor <= 0) {
        return { ok: false as const, error: 'Amount must be a positive Naira amount.' };
      }
      const user = users.find((item) => item.userId === input.userId);
      if (liveFromServer) {
        const client = adminBrowserClient();
        if (!client) {
          return { ok: false as const, error: 'Supabase is not ready.' };
        }
        const result = await voidCreditsRemote(client, {
          userId: input.userId,
          mode: user?.audience ?? 'buyer',
          amountMinor: input.amountMinor,
          reason,
        });
        if (!result.ok) {
          return result;
        }
        setAuditLog((current) => [
          {
            id: `audit_${Date.now()}`,
            at: new Date().toISOString(),
            actorRole: input.actorRole,
            action: 'void_credit',
            reason,
            meta: { userId: input.userId, amountMinor: input.amountMinor },
          },
          ...current,
        ]);
        await refreshBilling();
        return { ok: true as const };
      }
      return { ok: false as const, error: 'Void needs a live server.' };
    },
    [liveFromServer, refreshBilling, users],
  );

  const setUnitCosts = useCallback(
    (next: UnitCostSettings) => {
      setUnitCostsState(next);
      if (liveFromServer) {
        const client = adminBrowserClient();
        if (client) {
          void saveUnitCosts(client, next);
        }
      }
    },
    [liveFromServer],
  );

  const value = useMemo(
    () => ({
      plans,
      users,
      events,
      unitCosts,
      thresholds,
      auditLog,
      publishPlan,
      rollbackPlan,
      plansLoaded,
      grantCredit,
      voidCredit,
      refreshBilling,
      setUnitCosts,
      setThresholds,
      liveFromServer,
    }),
    [
      plans,
      users,
      events,
      unitCosts,
      thresholds,
      auditLog,
      publishPlan,
      rollbackPlan,
      plansLoaded,
      grantCredit,
      voidCredit,
      refreshBilling,
      setUnitCosts,
      liveFromServer,
    ],
  );

  return <BillingContext.Provider value={value}>{children}</BillingContext.Provider>;
}

export function useBillingAdmin(): BillingAdminStore {
  const ctx = useContext(BillingContext);
  if (!ctx) {
    throw new Error('useBillingAdmin must be used within BillingAdminProvider');
  }
  return ctx;
}

export function findPlanLabel(plans: AdminPlanRecord[], planId: string): string {
  const plan = plans.find((item) => item.id === planId);
  if (!plan) {
    return planId;
  }
  const live = getLiveVersion(plan);
  return `${plan.name} v${live.version}`;
}
