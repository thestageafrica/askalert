'use client';

import { useEffect, useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import {
  getActivePlan,
  getPlanById,
  getPlanBySlug,
  listPlans,
  type PurchaseKind,
} from '@askalert/core';
import { Button, Sheet, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { usePlanStore } from '../../lib/app/plan-store';
import { createPaymentInvoice } from '../../lib/checkout-remote';
import { authClient } from '../../lib/auth/supabase-auth';
import { webSupabaseEnabled } from '../../lib/supabase-browser';
import { navigateStatic } from '../../lib/app/static-nav';
import { useFeatureSwitches } from '../../lib/app/feature-switches';
import { AGENT_MODES_OFF, withoutOffModes } from '../../lib/app/agent-modes';
import { useAgentModes } from '../../lib/app/use-agent-modes';
import { usePublicPrices } from '../../lib/app/public-prices';
import { daysLeft, limitNotice, planOffer, usageLink } from '../../lib/app/plan-notices';

const DEV_SANDBOX = process.env.NEXT_PUBLIC_DEV_SANDBOX_CHECKOUT === 'true';

function remainingOf(used: number, limit: number | undefined): { used: number; limit: number; remaining: number; pct: number } {
  const cap = limit ?? 0;
  const rem = Math.max(0, cap - used);
  const pct = cap > 0 ? Math.round((used / cap) * 100) : 0;
  return { used, limit: cap, remaining: rem, pct };
}

function usageColor(pct: number) {
  if (pct >= 100) return 'bg-warning';
  if (pct >= 80) return 'bg-orange-400';
  return 'bg-orange-500';
}

function usageTextColor(pct: number) {
  if (pct >= 100) return 'text-warning';
  if (pct >= 80) return 'text-orange-400';
  return 'text-orange-500';
}

function AllowanceBar({
  label,
  used,
  limit,
  unlimited,
  disabled,
}: {
  label: string;
  used?: number;
  limit?: number;
  unlimited?: boolean;
  disabled?: boolean;
}) {
  if (disabled) {
    return (
      <li className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm opacity-50">
        <span className="text-muted-foreground">{label}</span>
        <span className="text-xs font-semibold text-muted-foreground">Not on this plan</span>
      </li>
    );
  }
  if (unlimited) {
    return (
      <li className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="inline-flex items-center gap-1.5 text-xs font-bold text-orange-500">
          <span className="size-1.5 rounded-full bg-orange-500" aria-hidden />
          Unlimited
        </span>
      </li>
    );
  }
  if (used == null || limit == null) {
    return (
      <li className="flex min-h-11 items-center justify-between gap-3 px-4 py-2 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-bold text-foreground">—</span>
      </li>
    );
  }
  const { remaining, pct } = remainingOf(used, limit);
  return (
    <li className="px-4 py-2.5">
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className={cn('text-xs font-bold tabular-nums', pct >= 100 ? 'text-warning' : pct >= 80 ? 'text-orange-400' : 'text-foreground')}>
          {pct >= 100 ? 'Used up' : `${remaining} left`}
          <span className="font-normal text-muted-foreground"> / {limit}</span>
        </span>
      </div>
      <div className="mt-1.5 h-1.5 overflow-hidden rounded-full bg-border/60">
        <div
          className={cn('h-full rounded-full transition-all duration-500', usageColor(pct))}
          style={{ width: `${Math.min(pct, 100)}%` }}
          aria-hidden
        />
      </div>
    </li>
  );
}

export function PlanView({ mode = 'buyer' }: { mode?: 'buyer' | 'vendor' }) {
  const modes = useAgentModes() ?? AGENT_MODES_OFF;
  const prices = usePublicPrices();
  const switches = useFeatureSwitches();
  const {
    state,
    planName,
    walletBalanceMinor,
    creditPackMinor,
    completePurchase,
    usingMockFallback,
    refresh,
    ready,
  } = usePlanStore();
  const [refreshing, setRefreshing] = useState(false);
  const [lastRefreshed, setLastRefreshed] = useState<Date | null>(null);

  // Fetch fresh server-side usage every time the user opens this page.
  useEffect(() => {
    setRefreshing(true);
    void refresh().then(() => {
      setRefreshing(false);
      setLastRefreshed(new Date());
    });
  // eslint-disable-next-line react-hooks/exhaustive-deps
  }, []);

  const plan = getActivePlan(state) ?? getPlanBySlug(mode === 'vendor' ? 'vendor_free' : 'buyer_free');
  const limits = plan?.limits;
  const isVendor = mode === 'vendor' || state.audience === 'vendor';

  const reqInfo = remainingOf(state.usage.requests, limits?.requestsPerMonth);
  const relayInfo = remainingOf(state.usage.relayedMessages, limits?.relayedMessages);
  const aiInfo = remainingOf(state.usage.aiSuggestions, limits?.aiSuggestions);
  const leadInfo = remainingOf(
    state.usage.leadAlerts,
    (limits?.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts,
  );
  const chatInfo = remainingOf(state.usage.chatMessages, limits?.chatMessages);

  const primaryPct = isVendor ? leadInfo.pct : reqInfo.pct;
  const side = isVendor ? 'vendor' : 'buyer';
  // What one more lead costs this vendor; a buyer's price is public.
  const [leadPriceMinor, setLeadPriceMinor] = useState<number | null>(null);
  useEffect(() => {
    const client = authClient();
    if (!isVendor || !client) return;
    void (client as unknown as { rpc: (n: string) => PromiseLike<{ data: unknown }> }).rpc('my_extra_lead_price')
      .then((res) => setLeadPriceMinor(typeof res.data === 'number' ? res.data : null));
  }, [isVendor]);
  const notice = limitNotice({
    mode: side,
    used: isVendor ? state.usage.leadAlerts : state.usage.requests,
    limit: isVendor ? (limits ? (limits.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts : undefined) : limits?.requestsPerMonth,
    balanceMinor: walletBalanceMinor,
    extraPriceMinor: isVendor ? leadPriceMinor : (prices?.buyer_extra_request_minor ?? null),
  });
  const offer = planOffer({ mode: side, planSlug: getPlanById(state.planId)?.slug ?? '', endsAt: state.endsAt });
  const paidPlan = offer !== 'get';
  const remainingDays = daysLeft(state.endsAt);
  const endLine = !state.endsAt
    ? 'No end date set'
    : paidPlan && remainingDays !== null
      ? `${remainingDays > 0 ? 'Ends' : 'Ended'} ${new Date(state.endsAt).toLocaleDateString('en-NG', { day: 'numeric', month: 'long', year: 'numeric', timeZone: 'Africa/Lagos' })}${remainingDays > 0 ? ` · ${remainingDays} days left` : ''}`
      : null;
  const usageHref = usageLink(side, switches);
  const starter = listPlans().find((item) => item.slug === 'buyer_starter');
  const [purchaseKind, setPurchaseKind] = useState<PurchaseKind | null>(null);
  const [purchaseDone, setPurchaseDone] = useState<string | null>(null);
  const [paying, setPaying] = useState(false);

  const [purchaseError, setPurchaseError] = useState<string | null>(null);

  const openPurchase = (kind: PurchaseKind) => {
    // With packs on, the amount is chosen on the Credits screen.
    if (kind === 'credit_pack' && switches?.credit_packs) {
      navigateStatic(mode === 'vendor' ? '/vendor/credits/' : '/app/credits/');
      return;
    }
    setPurchaseDone(null);
    setPurchaseError(null);
    setPurchaseKind(kind);
  };

  const startCheckout = async () => {
    if (!purchaseKind) return;
    setPaying(true);
    setPurchaseError(null);

    // Dev sandbox bypass (behind env flag only)
    if (DEV_SANDBOX) {
      await completePurchase(purchaseKind);
      setPaying(false);
      setPurchaseDone(
        purchaseKind === 'starter_pass'
          ? "You're on Starter. More asks and WhatsApp chat are unlocked."
          : `Top-up added. Credit balance is now ${formatNaira({ amountKobo: walletBalanceMinor + creditPackMinor, currency: 'NGN' })}.`,
      );
      setPurchaseKind(null);
      return;
    }

    const client = authClient();
    if (!webSupabaseEnabled() || !client) {
      setPurchaseError('Connect your account to continue.');
      setPaying(false);
      return;
    }
    // Map PurchaseKind to SQL purpose; mode stamps the wallet that receives credits.
    const purpose = purchaseKind === 'starter_pass' ? (isVendor ? 'vendor_pro' : 'buyer_starter') : 'credit_topup';
    const invoiceResult = await createPaymentInvoice(client, purpose, {}, mode);
    setPaying(false);
    if (!invoiceResult.ok) {
      setPurchaseError(invoiceResult.error);
      return;
    }
    navigateStatic(`/checkout/?id=${encodeURIComponent(invoiceResult.paymentId)}`);
  };

  return (
    <div className="pb-10">
      <AppHeader
        title="Your plan"
        subtitle="Plain allowances. No surprises."
        action={
          <button
            type="button"
            aria-label="Refresh plan data"
            disabled={refreshing}
            onClick={() => {
              setRefreshing(true);
              void refresh().then(() => {
                setRefreshing(false);
                setLastRefreshed(new Date());
              });
            }}
            className="flex size-9 items-center justify-center rounded-full text-muted-foreground transition hover:bg-card-muted disabled:opacity-40"
          >
            <svg
              width="16" height="16" viewBox="0 0 24 24" fill="none" aria-hidden
              className={cn('transition-transform duration-700', refreshing && 'animate-spin')}
            >
              <path
                d="M4 4v5h5M20 20v-5h-5M4.07 15A9 9 0 1 0 6.07 6L4 4"
                stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"
              />
            </svg>
          </button>
        }
      />

      <div className="space-y-4 px-4 pt-2">
        {usingMockFallback ? (
          <div className="flex items-center gap-2 rounded-2xl border border-orange-500/30 bg-orange-500/8 px-3 py-2.5">
            <svg width="14" height="14" viewBox="0 0 24 24" fill="none" aria-hidden className="shrink-0 text-orange-text">
              <circle cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="2" />
              <path d="M12 8v4M12 16h.01" stroke="currentColor" strokeWidth="2" strokeLinecap="round" />
            </svg>
            <p className="text-xs font-semibold text-orange-text">Demo mode — connect Supabase for live allowances.</p>
          </div>
        ) : null}

        {lastRefreshed && !refreshing ? (
          <p className="text-center text-[11px] text-muted-foreground/70">
            Updated {lastRefreshed.toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit' })}
          </p>
        ) : refreshing ? (
          <p className="text-center text-[11px] text-orange-text/80">Fetching latest usage…</p>
        ) : null}

        {/* Plan card */}
        <section className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card shadow-[0_8px_32px_color-mix(in_srgb,var(--navy-950)_8%,transparent)]">
          <div className="relative overflow-hidden bg-gradient-to-br from-navy-950 via-navy-900 to-[#1a2168] px-4 py-5">
            <div className="absolute right-0 top-0 size-32 translate-x-8 -translate-y-8 rounded-full bg-orange-500/10 blur-2xl" aria-hidden />
            <p className="relative text-[10px] font-black uppercase tracking-[0.18em] text-orange-400">
              {notice.kind === 'warn' || notice.kind === 'empty' ? notice.label : '✓ Active plan'}
            </p>
            <p className="relative mt-1 text-2xl font-extrabold tracking-tight text-surface">{planName}</p>
            <p className="relative mt-1 text-sm text-surface/60">
              {plan?.features.summary
                ? withoutOffModes(plan.features.summary, modes)
                : 'Monthly allowance — resets each cycle.'}
            </p>
            {endLine ? <p className="relative mt-1 text-xs text-surface/60">{endLine}</p> : null}
            {primaryPct > 0 ? (
              <div className="relative mt-3">
                <div className="mb-1 flex items-center justify-between text-[11px] text-surface/50">
                  <span>{isVendor ? 'Lead alerts' : 'Requests'}</span>
                  <span className={cn('font-bold', usageTextColor(primaryPct))}>{primaryPct}% used</span>
                </div>
                <div className="h-1.5 overflow-hidden rounded-full bg-surface/10">
                  <div
                    className={cn('h-full rounded-full transition-all duration-700', usageColor(primaryPct))}
                    style={{ width: `${Math.min(primaryPct, 100)}%` }}
                    aria-hidden
                  />
                </div>
              </div>
            ) : null}
          </div>

          <ul className="divide-y divide-border/50 py-1">
            {!ready || refreshing ? (
              <li className="flex h-24 items-center justify-center">
                <div className="size-6 animate-spin rounded-full border-2 border-border border-t-orange-500" aria-label="Loading" />
              </li>
            ) : isVendor ? (
              <>
                <AllowanceBar label="Lead alerts this month" used={state.usage.leadAlerts} limit={(limits?.leadAlertsPerMonth ?? 0) + state.bonusLeadAlerts} />
                <AllowanceBar label="Chat messages" used={chatInfo.used} limit={limits?.chatMessages} />
                <AllowanceBar
                  label="WhatsApp alerts"
                  unlimited={Boolean(limits?.whatsappEnabled)}
                  disabled={!limits?.whatsappEnabled}
                />
              </>
            ) : (
              <>
                <AllowanceBar label="Requests this month" used={reqInfo.used} limit={limits?.requestsPerMonth} />
                {prices?.buyer_extra_request_minor ? (
                  <p className="text-sm text-muted-foreground">After your allowance, each extra request costs {formatNaira({ amountKobo: prices.buyer_extra_request_minor, currency: 'NGN' })} from your credit.</p>
                ) : null}
                <AllowanceBar label="Chat messages" used={relayInfo.used} limit={limits?.relayedMessages} />
                {modes.assist ? (
                  <AllowanceBar label="Assist suggestions" used={aiInfo.used} limit={limits?.aiSuggestions} />
                ) : null}
                <AllowanceBar
                  label="WhatsApp chat"
                  unlimited={Boolean(limits?.whatsappEnabled)}
                  disabled={!limits?.whatsappEnabled}
                />
                {modes.autopilot ? (
                  <AllowanceBar
                    label="Autopilot"
                    unlimited={Boolean(plan?.features.autopilotEnabled)}
                    disabled={!plan?.features.autopilotEnabled}
                  />
                ) : null}
              </>
            )}
          </ul>

          <div className="flex items-center justify-between border-t border-border/50 px-4 py-3">
            <span className="text-xs text-muted-foreground">Credit balance</span>
            <span className="font-extrabold text-foreground">
              {formatNaira({ amountKobo: walletBalanceMinor, currency: 'NGN' })}
            </span>
          </div>
        </section>

        {/* Quick actions */}
        <div className="grid grid-cols-2 gap-2">
          <Button href={isVendor ? '/vendor/credits/' : '/app/credits/'} variant="secondary" className="min-h-11">
            Credits
          </Button>
          {usageHref ? (
            <Button href={usageHref} variant="secondary" className="col-span-2 min-h-11">
              View usage
            </Button>
          ) : null}
          <Button href="/plans/" variant="ghost" className="min-h-11">
            Compare plans
          </Button>
        </div>

        {notice.kind === 'covered' ? (
          <p className="rounded-2xl border border-border/60 bg-card px-4 py-3 text-sm text-muted-foreground">{notice.line}</p>
        ) : null}

        {notice.kind === 'warn' || notice.kind === 'empty' ? (
          <section className="rounded-[1.5rem] border border-warning/40 bg-warning/10 p-4">
            <p className="text-sm font-bold text-foreground">{notice.line}</p>
              <div className="mt-4 flex flex-col gap-2 sm:flex-row">
                <Button type="button" variant="secondary" className="min-h-11 w-full sm:flex-1" onClick={() => openPurchase('credit_pack')}>
                  Top up
                </Button>
                {!isVendor && offer === 'get' ? (
                  <Button type="button" className="min-h-11 w-full sm:flex-1" onClick={() => openPurchase('starter_pass')}>
                    Get Starter
                  </Button>
                ) : null}
              </div>
          </section>
        ) : null}

        {/* Purchase done notice */}
        {purchaseDone ? (
          <section className="rounded-[1.5rem] border border-orange-500/30 bg-orange-500/10 p-4">
            <p className="text-sm font-bold text-foreground">{purchaseDone}</p>
          </section>
        ) : null}

        {/* Upgrade card */}
        <section className="overflow-hidden rounded-[1.5rem] border border-border/60 bg-card">
          <div className="border-b border-border/60 px-4 py-3">
            <p className="text-xs font-bold uppercase tracking-wide text-orange-text">
              {paidPlan ? 'Your plan' : isVendor ? 'Go Pro' : 'Level up'}
            </p>
            <p className="mt-0.5 text-sm font-extrabold text-foreground">
              {isVendor ? 'Vendor Pro' : 'Starter pass'}
            </p>
          </div>
          <div className="px-4 py-3">
            <p className="text-sm text-muted-foreground">
              {paidPlan
                ? (endLine ?? 'This plan is active.')
                : isVendor
                ? 'Unlimited alerts, priority matching, and more jobs per month.'
                : `${formatNaira({ amountKobo: prices?.buyer_starter_price_minor ?? starter?.priceMinor ?? 0, currency: 'NGN' })} for 30 days — ${prices?.buyer_starter_requests ?? starter?.limits.requestsPerMonth} requests a month${modes.autopilot ? ', WhatsApp chat, and Autopilot credits.' : ' and WhatsApp chat.'}`}
            </p>
            <div className="mt-3 flex flex-col gap-2">
              {offer === 'renew' ? (
                <Button type="button" onClick={() => openPurchase('starter_pass')} className="w-full min-h-11">
                  Renew
                </Button>
              ) : offer === 'get' && !isVendor ? (
                <Button type="button" onClick={() => openPurchase('starter_pass')} className="w-full min-h-11">
                  Get Starter
                </Button>
              ) : null}
              <Button type="button" variant="secondary" onClick={() => openPurchase('credit_pack')} className="w-full min-h-11">
                Top up credits
              </Button>
            </div>
          </div>
        </section>
      </div>

      <Sheet
        open={purchaseKind !== null}
        onOpenChange={(open) => {
          if (!open) setPurchaseKind(null);
        }}
        title={purchaseKind !== 'starter_pass' ? 'Top up credits' : isVendor ? 'Renew Vendor Pro' : offer === 'renew' ? 'Renew Starter' : 'Get Starter'}
      >
        <p className="text-sm text-muted-foreground">
          {purchaseKind === 'starter_pass' && isVendor
            ? '30 more days of Vendor Pro.'
            : purchaseKind === 'starter_pass'
            ? `30 days of Starter — ${prices?.buyer_starter_requests ?? starter?.limits.requestsPerMonth} requests a month${modes.autopilot ? ', WhatsApp chat, and Autopilot credits.' : ' and WhatsApp chat.'}`
            : 'Add credits to your wallet. Spend on requests, boosts, and future features.'}
        </p>
        <p className="mt-3 text-2xl font-extrabold text-foreground">
          {purchaseKind === 'starter_pass' && isVendor
            ? 'The price is on the next screen'
            : purchaseKind === 'starter_pass'
            ? formatNaira({ amountKobo: prices?.buyer_starter_price_minor ?? starter?.priceMinor ?? 0, currency: 'NGN' })
            : formatNaira({ amountKobo: creditPackMinor, currency: 'NGN' })}
        </p>
        {purchaseError ? (
          <p className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-foreground">
            {purchaseError}
          </p>
        ) : null}
        <Button
          type="button"
          className="mt-5 w-full min-h-12 text-base font-extrabold"
          loading={paying}
          onClick={() => void startCheckout()}
        >
          {paying
            ? 'Opening checkout…'
            : purchaseKind === 'starter_pass'
              ? 'Pay with Flutterwave'
              : 'Top up with Flutterwave'}
        </Button>
        <p className="mt-2 text-xs text-muted-foreground">
          You will be redirected to Flutterwave to complete payment securely.
        </p>
      </Sheet>
    </div>
  );
}
