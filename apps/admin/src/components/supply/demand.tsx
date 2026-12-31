'use client';

import { countOf } from '@askalert/core';
import { useState } from 'react';
import { Button, Select } from '@askalert/ui';
import { BAND_NAMES, demandBoardSchema, recruitTasksSchema, type DemandRow, type RecruitTask } from '../../lib/supply';
import { WHY_NAMES } from '../../lib/match';
import { DataTable, FilterChips, Notice, Panel, StatusBadge, type Column } from '../admin-ui';
import { Gate } from '../gate';
import { Loaded, ReasonBox, day, supplyCall, usePlaces, useSupplyRead } from './parts';

export const waited = (hours: number) => (hours < 48 ? countOf(hours, 'hour') : `${Math.floor(hours / 24)} days`);

/** Open requests with no price yet, by category, service, area and week. */
export function DemandBoard() {
  const places = usePlaces();
  const [weeks, setWeeks] = useState('4');
  const [category, setCategory] = useState('');
  const [area, setArea] = useState('');
  const data = useSupplyRead(demandBoardSchema, 'admin_demand_board', { p_weeks: Number(weeks), p_category: category || null, p_area: area || null });
  const serviceName = (r: DemandRow) => places.services(r.category).find((s) => s.value === r.service)?.label ?? (r.service ? r.service.replaceAll('-', ' ') : 'Not set');
  const columns: Column<DemandRow>[] = [
    { key: 'what', header: 'Service', primary: true, cell: (r) => <span>{serviceName(r)}<span className="block text-xs text-muted-foreground">{places.categoryName(r.category)}</span></span> },
    { key: 'area', header: 'Area', cell: (r) => places.areaName(r.area) },
    { key: 'week', header: 'Asked in the week of', cell: (r) => day(r.week) },
    { key: 'waiting', header: 'Waiting', align: 'right', cell: (r) => <span className="font-bold tabular-nums">{r.waiting}</span> },
    { key: 'nobody', header: 'Sent to nobody', align: 'right', cell: (r) => r.nobody },
    { key: 'asked', header: 'Vendors asked', align: 'right', cell: (r) => r.asked },
    { key: 'oldest', header: 'Longest wait', align: 'right', cell: (r) => waited(r.oldest_hours) },
    { key: 'vendors', header: 'Vendors who cover it', align: 'right', cell: (r) => (r.approved_here === 0 ? <StatusBadge tone="danger">None</StatusBadge> : r.approved_here) },
    { key: 'ready', header: 'Category', cell: (r) => <StatusBadge tone={r.approved >= r.gate ? 'success' : 'warning'}>{`${r.approved} of ${r.gate} vendors`}</StatusBadge> },
    { key: 'why', header: 'Why', cell: (r) => <span className="text-xs">{Object.entries(r.why).map(([why, n]) => `${WHY_NAMES[why] ?? why}: ${n}`).join(', ')}</span> },
    { key: 'bands', header: 'Budgets', cell: (r) => <span className="text-xs">{Object.entries(r.bands).map(([band, n]) => `${BAND_NAMES[band] ?? band}: ${n}`).join(', ')}</span> },
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Open requests that have no price yet. Budgets show as bands and only here: a vendor never sees them.</p>
      <div className="flex flex-wrap items-end gap-4">
        <FilterChips label="Weeks" value={weeks} onChange={setWeeks} options={[{ value: '1', label: 'This week' }, { value: '4', label: '4 weeks' }, { value: '12', label: '12 weeks' }]} />
        <Select label="Category" value={category} onChange={(event) => setCategory(event.target.value)} options={[{ value: '', label: 'All' }, ...places.categories]} />
        <Select label="Area" value={area} onChange={(event) => setArea(event.target.value)} options={[{ value: '', label: 'All' }, ...places.areas]} />
      </div>
      <Loaded data={data}>{(d) => (d.rows.length === 0 ? <Notice>Nobody is waiting here.</Notice> : (
        <>
          <p className="text-sm font-semibold text-foreground">{`${countOf(d.rows.reduce((n, r) => n + r.waiting, 0), 'request')} waiting`}</p>
          <DataTable caption="Where buyers wait" columns={columns} rows={d.rows.map((r) => ({ ...r, gate: d.gate }))} rowKey={(r) => `${r.category}:${r.service ?? ''}:${r.area}:${r.week}`} />
        </>
      ))}</Loaded>
    </div>
  );
}

const CLOSED: Record<string, string> = { vendor_approved: 'A vendor joined', nobody_waiting: 'Nobody waits any more', staff: 'Closed by staff' };

export function RecruitTasks() {
  const places = usePlaces();
  const [turn, setTurn] = useState(0);
  const [show, setShow] = useState<'open' | 'closed'>('open');
  const [closing, setClosing] = useState<string | null>(null);
  const [problem, setProblem] = useState<string | null>(null);
  const data = useSupplyRead(recruitTasksSchema, 'admin_list_recruit_tasks', { p_open: show === 'open' }, turn);
  const act = async (id: string, action: 'take' | 'leave' | 'close', note?: string) => {
    const { error } = await supplyCall('admin_act_recruit_task', { p_id: id, p_action: action, p_note: note ?? null });
    if (!error) setTurn((n) => n + 1);
    return error;
  };
  const columns: Column<RecruitTask>[] = [
    { key: 'place', header: 'Find vendors for', primary: true, cell: (t) => <span>{places.categoryName(t.category)}, {places.areaName(t.area)}<span className="block text-xs text-muted-foreground">{t.ref}</span></span> },
    { key: 'waiting', header: 'Waiting', align: 'right', cell: (t) => t.waiting },
    { key: 'vendors', header: 'Vendors', align: 'right', cell: (t) => `${t.vendors} of ${t.gate}` },
    { key: 'opened', header: 'Opened', cell: (t) => day(t.opened_at) },
    { key: 'who', header: 'State', cell: (t) => (t.closed_reason ? CLOSED[t.closed_reason] : t.mine ? <StatusBadge tone="success">Yours</StatusBadge> : t.taken ? <StatusBadge tone="neutral">Taken</StatusBadge> : <StatusBadge tone="warning">Nobody yet</StatusBadge>) },
    { key: 'act', header: 'Actions', cell: (t) => (t.closed_reason ? null : (
      <Gate rpc="admin_act_recruit_task">
        <span className="flex flex-wrap gap-2">
          <Button type="button" variant="secondary" onClick={() => void act(t.id, t.mine ? 'leave' : 'take').then(setProblem)}>{t.mine ? 'Give it up' : 'Take it'}</Button>
          <Button type="button" variant="ghost" onClick={() => setClosing(t.id)}>Close</Button>
        </span>
      </Gate>
    )) },
  ];
  return (
    <Panel title="Recruiting tasks" description="Made by themselves when requests wait too long and the category has too few vendors. The wait and the number of vendors are in Usage costs and limits, Finding vendors.">
      <div className="space-y-4">
        <FilterChips label="Show" value={show} onChange={setShow} options={[{ value: 'open', label: 'Open' }, { value: 'closed', label: 'Closed' }]} />
        {problem ? <Notice tone="warning">{problem}</Notice> : null}
        <Loaded data={data}>{(rows) => (rows.length === 0 ? <Notice>No tasks here. New ones are made only while “Recruiting tasks” is on in Settings, Features.</Notice> : <DataTable caption="Recruiting tasks" columns={columns} rows={rows} rowKey={(t) => t.id} />)}</Loaded>
      </div>
      {closing ? <ReasonBox title="Close this task?" text="It opens again if people still wait later on." label="Close the task" onClose={() => setClosing(null)} onSend={(reason) => act(closing, 'close', reason)} /> : null}
    </Panel>
  );
}
