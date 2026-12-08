'use client';

import { useMemo } from 'react';
import { getActivePlan, getPlanBySlug } from '@askalert/core';
import { usePlanStore } from './plan-store';

export type BuyerPlanAllowances = {
  requestUsed: number;
  requestLimit: number;
  /** Current asks left this month (limit − used). Not “after next ask”. */
  requestRemaining: number;
};

/**
 * Display counters for buyer plan surfaces (home card, header pill).
 * Do not use checkEntitlement().remaining for display — that value is
 * remaining after the next action, so Free (2) with 0 used shows 1.
 */
export function useBuyerPlanAllowances(): BuyerPlanAllowances {
  const { state } = usePlanStore();

  return useMemo(() => {
    const plan = getActivePlan(state) ?? getPlanBySlug('buyer_free');
    const requestLimit = plan?.limits.requestsPerMonth ?? 0;
    const requestUsed = state.usage.requests;
    const requestRemaining = Math.max(0, requestLimit - requestUsed);
    return { requestUsed, requestLimit, requestRemaining };
  }, [state]);
}
