'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { cleanGroupLink, clubError, groupsSchema, isGroupLink, type ClubGroups } from '../lib/club';
import { clubAdminCall } from './club-admin-shared';
import { LongText, SaveBar, mayLeave, useUnsaved } from './club-form';
import { EmptyState, ErrorState, LoadingRows, Notice, Panel, StatGrid, StatTile, StatusBadge } from './admin-ui';
import { Gate } from './gate';

const STATUS = { active: 'Active', full: 'Full', retired: 'Retired' } as const;
type Group = ClubGroups['groups'][number];

function GroupForm({ side, group, link, onClose, onSaved }: { side: 'import' | 'export'; group: Group | null; link: string; onClose: () => void; onSaved: (text: string) => Promise<void> }) {
  const [base] = useState({ label: group?.label ?? '', link, status: group?.status ?? 'active', notes: group?.notes ?? '' });
  const [form, setForm] = useState(base);
  const [errors, setErrors] = useState<string[]>([]);
  const [busy, setBusy] = useState(false);
  const dirty = JSON.stringify(form) !== JSON.stringify(base);
  useUnsaved(dirty);
  const save = async (event: FormEvent) => {
    event.preventDefault();
    const clean = cleanGroupLink(form.link);
    const wrong = [form.label.trim().length < 2 ? 'Label: at least 2 characters.' : '', isGroupLink(clean) ? '' : 'Link: a WhatsApp group invite link that starts with https://chat.whatsapp.com/.'].filter(Boolean);
    setErrors(wrong);
    if (wrong.length) return;
    setBusy(true);
    const res = await clubAdminCall('admin_save_club_group', { p_id: group?.id ?? null, p_side: side, p_label: form.label, p_link: clean, p_status: form.status, p_notes: form.notes });
    setBusy(false);
    if (res.error) return setErrors([clubError(res.error)]);
    const done = res.data as { told: number; whatsapp: number };
    await onSaved(done.told ? `Saved. ${done.told} waiting members can now see it in the app; ${done.whatsapp} of them also get it on WhatsApp.` : 'Saved.');
  };
  return (
    <Panel title={group ? 'Edit group' : 'New group'} description="Create the group in WhatsApp yourself, then paste its invite link here." actions={<Button type="button" variant="ghost" onClick={() => mayLeave(dirty) && onClose()}>Close</Button>}>
      <form className="grid gap-4 sm:grid-cols-2" noValidate onSubmit={(event) => void save(event)}>
        <Input label="Label" value={form.label} maxLength={80} onChange={(event) => setForm({ ...form, label: event.target.value })} />
        <Select label="Status" value={form.status} onChange={(event) => setForm({ ...form, status: event.target.value as Group['status'] })} options={Object.entries(STATUS).map(([value, label]) => ({ value, label }))} />
        <div className="sm:col-span-2"><Input label="Invite link" hint="https://chat.whatsapp.com/…" autoComplete="off" value={form.link} onChange={(event) => setForm({ ...form, link: event.target.value })} /></div>
        <LongText label="Notes for staff" value={form.notes} max={500} rows={2} onChange={(notes) => setForm({ ...form, notes })} />
        <div className="sm:col-span-2"><SaveBar dirty={dirty} busy={busy} errors={errors} label="Save group" /></div>
      </form>
    </Panel>
  );
}

/** The invite links of one side, how many members have one, and who left. The bot is never in these groups. */
export function ClubGroupsPanel({ side, onChange }: { side: 'import' | 'export'; onChange: () => Promise<void> }) {
  const [state, setState] = useState<{ data: ClubGroups | null; error: string | null } | null>(null);
  const [edit, setEdit] = useState<{ group: Group | null; link: string } | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const load = useCallback(async () => {
    const res = await clubAdminCall('admin_club_groups', { p_side: side });
    const parsed = groupsSchema.safeParse(res.data);
    setState(parsed.success ? { data: parsed.data, error: null } : { data: null, error: clubError(res.error ?? '') });
  }, [side]);
  useEffect(() => {
    void load();
  }, [load]);
  const open = async (group: Group) => {
    const res = await clubAdminCall('admin_club_group_link', { p_id: group.id });
    if (res.error || typeof res.data !== 'string') return setNotice(clubError(res.error ?? ''));
    setEdit({ group, link: res.data });
  };
  const clear = async (id: string) => {
    const res = await clubAdminCall('admin_club_left_removed', { p_id: id });
    setNotice(res.error ? clubError(res.error) : 'Cleared.');
    if (!res.error) await load();
  };
  if (!state) return <LoadingRows />;
  if (!state.data) return <ErrorState message={state.error ?? ''} onRetry={() => void load()} />;
  const { groups, joined, given, waiting, left } = state.data;
  if (edit) return <GroupForm side={side} group={edit.group} link={edit.link} onClose={() => setEdit(null)} onSaved={async (text) => { setEdit(null); setNotice(text); await Promise.all([load(), onChange()]); }} />;
  return (
    <div className="space-y-5">
      <StatGrid>
        <StatTile label="Members joined" value={String(joined)} />
        <StatTile label="Given a link" value={String(given)} />
        <StatTile label="Waiting for a link" value={String(waiting)} tone={waiting ? 'warning' : 'neutral'} />
      </StatGrid>
      {notice ? <Notice>{notice}</Notice> : null}
      <Panel title="WhatsApp groups" description="New members get the newest active link. Mark a group full or retired to move new members to the next active one." actions={<Gate rpc="admin_save_club_group"><Button type="button" onClick={() => setEdit({ group: null, link: '' })}>Add a group</Button></Gate>}>
        {groups.length === 0 ? <EmptyState title="No group yet" description="Members who join are told their link will arrive soon." /> : (
          <ul className="space-y-3">
            {groups.map((g) => (
              <li key={g.id} className="flex flex-wrap items-center justify-between gap-3 rounded-2xl border border-border p-4 text-sm">
                <div className="min-w-0 space-y-1"><p className="font-extrabold">{g.label} <StatusBadge tone={g.status === 'active' ? 'success' : 'neutral'}>{STATUS[g.status]}</StatusBadge></p><p className="text-muted-foreground">{g.masked}, given to {g.members}</p>{g.notes ? <p>{g.notes}</p> : null}</div>
                <Gate rpc="admin_club_group_link"><Button type="button" variant="secondary" onClick={() => void open(g)}>Edit</Button></Gate>
              </li>
            ))}
          </ul>
        )}
      </Panel>
      <Panel title="Left but may still be in the group" description="AskAlert cannot take anyone out of a WhatsApp group. Remove the person in WhatsApp, then clear them here.">
        {left.length === 0 ? <EmptyState title="Nobody" /> : (
          <ul className="divide-y divide-border text-sm">
            {left.map((d) => (
              <li key={d.id} className="flex flex-wrap items-center justify-between gap-3 py-2">
                <span><span className="font-semibold">{d.code ?? 'Account closed'}</span>, {side === 'import' ? 'Import' : 'Export'}{d.group ? `, ${d.group}` : ''}, left {new Date(d.left_at).toLocaleDateString('en-NG', { day: 'numeric', month: 'short', year: 'numeric', timeZone: 'Africa/Lagos' })}</span>
                <Gate rpc="admin_club_left_removed"><Button type="button" variant="secondary" onClick={() => void clear(d.id)}>Removed from group</Button></Gate>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
