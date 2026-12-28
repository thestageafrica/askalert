'use client';

import { useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { planSummarySchema, type PlanSummary } from '../lib/plan-catalog';
import { adminBrowserClient } from '../lib/supabase-browser';
import { Panel, StatGrid, StatTile } from './admin-ui';

/** Paid plans in numbers. Counts only: no names and no money. */
export function PlanSummaryCard() {
  const [data, setData] = useState<PlanSummary | null>(null);
  useEffect(() => {
    const client = adminBrowserClient();
    if (!client) return;
    void adminRpc(client, 'admin_plan_summary').then((res) => {
      const parsed = planSummarySchema.safeParse(res.data);
      if (parsed.success) setData(parsed.data);
    });
  }, []);
  if (!data) return null;
  return (
    <Panel title="Paid plans" description={data.active.length === 0 ? 'Nobody has a paid plan now.' : data.active.map((a) => `${a.plan}: ${a.count}`).join(' · ')}>
      <StatGrid>
        <StatTile label="Ending in 7 days" value={data.ending_7_days} />
        <StatTile label="Renewals waiting to start" value={data.renewals_waiting} />
        <StatTile label="Ended in 30 days" value={data.ended_30_days} />
        <StatTile label="Upgraded in 30 days" value={data.upgraded_30_days} />
        <StatTile label="Used all their allowance this month" value={data.used_up_this_month} />
        <StatTile label="Active with no price on record" value={data.no_price} />
      </StatGrid>
    </Panel>
  );
}
