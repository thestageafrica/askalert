'use client';

import { Button, Input, Select, cn } from '@askalert/ui';
import { useCallback, useEffect, useRef, useState } from 'react';
import { z } from 'zod';
import { KINDS, ROUTES, STATUS, ask, linkLine, linkOk, reachLine, reachSchema, type Draft, type Kind, type Reach } from '../lib/announcements';
import { NO_OPTIONS, audienceLine, fromLagos, lagosTime, optionsSchema, peopleSchema, toLagos, type AudienceOptions, type Person } from '../lib/audience';
import { uploadContent } from '../lib/content-media';
import { adminBrowserClient } from '../lib/supabase-browser';
import { AnnouncementPreview } from './announcement-preview';
import { AudiencePicker } from './audience-picker';
import { PopupBehaviour } from './popup-behaviour';
import { ConfirmDialog, Notice, StatusBadge } from './admin-ui';

const box = 'w-full rounded-xl border border-border bg-surface p-3 text-base text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 dark:bg-navy-900';
const tile = 'min-h-14 min-w-0 rounded-xl border border-border/70 bg-card px-3 py-2 text-left text-sm focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

export function AnnouncementComposer({ id: given, start, status = 'draft', options: known, onDone }: { id: string | null; start: Draft; status?: string; options?: AudienceOptions; onDone: () => void }) {
  const [id, setId] = useState(given);
  const [draft, setDraft] = useState<Draft>(start);
  const [people, setPeople] = useState<Person[]>([]);
  const [options, setOptions] = useState<AudienceOptions>(known ?? NO_OPTIONS);
  const [open, setOpen] = useState<'audience' | 'when' | 'link' | null>(null);
  const [reach, setReach] = useState<Reach | null>(null);
  const [preview, setPreview] = useState<Kind | null>(null);
  const [said, setSaid] = useState<{ ok: boolean; text: string } | null>(null);
  const [busy, setBusy] = useState(false);
  const [sure, setSure] = useState(false);
  const file = useRef<HTMLInputElement>(null);
  const set = (more: Partial<Draft>) => setDraft((old) => ({ ...old, ...more }));
  const other = draft.link.startsWith('https://') || (draft.link !== '' && !(draft.link in ROUTES) && !draft.link.startsWith('blog:'));

  useEffect(() => {
    if (known) return;
    void ask(adminBrowserClient(), 'admin_audience_options', {}, optionsSchema).then((r) => { if ('data' in r) setOptions(r.data); });
    if (start.audience.people?.length) void ask(adminBrowserClient(), 'admin_pick_people', { p_query: '', p_codes: start.audience.people }, peopleSchema).then((r) => { if ('data' in r) setPeople(r.data.people); });
  }, [known, start.audience.people]);

  // The estimate reads every account, so it is asked for by a button and forgotten when the audience changes.
  const count = useCallback(async () => {
    const reply = await ask(adminBrowserClient(), 'admin_announcement_reach', { p_audience: draft.audience, p_category: draft.category }, reachSchema);
    if ('data' in reply) setReach(reply.data); else setSaid({ ok: false, text: reply.problem });
    return 'data' in reply ? reply.data : null;
  }, [draft.audience, draft.category]);
  useEffect(() => setReach(null), [draft.audience, draft.category]);

  const gapOk = !draft.kinds.includes('popup') || draft.pop_times === null || (Number.isInteger(draft.pop_gap_minutes) && (draft.pop_gap_minutes ?? 0) >= 15 && (draft.pop_gap_minutes ?? 0) <= 43200);
  const ready = gapOk && draft.kinds.length > 0 && draft.title.trim() !== '' && draft.body.trim() !== '' && linkOk(draft.link) && (!draft.image_path || draft.image_alt.trim().length >= 3) && (draft.audience.who !== 'people' || (draft.audience.people?.length ?? 0) > 0);
  const save = async (): Promise<string | null> => {
    const reply = await ask(adminBrowserClient(), 'admin_save_announcement', { p_id: id, p: draft }, z.string());
    if ('problem' in reply) { setSaid({ ok: false, text: reply.problem }); return null; }
    setId(reply.data);
    return reply.data;
  };
  const go = async (what: 'save' | 'test' | 'send') => {
    setBusy(true);
    setSaid(null);
    const saved = await save();
    if (saved && what === 'save') setSaid({ ok: true, text: 'Saved as a draft.' });
    if (saved && what === 'test') {
      const reply = await ask(adminBrowserClient(), 'admin_announcement_act', { p_id: saved, p_what: 'test' }, z.object({ whatsapp: z.boolean() }));
      setSaid('problem' in reply ? { ok: false, text: reply.problem } : { ok: true, text: `Sent to you only. Open the AskAlert app with this account within an hour${draft.kinds.includes('whatsapp') ? (reply.data.whatsapp ? ', and look at your WhatsApp.' : '. WhatsApp: not sent, because your own 24-hour window is closed. Send AskAlert a message first.') : '.'}` });
    }
    if (saved && what === 'send') {
      const reply = await ask(adminBrowserClient(), 'admin_announcement_act', { p_id: saved, p_what: 'send' }, z.object({ status: z.string() }));
      if ('problem' in reply) setSaid({ ok: false, text: reply.problem });
      else { setBusy(false); setSure(false); onDone(); return; }
    }
    setSure(false);
    setBusy(false);
  };
  const addPicture = async (picked: File | undefined) => {
    const client = adminBrowserClient();
    if (!picked || !client) return;
    setBusy(true);
    const reply = await uploadContent(client, 'announcement', picked, 150 * 1024);
    if ('path' in reply) set({ image_path: reply.path }); else setSaid({ ok: false, text: reply.problem });
    setBusy(false);
  };
  const later = Boolean(draft.starts_at && new Date(draft.starts_at) > new Date());
  const stays = draft.kinds.includes('banner') || draft.kinds.includes('popup');

  return (
    <section aria-label="Announcement" className="space-y-3 rounded-3xl border border-border/70 bg-card p-4 sm:p-5">
      <div className="flex items-center justify-between gap-2"><h2 className="text-lg font-bold text-foreground">{given ? 'Change the announcement' : 'New announcement'}</h2><StatusBadge tone={STATUS[status]?.tone ?? 'neutral'}>{STATUS[status]?.label ?? status}</StatusBadge></div>
      <fieldset>
        <legend className="mb-2 text-sm text-muted-foreground">Show it as</legend>
        <div className="flex flex-wrap gap-2">
          {(Object.keys(KINDS) as Kind[]).map((kind) => {
            const on = draft.kinds.includes(kind);
            return <button key={kind} type="button" aria-pressed={on} onClick={() => set({ kinds: on ? draft.kinds.filter((k) => k !== kind) : [...draft.kinds, kind] })} className={cn('min-h-11 rounded-full border px-4 text-sm font-medium focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500', on ? 'border-orange-500 bg-orange-500/20 text-orange-text' : 'border-border bg-card text-foreground')}>{KINDS[kind]}</button>;
          })}
        </div>
      </fieldset>
      <input aria-label="Title" placeholder="Title" maxLength={80} value={draft.title} onChange={(event) => set({ title: event.target.value })} className={cn(box, 'min-h-12')} />
      <textarea aria-label="Message" placeholder="Message" rows={3} maxLength={400} value={draft.body} onChange={(event) => set({ body: event.target.value })} className={box} />
      <Select label="What it is" value={draft.category} options={[{ value: 'offer', label: 'Offers and news' }, { value: 'service', label: 'Service notice (the service is down, a policy changed)' }]} hint={draft.category === 'service' ? 'Only for what people need to know. An offer sent as a service notice breaks our rules and Meta’s.' : 'WhatsApp goes only to people who turned on “Offers and news”.'} onChange={(event) => set({ category: event.target.value as Draft['category'] })} />
      <div className="grid grid-cols-2 gap-2">
        <button type="button" aria-expanded={open === 'audience'} onClick={() => setOpen(open === 'audience' ? null : 'audience')} className={tile}><span className="block text-xs text-muted-foreground">Audience</span><span className="block break-words text-foreground">{audienceLine(draft.audience, options)}</span></button>
        <button type="button" aria-expanded={open === 'when'} onClick={() => setOpen(open === 'when' ? null : 'when')} className={tile}><span className="block text-xs text-muted-foreground">When</span><span className="block break-words text-foreground">{later && draft.starts_at ? lagosTime(draft.starts_at) : 'Now'}</span></button>
      </div>
      {open === 'audience' ? <AudiencePicker value={draft.audience} onChange={(audience) => set({ audience })} options={options} people={people} onPeople={setPeople} /> : null}
      {open === 'when' ? (
        <div className="grid gap-3 sm:grid-cols-2">
          <Input type="datetime-local" label="Start (Lagos time)" hint="Empty means now." value={toLagos(draft.starts_at)} onChange={(event) => set({ starts_at: fromLagos(event.target.value) || null })} />
          {stays ? <Input type="datetime-local" label="End (Lagos time)" hint="For the banner and the popup. Empty means 7 days." value={toLagos(draft.ends_at)} onChange={(event) => set({ ends_at: fromLagos(event.target.value) || null })} /> : null}
        </div>
      ) : null}
      <div className="flex min-h-12 items-center gap-2 rounded-xl bg-surface-subtle px-3 text-sm">
        <span className="min-w-0 flex-1 break-words text-foreground">{linkLine(draft.link)}</span>
        <button type="button" aria-expanded={open === 'link'} onClick={() => setOpen(open === 'link' ? null : 'link')} className="min-h-11 px-2 font-semibold text-info underline-offset-2 hover:underline">Change</button>
      </div>
      {open === 'link' ? (
        <div className="space-y-3">
          <Select label="Where the button goes" value={other ? 'other' : draft.link} options={[{ value: '', label: 'No link' }, ...Object.entries(ROUTES).map(([value, label]) => ({ value, label })), ...(draft.link.startsWith('blog:') ? [{ value: draft.link, label: `The post ${draft.link.slice(5)}` }] : []), { value: 'other', label: 'Another site' }]} onChange={(event) => set({ link: event.target.value === 'other' ? 'https://' : event.target.value })} />
          {other ? <Input label="Address" value={draft.link} error={linkOk(draft.link) ? undefined : 'Use a full address that starts with https://'} hint="People see “You are leaving AskAlert” first, unless the site is on the list in the settings." onChange={(event) => set({ link: event.target.value.trim() })} /> : null}
          {draft.link ? <Input label="Words on the button" maxLength={24} placeholder="Open" value={draft.button} onChange={(event) => set({ button: event.target.value })} /> : null}
        </div>
      ) : null}
      {draft.kinds.includes('popup') ? <PopupBehaviour draft={draft} earlier={start.pop_times === null} gapOk={gapOk} onChange={set} onDates={() => setOpen('when')} /> : null}
      <div className="space-y-2">
        <input ref={file} type="file" accept="image/jpeg,image/png,image/webp" className="sr-only" aria-label="Choose a picture" tabIndex={-1} onChange={(event) => { void addPicture(event.target.files?.[0]); event.target.value = ''; }} />
        <Button variant="ghost" disabled={busy} onClick={() => (draft.image_path ? set({ image_path: null, image_alt: '' }) : file.current?.click())}>{draft.image_path ? 'Remove the picture' : draft.link.startsWith('blog:') ? 'Use another picture than the post’s cover' : 'Add a picture (shown in the popup)'}</Button>
        {draft.image_path ? <Input label="What the picture shows" hint="Read out to people who cannot see it." maxLength={200} value={draft.image_alt} onChange={(event) => set({ image_alt: event.target.value })} /> : null}
      </div>
      <p className="text-sm text-muted-foreground" aria-live="polite">{reach ? reachLine(reach, draft) : <button type="button" onClick={() => void count()} className="min-h-11 font-semibold text-info underline-offset-2 hover:underline">Count how many people it reaches</button>}</p>
      {said ? <Notice tone={said.ok ? 'success' : 'danger'}>{said.text}</Notice> : null}
      <div className="grid grid-cols-2 gap-2">
        <Button variant="secondary" disabled={!ready || busy} onClick={() => void go('test')}>Send test to me</Button>
        <Button disabled={!ready || busy} onClick={async () => { setBusy(true); const r = reach ?? (await count()); setBusy(false); if (r) setSure(true); }}>{later ? 'Schedule' : 'Send'}</Button>
      </div>
      <div className="flex flex-wrap gap-2"><Button variant="ghost" disabled={!ready || busy} onClick={() => void go('save')}>Save as a draft</Button><Button variant="ghost" onClick={onDone}>Close</Button></div>
      <div className="space-y-2">
        <p className="text-sm text-muted-foreground">Preview</p>
        <div className="flex flex-wrap gap-2">{draft.kinds.map((kind) => <button key={kind} type="button" aria-pressed={preview === kind} onClick={() => setPreview(preview === kind ? null : kind)} className="min-h-11 rounded-full border border-border px-4 text-sm font-medium text-foreground aria-pressed:border-orange-500">{KINDS[kind]}</button>)}</div>
        {preview && draft.kinds.includes(preview) ? <AnnouncementPreview draft={draft} kind={preview} /> : null}
      </div>
      <ConfirmDialog open={sure} title={later ? 'Schedule this announcement?' : 'Send this announcement now?'} description={reach ? reachLine(reach, draft) : ''} confirmLabel={later ? 'Schedule' : 'Send'} busy={busy} onConfirm={() => void go('send')} onCancel={() => setSure(false)} />
    </section>
  );
}
