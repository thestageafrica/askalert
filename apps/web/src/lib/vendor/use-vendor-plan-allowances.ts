'use client';

import { useMemo } from 'react';
import { getActivePlan, getPlanBySlug } from '@askalert/core';
import { usePlanStore } from '../app/plan-store';
import { chatNotice } from '../app/plan-notices';
import { usePublicPrices } from '../app/public-prices';

export type VendorPlanAllowances = {
  chatRemaining: number;
  chatLimit: number;
  /** "46 of 60 left" — same string shown in header pill, chat footer, and menu card. */
  chatLabel: string;
  /** Credit pays for the next message, so a used-up allowance is not a warning. */
  chatCovered: boolean;
  /** The line above the message box. */
  chatLine: string | null;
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
  const { state, walletBalanceMinor } = usePlanStore();
  const extraPriceMinor = usePublicPrices()?.extra_chat_message_minor ?? null;

  return useMemo(() => {
    const plan = getActivePlan(state) ?? getPlanBySlug('vendor_free');
    const limits = plan?.limits;
    const chatLimit = limits?.chatMessages ?? 0;
    const leadLimit = (limits?.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts;
    const chatRemaining = Math.max(0, chatLimit - state.usage.chatMessages);
    const leadRemaining = Math.max(0, leadLimit - state.usage.leadAlerts);
    const notice = chatNotice({ used: state.usage.chatMessages, limit: chatLimit, balanceMinor: walletBalanceMinor, extraPriceMinor });
    return {
      chatCovered: notice.covered,
      chatLine: notice.line,
      chatRemaining,
      chatLimit,
      chatLabel: `${chatRemaining} of ${chatLimit} left`,
      leadRemaining,
      leadLimit,
      leadLabel: `${leadRemaining} of ${leadLimit} left`,
    };
  }, [state, walletBalanceMinor, extraPriceMinor]);
}
