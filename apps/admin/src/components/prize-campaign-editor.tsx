'use client';

import { useRef, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { IMAGE_TYPES, uploadClubImage } from '../lib/club-media';
import { CHECKS, CHECK_WORDS, PRIZE_SIDE, PRIZE_TYPE, TERMS_START, prizeEnd, prizeFields, prizeForm, type PrizeCampaign, type PrizeForm } from '../lib/prize-admin';
import { FILTER_FIELD_CLASS, Notice, Panel } from './admin-ui';
import { AdminClubPicture } from './club-images';
import { FormSection, LongText, Tick, useUnsaved } from './club-form';

export type PrizeCall = (fn: string, args: Record<string, unknown>, done: string) => Promise<boolean>;

function Pick<T extends string>({ label, value, options, onChange }: { label: string; value: T; options: Record<T, string>; onChange: (value: T) => void }) {
  return (
    <label className="flex flex-col gap-1.5 text-sm font-medium">
      {label}
      <select className={FILTER_FIELD_CLASS} value={value} onChange={(e) => onChange(e.target.value as T)}>
        {(Object.entries(options) as [T, string][]).map(([key, words]) => <option key={key} value={key}>{words}</option>)}
      </select>
    </label>
  );
}

/** `copy` starts a new draft with the prize of a draw that is over. */
export function PrizeEditor({ campaign, copy, call, onClose }: { campaign?: PrizeCampaign; copy?: PrizeCampaign; call: PrizeCall; onClose: () => void }) {
  const start: PrizeForm = copy ? { ...prizeForm(copy), starts_on: '' } : prizeForm(campaign);
  const [form, setForm] = useState<PrizeForm>(start);
  const [problem, setProblem] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  useUnsaved(JSON.stringify(form) !== JSON.stringify(start));
  const set = (next: Partial<PrizeForm>) => setForm({ ...form, ...next });
  const ends = prizeEnd(form.starts_on, Number(form.months));

  async function save() {
    const fields = prizeFields(form);
    if (typeof fields === 'string') return setProblem(fields);
    setProblem(null);
    setBusy(true);
    const ok = await call('admin_save_prize_campaign', { p_id: campaign?.id ?? null, p_fields: fields }, 'Saved.');
    setBusy(false);
    if (ok) onClose();
  }
  return (
    <Panel title={campaign ? 'Change this draft' : 'New draw'}>
      <div className="space-y-5">
        <FormSection title="The prize">
          <Input label="Title" value={form.title} maxLength={80} onChange={(e) => set({ title: e.target.value })} />
          <Pick label="Kind" value={form.prize_type} options={PRIZE_TYPE} onChange={(prize_type) => set({ prize_type })} />
          <Input label="Worth, in naira" inputMode="decimal" value={form.value} onChange={(e) => set({ value: e.target.value })} />
          <LongText label="Description" value={form.description} max={600} onChange={(description) => set({ description })} />
        </FormSection>
        <FormSection title="Dates" hint={ends ? `Ends when ${ends} begins, Lagos time. Entries close before that; the time is in the settings.` : 'The end date is worked out from the first day and the period.'}>
          <Input type="date" label="First day" value={form.starts_on} onChange={(e) => set({ starts_on: e.target.value })} />
          <Pick label="Period" value={form.months} options={{ 1: '1 month', 2: '2 months', 3: '3 months' }} onChange={(months) => set({ months: String(months) })} />
        </FormSection>
        <FormSection title="Who and how">
          <Pick label="For" value={form.eligible_mode} options={PRIZE_SIDE} onChange={(eligible_mode) => set({ eligible_mode })} />
          <Input label="Friends for each ticket" inputMode="numeric" value={form.friends} onChange={(e) => set({ friends: e.target.value })} />
          <Input label="Most tickets for one person" inputMode="numeric" value={form.cap} onChange={(e) => set({ cap: e.target.value })} />
          <Input label="Smallest first job that counts, in naira" inputMode="decimal" value={form.min_job} onChange={(e) => set({ min_job: e.target.value })} />
          <Tick label="Also allow one free entry, with no invite and no purchase" checked={form.free_entry_enabled} onChange={(free_entry_enabled) => set({ free_entry_enabled })} />
        </FormSection>
        <FormSection title="Terms"><LongText label="Terms of this draw" rows={10} value={form.terms_text} max={20000} hint="Each change makes a new version. People agree to a version." onChange={(terms_text) => set({ terms_text })} />{form.terms_text ? null : <Button type="button" variant="secondary" className="min-h-11" onClick={() => set({ terms_text: TERMS_START })}>Start from the draft for the lawyer</Button>}</FormSection>
        {problem ? <Notice tone="warning">{problem}</Notice> : null}
        <div className="flex flex-wrap gap-2">
          <Button type="button" className="min-h-11" disabled={busy} onClick={() => void save()}>Save draft</Button>
          <Button type="button" variant="ghost" className="min-h-11" onClick={onClose}>Close</Button>
        </div>
      </div>
    </Panel>
  );
}

export function PrizeChecklist({ campaign: c }: { campaign: PrizeCampaign }) {
  return (
    <ul className="space-y-1 text-sm">
      {CHECKS.map((key) => (
        <li key={key} className="flex gap-2">
          <span className="font-bold">{c.checks[key] ? 'Yes' : 'No'}</span>
          <span>{CHECK_WORDS[key][0]}{c.checks[key] ? '' : `. ${CHECK_WORDS[key][1]}`}</span>
        </li>
      ))}
    </ul>
  );
}

const SCAN: Record<string, string> = { clean: 'Scanned and safe', scanning: 'Being scanned. Reload in a minute.', not_scanned: 'Not scanned: the scanner is off. Send it again when it is on.', review: 'Waiting for staff' };
/** One picture for the draw. A new one takes the place of the old one. */
export function PrizePicture({ campaign: c, call, reload }: { campaign: PrizeCampaign; call: PrizeCall; reload: () => Promise<void> }) {
  const [alt, setAlt] = useState(c.image?.alt ?? '');
  const [percent, setPercent] = useState<number | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const picker = useRef<HTMLInputElement>(null);
  async function send(file: File) {
    setPercent(0);
    // The old one goes first, so a draw never runs out of places for pictures.
    if (c.image) await call('club_image_remove', { p_image: c.image.id }, 'The old picture was removed.');
    const wrong = await uploadClubImage('prize', c.id, file, setPercent);
    setPercent(null);
    setProblem(wrong);
    await reload();
  }
  return (
    <div className="space-y-2">
      {c.image ? <AdminClubPicture image={{ ...c.image, cover: true, reason: null }} full className="h-40 w-full max-w-sm rounded-xl" /> : null}
      {c.image ? <p className="text-sm font-semibold">{SCAN[c.image.status] ?? 'Waiting'}</p> : null}
      <input ref={picker} type="file" accept={IMAGE_TYPES} className="hidden" aria-label="Prize picture" onChange={(e) => { const file = e.target.files?.[0]; e.target.value = ''; if (file) void send(file); }} />
      <Button type="button" variant="secondary" className="min-h-11" disabled={percent !== null} onClick={() => picker.current?.click()}>{percent === null ? (c.image ? 'Send another picture' : 'Send a picture') : `Sending ${percent}%`}</Button>
      {c.image ? (
        <div className="flex flex-wrap items-end gap-2">
          <Input label="Describe the picture" hint="For people who cannot see it. At least 5 letters." value={alt} maxLength={200} onChange={(e) => setAlt(e.target.value)} />
          <Button type="button" variant="secondary" className="min-h-11" disabled={alt.trim().length < 5 || alt === c.image.alt} onClick={() => void call('admin_prize_image_alt', { p_id: c.id, p_alt: alt }, 'Description saved.')}>Save</Button>
        </div>
      ) : null}
      {problem ? <Notice tone="warning">{problem}</Notice> : null}
    </div>
  );
}
