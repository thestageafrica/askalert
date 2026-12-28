'use client';

/** "Plans and credits" for one side (buyer or vendor). The two sides share this screen and never share a wallet. */
import { useCallback, useEffect, useState } from 'react';
import { formatNaira } from '@askalert/payments/browser';
import { Button, Sheet, cn } from '@askalert/ui';
import { AppHeader } from './app-header';
import { authClient } from '../../lib/auth/supabase-auth';
import { createPaymentInvoice } from '../../lib/checkout-remote';
import { useFeatureSwitches } from '../../lib/app/feature-switches';
import { navigateStatic } from '../../lib/app/static-nav';
import { usePublicPrices } from '../../lib/app/public-prices';
import { limitNotice, usageLink } from '../../lib/app/plan-notices';
import {
  allowanceMeters,
  applyCoveredUpgrade,
  canRenew,
  countdownLabel,
  featureRows,
  lagosDate,
  loadPlanHub,
  loadPlanQuote,
  planPurpose,
  statusBadge,
  termPrice,
  termProgress,
  type HubPlan,
  type PlanHub,
  type PlanQuote,
} from '../../lib/app/plan-hub';

type Mode = 'buyer' | 'vendor';
const naira = (minor: number) => formatNaira({ amountKobo: minor, currency: 'NGN' });
const card = 'rounded-3xl border border-border/60 bg-card p-4';
const heading = 'text-sm font-extrabold text-foreground';
const muted = 'text-sm text-muted-foreground';

function Meter({ label, used, limit }: { label: string; used: number; limit: number }) {
  const unlimited = limit >= 100_000;
  const pct = limit > 0 ? Math.min(100, Math.round((used * 100) / limit)) : 100;
  return (
    <li>
      <div className="flex items-center justify-between gap-3 text-sm">
        <span className="text-muted-foreground">{label}</span>
        <span className="font-bold tabular-nums text-foreground">{unlimited ? 'Unlimited' : `${Math.max(0, limit - used)} of ${limit} left`}</span>
      </div>
      {unlimited ? null : (
        <div className="mt-1 h-1.5 overflow-hidden rounded-full bg-border/60" role="progressbar" aria-label={`${label} used`} aria-valuenow={pct} aria-valuemin={0} aria-valuemax={100}>
          <div className={cn('h-full rounded-full', pct >= 80 ? 'bg-warning' : 'bg-orange-500')} style={{ width: `${pct}%` }} />
        </div>
      )}
    </li>
  );
}

function Skeleton() {
  return (
    <div className="space-y-4 px-4 pt-2" aria-busy="true" aria-label="Loading your plan">
      {['h-48', 'h-32', 'h-64'].map((h) => (
        <div key={h} className={cn('animate-pulse rounded-3xl bg-card-muted', h)} />
      ))}
    </div>
  );
}

export function PlanHubView({ mode = 'buyer' }: { mode?: Mode }) {
  const switches = useFeatureSwitches();
  const prices = usePublicPrices();
  const [hub, setHub] = useState<PlanHub | null | 'loading'>('loading');
  const [leadPrice, setLeadPrice] = useState<number | null>(null);

  const load = useCallback(async () => {
    const client = authClient();
    setHub(client ? await loadPlanHub(client, mode) : null);
  }, [mode]);

  useEffect(() => {
    setHub('loading');
    void load();
  }, [load]);

  // What one more lead costs this vendor; a buyer's price is public.
  useEffect(() => {
    const client = authClient();
    if (mode !== 'vendor' || !client) return;
    void (client as unknown as { rpc: (n: string) => PromiseLike<{ data: unknown }> })
      .rpc('my_extra_lead_price')
      .then((res) => setLeadPrice(typeof res.data === 'number' ? res.data : null));
  }, [mode]);

  const title = <AppHeader title="Plans and credits" subtitle={mode === 'vendor' ? 'For your business' : 'For your requests'} />;
  if (hub === 'loading') return <div className="pb-10">{title}<Skeleton /></div>;
  if (!hub) {
    return (
      <div className="pb-10">
        {title}
        <div className="space-y-3 px-4 pt-2">
          <p className={muted}>Your plan could not be loaded. Check your connection and that you are signed in.</p>
          <Button type="button" className="min-h-11" onClick={() => { setHub('loading'); void load(); }}>Try again</Button>
        </div>
      </div>
    );
  }

  return (
    <div className="pb-10">
      {title}
      <PlanHubBody
        hub={hub}
        extraPriceMinor={mode === 'vendor' ? leadPrice : (prices?.buyer_extra_request_minor ?? null)}
        usageHref={usageLink(mode, switches)}
        onChanged={load}
      />
    </div>
  );
}

export function PlanHubBody({ hub, extraPriceMinor: extraPrice, usageHref, onChanged }: { hub: PlanHub; extraPriceMinor: number | null; usageHref: string | null; onChanged: () => Promise<void> }) {
  const mode = hub.mode;
  const [months, setMonths] = useState(1);
  const [chosen, setChosen] = useState<HubPlan | null>(null);
  const [quote, setQuote] = useState<PlanQuote | null | 'loading'>('loading');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const choose = async (plan: HubPlan, term = months) => {
    const client = authClient();
    if (!client) return;
    setError(null);
    setChosen(plan);
    setQuote('loading');
    setQuote(await loadPlanQuote(client, plan.id, term));
  };

  const confirm = async () => {
    const client = authClient();
    if (!client || !chosen || !quote || quote === 'loading') return;
    setBusy(true);
    setError(null);
    if (quote.payable_minor === 0) {
      const ok = await applyCoveredUpgrade(client, chosen.id, quote.months);
      setBusy(false);
      if (!ok) return setError('The upgrade could not be applied. Please try again.');
      setChosen(null);
      return void onChanged();
    }
    const invoice = await createPaymentInvoice(
      client,
      planPurpose(chosen.id),
      { months: String(quote.months), plan_id: chosen.id },
      mode,
    );
    setBusy(false);
    if (!invoice.ok) return setError(invoice.error);
    navigateStatic(`/checkout/?id=${encodeURIComponent(invoice.paymentId)}`);
  };

  const { current } = hub;
  const meters = allowanceMeters(hub);
  const main = meters[0];
  const covers = extraPrice && extraPrice > 0 ? Math.floor(hub.balance_minor / extraPrice) : 0;
  const word = mode === 'vendor' ? 'lead' : 'request';
  const notice = limitNotice({ mode, used: main?.used ?? 0, limit: main?.limit, balanceMinor: hub.balance_minor, extraPriceMinor: extraPrice });
  const paidPlans = hub.plans.filter((p) => !p.free);
  const higher = paidPlans.find((p) => p.rank > current.rank);
  const renewPlan = paidPlans.find((p) => (current.free ? p.id === hub.ended?.plan_id : p.id === current.plan_id));
  const creditsHref = mode === 'vendor' ? '/vendor/credits/' : '/app/credits/';
  const usedUp = notice.kind === 'empty';
  const pctGone = !current.free && current.starts_at && current.ends_at ? termProgress(current.starts_at, current.ends_at) : null;
  const pctOf = (term: number) => hub.discounts.find((d) => d.months === term)?.pct ?? 0;

  return (
    <>
      <div className="space-y-4 px-4 pt-2">
        <section className={card} aria-labelledby="current-plan">
          <div className="flex items-start justify-between gap-3">
            <div>
              <h2 id="current-plan" className="text-2xl font-extrabold tracking-tight text-foreground">{current.name}</h2>
              <span className="mt-1 inline-block rounded-full border border-border px-2.5 py-0.5 text-xs font-bold text-foreground">{statusBadge(hub)}</span>
            </div>
            {current.free ? null : <p className="text-right text-lg font-extrabold text-orange-text">{countdownLabel(current.ends_at)}</p>}
          </div>

          {hub.ended ? <p className={cn(muted, 'mt-2')}>Your plan ended on {lagosDate(hub.ended.ended_at)}. You are now on the free allowance below.</p> : null}
          {current.free ? null : (
            <>
              {pctGone === null ? null : <div className="mt-3 h-2 overflow-hidden rounded-full bg-border/60" role="progressbar" aria-label="Time used on this plan" aria-valuenow={pctGone} aria-valuemin={0} aria-valuemax={100}>
                <div className="h-full rounded-full bg-orange-500" style={{ width: `${pctGone}%` }} />
              </div>}
              <dl className="mt-3 grid grid-cols-2 gap-2 text-sm">
                <div><dt className="text-muted-foreground">Bought</dt><dd className="font-bold text-foreground">{current.purchased_at ? lagosDate(current.purchased_at) : '—'}</dd></div>
                <div><dt className="text-muted-foreground">Ends</dt><dd className="font-bold text-foreground">{current.ends_at ? lagosDate(current.ends_at) : 'No end date set'}</dd></div>
              </dl>
            </>
          )}
          {hub.waiting.map((w) => (
            <p key={w.starts_at} className={cn(muted, 'mt-2')}>{w.name} is paid for and starts on {lagosDate(w.starts_at)}, ending {lagosDate(w.ends_at)}.</p>
          ))}

          <ul className="mt-4 space-y-3">
            {meters.map((m) => <Meter key={m.label} {...m} />)}
          </ul>
          <p className="mt-2 text-xs text-muted-foreground">Allowances reset on {lagosDate(hub.next_reset_at)}.</p>

          <div className="mt-4 flex items-center justify-between gap-3 border-t border-border/50 pt-3">
            <span className={muted}>Credit balance</span>
            <span className="font-extrabold text-foreground">{naira(hub.balance_minor)}</span>
          </div>
          {covers > 0 ? <p className="text-xs text-muted-foreground">Covers {covers} extra {covers === 1 ? word : `${word}s`}.</p> : null}
          {notice.kind === 'none' ? null : <p className="mt-3 rounded-2xl border border-border/60 bg-card-muted px-3 py-2 text-sm text-foreground">{notice.line}</p>}

          <div className="mt-4 flex flex-col gap-2 sm:flex-row">
            {canRenew(hub) && renewPlan ? (
              <Button type="button" className="min-h-11 sm:flex-1" onClick={() => void choose(renewPlan)}>Renew</Button>
            ) : null}
            {higher ? (
              <Button type="button" variant={usedUp ? 'primary' : 'secondary'} className="min-h-11 sm:flex-1" onClick={() => void choose(higher)}>Upgrade</Button>
            ) : null}
            <Button type="button" variant="ghost" className="min-h-11 sm:flex-1" onClick={() => document.getElementById('compare')?.scrollIntoView({ behavior: 'smooth' })}>Change plan</Button>
          </div>
          {current.free ? null : <p className="mt-3 text-xs text-muted-foreground">Your plan does not renew automatically. We will remind you before it ends.</p>}
        </section>

        <section id="compare" className="space-y-3" aria-labelledby="compare-title">
          <h2 id="compare-title" className={heading}>Compare plans</h2>
          <div role="group" aria-label="Months to pay for" className="flex flex-wrap gap-2">
            {hub.discounts.map((d) => (
              <button
                key={d.months}
                type="button"
                aria-pressed={months === d.months}
                onClick={() => setMonths(d.months)}
                className={cn('min-h-11 rounded-full border px-3 text-sm font-bold', months === d.months ? 'border-orange-500 bg-orange-500/10 text-foreground' : 'border-border text-muted-foreground')}
              >
                {d.months} {d.months === 1 ? 'month' : 'months'}
                {d.pct > 0 ? <span className="ml-1 text-xs text-orange-text">Save {d.pct}%</span> : null}
              </button>
            ))}
          </div>
          <div className="grid gap-3 md:grid-cols-2 lg:grid-cols-3">
            {hub.plans.map((plan) => {
              const isCurrent = plan.id === current.plan_id;
              const total = termPrice(plan.price_minor, months, pctOf(months));
              return (
                <article key={plan.id} className={cn(card, 'flex flex-col', isCurrent && 'border-orange-500')}>
                  <div className="flex flex-wrap items-center gap-2">
                    <h3 className="text-lg font-extrabold text-foreground">{plan.name}</h3>
                    {isCurrent ? <span className="rounded-full border border-border px-2 py-0.5 text-xs font-bold text-foreground">Current</span> : null}
                    {plan.badge ? <span className="rounded-full bg-orange-500/10 px-2 py-0.5 text-xs font-bold text-orange-text">{plan.badge}</span> : null}
                  </div>
                  <p className={muted}>{plan.description}</p>
                  <p className="mt-2 text-2xl font-extrabold text-foreground">{plan.free ? 'Free' : naira(Math.round(total / months / 100) * 100)}<span className="text-sm font-normal text-muted-foreground">{plan.free ? '' : ' a month'}</span></p>
                  {plan.free || months === 1 ? null : <p className="text-xs text-muted-foreground">{naira(total)} for {months} months</p>}
                  <dl className="mt-3 divide-y divide-border/50 text-sm">
                    {featureRows(mode, plan).map((row) => (
                      <div key={row.label} className="flex justify-between gap-3 py-1.5"><dt className="text-muted-foreground">{row.label}</dt><dd className="font-bold text-foreground">{row.value}</dd></div>
                    ))}
                  </dl>
                  <ul className="mt-2 list-disc space-y-1 pl-5 text-sm text-muted-foreground">
                    {plan.bullets.map((b) => <li key={b}>{b}</li>)}
                  </ul>
                  {plan.free ? null : (
                    <Button type="button" className="mt-4 min-h-11 w-full" variant={isCurrent ? 'secondary' : 'primary'} onClick={() => void choose(plan)}>
                      {isCurrent ? 'Add more time' : plan.rank > current.rank ? `Upgrade to ${plan.name}` : `Choose ${plan.name}`}
                    </Button>
                  )}
                </article>
              );
            })}
          </div>
        </section>

        <section className={card} aria-labelledby="credits-title">
          <h2 id="credits-title" className={heading}>Credits</h2>
          <p className={muted}>Credit pays for extra {word}s after your allowance.</p>
          <div className="mt-3 flex flex-col gap-2 sm:flex-row">
            <Button href={creditsHref} variant="secondary" className="min-h-11 sm:flex-1">Get credits</Button>
            {usageHref ? <Button href={usageHref} variant="ghost" className="min-h-11 sm:flex-1">Usage and credit history</Button> : null}
          </div>
        </section>

        <section className={card} aria-labelledby="history-title">
          <h2 id="history-title" className={heading}>Billing history</h2>
          {hub.history.length === 0 ? <p className={muted}>Nothing has been bought yet.</p> : null}
          <ul className="divide-y divide-border/50">
            {hub.history.map((h, i) => (
              <li key={h.id ?? i} className="flex flex-wrap items-center justify-between gap-2 py-2 text-sm">
                <div>
                  <p className="font-bold text-foreground">{h.item ?? 'Purchase'}</p>
                  <p className="text-muted-foreground">{lagosDate(h.date)} · {h.status.replace(/_/g, ' ')}</p>
                </div>
                <div className="flex items-center gap-2">
                  <span className="font-bold tabular-nums text-foreground">{h.amount_minor === null ? '—' : naira(h.amount_minor)}</span>
                  {h.id ? (
                    <Button href={`/checkout/?id=${h.id}`} variant="ghost" className="min-h-11">{h.receipt_number ? 'Receipt' : 'Open'}</Button>
                  ) : null}
                </div>
              </li>
            ))}
          </ul>
        </section>
      </div>

      <Sheet open={chosen !== null} onOpenChange={(open) => { if (!open) setChosen(null); }} title={chosen ? `${chosen.name} plan` : 'Plan'}>
        {quote === 'loading' ? (
          <div className="h-24 animate-pulse rounded-2xl bg-card-muted" aria-label="Working out the price" />
        ) : !quote || !chosen ? (
          <p className={muted}>The price could not be worked out. Close this and try again.</p>
        ) : (
          <>
            <label className="flex items-center justify-between gap-3 text-sm text-muted-foreground">
              Months
              <select className="min-h-11 rounded-xl border border-border bg-card px-3 text-foreground" value={quote.months} onChange={(e) => void choose(chosen, Number(e.target.value))}>
                {hub.discounts.map((d) => <option key={d.months} value={d.months}>{d.months}{d.pct > 0 ? ` (save ${d.pct}%)` : ''}</option>)}
              </select>
            </label>
            <dl className="mt-3 space-y-1 text-sm">
              <div className="flex justify-between"><dt className="text-muted-foreground">Price for {quote.months} {quote.months === 1 ? 'month' : 'months'}</dt><dd className="text-foreground">{naira(quote.list_minor)}</dd></div>
              {quote.discount_minor > 0 ? <div className="flex justify-between"><dt className="text-muted-foreground">Discount</dt><dd className="text-foreground">−{naira(quote.discount_minor)}</dd></div> : null}
              {quote.credit_minor > 0 ? <div className="flex justify-between"><dt className="text-muted-foreground">Unused days of your old plan</dt><dd className="text-foreground">−{naira(quote.credit_minor)}</dd></div> : null}
              {quote.vat_minor > 0 ? <div className="flex justify-between"><dt className="text-muted-foreground">VAT{quote.vat_inclusive ? ' (included)' : ''}</dt><dd className="text-foreground">{naira(quote.vat_minor)}</dd></div> : null}
              <div className="flex justify-between border-t border-border pt-2 font-extrabold text-foreground"><dt>Total</dt><dd>{naira(quote.total_minor)}</dd></div>
            </dl>
            <p className="mt-2 text-xs text-muted-foreground">
              {quote.kind === 'upgrade' || quote.kind === 'new' ? 'Starts now' : `Starts ${lagosDate(quote.starts_at)}`} and ends {lagosDate(quote.ends_at)}.
              {quote.payable_minor > 0 ? ' A payment processing fee is shown on the next screen before you pay.' : ' Nothing to pay: your unused days cover it.'}
            </p>
            {error ? <p className="mt-3 rounded-xl border border-destructive/30 bg-destructive/10 px-3 py-2 text-sm text-foreground">{error}</p> : null}
            <Button type="button" className="mt-4 min-h-12 w-full" loading={busy} onClick={() => void confirm()}>
              {quote.payable_minor > 0 ? 'Continue to payment' : 'Upgrade now'}
            </Button>
          </>
        )}
      </Sheet>
    </>
  );
}
