'use client';

import { useState } from 'react';
import { Input } from '@askalert/ui';
import { STAGES, STAGE_NAMES, conversion, sourcesSchema, supplyReportSchema, type SupplyReportRow } from '../../lib/supply';
import { DataTable, FilterChips, Notice, type Column } from '../admin-ui';
import { Loaded, usePlaces, useSupplyRead } from './parts';

/** Numbers only: how far people got, by source or by category and area. */
export function SupplyReport() {
  const places = usePlaces();
  const sources = useSupplyRead(sourcesSchema, 'admin_list_recruit_sources');
  const [by, setBy] = useState<'source' | 'place'>('source');
  const [days, setDays] = useState({ from: '', to: '' });
  const data = useSupplyRead(supplyReportSchema, 'admin_supply_report', { p_by: by, p_from: days.from || null, p_to: days.to || null });
  const name = (r: SupplyReportRow) =>
    by === 'source' ? ((Array.isArray(sources) ? sources : []).find((s) => s.key === r.group)?.label ?? r.group) : `${places.categoryName(r.group === 'not_set' ? null : r.group)}, ${places.areaName(r.area === 'not_set' ? null : r.area)}`;
  const columns: Column<SupplyReportRow>[] = [
    { key: 'group', header: by === 'source' ? 'Source' : 'Category and area', primary: true, cell: name },
    ...STAGES.map((stage, i): Column<SupplyReportRow> => ({
      key: stage, header: STAGE_NAMES[stage], align: 'right',
      cell: (r) => <span className="tabular-nums">{r.reached[i]}{i > 0 && (r.reached[i - 1] ?? 0) > 0 ? <span className="block text-xs text-muted-foreground">{conversion(r.reached[i - 1] ?? 0, r.reached[i] ?? 0)}</span> : null}</span>,
    })),
    { key: 'time', header: 'Sign-up to approval', align: 'right', cell: (r) => (r.hours_to_approval === null ? 'No data' : r.hours_to_approval < 48 ? `${Math.round(r.hours_to_approval)} hours` : `${Math.round(r.hours_to_approval / 24)} days`) },
    { key: 'active', header: 'Active in 30 days', align: 'right', cell: (r) => r.active_30 },
  ];
  return (
    <div className="space-y-4">
      <div className="flex flex-wrap items-end gap-4">
        <FilterChips label="Group by" value={by} onChange={setBy} options={[{ value: 'source', label: 'Source' }, { value: 'place', label: 'Category and area' }]} />
        <Input label="Added from" type="date" value={days.from} onChange={(event) => setDays({ ...days, from: event.target.value })} />
        <Input label="Added to" type="date" value={days.to} onChange={(event) => setDays({ ...days, to: event.target.value })} />
      </div>
      <p className="text-sm text-muted-foreground">Each number counts everyone who got at least that far. The percentage is the share that came from the stage before. Sign-up to approval is the middle value.</p>
      <Loaded data={data}>{(d) => (d.rows.length === 0 ? <Notice>No prospects in this period.</Notice> : <DataTable caption="Vendor recruiting" columns={columns} rows={d.rows} rowKey={(r) => `${r.group}:${r.area ?? ''}`} />)}</Loaded>
    </div>
  );
}
