'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { ClubControls, ClubHeader, Faq, JoinCard, card } from './club-shared';
import Link from 'next/link';
import { ClubPicture } from '../club/club-picture';
import { Problem, WishButton } from '../club/parts';
import { clubCall, clubLoad, clubRead, clubSchema, exportListSchema, itemHref, type Club, type ExportItem } from '../../lib/app/club';

const CONSENT = 'I agree that AskAlert may keep these details and contact me about Export.';
const field = 'min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground';

function InterestForm({ saved, onSaved }: { saved: Club['interest']; onSaved: () => void }) {
  const [role, setRole] = useState<'producer' | 'exporter'>('producer');
  const [categories, setCategories] = useState('');
  const [volume, setVolume] = useState('unsure');
  const [state, setState] = useState('');
  const [business, setBusiness] = useState('');
  const [agreed, setAgreed] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const [tried, setTried] = useState(false);
  const offers = categories.split(',').map((c) => c.trim()).filter(Boolean);
  const wrong = {
    offers: offers.length ? undefined : 'Write at least one thing you offer.',
    state: state.trim().length < 2 ? 'Write your state.' : undefined,
    consent: agreed ? undefined : 'Tick the box so we may contact you.',
  };

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTried(true);
    if (Object.values(wrong).some(Boolean)) return;
    const res = await clubCall('club_export_interest_save', {
      p_role: role,
      p_categories: offers,
      p_volume: volume,
      p_state: state,
      p_business: business,
      p_consent: agreed ? CONSENT : '',
    });
    setNotice(res.error ?? 'Saved. We will tell you when Export opens.');
    if (!res.error) onSaved();
  };

  return (
    <form noValidate className={card} onSubmit={(event) => void submit(event)}>
      <h2 className="text-base font-extrabold text-foreground">Register your interest</h2>
      {saved.map((s) => (
        <p key={s.role} className="text-sm text-muted-foreground">Registered as {s.role}: {s.categories.join(', ')} from {s.state}.</p>
      ))}
      <label className="block text-sm font-semibold">I am a
        <select className={field} value={role} onChange={(e) => setRole(e.target.value === 'exporter' ? 'exporter' : 'producer')}>
          <option value="producer">Producer</option>
          <option value="exporter">Exporter</option>
        </select>
      </label>
      <Input label="What you offer" hint="Separate with commas, for example cocoa, fabrics." value={categories} error={tried ? wrong.offers : undefined} onChange={(e) => setCategories(e.target.value)} />
      <label className="block text-sm font-semibold">Volume you can supply
        <select className={field} value={volume} onChange={(e) => setVolume(e.target.value)}>
          <option value="small">Small</option>
          <option value="medium">Medium</option>
          <option value="large">Large</option>
          <option value="unsure">Not sure</option>
        </select>
      </label>
      <Input label="State" value={state} maxLength={40} error={tried ? wrong.state : undefined} onChange={(e) => setState(e.target.value)} />
      <Input label="Business name (optional)" value={business} maxLength={120} onChange={(e) => setBusiness(e.target.value)} />
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{CONSENT}</span>
      </label>
      {tried && wrong.consent ? <p role="alert" className="text-sm text-danger">{wrong.consent}</p> : null}
      <Button type="submit" className="min-h-11 w-full">Register interest</Button>
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </form>
  );
}

function Showcase({ items }: { items: ExportItem[] }) {
  if (items.length === 0) return null;
  return (
    <section aria-labelledby="export-items">
      <h2 id="export-items" className="mb-3 text-base font-extrabold text-foreground">What Export will look like</h2>
      <ul className="grid grid-cols-1 gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {items.map((item) => (
          <li key={item.product_id} className="relative overflow-hidden rounded-3xl border border-border/60 bg-card shadow-sm">
            <ClubPicture image={item.cover} alt="" className="aspect-[4/3] w-full" />
            <div className="p-4"><p className="text-xs font-semibold text-muted-foreground">{item.category}</p><h3 className="font-extrabold text-foreground"><Link className="after:absolute after:inset-0" href={itemHref(item.product_id, 'export')}>{item.name}</Link></h3></div>
            <div className="absolute right-3 top-3 z-10"><WishButton productId={item.product_id} wished={item.wished} name={item.name} /></div>
          </li>
        ))}
      </ul>
    </section>
  );
}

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
    <div>
      <ClubHeader side="export" club={club} eyebrow="Ivy Club · Export" title="Sell Nigerian products in bulk" line="Coming soon. Nothing is sold here yet." />
      <div className="space-y-5 py-5">
        {!state ? <Skeleton className="h-40 w-full rounded-3xl" /> : null}
        {state?.error ? <Problem text={state.error} onRetry={() => void load()} /> : null}
        {club ? (
          <>
            <div className="grid grid-cols-1 gap-5 lg:grid-cols-2 lg:items-start">
              {club.joined ? <ClubControls club={club} onChange={() => void load()} /> : <JoinCard club={club} onChange={() => void load()}>{club.intro}</JoinCard>}
              <InterestForm saved={club.interest} onSaved={() => void load()} />
            </div>
            <Showcase items={items} />
            <Faq items={[
              ['Can I list goods now?', 'No. Export is not open. Nothing is listed or sold yet.'],
              ['What happens to my details?', 'We keep them to plan Export and to tell you when it opens.'],
              ['Does this cost anything?', 'Registering interest is free.'],
            ]} />
          </>
        ) : null}
      </div>
    </div>
  );
}
