'use client';

import { useMemo } from 'react';
import { getActivePlan, getPlanBySlug } from '@askalert/core';
import { usePlanStore } from '../app/plan-store';

export type VendorPlanAllowances = {
  chatRemaining: number;
  chatLimit: number;
  /** "46 of 60 left" — same string shown in header pill, chat footer, and menu card. */
  chatLabel: string;
  leadRemaining: number;
  leadLimit: number;
  leadLabel: string;
};

/**
 * Single source of truth for vendor plan counters.
 * All surfaces (header pill, chat footer, menu card) must import this hook
 * so they always show the same number.
 */
export function useVendorPlanAllowances(): VendorPlanAllowances {
  const { state } = usePlanStore();

  return useMemo(() => {
    const plan = getActivePlan(state) ?? getPlanBySlug('vendor_free');
    const limits = plan?.limits;
    const chatLimit = limits?.chatMessages ?? 0;
    const leadLimit = (limits?.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts;
    const chatRemaining = Math.max(0, chatLimit - state.usage.chatMessages);
    const leadRemaining = Math.max(0, leadLimit - state.usage.leadAlerts);
    return {
      chatRemaining,
      chatLimit,
      chatLabel: `${chatRemaining} of ${chatLimit} left`,
      leadRemaining,
      leadLimit,
      leadLabel: `${leadRemaining} of ${leadLimit} left`,
    };
  }, [state]);
}
