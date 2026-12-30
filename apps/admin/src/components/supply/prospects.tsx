'use client';

import { useState } from 'react';
import Link from 'next/link';
import { Button, Input, Select } from '@askalert/ui';
import {
  CONSENT_NAMES, HAND_STAGES, STAGES, STAGE_NAMES, inviteLink, prospectSchema, prospectsSchema, sourcesSchema, type Prospect, type ProspectRow, type Source,
} from '../../lib/supply';
import { OUTCOMES, mapsLink } from '../../lib/places';
import { DataTable, FilterBar, KeyFacts, Notice, Pagination, Panel, StatusBadge, Timeline, type Column } from '../admin-ui';
import { Loaded, ReasonBox, Tick, day, supplyCall, usePlaces, useSupplyRead } from './parts';

const PAGE = 50;
const NONE = { value: '', label: 'Not set' };
type Form = { source: string; category: string; service: string; area: string; notes: string; consent: string; do_not_contact: boolean; google_place_id: string; mine: boolean; name: string; phone: string; other: string; own: boolean };
const EMPTY: Form = { source: '', category: '', service: '', area: '', notes: '', consent: 'not_asked', do_not_contact: false, google_place_id: '', mine: true, name: '', phone: '', other: '', own: false };

/** The main way to add a person. It works with Google off. `place` comes from the research screen: only the place id is kept from there. */
export function ProspectForm({ sources, prospect, place, onSaved, onClose }: { sources: Source[]; prospect?: Prospect; place?: string; onSaved: (id: string) => void; onClose: () => void }) {
  const places = usePlaces();
  const c = prospect?.contact;
  const [f, setF] = useState<Form>(prospect ? {
    source: prospect.source, category: prospect.category ?? '', service: prospect.service ?? '', area: prospect.area ?? '', notes: prospect.notes, consent: prospect.consent, do_not_contact: prospect.do_not_contact,
    google_place_id: prospect.google_place_id ?? '', mine: prospect.mine ?? false, name: c?.name ?? '', phone: c?.phone ?? '', other: c?.other ?? '', own: false,
  } : { ...EMPTY, google_place_id: place ?? '', source: place ? 'google_places' : '' });
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const set = (next: Partial<Form>) => setF((old) => ({ ...old, ...next }));
  const touched = f.name !== (c?.name ?? '') || f.phone !== (c?.phone ?? '') || f.other !== (c?.other ?? '');
  const save = async () => {
    setBusy(true);
    const { name, phone, other, own, ...fields } = f;
    const { data, error } = await supplyCall('admin_save_prospect', { p_id: prospect?.id ?? null, p_fields: fields, p_contact: touched ? { name, phone, other } : null, p_own_contact: own });
    setBusy(false);
    if (error) return setProblem(error);
    onSaved((data as { id: string }).id);
  };
  return (
    <Panel title={prospect ? `Change ${prospect.ref}` : 'Add a prospect'} actions={<Button type="button" variant="ghost" onClick={onClose}>Close</Button>}>
      <form className="space-y-4" onSubmit={(event) => { event.preventDefault(); void save(); }}>
        <div className="grid gap-3 sm:grid-cols-2">
          <Select label="Where they came from" value={f.source} onChange={(event) => set({ source: event.target.value })} options={[{ value: '', label: 'Pick one' }, ...sources.filter((s) => s.active || s.key === f.source).map((s) => ({ value: s.key, label: s.label }))]} />
          <Select label="Category" value={f.category} onChange={(event) => set({ category: event.target.value, service: '' })} options={[NONE, ...places.categories]} />
          <Select label="Service" value={f.service} onChange={(event) => set({ service: event.target.value })} options={[NONE, ...places.services(f.category)]} />
          <Select label="Area" value={f.area} onChange={(event) => set({ area: event.target.value })} options={[NONE, ...places.areas]} />
          <div className="sm:col-span-2"><Input label="Notes" hint="No phone numbers or email addresses here." value={f.notes} maxLength={1000} onChange={(event) => set({ notes: event.target.value })} /></div>
        </div>
        <fieldset className="space-y-3 rounded-2xl border border-border p-4">
          <legend className="px-1 text-sm font-bold">Contact details</legend>
          <p className="text-sm text-muted-foreground">Only what the person, or their own business page, gave you. Never copy them from Google.</p>
          <div className="grid gap-3 sm:grid-cols-2">
            <Input label="Name" value={f.name} maxLength={120} autoComplete="off" onChange={(event) => set({ name: event.target.value })} />
            <Input label="Phone" value={f.phone} maxLength={20} inputMode="tel" autoComplete="off" onChange={(event) => set({ phone: event.target.value })} />
            <Input label="Other contact" value={f.other} maxLength={200} autoComplete="off" onChange={(event) => set({ other: event.target.value })} />
            <Select label="May we keep their details?" value={f.consent} onChange={(event) => set({ consent: event.target.value })} options={Object.entries(CONSENT_NAMES).map(([value, label]) => ({ value, label }))} />
          </div>
          {touched ? <Tick label="These details came from the person or their own business page" checked={f.own} onChange={(own) => set({ own })} /> : null}
        </fieldset>
        <div className="grid gap-1 sm:grid-cols-2">
          <Tick label="I am following this up" checked={f.mine} onChange={(mine) => set({ mine })} />
          <Tick label="Do not contact" checked={f.do_not_contact} onChange={(on) => set({ do_not_contact: on })} />
        </div>
        {problem ? <Notice tone="warning">{problem}</Notice> : null}
        <Button type="submit" loading={busy} disabled={!f.source || (touched && !f.own)}>Save</Button>
      </form>
    </Panel>
  );
}

export function LinkBox({ code }: { code: string }) {
  const [said, setSaid] = useState('');
  return (
    <div className="flex flex-wrap items-center gap-2">
      <code className="select-all break-all rounded-xl bg-card-muted px-3 py-2 text-sm">{inviteLink(code)}</code>
      <Button type="button" variant="secondary" onClick={() => void navigator.clipboard.writeText(inviteLink(code)).then(() => setSaid('Copied.'), () => setSaid('Could not copy. Select the link.'))}>Copy</Button>
      <span role="status" className="text-sm text-muted-foreground">{said}</span>
    </div>
  );
}

function Detail({ id, sources, onBack }: { id: string; sources: Source[]; onBack: () => void }) {
  const places = usePlaces();
  const [turn, setTurn] = useState(0);
  const [mode, setMode] = useState<'read' | 'edit' | 'delete'>('read');
  const [forever, setForever] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);
  const data = useSupplyRead(prospectSchema, 'admin_get_prospect', { p_id: id }, turn);
  const act = async (fn: string, args: Record<string, unknown>) => {
    const { error } = await supplyCall(fn, args);
    setNotice(error);
    setTurn((n) => n + 1);
  };
  return (
    <div className="space-y-5">
      <Button type="button" variant="ghost" onClick={onBack}>Back to the list</Button>
      <Loaded data={data}>{(p) => mode === 'edit' ? (
        <ProspectForm sources={sources} prospect={p} onClose={() => setMode('read')} onSaved={() => { setMode('read'); setTurn((n) => n + 1); }} />
      ) : (
        <>
          <Panel title={p.ref} actions={<><Button type="button" variant="secondary" onClick={() => setMode('edit')}>Change</Button><Button type="button" variant="ghost" onClick={() => setMode('delete')}>Delete</Button></>}>
            <div className="space-y-4">
              <KeyFacts items={[
                { label: 'Stage', value: STAGE_NAMES[p.stage] }, { label: 'Source', value: sources.find((s) => s.key === p.source)?.label ?? p.source },
                { label: 'Category', value: places.categoryName(p.category) }, { label: 'Area', value: places.areaName(p.area) },
                { label: 'Details kept until', value: p.deletes_at ? day(p.deletes_at) : 'No contact details' }, { label: 'Consent', value: CONSENT_NAMES[p.consent] },
              ]} />
              {p.do_not_contact ? <Notice tone="warning">This person asked us not to contact them.</Notice> : null}
              {p.contact ? <p className="text-sm">{[p.contact.name, p.contact.phone, p.contact.other].filter(Boolean).join(' · ')}</p> : null}
              {p.notes ? <p className="whitespace-pre-wrap text-sm">{p.notes}</p> : null}
              {p.place_outcome ? <p className="text-sm">First call: {OUTCOMES.find((o) => o.value === p.place_outcome)?.label}</p> : null}
              {p.google_place_id ? <a className="inline-flex min-h-11 items-center text-sm font-semibold underline" target="_blank" rel="noreferrer" href={mapsLink(p.google_place_id)}>Open in Google Maps</a> : null}
              {p.vendor_profile_id ? <Link className="inline-flex min-h-11 items-center text-sm font-semibold underline" href={`/vendors/detail/?id=${p.vendor_profile_id}`}>Open the vendor account</Link> : null}
              {notice ? <Notice tone="warning">{notice}</Notice> : null}
            </div>
          </Panel>
          {HAND_STAGES.includes(p.stage) ? (
            <Panel title="Next step" description="Later stages move by themselves when the person signs up, is approved, quotes and is booked.">
              <div className="flex flex-wrap gap-2">
                {HAND_STAGES.filter((s) => s !== p.stage).map((s) => <Button key={s} type="button" variant="secondary" disabled={p.do_not_contact && s !== 'found'} onClick={() => void act('admin_set_prospect_stage', { p_id: p.id, p_stage: s })}>{STAGE_NAMES[s]}</Button>)}
              </div>
            </Panel>
          ) : null}
          <Panel title="Invite link" description="Share it from your own phone. AskAlert sends nothing.">
            {p.invites.some((i) => !i.revoked) ? p.invites.filter((i) => !i.revoked).map((i) => <LinkBox key={i.id} code={i.code} />)
              : <Button type="button" disabled={p.do_not_contact} onClick={() => void act('admin_make_recruit_invite', { p_source: p.source, p_prospect: p.id })}>Make the link</Button>}
          </Panel>
          <Panel title="History"><Timeline items={p.history.map((h, i) => ({ key: String(i), title: STAGE_NAMES[h.to], meta: day(h.at), detail: h.by_staff ? 'By staff' : undefined }))} /></Panel>
          {mode === 'delete' ? (
            <ReasonBox title="Delete this prospect?" danger label="Delete" onClose={() => setMode('read')} text={p.vendor_profile_id ? 'Their contact details and notes go now. The stages stay, without a name, for the counts. Their vendor account is not touched.' : 'The contact details, notes and stages are deleted now. This cannot be undone.'}
              onSend={async (reason) => { const { error } = await supplyCall('admin_delete_prospect', { p_id: p.id, p_reason: reason, p_do_not_contact: forever }); if (!error) onBack(); return error; }}>
              {p.contact?.phone ? <Tick label="They asked us never to contact them again" checked={forever} onChange={setForever} /> : null}
            </ReasonBox>
          ) : null}
        </>
      )}</Loaded>
    </div>
  );
}

export function Prospects() {
  const places = usePlaces();
  const sources = useSupplyRead(sourcesSchema, 'admin_list_recruit_sources');
  const list = Array.isArray(sources) ? sources : [];
  const [filter, setFilter] = useState({ stage: '', source: '', category: '', area: '', mine: false });
  const [page, setPage] = useState(0);
  const [open, setOpen] = useState<string | null>(null);
  const [adding, setAdding] = useState(false);
  const [turn, setTurn] = useState(0);
  const change = (next: Partial<typeof filter>) => { setFilter((old) => ({ ...old, ...next })); setPage(0); };
  const data = useSupplyRead(prospectsSchema, 'admin_list_prospects', {
    p_stage: filter.stage || null, p_source: filter.source || null, p_category: filter.category || null, p_area: filter.area || null, p_mine: filter.mine, p_limit: PAGE, p_offset: page * PAGE,
  }, turn);
  if (open) return <Detail id={open} sources={list} onBack={() => { setOpen(null); setTurn((n) => n + 1); }} />;
  if (adding) return <ProspectForm sources={list} onClose={() => setAdding(false)} onSaved={(id) => { setAdding(false); setOpen(id); }} />;
  const columns: Column<ProspectRow>[] = [
    { key: 'ref', header: 'Prospect', primary: true, cell: (r) => <button type="button" className="min-h-11 font-bold underline" onClick={() => setOpen(r.id)}>{r.ref}</button> },
    { key: 'stage', header: 'Stage', cell: (r) => <span className="flex flex-wrap gap-1.5"><StatusBadge tone="accent">{STAGE_NAMES[r.stage]}</StatusBadge>{r.do_not_contact ? <StatusBadge tone="warning">Do not contact</StatusBadge> : null}</span> },
    { key: 'category', header: 'Category', cell: (r) => places.categoryName(r.category) },
    { key: 'area', header: 'Area', cell: (r) => places.areaName(r.area) },
    { key: 'source', header: 'Source', cell: (r) => list.find((s) => s.key === r.source)?.label ?? r.source },
    { key: 'who', header: 'Followed up by', cell: (r) => (r.mine ? 'You' : r.has_owner ? 'A colleague' : 'Nobody') },
    { key: 'last', header: 'Last activity', cell: (r) => day(r.last_activity_at) },
  ];
  return (
    <div className="space-y-4">
      <FilterBar summary={data && typeof data !== 'string' ? `${data.total.toLocaleString('en-NG')} found` : ''} onClear={() => change({ stage: '', source: '', category: '', area: '', mine: false })}>
        <div className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
          <Select label="Stage" value={filter.stage} onChange={(event) => change({ stage: event.target.value })} options={[{ value: '', label: 'All' }, ...STAGES.map((s) => ({ value: s, label: STAGE_NAMES[s] }))]} />
          <Select label="Source" value={filter.source} onChange={(event) => change({ source: event.target.value })} options={[{ value: '', label: 'All' }, ...list.map((s) => ({ value: s.key, label: s.label }))]} />
          <Select label="Category" value={filter.category} onChange={(event) => change({ category: event.target.value })} options={[{ value: '', label: 'All' }, ...places.categories]} />
          <Select label="Area" value={filter.area} onChange={(event) => change({ area: event.target.value })} options={[{ value: '', label: 'All' }, ...places.areas]} />
        </div>
        <Tick label="Only the ones I follow up" checked={filter.mine} onChange={(mine) => change({ mine })} />
      </FilterBar>
      <Button type="button" onClick={() => setAdding(true)}>Add a prospect</Button>
      <Loaded data={data}>{(d) => d.rows.length === 0 ? <Notice>Nobody matches. Add the first one.</Notice> : (
        <>
          <DataTable caption="Prospects" columns={columns} rows={d.rows} rowKey={(r) => r.id} />
          <Pagination page={page} lastPage={Math.max(0, Math.ceil(d.total / PAGE) - 1)} onPrev={() => setPage(page - 1)} onNext={() => setPage(page + 1)} />
        </>
      )}</Loaded>
    </div>
  );
}
