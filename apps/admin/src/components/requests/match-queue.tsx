'use client';

import Link from 'next/link';
import { BAND_NAMES } from '../../lib/supply';
import { WHY_NAMES, matchQueueSchema, matchStatsSchema, type MatchRow } from '../../lib/match';
import { DataTable, Notice, StatGrid, StatTile, StatusBadge, type Column } from '../admin-ui';
import { Loaded, usePlaces, useSupplyRead } from '../supply/parts';
import { waited } from '../supply/demand';

/** Requests with no price after the set wait. Buyers who asked come first, then the longest wait. */
export function MatchQueue() {
  const places = usePlaces();
  const data = useSupplyRead(matchQueueSchema, 'admin_match_queue');
  const stats = useSupplyRead(matchStatsSchema, 'admin_match_stats', { p_days: 30 });
  const serviceName = (r: MatchRow) => places.services(r.category).find((s) => s.value === r.service)?.label ?? places.categoryName(r.category);
  const columns: Column<MatchRow>[] = [
    { key: 'what', header: 'Request', primary: true, cell: (r) => <Link className="font-semibold underline-offset-4 hover:underline" href={`/requests/detail/?id=${r.id}`}>{serviceName(r)}<span className="block text-xs font-normal text-muted-foreground">{r.ref}</span></Link> },
    { key: 'area', header: 'Area', cell: (r) => places.areaName(r.area) },
    { key: 'state', header: 'State', cell: (r) => (
      <span className="flex flex-wrap gap-1.5">
        {r.asked ? <StatusBadge tone="warning">Manual match requested</StatusBadge> : null}
        {r.late ? <StatusBadge tone="danger">Late</StatusBadge> : null}
        {r.matched_at ? <StatusBadge tone="success">Matched before</StatusBadge> : null}
      </span>
    ) },
    { key: 'wait', header: 'Waiting', align: 'right', cell: (r) => waited(r.hours) },
    { key: 'vendors', header: 'Vendors asked', align: 'right', cell: (r) => r.vendors },
    { key: 'why', header: 'Why', cell: (r) => WHY_NAMES[r.why] ?? r.why },
    { key: 'band', header: 'Budget', cell: (r) => BAND_NAMES[r.band] ?? r.band },
  ];
  return (
    <div className="space-y-4">
      <p className="text-sm text-muted-foreground">Requests that have waited too long for a price. Open one to pick vendors. The waits are in Usage costs and limits, Finding vendors.</p>
      <Loaded data={stats}>{(s) => (
        <StatGrid>
          <StatTile label="Needed a match" value={s.opened} hint="Last 30 days" />
          <StatTile label="Buyers who asked" value={s.asked} hint="Last 30 days" />
          <StatTile label="Matched" value={s.matched} hint={s.hours_to_match === null ? 'No match yet' : `Half within ${s.hours_to_match} hours`} />
          <StatTile label="Got a price" value={s.got_price} hint={s.matched === 0 ? 'No match yet' : `${Math.round((s.got_price / s.matched) * 100)}% of matches`} />
        </StatGrid>
      )}</Loaded>
      <Loaded data={data}>{(d) => (
        <>
          {d.on ? null : <Notice>Matching by hand is off. You can read this list; a super admin turns it on in Settings, Features.</Notice>}
          {d.rows.length === 0 ? <Notice>Nobody is waiting too long.</Notice> : <DataTable caption="Requests that need a match" columns={columns} rows={d.rows} rowKey={(r) => r.id} />}
        </>
      )}</Loaded>
    </div>
  );
}
