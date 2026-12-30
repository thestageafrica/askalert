'use client';

import { useState } from 'react';
import { Button, Input, Select } from '@askalert/ui';
import { inviteLink, invitesSchema, sourcesSchema, type Invite, type Source } from '../../lib/supply';
import { DataTable, Notice, Panel, StatusBadge, type Column } from '../admin-ui';
import { Gate } from '../gate';
import { LinkBox } from './prospects';
import { Loaded, ReasonBox, day, supplyCall, useSupplyRead } from './parts';

/** Links for a place or a campaign, not for one person. A person's own link is made on their prospect page. */
export function InviteLinks() {
  const [turn, setTurn] = useState(0);
  const sources = useSupplyRead(sourcesSchema, 'admin_list_recruit_sources');
  const data = useSupplyRead(invitesSchema, 'admin_list_recruit_invites', {}, turn);
  const [form, setForm] = useState({ source: '', label: '' });
  const [made, setMade] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const [stopping, setStopping] = useState<string | null>(null);
  const list = Array.isArray(sources) ? sources : [];
  const make = async () => {
    const { data: res, error } = await supplyCall('admin_make_recruit_invite', { p_source: form.source, p_label: form.label });
    setProblem(error);
    if (error) return;
    setMade((res as { code: string }).code);
    setForm({ source: '', label: '' });
    setTurn((n) => n + 1);
  };
  const columns: Column<Invite>[] = [
    { key: 'label', header: 'Used for', primary: true, cell: (i) => i.label || list.find((s) => s.key === i.source)?.label || i.source },
    { key: 'source', header: 'Source', cell: (i) => list.find((s) => s.key === i.source)?.label ?? i.source },
    { key: 'n', header: 'Signed up', align: 'right', cell: (i) => i.signed_up },
    { key: 'made', header: 'Made', cell: (i) => day(i.created_at) },
    { key: 'state', header: 'State', cell: (i) => (i.revoked ? <StatusBadge tone="neutral">Stopped</StatusBadge> : <StatusBadge tone="success">Works</StatusBadge>) },
    { key: 'act', header: 'Actions', cell: (i) => (i.revoked ? null : (
      <span className="flex flex-wrap gap-2">
        <Button type="button" variant="secondary" onClick={() => void navigator.clipboard.writeText(inviteLink(i.code))}>Copy link</Button>
        <Button type="button" variant="ghost" onClick={() => setStopping(i.id)}>Stop</Button>
      </span>
    )) },
  ];
  return (
    <div className="space-y-5">
      <Panel title="New link" description="One link for each shop, association or campaign, so you can see which one brings vendors. Share it yourself: AskAlert sends nothing.">
        <form className="space-y-3" onSubmit={(event) => { event.preventDefault(); void make(); }}>
          <div className="grid gap-3 sm:grid-cols-2">
            <Select label="Source" value={form.source} onChange={(event) => setForm({ ...form, source: event.target.value })} options={[{ value: '', label: 'Pick one' }, ...list.filter((s) => s.active).map((s) => ({ value: s.key, label: s.label }))]} />
            <Input label="Used for" hint="A place or campaign, not a person’s name." value={form.label} maxLength={80} onChange={(event) => setForm({ ...form, label: event.target.value })} />
          </div>
          {problem ? <Notice tone="warning">{problem}</Notice> : null}
          {made ? <LinkBox code={made} /> : null}
          <Button type="submit" disabled={!form.source}>Make the link</Button>
        </form>
      </Panel>
      <Loaded data={data}>{(rows) => (rows.length === 0 ? <Notice>No links yet.</Notice> : <DataTable caption="Invite links" columns={columns} rows={rows} rowKey={(i) => i.id} />)}</Loaded>
      {stopping ? (
        <ReasonBox title="Stop this link?" text="People who already signed up with it still count. New people who use it do not." label="Stop the link" onClose={() => setStopping(null)}
          onSend={async (reason) => { const { error } = await supplyCall('admin_revoke_recruit_invite', { p_id: stopping, p_reason: reason }); if (!error) setTurn((n) => n + 1); return error; }} />
      ) : null}
    </div>
  );
}

function SourceRow({ source, onSaved }: { source: Source; onSaved: () => void }) {
  const [label, setLabel] = useState(source.label);
  const [problem, setProblem] = useState<string | null>(null);
  const save = async (active: boolean) => {
    const { error } = await supplyCall('admin_save_recruit_source', { p_key: source.key, p_label: label, p_active: active });
    setProblem(error);
    if (!error) onSaved();
  };
  return (
    <li className="flex flex-wrap items-end gap-3 rounded-2xl border border-border p-3">
      <div className="min-w-48 flex-1"><Input label={source.active ? 'Source' : 'Source (not offered)'} value={label} maxLength={60} onChange={(event) => setLabel(event.target.value)} /></div>
      <Gate rpc="admin_save_recruit_source">
        <Button type="button" variant="secondary" disabled={label.trim() === source.label || label.trim().length < 2} onClick={() => void save(source.active)}>Rename</Button>
        <Button type="button" variant="ghost" onClick={() => void save(!source.active)}>{source.active ? 'Stop offering' : 'Offer again'}</Button>
      </Gate>
      {problem ? <p role="alert" className="w-full text-sm font-semibold">{problem}</p> : null}
    </li>
  );
}

export function Sources() {
  const [turn, setTurn] = useState(0);
  const [name, setName] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const data = useSupplyRead(sourcesSchema, 'admin_list_recruit_sources', {}, turn);
  const add = async () => {
    const { error } = await supplyCall('admin_save_recruit_source', { p_key: null, p_label: name, p_active: true });
    setProblem(error);
    if (!error) { setName(''); setTurn((n) => n + 1); }
  };
  return (
    <Panel title="Sources" description="Where vendors can come from. A source that is no longer offered keeps its past numbers.">
      <div className="space-y-4">
        <form className="flex flex-wrap items-end gap-3" onSubmit={(event) => { event.preventDefault(); void add(); }}>
          <div className="min-w-48 flex-1"><Input label="New source" value={name} maxLength={60} onChange={(event) => setName(event.target.value)} /></div>
          <Gate rpc="admin_save_recruit_source"><Button type="submit" disabled={name.trim().length < 2}>Add</Button></Gate>
        </form>
        {problem ? <Notice tone="warning">{problem}</Notice> : null}
        <Loaded data={data}>{(rows) => <ul className="space-y-2">{rows.map((s) => <SourceRow key={`${s.key}:${s.label}:${s.active}`} source={s} onSaved={() => setTurn((n) => n + 1)} />)}</ul>}</Loaded>
      </div>
    </Panel>
  );
}
