'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Skeleton } from '@askalert/ui';
import { AppHeader } from './app-header';
import { ClubIntro, Faq, card } from './club-shared';
import { clubCall, clubRead, clubSchema, type Club } from '../../lib/app/club';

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

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const res = await clubCall('club_export_interest_save', {
      p_role: role,
      p_categories: categories.split(',').map((c) => c.trim()).filter(Boolean),
      p_volume: volume,
      p_state: state,
      p_business: business,
      p_consent: agreed ? CONSENT : '',
    });
    setNotice(res.error ?? 'Saved. We will tell you when Export opens.');
    if (!res.error) onSaved();
  };

  return (
    <form className={card} onSubmit={(event) => void submit(event)}>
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
      <Input label="What you offer" hint="Separate with commas, for example cocoa, fabrics." value={categories} onChange={(e) => setCategories(e.target.value)} />
      <label className="block text-sm font-semibold">Volume you can supply
        <select className={field} value={volume} onChange={(e) => setVolume(e.target.value)}>
          <option value="small">Small</option>
          <option value="medium">Medium</option>
          <option value="large">Large</option>
          <option value="unsure">Not sure</option>
        </select>
      </label>
      <Input label="State" value={state} maxLength={40} onChange={(e) => setState(e.target.value)} />
      <Input label="Business name (optional)" value={business} maxLength={120} onChange={(e) => setBusiness(e.target.value)} />
      <label className="flex min-h-11 items-start gap-2 text-sm">
        <input type="checkbox" className="mt-1 h-5 w-5" checked={agreed} onChange={(e) => setAgreed(e.target.checked)} />
        <span>{CONSENT}</span>
      </label>
      <Button type="submit" className="min-h-11 w-full">Register interest</Button>
      {notice ? <p role="status" className="text-sm font-semibold text-foreground">{notice}</p> : null}
    </form>
  );
}

export function ClubExportView() {
  const [club, setClub] = useState<Club | null>(null);
  const [loading, setLoading] = useState(true);
  const load = useCallback(async () => {
    setClub(await clubRead(clubSchema, 'my_club', { p_side: 'export' }));
    setLoading(false);
  }, []);
  useEffect(() => {
    void load();
  }, [load]);

  return (
    <div>
      <AppHeader title="Ivy Club: Export" subtitle="Coming soon" />
      <div className="space-y-4 px-4 py-4">
        {loading ? <Skeleton className="h-40 w-full" /> : null}
        {!loading && !club ? <p className={card}>Ivy Club is not open yet.</p> : null}
        {club ? (
          <>
            <ClubIntro club={club} onChange={() => void load()} />
            <InterestForm saved={club.interest} onSaved={() => void load()} />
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
