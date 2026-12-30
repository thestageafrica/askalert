'use client';

import { formatNairaFromKobo } from '../../lib/format-naira';
import { SKU_NAMES, placesUsageSchema, type PlacesUsage } from '../../lib/places';
import { DataTable, LoadingRows, Panel, StatusBadge, type Column } from '../admin-ui';
import { day } from '../supply/parts';
import { PartFailed, useHealthPart } from './health-part';

type Sku = PlacesUsage['skus'][number];
type Day = PlacesUsage['days'][number];

const state = (s: Sku) =>
  s.cap === null ? <StatusBadge tone="neutral">No cap: free at Google</StatusBadge>
    : s.cap === 0 ? <StatusBadge tone="neutral">Cap is 0: stopped</StatusBadge>
      : s.used >= s.cap ? <StatusBadge tone="danger">Stopped at the cap</StatusBadge>
        : s.used >= s.cap * 0.8 ? <StatusBadge tone="warning">Over 80%</StatusBadge> : <StatusBadge tone="success">Under the cap</StatusBadge>;

export function PlacesUsageView({ data }: { data: PlacesUsage }) {
  const columns: Column<Sku>[] = [
    { key: 'sku', header: 'Requests for', primary: true, cell: (s) => SKU_NAMES[s.sku] ?? s.sku },
    { key: 'used', header: 'This month', align: 'right', cell: (s) => (s.cap === null ? s.used : `${s.used} of ${s.cap}`) },
    { key: 'cost', header: 'Estimated cost', align: 'right', cell: (s) => (s.priced ? formatNairaFromKobo(s.est_cost_minor) : 'No price typed in') },
    { key: 'state', header: 'State', cell: state },
  ];
  const days: Column<Day>[] = [
    { key: 'day', header: 'Day', primary: true, cell: (d) => day(d.day) },
    { key: 'sku', header: 'Requests for', cell: (d) => SKU_NAMES[d.sku] ?? d.sku },
    { key: 'n', header: 'Requests', align: 'right', cell: (d) => d.requests },
  ];
  return (
    <div className="space-y-5">
      <DataTable caption="Google Places this month" columns={columns} rows={data.skus} rowKey={(s) => s.sku} />
      {data.days.length > 0 ? <DataTable caption="Requests each day" columns={days} rows={data.days} rowKey={(d) => `${d.day}:${d.sku}`} /> : null}
    </div>
  );
}

export function PlacesUsagePanel() {
  const { data, code, reload } = useHealthPart(placesUsageSchema, 'admin_places_usage');
  return (
    <Panel title="Google Places" description="Requests we sent to Google this month. Caps and prices are in Usage costs and limits, Google Places. The cost leaves out Google’s free requests, so the bill can be lower.">
      {code ? <PartFailed code={code} onRetry={reload} /> : null}
      {data ? <PlacesUsageView data={data} /> : code ? null : <LoadingRows label="Reading Google Places" />}
    </Panel>
  );
}
