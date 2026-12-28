'use client';

import { useEffect, useState } from 'react';
import { adminRpc } from '../lib/admin-rpc';
import { costAverages, costReportSchema, type CostReport } from '../lib/cost-reports';
import { formatNairaFromKobo } from '../lib/format-naira';
import { adminBrowserClient } from '../lib/supabase-browser';
import { EmptyState, FilterChips, LoadingRows, Notice, PageHeader, Panel, StatGrid, StatTile } from './admin-ui';

type Period = 'day' | 'month';
const label = (iso: string, period: Period) => new Date(`${iso}T12:00:00Z`).toLocaleDateString('en-NG',
  period === 'day' ? { day: 'numeric', month: 'short', year: 'numeric' } : { month: 'long', year: 'numeric' });
const one = (n: number | null) => (n === null ? 'Not counted' : n.toFixed(1));

export function RequestCostReport({ report, period }: { report: CostReport; period: Period }) {
  const avg = costAverages(report.rows);
  return (
    <div className="space-y-6">
      <StatGrid>
        <StatTile label="Extra request price now" value={report.extra_request_minor === null ? 'Not set' : formatNairaFromKobo(report.extra_request_minor)} />
        <StatTile label="AI cost per request" value={avg.aiCostMinor === null ? 'No requests' : formatNairaFromKobo(avg.aiCostMinor)} hint="From the model prices set in Agent" />
        <StatTile label="AI calls per request" value={avg.ai === null ? 'No requests' : one(avg.ai)} />
        <StatTile label="WhatsApp messages per request" value={one(avg.whatsapp)} />
      </StatGrid>
      <Notice>
        {report.whatsapp_counted_from
          ? `WhatsApp messages are counted per request from ${label(report.whatsapp_counted_from, 'day')}. Earlier requests show “Not counted”.`
          : 'WhatsApp messages are not counted yet.'}
        {' '}Only counts are kept, never the message, number or name. WhatsApp charges are not included in the cost.
      </Notice>
      <Panel title={period === 'day' ? 'Last 31 days' : 'Last 12 months'} description="By the day the request was made, Lagos time. Unfinished drafts are left out. A recent request can still gain calls and messages.">
        {report.rows.length === 0 ? <EmptyState title="No requests in this period" /> : (
          <div className="overflow-x-auto">
            <table className="w-full min-w-[640px] text-sm">
              <thead><tr className="text-left text-muted-foreground">
                <th className="py-2 pr-3">{period === 'day' ? 'Day' : 'Month'}</th>
                {['Requests', 'AI calls', 'AI calls each', 'AI cost each', 'WhatsApp sent', 'WhatsApp each'].map((h) => <th key={h} className="py-2 pr-3 text-right">{h}</th>)}
              </tr></thead>
              <tbody>
                {report.rows.map((r) => (
                  <tr key={r.period} className="border-t border-border tabular-nums">
                    <td className="py-2 pr-3">{label(r.period, period)}</td>
                    <td className="py-2 pr-3 text-right">{r.requests}</td>
                    <td className="py-2 pr-3 text-right">{r.ai_calls}</td>
                    <td className="py-2 pr-3 text-right">{one(r.ai_per_request)}</td>
                    <td className="py-2 pr-3 text-right">{formatNairaFromKobo(r.ai_cost_minor_per_request)}</td>
                    <td className="py-2 pr-3 text-right">{r.whatsapp_sent ?? 'Not counted'}</td>
                    <td className="py-2 pr-3 text-right">{one(r.whatsapp_per_request)}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
      <p className="text-sm text-muted-foreground">
        Not tied to any request in this period: {report.unlinked_ai_calls} AI calls (for example, reading a first message before a request exists) and {report.unlinked_whatsapp} WhatsApp messages (for example, account reminders). They are not in the averages.
      </p>
    </div>
  );
}

export function RequestCostView() {
  const [period, setPeriod] = useState<Period>('day');
  const [report, setReport] = useState<CostReport | null>(null);
  const [failed, setFailed] = useState(false);
  useEffect(() => {
    let live = true;
    setReport(null);
    setFailed(false);
    const client = adminBrowserClient();
    if (!client) return setFailed(true);
    void adminRpc(client, 'admin_request_cost_report', { p_period: period }).then((res) => {
      if (!live) return;
      const parsed = costReportSchema.safeParse(res.data);
      setFailed(!parsed.success);
      if (parsed.success) setReport(parsed.data);
    });
    return () => {
      live = false;
    };
  }, [period]);
  return (
    <div className="space-y-6">
      <PageHeader eyebrow="Money" title="Cost per request" description="How much AI and WhatsApp work one request takes, next to what an extra request costs a buyer." />
      <FilterChips label="Group by" value={period} options={[{ value: 'day', label: 'By day' }, { value: 'month', label: 'By month' }]} onChange={setPeriod} />
      {failed ? <Notice tone="warning">Could not read this report. It is for a super admin or finance.</Notice> : null}
      {report ? <RequestCostReport report={report} period={period} /> : failed ? null : <LoadingRows rows={3} label="Loading the report" />}
    </div>
  );
}
