'use client';

import { MERGE_FIELDS, mailLeftovers, mergeFields, plainFields, renderRich, richProblems, type MergeField } from '@askalert/core';
import { Button, Input, Select, cn } from '@askalert/ui';
import { useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { NO_OPTIONS, fromLagos, optionsSchema, peopleSchema, toLagos, type Audience, type AudienceOptions, type Person } from '../lib/audience';
import { contentUrl } from '../lib/content-media';
import { CATEGORY, FIELD_NAMES, MISSING, askMail, mailReachLine, mailReachSchema, sampleSchema, usedFields, type Fallbacks, type MailCategory, type MailHome, type MailReach } from '../lib/mail';
import { adminBrowserClient } from '../lib/supabase-browser';
import { AudiencePicker } from './audience-picker';
import { ConfirmDialog, Notice } from './admin-ui';
import { PeoplePicker } from './people-picker';
import { RichEditor } from './rich-editor';

const box = 'min-h-12 w-full rounded-xl border border-border bg-surface px-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:bg-navy-900';
export type MailDraft = { subject: string; body: string; category: MailCategory };

const EXAMPLE: Record<MergeField, string> = { first_name: 'Ada', full_name: 'Ada Obi', business_name: 'Ada Cleaning', email: 'ada@example.com', user_id: 'AK-ABC-DEF', membership_id: 'IVY-ABC-DEF', plan: 'Free', city: 'Lagos', platform_name: 'AskAlert' };

/** Close to the real thing. "Send test to me" shows the exact email. */
export function MailPreview({ draft, sample, fallbacks = {}, wide, address }: { draft: MailDraft; sample?: Record<string, string> | null; fallbacks?: Fallbacks; wide: boolean; address: string }) {
  const values = sample ?? { ...EXAMPLE, ...fallbacks };
  const html = mergeFields(renderRich(plainFields(draft.body), { mode: 'email', siteUrl: 'https://www.askalert.com', imageUrl: contentUrl }), values, true);
  return (
    <div className="aa-light overflow-x-auto rounded-2xl border border-border bg-surface-subtle p-3">
      <div className={cn('mx-auto overflow-hidden rounded-2xl border border-border bg-white', wide ? 'w-[560px]' : 'w-full max-w-[340px]')}>
        <div className="bg-navy-950 px-6 py-4 text-lg font-extrabold text-white">AskAlert</div>
        <div className="space-y-2 break-words p-6">
          <p className="text-xs font-bold uppercase tracking-widest text-orange-text">{draft.category === 'offer' ? 'Offers and news' : 'Your account'}</p>
          <p className="text-2xl font-bold text-navy-900">{mergeFields(plainFields(draft.subject || 'Your subject'), values, false)}</p>
          {/* renderRich escapes every character first and writes only its own tags. */}
          <div dangerouslySetInnerHTML={{ __html: html }} />
        </div>
        <p className="border-t border-border bg-surface-subtle p-4 text-xs text-navy-700">{draft.category === 'offer' ? 'Unsubscribe from these emails · ' : ''}AskAlert Technologies Limited{address ? `, ${address}` : ''}</p>
      </div>
    </div>
  );
}

export function MailComposer({ home, start, startPeople = [], options: known, onDone }: { home: MailHome; start?: Partial<MailDraft>; startPeople?: Person[]; options?: AudienceOptions; onDone: () => void }) {
  const [draft, setDraft] = useState<MailDraft>({ subject: '', body: '', category: 'account', ...start });
  const [people, setPeople] = useState<Person[]>(startPeople);
  const [audience, setAudience] = useState<Audience>({ who: 'people', people: startPeople.map((p) => p.id) });
  const [options, setOptions] = useState<AudienceOptions>(known ?? NO_OPTIONS);
  const [startsAt, setStartsAt] = useState('');
  const [later, setLater] = useState(false);
  const [preview, setPreview] = useState<'phone' | 'desktop' | null>(null);
  const [fields, setFields] = useState(false);
  const [fallbacks, setFallbacks] = useState<Fallbacks>({});
  const [sample, setSample] = useState<{ fields: Record<string, string> | null; note: string }>({ fields: null, note: '' });
  const subjectBox = useRef<HTMLInputElement>(null);
  const inSubject = useRef(false);
  const writeBody = useRef<((text: string) => void) | null>(null);
  const [name, setName] = useState<string | null>(null);
  const [reach, setReach] = useState<MailReach | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const set = (more: Partial<MailDraft>) => setDraft((old) => ({ ...old, ...more }));
  useEffect(() => { if (!known && home.super) void askMail(adminBrowserClient(), 'admin_audience_options', {}, optionsSchema).then((r) => { if ('data' in r) setOptions(r.data); }); }, [known, home.super]);
  const used = usedFields(draft.subject, draft.body);
  const left = mailLeftovers(draft.subject, draft.body);
  // Only the words staff changed are sent. An empty box means our own words.
  const chosen: Fallbacks = Object.fromEntries(used.map((field) => [field, (fallbacks[field] ?? '').trim()]).filter(([, value]) => value !== ''));
  const words = draft.subject.trim() !== '' && draft.body.trim() !== '' && richProblems(plainFields(draft.body)).length === 0 && left.length === 0;
  const addField = (field: MergeField) => {
    const text = `[${FIELD_NAMES[field]}]`;
    const el = subjectBox.current;
    if (!inSubject.current || !el) { writeBody.current?.(text); return; }
    const at = el.selectionStart ?? draft.subject.length;
    set({ subject: (draft.subject.slice(0, at) + text + draft.subject.slice(el.selectionEnd ?? at)).slice(0, 120) });
    window.requestAnimationFrame(() => { el.focus(); el.setSelectionRange(at + text.length, at + text.length); });
  };
  const key = JSON.stringify([audience, chosen]);
  // The preview shows a real person from the people chosen. Their email address comes back masked.
  useEffect(() => {
    if (!preview) return;
    if (audience.who === 'people' && !audience.people?.length) { setSample({ fields: null, note: 'Choose someone to see it with a real person’s details. This is an example.' }); return; }
    let live = true;
    const timer = window.setTimeout(() => void askMail(adminBrowserClient(), 'admin_mail_sample', { p_audience: audience, p_fallbacks: chosen }, sampleSchema).then((r) => {
      if (!live) return;
      if ('data' in r && r.data.fields) setSample({ fields: r.data.fields, note: `Shown as ${r.data.fields.full_name ?? 'one person'} (${r.data.fields.user_id ?? ''}) will read it.` });
      else setSample({ fields: null, note: 'No real person could be read, so this is an example.' });
    }), 400);
    return () => { live = false; window.clearTimeout(timer); };
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [preview !== null, key]);
  const ready = words && (audience.who !== 'people' || people.length > 0) && (!later || startsAt !== '');
  const call = async (test: boolean) => {
    setBusy(true);
    const reply = await askMail(adminBrowserClient(), 'admin_mail_send', { p: { ...draft, fallbacks: chosen, test, audience, starts_at: later ? startsAt : '' } }, z.object({ people: z.coerce.number() }));
    setBusy(false);
    setReach(null);
    if ('problem' in reply) setSaid({ ok: false, text: reply.problem });
    else if (test) setSaid({ ok: true, text: 'On its way to your own email address. It takes a minute or two.' });
    else onDone();
  };
  return (
    <section aria-label="New email" className="space-y-3 rounded-3xl border border-border/70 bg-card p-4 sm:p-5">
      <h2 className="text-lg font-bold text-foreground">{startPeople.length === 1 ? 'Email a user' : 'New email'}</h2>
      {home.settings ? <p className="text-sm text-muted-foreground">{home.sent_today} of {home.settings.daily_cap} sent today{home.queued > 0 ? ` · ${home.queued} waiting` : ''}.</p> : null}
      {home.super ? <AudiencePicker value={audience} onChange={setAudience} options={options} people={people} onPeople={setPeople} /> : <PeoplePicker label="To" people={people} max={home.settings?.many_people ?? 20} onChange={(next) => { setPeople(next); setAudience({ who: 'people', people: next.map((p) => p.id) }); }} />}
      {home.templates.length > 0 ? <Select label="Start from a template" value="" options={[{ value: '', label: 'Choose' }, ...home.templates.filter((t) => home.can_offer || t.category === 'account').map((t) => ({ value: t.id, label: t.name }))]} onChange={(event) => { const t = home.templates.find((x) => x.id === event.target.value); if (t) set({ subject: t.subject, body: t.body, category: t.category }); }} /> : null}
      <input ref={subjectBox} onFocus={() => { inSubject.current = true; }} aria-label="Subject" placeholder="Subject" maxLength={120} value={draft.subject} onChange={(event) => set({ subject: event.target.value })} className={box} />
      <div onFocusCapture={() => { inSubject.current = false; }}><RichEditor label="Message" kind="mail" maxBytes={200 * 1024} maxLength={20000} mergeFields insert={writeBody} value={draft.body} onChange={(body) => set({ body })} /></div>
      <div className="flex flex-wrap items-center justify-between gap-x-3">
        <span className="text-sm text-muted-foreground">{CATEGORY[draft.category]}</span>
        <span className="flex"><button type="button" aria-expanded={preview !== null} onClick={() => setPreview(preview ? null : 'phone')} className="min-h-11 px-2 text-sm text-foreground underline-offset-2 hover:underline">Preview</button><button type="button" aria-expanded={fields} onClick={() => setFields(!fields)} className="min-h-11 px-2 text-sm text-foreground underline-offset-2 hover:underline">Merge fields</button></span>
      </div>
      {fields ? (
        <div className="space-y-2 rounded-2xl border border-border p-3">
          <p className="text-sm text-muted-foreground">Tap one to put it where your cursor is. Each person reads their own.</p>
          <div className="flex flex-wrap gap-2">{MERGE_FIELDS.map((field) => <button key={field} type="button" onClick={() => addField(field)} className="min-h-11 rounded-full border border-border px-4 text-sm font-medium text-foreground hover:border-orange-500 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">{FIELD_NAMES[field]}</button>)}</div>
        </div>
      ) : null}
      {used.length > 0 ? (
        <fieldset className="grid gap-3 rounded-2xl border border-border p-3 sm:grid-cols-2">
          <legend className="px-1 text-sm font-semibold text-foreground">If we do not have it, write</legend>
          {used.map((field) => <Input key={field} label={FIELD_NAMES[field]} placeholder={MISSING[field]} maxLength={60} value={fallbacks[field] ?? ''} onChange={(event) => setFallbacks({ ...fallbacks, [field]: event.target.value.replace(/[{}[\]*]/g, '') })} />)}
        </fieldset>
      ) : null}
      {left.length > 0 ? <Notice tone="danger">People would read this as written, so the email cannot go yet: {left.map((piece) => `“${piece}”`).join(', ')}. Use Merge fields, or remove the brackets and stars.</Notice> : null}
      {preview ? (
        <div className="space-y-2">
          <div className="flex gap-2">{(['phone', 'desktop'] as const).map((size) => <button key={size} type="button" aria-pressed={preview === size} onClick={() => setPreview(size)} className="min-h-11 rounded-full border border-border px-4 text-sm font-medium text-foreground aria-pressed:border-orange-500">{size === 'phone' ? 'Phone' : 'Desktop'}</button>)}</div>
          {sample.note ? <p className="text-sm text-muted-foreground">{sample.note}</p> : null}
          <MailPreview draft={draft} sample={sample.fields} fallbacks={chosen} wide={preview === 'desktop'} address={home.settings?.address ?? ''} />
        </div>
      ) : null}
      {home.can_offer ? <Select label="What it is" value={draft.category} options={(Object.keys(CATEGORY) as MailCategory[]).map((value) => ({ value, label: CATEGORY[value] }))} hint={draft.category === 'account' ? 'About the person’s own account. No unsubscribe link, so never put an offer in it.' : 'Goes only to people who accept offers and news by email. It has an unsubscribe link.'} onChange={(event) => set({ category: event.target.value as MailCategory })} /> : null}
      <label className="flex min-h-11 items-center gap-2 text-sm text-foreground"><input type="checkbox" className="size-4 accent-orange-500" checked={later} onChange={(event) => setLater(event.target.checked)} />Send later</label>
      {later ? <Input type="datetime-local" label="When (Lagos time)" value={toLagos(startsAt)} onChange={(event) => setStartsAt(fromLagos(event.target.value))} /> : null}
      {said ? <Notice tone={said.ok ? 'success' : 'danger'}>{said.text}</Notice> : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={!words || busy || !home.on} onClick={() => void call(true)}>Send test to me</Button>
        <Button disabled={!ready || busy || !home.on} onClick={async () => { setBusy(true); setSaid(null); const reply = await askMail(adminBrowserClient(), 'admin_mail_reach', { p_audience: audience, p_category: draft.category }, mailReachSchema); setBusy(false); if ('data' in reply) setReach(reply.data); else setSaid({ ok: false, text: reply.problem }); }}>{later ? 'Schedule' : 'Send'}</Button>
      </div>
      <div className="flex flex-wrap gap-2">{home.can_offer ? <Button variant="ghost" disabled={!words} onClick={() => setName(name === null ? '' : null)}>Save as a template</Button> : null}<Button variant="ghost" onClick={onDone}>Close</Button></div>
      {name !== null ? (
        <div className="space-y-2"><Input label="Template name" hint="The same name replaces the old one." value={name} maxLength={60} onChange={(event) => setName(event.target.value)} />
          <Button variant="secondary" disabled={name.trim().length < 2} onClick={async () => { const reply = await askMail(adminBrowserClient(), 'admin_mail_template', { p_id: null, p: { ...draft, name } }, z.string()); setSaid('problem' in reply ? { ok: false, text: reply.problem } : { ok: true, text: 'Saved as a template.' }); if ('data' in reply) setName(null); }}>Save</Button></div>
      ) : null}
      <ConfirmDialog open={reach !== null} title={later ? 'Schedule this email?' : 'Send this email now?'} description={reach ? mailReachLine(reach) : ''} confirmLabel={later ? 'Schedule' : 'Send'} busy={busy || reach?.gets === 0} onCancel={() => setReach(null)} onConfirm={() => void call(false)} />
    </section>
  );
}

/** Opens the composer with one person already chosen, from their page. */
export async function findPerson(id: string): Promise<Person[]> {
  const reply = await askMail(adminBrowserClient(), 'admin_pick_people', { p_query: '', p_codes: [id] }, peopleSchema);
  return 'data' in reply ? reply.data.people : [];
}
