'use client';

import { Button, Input } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { EMPTY, KINDS, STATUS, ask, listSchema, type Announcement, type AnnouncementList, type Draft } from '../lib/announcements';
import { audienceLine, lagosTime } from '../lib/audience';
import { adminBrowserClient } from '../lib/supabase-browser';
import { AnnouncementComposer } from './announcement-composer';
import { ConfirmDialog, EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, Panel, StatusBadge } from './admin-ui';

type Act = 'pause' | 'resume' | 'end' | 'delete' | 'approve';
const WORDS: Record<Act, { label: string; ask: string }> = {
  pause: { label: 'Pause', ask: 'Pause it? The rest of the people do not get it until you go on.' }, resume: { label: 'Go on', ask: 'Go on with it?' }, end: { label: 'End', ask: 'End it? It cannot start again.' }, delete: { label: 'Delete', ask: 'Delete this draft?' }, approve: { label: 'Approve and send', ask: 'Approve it? It goes out to everyone it reaches.' },
};
const can = (row: Announcement): Act[] => [
  ...(row.status === 'waiting' && !row.mine ? (['approve'] as const) : []), ...(row.status === 'live' || row.status === 'scheduled' ? (['pause'] as const) : []), ...(row.status === 'paused' ? (['resume'] as const) : []),
  ...(['live', 'paused', 'scheduled', 'waiting'].includes(row.status) ? (['end'] as const) : []), ...(row.status === 'draft' ? (['delete'] as const) : []),
];

function Results({ row }: { row: Announcement }) {
  const items: [string, number][] = [['Bell notices', row.in_app], ['WhatsApp', row.on_whatsapp], ['Seen', row.seen], ['Opened', row.clicked], ['Closed', row.dismissed]];
  return <dl className="grid grid-cols-3 gap-2 sm:grid-cols-5">{items.map(([label, value]) => <div key={label} className="rounded-xl bg-surface-subtle px-2 py-1"><dt className="text-xs text-muted-foreground">{label}</dt><dd className="font-bold tabular-nums text-foreground">{value.toLocaleString('en-NG')}</dd></div>)}</dl>;
}

export function AnnouncementSettings({ data, onSaved }: { data: NonNullable<AnnouncementList['settings']>; onSaved: () => void }) {
  const [days, setDays] = useState(String(data.popup_days));
  const [over, setOver] = useState(String(data.approval_over));
  const [batch, setBatch] = useState(String(data.batch));
  const [sites, setSites] = useState(data.domains.join(', '));
  const [reason, setReason] = useState('');
  const [said, setSaid] = useState<string | null>(null);
  const ok = [days, over, batch].every((v) => /^\d{1,7}$/.test(v)) && reason.trim().length >= 5;
  return (
    <Panel title="Settings">
      <div className="space-y-3">
        <div className="grid gap-3 sm:grid-cols-3">
          <Input label="Days between popups" inputMode="numeric" value={days} hint="For each person." onChange={(event) => setDays(event.target.value)} />
          <Input label="Second person above" inputMode="numeric" value={over} hint="People reached. 0 means never." onChange={(event) => setOver(event.target.value)} />
          <Input label="People in each batch" inputMode="numeric" value={batch} hint="Every 2 minutes, 10 to 1,000." onChange={(event) => setBatch(event.target.value)} />
        </div>
        <Input label="Sites that open at once" value={sites} hint="With commas. All others show “You are leaving AskAlert”." onChange={(event) => setSites(event.target.value)} />
        <Input label="Why?" hint="At least 5 characters." value={reason} maxLength={300} onChange={(event) => setReason(event.target.value)} />
        {said ? <Notice tone="danger">{said}</Notice> : null}
        <Button variant="secondary" disabled={!ok} onClick={async () => {
          const reply = await ask(adminBrowserClient(), 'admin_save_announcement_settings', { p_popup_days: Number(days), p_approval_over: Number(over), p_batch: Number(batch), p_domains: sites.split(/[\s,]+/).filter(Boolean).map((s) => s.toLowerCase()), p_reason: reason.trim() }, z.unknown());
          setSaid('problem' in reply ? reply.problem : null);
          if ('data' in reply) { setReason(''); onSaved(); }
        }}>Save</Button>
      </div>
    </Panel>
  );
}

export function AnnouncementsView({ data }: { data?: AnnouncementList }) {
  const [view, setView] = useState<AnnouncementList | null | undefined>(data);
  const [status, setStatus] = useState('all');
  const [editing, setEditing] = useState<{ id: string | null; draft: Draft; status: string } | null>(null);
  const [act, setAct] = useState<{ row: Announcement; what: Act } | null>(null);
  const [said, setSaid] = useState<string | null>(null);
  const load = useCallback(async () => {
    const reply = await ask(adminBrowserClient(), 'admin_announcements', { p_status: status === 'all' ? null : status }, listSchema);
    setView('data' in reply ? reply.data : null);
  }, [status]);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  // "Announce this post" opens the composer with the link filled in.
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const link = q.get('link');
    if (link) setEditing({ id: null, status: 'draft', draft: { ...EMPTY, link, title: (q.get('title') ?? '').slice(0, 80), button: 'Read it' } });
  }, []);
  if (view === undefined) return <LoadingRows rows={5} />;
  if (view === null) return <ErrorState message="The announcements did not load." onRetry={() => void load()} />;
  const total = Object.values(view.counts).reduce((a, b) => a + b, 0);
  return (
    <div className="space-y-4">
      <PageHeader eyebrow="Growth" title="Announcements" description="A bell notice, a banner, a popup or a WhatsApp message for the people you choose." actions={view.can_write && !editing ? <Button onClick={() => setEditing({ id: null, draft: EMPTY, status: 'draft' })}>New announcement</Button> : undefined} />
      {!view.on ? <Notice tone="info">Announcements are switched off, so nothing is shown or sent. You can write drafts and test them on yourself after a super admin turns them on under Settings, Features.</Notice> : null}
      {editing ? <AnnouncementComposer key={editing.id ?? 'new'} id={editing.id} start={editing.draft} status={editing.status} onDone={() => { setEditing(null); void load(); }} /> : null}
      <FilterChips label="Status" value={status} onChange={setStatus} options={[{ value: 'all', label: `All ${total}` }, ...Object.keys(STATUS).map((value) => ({ value, label: `${STATUS[value]!.label} ${view.counts[value] ?? 0}` }))]} />
      {said ? <Notice tone="danger">{said}</Notice> : null}
      {view.rows.length === 0 ? <EmptyState title="Nothing here yet" description="" /> : (
        <ul className="space-y-3">
          {view.rows.map((row) => (
            <li key={row.id} className="space-y-3 rounded-2xl border border-border/60 bg-card p-4 text-sm">
              <div className="flex items-start justify-between gap-2"><p className="min-w-0 break-words font-bold text-foreground">{row.title}</p><StatusBadge tone={STATUS[row.status]?.tone ?? 'neutral'}>{STATUS[row.status]?.label ?? row.status}</StatusBadge></div>
              <p className="break-words text-xs text-muted-foreground">{row.kinds.map((k) => KINDS[k]).join(', ')} · {audienceLine(row.audience)}{row.starts_at ? ` · ${lagosTime(row.starts_at)}` : ''}{row.ends_at ? ` to ${lagosTime(row.ends_at)}` : ''}{row.reach_app !== null ? ` · planned for ${row.reach_app.toLocaleString('en-NG')}` : ''}</p>
              {['live', 'paused', 'ended'].includes(row.status) ? <Results row={row} /> : null}
              {view.can_write ? (
                <div className="flex flex-wrap gap-2">
                  {['draft', 'scheduled', 'waiting'].includes(row.status) ? <Button variant="secondary" onClick={() => { setEditing({ id: row.id, draft: row, status: row.status }); window.scrollTo({ top: 0 }); }}>Change</Button> : null}
                  {can(row).map((what) => <Button key={what} variant="ghost" onClick={() => { setSaid(null); setAct({ row, what }); }}>{WORDS[what].label}</Button>)}
                </div>
              ) : null}
            </li>
          ))}
        </ul>
      )}
      {view.can_set && view.settings ? <AnnouncementSettings data={view.settings} onSaved={() => void load()} /> : null}
      <ConfirmDialog open={act !== null} title={act ? WORDS[act.what].ask : ''} description={act?.row.title} confirmLabel={act ? WORDS[act.what].label : ''} danger={act?.what === 'delete' || act?.what === 'end'} onCancel={() => setAct(null)} onConfirm={async () => {
        if (!act) return;
        const reply = await ask(adminBrowserClient(), 'admin_announcement_act', { p_id: act.row.id, p_what: act.what }, z.unknown());
        setSaid('problem' in reply ? reply.problem : null);
        setAct(null);
        void load();
      }} />
    </div>
  );
}
