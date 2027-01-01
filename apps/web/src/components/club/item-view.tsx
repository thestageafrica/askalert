'use client';

import { countOf } from '@askalert/core';
import Link from 'next/link';
import { useSearchParams } from 'next/navigation';
import { useCallback, useEffect, useState } from 'react';
import { Button, Skeleton, cn } from '@askalert/ui';
import { clubCall, clubDay, clubLoad, itemSchema, type ClubItem, type ClubSide } from '../../lib/app/club';
import { money } from '../../lib/app/usage';
import { navigateStatic } from '../../lib/app/static-nav';
import { Carousel } from './carousel';
import { CostLines, Countdown, Problem, ProgressBar, SavingNote, ShareButtons, StageChip, Timeline, WishButton, panel } from './parts';
import { ReviewList } from './reviews';

const optionName = (v: ClubItem['variants'][number]) => [v.size, v.colour].filter(Boolean).join(', ');

/** Units, options and the one button that fits the stage: interest, or payment. */
function Order({ item, onChange }: { item: ClubItem; onChange: () => void }) {
  const [units, setUnits] = useState(item.mine?.units ?? item.min_units);
  const [variant, setVariant] = useState<string | null>(null);
  const [agreed, setAgreed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const paying = item.state === 'PAYMENT_OPEN';
  const chosen = item.variants.find((v) => v.id === variant);
  const most = Math.min(item.max_units, (paying ? chosen?.max_per_member : null) ?? Infinity);
  const total = (item.price?.total_minor ?? 0) * units;
  const allowed = units >= item.min_units && units <= most;

  const send = async (fn: string, args: Record<string, unknown>, done: string) => {
    setBusy(true);
    const res = await clubCall(fn, args);
    setBusy(false);
    setNotice(res.error ?? done);
    return res.error ? null : (res.data as { payment_id?: string });
  };
  const interest = async (n: number) => {
    if (await send('club_set_interest', { p_batch: item.batch_id, p_units: n }, n ? 'Saved. We will tell you when payment opens.' : 'Withdrawn.')) onChange();
  };
  const pay = async () => {
    const made = await send('club_checkout', { p_batch: item.batch_id, p_units: units, p_terms_version: 'preorder-v1', p_variant: variant }, 'Opening payment.');
    if (made?.payment_id) navigateStatic(`/checkout/?id=${encodeURIComponent(made.payment_id)}`);
  };
  const step = 'flex size-11 items-center justify-center rounded-full border border-border bg-card text-xl font-bold text-foreground disabled:opacity-40 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

  return (
    <div className="space-y-4">
      {paying && item.variants.length > 0 ? (
        <fieldset>
          <legend className="text-sm font-bold text-foreground">Choose an option</legend>
          <div className="mt-2 flex flex-wrap gap-2">
            {item.variants.map((v) => (
              <label key={v.id} className={cn('flex min-h-11 cursor-pointer items-center rounded-full border px-4 text-sm font-semibold text-foreground focus-within:ring-2 focus-within:ring-orange-500', variant === v.id ? 'border-orange-500 bg-orange-500/15' : 'border-border')}>
                <input type="radio" name="club-option" className="sr-only" checked={variant === v.id} onChange={() => setVariant(v.id)} />{optionName(v)}
              </label>
            ))}
          </div>
          {chosen?.max_per_member ? <p className="mt-1 text-xs text-muted-foreground">Up to {chosen.max_per_member} of this option for each member.</p> : null}
        </fieldset>
      ) : null}
      <div className="flex items-center justify-between gap-3">
        <div><p className="text-sm font-bold text-foreground">How many?</p><p className="text-xs text-muted-foreground">{item.min_units} to {most}{item.units_per_carton > 1 ? `, ${item.units_per_carton} in a carton` : ''}</p></div>
        <div className="flex items-center gap-2">
          <button type="button" className={step} onClick={() => setUnits(units - 1)} disabled={units <= item.min_units} aria-label="One less"><span aria-hidden>−</span></button>
          <input type="number" inputMode="numeric" aria-label="Units" min={item.min_units} max={most} value={units} onChange={(event) => setUnits(Math.max(1, Math.floor(Number(event.target.value) || 1)))}
            className="h-11 w-16 rounded-xl border border-border bg-card text-center text-base font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring" />
          <button type="button" className={step} onClick={() => setUnits(units + 1)} disabled={units >= most} aria-label="One more"><span aria-hidden>+</span></button>
        </div>
      </div>
      {!allowed ? <p role="alert" className="text-sm font-semibold text-foreground">Choose {item.min_units} to {most}.</p> : null}
      {paying ? (
        <>
          <label className="flex min-h-11 items-start gap-3 text-sm text-foreground">
            <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-orange-500" checked={agreed} onChange={(event) => setAgreed(event.target.checked)} />
            <span>I am pre-ordering from AskAlert, delivery dates are estimates, and if the shipment is cancelled the price of my order is returned{item.fee_back === undefined ? '' : item.fee_back ? ', with the payment processing fee' : '. The payment processing fee is not returned'}.</span>
          </label>
          <Button type="button" size="lg" className="w-full" loading={busy} disabled={!agreed || !allowed || (item.variants.length > 0 && !chosen)} onClick={() => void pay()}>Order for {money(total)}</Button>
          <p className="text-xs text-muted-foreground">The processing fee is shown before you pay.</p>
        </>
      ) : (
        <>
          <Button type="button" size="lg" className="w-full" loading={busy} disabled={!allowed} onClick={() => void interest(units)}>{item.mine ? 'Update my interest' : 'I am interested'}</Button>
          {item.mine ? <Button type="button" variant="ghost" className="w-full" disabled={busy} onClick={() => void interest(0)}>Withdraw my interest</Button> : null}
          <p className="text-xs text-muted-foreground">About {money(total)} for {countOf(units, item.unit_label)}. Showing interest costs nothing and is not an order.</p>
        </>
      )}
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </div>
  );
}

function Facts({ title, children }: { title: string; children: React.ReactNode }) {
  return <section className={panel}><h2 className="text-base font-extrabold text-foreground">{title}</h2><div className="mt-2 space-y-2 text-sm leading-relaxed text-muted-foreground">{children}</div></section>;
}

/** Everything a shop page says about one product, for a shipment or for a saved product with none open. */
export function ItemBody({ item, onChange, preview = false, side = item.side }: { item: ClubItem; onChange: () => void; preview?: boolean; /** Where the reader is: a buyer can open an Export product too. */ side?: ClubSide }) {
  const d = item.details;
  const buying = item.stage === 'open' && item.side === 'import' && (item.state === 'PAYMENT_OPEN' || item.state === 'INTEREST' || item.state === 'GATE_READY') && item.deadline?.seconds_left !== 0;
  return (
    <div className="grid grid-cols-1 gap-5 lg:grid-cols-[minmax(0,1.1fr)_minmax(0,1fr)] lg:items-start lg:gap-8">
      <div className="lg:sticky lg:top-24"><Carousel images={item.images} name={item.name} /></div>
      <div className="space-y-5">
        <section className={cn(panel, 'space-y-4')}>
          <div className="flex items-start justify-between gap-3">
            <div className="space-y-2">
              <div className="flex flex-wrap items-center gap-2">{item.stage ? <StageChip stage={item.stage} /> : null}<span className="text-xs font-semibold text-muted-foreground">{item.category}{item.demo ? ' · demonstration' : ''}</span></div>
              <h1 className="text-2xl font-extrabold tracking-tight text-foreground lg:text-3xl">{item.name}</h1>
            </div>
            {preview ? null : <WishButton productId={item.product_id} wished={item.wished} name={item.name} />}
          </div>
          <p className="text-sm leading-relaxed text-muted-foreground">{item.description}</p>
          {item.price ? <p><span className="text-3xl font-extrabold tabular-nums text-foreground">{money(item.price.total_minor)}</span> <span className="text-sm text-muted-foreground">per {item.unit_label}</span></p> : null}
          {item.saving ? <SavingNote saving={item.saving} /> : null}
          {item.progress ? <ProgressBar progress={item.progress} unit={item.unit_label} /> : null}
          {item.deadline ? <Countdown deadline={item.deadline} /> : null}
          {buying && !preview ? <Order item={item} onChange={onChange} /> : null}
          {!item.batch_id ? <p className="text-sm font-semibold text-foreground">{item.side === 'export' ? 'Export is not open. Nothing is sold here yet.' : 'No shipment of this is open. Save it and we will tell you when one opens.'}</p> : null}
          {preview ? null : <ShareButtons id={item.batch_id ?? item.product_id} side={side} name={item.name} />}
        </section>
        {item.price ? <CostLines price={item.price} unit={item.unit_label} hub={item.hub} /> : null}
        {item.timeline ? (
          <section className={panel}>
            <h2 className="mb-3 text-base font-extrabold text-foreground">Where the shipment is</h2>
            <Timeline steps={item.timeline} hub={item.hub} />
            {item.delivery_from && item.delivery_to ? <p className="text-xs text-muted-foreground">Expected between {clubDay(item.delivery_from)} and {clubDay(item.delivery_to)}. Dates can move.</p> : null}
          </section>
        ) : null}
        {d.about ? <Facts title="About this product"><p className="whitespace-pre-line">{d.about}</p></Facts> : null}
        {d.specs.length || d.supplier_country || d.origin_state || item.side === 'export' ? (
          <section className={panel}>
            <h2 className="text-base font-extrabold text-foreground">Specifications</h2>
            <dl className="mt-2 divide-y divide-border/50 text-sm">
              {[...(item.side === 'export' ? [{ label: 'Smallest order', value: countOf(item.min_units, item.unit_label) }] : []), ...d.specs, ...(d.supplier_country || d.origin_state ? [{ label: 'Comes from', value: [d.origin_state, d.supplier_country].filter(Boolean).join(', ') }] : [])].map((s) => <div key={s.label} className="flex justify-between gap-4 py-2"><dt className="text-muted-foreground">{s.label}</dt><dd className="text-right font-semibold text-foreground">{s.value}</dd></div>)}
            </dl>
          </section>
        ) : null}
        {d.checks.length ? <Facts title="Checks done"><ul className="space-y-1">{d.checks.map((c) => <li key={c} className="flex gap-2"><span aria-hidden className="font-bold text-orange-text">✓</span>{c}</li>)}</ul></Facts> : null}
        {d.hub_address || d.pickup_hours || item.pickup_info ? <Facts title="Pickup">{[d.hub_address, d.pickup_hours, item.pickup_info].filter(Boolean).map((line) => <p key={line} className="whitespace-pre-line">{line}</p>)}</Facts> : null}
        {d.if_not_filled ? <Facts title="If the shipment does not fill"><p className="whitespace-pre-line">{d.if_not_filled}</p></Facts> : null}
        {d.if_damaged ? <Facts title="If goods arrive damaged"><p className="whitespace-pre-line">{d.if_damaged}</p></Facts> : null}
        {d.faq.length ? (
          <section className={panel}>
            <h2 className="text-base font-extrabold text-foreground">Questions</h2>
            {d.faq.map((f) => <details key={f.q} className="border-b border-border/50 last:border-0"><summary className="flex min-h-11 cursor-pointer items-center text-sm font-semibold text-foreground">{f.q}</summary><p className="whitespace-pre-line pb-3 text-sm text-muted-foreground">{f.a}</p></details>)}
          </section>
        ) : null}
        {preview || item.side === 'export' ? null : <ReviewList productId={item.product_id} batchId={item.batch_id} />}
      </div>
    </div>
  );
}

export function ClubItemView({ side }: { side: ClubSide }) {
  const id = useSearchParams().get('id') ?? '';
  const [state, setState] = useState<{ data: ClubItem | null; error: string | null } | null>(null);
  const load = useCallback(async () => setState(await clubLoad(itemSchema, 'club_item', { p_id: id })), [id]);
  useEffect(() => {
    void load();
  }, [load]);
  return (
    <div className="space-y-4 py-4 lg:py-0">
      <Link href={side === 'export' ? '/vendor/club/' : '/app/club/'} className="inline-flex min-h-11 items-center gap-1 text-sm font-bold text-orange-text"><span aria-hidden>‹</span> Ivy Club</Link>
      {!state ? <div className="grid grid-cols-1 gap-5 lg:grid-cols-2" aria-busy="true"><Skeleton className="aspect-square w-full rounded-3xl" /><Skeleton className="h-80 w-full rounded-3xl" /></div> : null}
      {state?.error ? <Problem text={state.error} onRetry={() => { setState(null); void load(); }} /> : null}
      {state?.data ? <ItemBody item={state.data} side={side} onChange={() => void load()} /> : null}
    </div>
  );
}
