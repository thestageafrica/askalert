'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Skeleton, cn } from '@askalert/ui';
import { ClubControls, ClubHeader, Faq, JoinCard, card } from './club-shared';
import { StatusChip } from './settings-parts';
import Link from 'next/link';
import { ClubPicture } from '../club/club-picture';
import { Problem, WishButton } from '../club/parts';
import { clubCall, clubDay, clubLoad, clubRead, clubSchema, exportListSchema, itemHref, type Club, type ExportItem } from '../../lib/app/club';

const CONSENT = 'I agree that AskAlert may keep these details and contact me about Export.';
const field = 'mt-1 min-h-11 w-full rounded-xl border border-border bg-card px-3 text-base text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';
type Interest = Club['interest'][number];
type Role = Interest['role'];
const ROLE_WORDS: Record<Role, string> = { producer: 'Producer', exporter: 'Exporter' };
const VOLUMES: readonly [string, string][] = [['small', 'Small'], ['medium', 'Medium'], ['large', 'Large'], ['unsure', 'Not sure']];
const VOLUME_WORDS: Record<string, string> = { small: 'Small volume', medium: 'Medium volume', large: 'Large volume', unsure: 'Volume not sure' };

/** What the form starts with: the saved answers for this role, or an empty one. */
export function startWith(saved: readonly Interest[], role: Role) {
  const found = saved.find((s) => s.role === role);
  return { offers: found?.categories.join(', ') ?? '', volume: found?.volume_band ?? 'unsure', state: found?.state ?? '', business: found?.business_name ?? '' };
}

export function InterestForm({ saved, onSaved }: { saved: Club['interest']; onSaved: () => void }) {
  const [role, setRole] = useState<Role>(saved[0]?.role ?? 'producer');
  const [form, setForm] = useState(() => startWith(saved, role));
  const [agreed, setAgreed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const [busy, setBusy] = useState(false);
  const offers = form.offers.split(',').map((c) => c.trim()).filter(Boolean);
  const wrong = {
    offers: offers.length ? undefined : 'Write at least one thing you offer.',
    state: form.state.trim().length < 2 ? 'Write your state.' : undefined,
    consent: agreed ? undefined : 'Tick the box so we may contact you.',
  };
  const registered = saved.some((s) => s.role === role);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(wrong).some(Boolean)) return;
    setBusy(true);
    const res = await clubCall('club_export_interest_save', { p_role: role, p_categories: offers, p_volume: form.volume, p_state: form.state, p_business: form.business, p_consent: CONSENT });
    setBusy(false);
    setNotice(res.error);
    if (!res.error) onSaved();
  };

  return (
    <form noValidate className="space-y-3" onSubmit={(event) => void submit(event)}>
      <fieldset>
        <legend className="text-sm font-semibold text-foreground">I am a</legend>
        <div className="mt-1 grid grid-cols-2 gap-2">
          {(['producer', 'exporter'] as const).map((value) => (
            <button key={value} type="button" aria-pressed={role === value} onClick={() => { setRole(value); setForm(startWith(saved, value)); setTried(false); setNotice(null); }}
              className={cn('min-h-11 rounded-full border text-sm font-bold focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', role === value ? 'border-orange-500 bg-orange-500 text-navy-900' : 'border-border bg-card text-foreground')}>{ROLE_WORDS[value]}</button>
          ))}
        </div>
      </fieldset>
      <Input label="What you offer" hint="Separate with commas, for example cocoa, fabrics." value={form.offers} error={tried ? wrong.offers : undefined} onChange={(e) => setForm({ ...form, offers: e.target.value })} />
      <label className="block text-sm font-semibold text-foreground">Volume you can supply
        <select className={field} value={form.volume} onChange={(e) => setForm({ ...form, volume: e.target.value })}>
          {VOLUMES.map(([value, label]) => <option key={value} value={value}>{label}</option>)}
        </select>
      </label>
      <Input label="State" value={form.state} maxLength={40} error={tried ? wrong.state : undefined} onChange={(e) => setForm({ ...form, state: e.target.value })} />
      <Input label="Business name (optional)" value={form.business} maxLength={120} onChange={(e) => setForm({ ...form, business: e.target.value })} />
      <label className="flex min-h-11 cursor-pointer items-start gap-3 text-sm text-foreground">
        <input type="checkbox" className="mt-0.5 size-5 shrink-0 accent-orange-500" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{CONSENT}</span>
      </label>
      {tried && wrong.consent ? <p role="alert" className="text-sm text-danger">{wrong.consent}</p> : null}
      <Button type="submit" className="min-h-12 w-full" loading={busy}>{registered ? 'Update my details' : 'Send my details'}</Button>
      {notice ? <p role="alert" className="text-sm font-semibold text-danger">{notice}</p> : null}
    </form>
  );
}

/** "Cocoa from Ogun · Sent 28 Dec · Under review", and the form behind Update. Before anything is sent, only the form. */
export function YourProducts({ saved, onSaved }: { saved: Club['interest']; onSaved: () => void }) {
  const [editing, setEditing] = useState(false);
  const open = saved.length === 0 || editing;
  return (
    <section className={card} aria-labelledby="export-products">
      <h2 id="export-products" className="text-base font-extrabold text-foreground">Your products</h2>
      {saved.map((s) => (
        <div key={s.role} className="rounded-2xl bg-card-muted p-3">
          <p className="flex flex-wrap items-center justify-between gap-2"><span className="min-w-0 break-words text-sm font-bold text-foreground">{s.categories.join(', ')} from {s.state}</span><StatusChip>Under review</StatusChip></p>
          <p className="mt-1 text-xs text-muted-foreground">{[s.sent_at ? `Sent ${clubDay(s.sent_at)}` : null, ROLE_WORDS[s.role], VOLUME_WORDS[s.volume_band], s.business_name].filter(Boolean).join(' · ')}</p>
        </div>
      ))}
      {open ? <InterestForm key={saved.map((s) => `${s.role}${s.sent_at ?? ''}`).join()} saved={saved} onSaved={() => { setEditing(false); onSaved(); }} /> : null}
      {saved.length ? <Button type="button" variant="secondary" className="min-h-11 w-full" aria-expanded={editing} onClick={() => setEditing(!editing)}>{editing ? 'Close' : 'Update'}</Button> : null}
    </section>
  );
}

/** Export needs a paid vendor plan. The name comes from the plan itself. */
export function PlanRow({ plan }: { plan: Club['plan'] }) {
  if (!plan?.needed) return null;
  const text = plan.active ? `Your ${plan.name ?? 'vendor'} plan is active` : plan.name ? `AskAlert gave you the ${plan.name} plan. Export needs a plan that was paid for.` : 'You do not have an active plan';
  return (
    <section className={card} aria-labelledby="export-plan">
      <h2 id="export-plan" className="text-base font-extrabold text-foreground">Export needs an active vendor plan</h2>
      <p className="flex items-center gap-3 text-sm font-semibold text-foreground"><span aria-hidden className={cn('flex size-7 shrink-0 items-center justify-center rounded-full border text-sm font-extrabold', plan.active ? 'border-success/40 bg-success/15 text-success-foreground' : 'border-warning/40 bg-warning/15 text-warning-foreground')}>{plan.active ? '✓' : '!'}</span>{text}</p>
      {plan.hidden > 0 ? <p className="text-sm text-foreground">Renew to show your Export products again.</p> : null}
      {plan.active ? null : <Button href="/vendor/plan/" variant="secondary" className="min-h-11 w-full">See plans</Button>}
    </section>
  );
}

const STEPS = ['Tell us what you produce or sell.', 'We check it and contact you.', 'Terms are shown before anyone pays.'];
function Steps() {
  return (
    <section className={card} aria-label="How Export will work">
      <ol className="space-y-3">
        {STEPS.map((step, i) => <li key={step} className="flex items-center gap-3 text-sm font-semibold text-foreground"><span aria-hidden className="flex size-7 shrink-0 items-center justify-center rounded-full bg-orange-500 text-xs font-extrabold text-navy-900">{i + 1}</span>{step}</li>)}
      </ol>
    </section>
  );
}

function Showcase({ items }: { items: ExportItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="export-items">
      <h2 id="export-items" className="mb-3 text-base font-extrabold text-foreground">What Export will look like</h2>
      <ul className="grid grid-cols-2 gap-3">
        {items.map((item) => (
          <li key={item.product_id} className="relative overflow-hidden rounded-[1.25rem] border border-border/60 bg-card shadow-sm focus-within:ring-2 focus-within:ring-orange-500">
            <ClubPicture image={item.cover} alt="" className="aspect-[4/3] w-full" />
            <div className="p-3"><p className="text-xs text-muted-foreground">{item.category}</p><h3 className="text-sm font-extrabold text-foreground"><Link className="after:absolute after:inset-0 focus-visible:outline-none" href={itemHref(item.product_id, 'export')}>{item.name}</Link></h3></div>
            <div className="absolute right-2 top-2 z-10"><WishButton productId={item.product_id} wished={item.wished} name={item.name} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

const QUESTIONS: [string, string][] = [
  ['Can I list goods now?', 'No. Export is not open. Nothing is listed or sold yet.'],
  ['What happens to my details?', 'We keep them to plan Export and to tell you when it opens.'],
  ['Does this cost anything?', 'Sending your details is free. When Export opens, joining it will need an active vendor plan.'],
];

export function ClubExportView() {
  const [state, setState] = useState<{ data: Club | null; error: string | null } | null>(null);
  const [items, setItems] = useState<ExportItem[]>([]);
  const load = useCallback(async () => {
    const [club, list] = await Promise.all([clubLoad(clubSchema, 'my_club', { p_side: 'export' }), clubRead(exportListSchema, 'club_export_list')]);
    setState(club);
    setItems(list ?? []);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);
  const club = state?.data;

  return (
    <div className="mx-auto max-w-2xl pb-8">
      <ClubHeader side="export" club={club} eyebrow="Ivy Club · Export" title="Sell Nigerian products in bulk" line="Coming soon. Nothing is sold here yet." />
      <div className="space-y-4 pt-4">
        {!state ? <Skeleton className="h-40 w-full rounded-[1.25rem]" /> : null}
        {state?.error ? <Problem text={state.error} onRetry={() => void load()} /> : null}
        {club ? (
          <>
            <PlanRow plan={club.plan} />
            {club.joined ? null : <JoinCard club={club} onChange={() => void load()}>{club.intro}</JoinCard>}
            <Steps />
            <YourProducts saved={club.interest} onSaved={() => void load()} />
            <Showcase items={items} />
            <Faq items={QUESTIONS} />
            <ClubControls club={club} onChange={() => void load()} />
          </>
        ) : null}
      </div>
    </div>
  );
}
