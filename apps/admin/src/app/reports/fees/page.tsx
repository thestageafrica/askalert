'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../../lib/supabase-browser';
import { adminRpc } from '../../../lib/admin-rpc';
import { PaymentMargin } from '../../../components/payment-margin';
import { csvCell, handlerLabel, methodLabel, type HandlingMap } from '../../../lib/payout-handling';
import { fetchPayoutHandling } from '../../../lib/fetch-payout-handling';

interface FeeRow {
  id: string;
  payment_id?: string;
  payout_id?: string;
  amount_minor: number;
  bearer?: string;
  source: string;
  created_at: string;
}

interface FeesReport {
  from: string;
  to: string;
  collection_fees: {
    total_minor: number;
    estimate_count: number;
    rows: FeeRow[];
  };
  payout_fees: {
    vendor_borne_minor: number;
    platform_borne_minor: number;
    rows: FeeRow[];
  };
  staged_fees: {
    total_minor: number;
    count: number;
  };
  plan_refunds?: {
    count: number;
    price_minor: number;
    fee_minor: number;
    rows: { id: string; payment_id: string; covers: string; amount_minor: number; status: string; created_at: string }[];
  };
}

function fmt(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

function toCSV(report: FeesReport, handling: HandlingMap): string {
  const lines = [
    'Section,Reference,Amount (₦),Bearer,Source,Date,Method,Handled by',
  ];
  for (const r of report.collection_fees.rows ?? []) {
    lines.push([
      'Collection',
      r.payment_id ?? r.id,
      (r.amount_minor / 100).toFixed(2),
      'platform',
      r.source,
      new Date(r.created_at).toISOString(),
      '',
      '',
    ].join(','));
  }
  for (const r of report.payout_fees.rows ?? []) {
    const h = handling[r.payout_id ?? ''];
    lines.push([
      'Payout',
      r.payout_id ?? r.id,
      (r.amount_minor / 100).toFixed(2),
      r.bearer ?? '',
      r.source,
      new Date(r.created_at).toISOString(),
      csvCell(methodLabel(h)),
      csvCell(handlerLabel(h)),
    ].join(','));
  }
  for (const r of report.plan_refunds?.rows ?? []) {
    lines.push([r.covers === 'price' ? 'Plan refund' : 'Plan refund, processing fee', r.payment_id, (r.amount_minor / 100).toFixed(2), 'platform', r.status, new Date(r.created_at).toISOString(), '', ''].join(','));
  }
  return lines.join('\n');
}

export default function FeesReportPage() {
  const [days, setDays] = useState(30);
  const [report, setReport] = useState<FeesReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    const sb = adminBrowserClient();
    if (!sb) { setError('Supabase not configured'); setLoading(false); return; }
    const to = new Date().toISOString();
    const from = new Date(Date.now() - days * 86_400_000).toISOString();
    const { data, error: err } = await adminRpc<FeesReport>(sb, 'admin_fees_report', {
      p_from: from,
      p_to: to,
    });
    setLoading(false);
    if (err || !data) {
      setError(err?.message ?? 'Failed to load fees report');
      return;
    }
    setReport(data);
  }

  async function downloadCSV() {
    if (!report) return;
    const handling = await fetchPayoutHandling((report.payout_fees.rows ?? []).flatMap((r) => (r.payout_id ? [r.payout_id] : [])));
    const csv = toCSV(report, handling);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `fees-report-${days}d-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Fees Report</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          Flutterwave collection fees, payout fees and staged payment fees.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <select
          className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          value={days}
          onChange={(e) => setDays(Number(e.target.value))}
        >
          <option value={1}>Today</option>
          <option value={7}>Last 7 days</option>
          <option value={30}>Last 30 days</option>
          <option value={90}>Last 90 days</option>
        </select>
        <Button size="md" onClick={() => void run()} disabled={loading}>
          {loading ? 'Loading…' : 'Run report'}
        </Button>
        {report && (
          <Button size="md" variant="secondary" onClick={() => void downloadCSV()}>
            Export CSV
          </Button>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      <PaymentMargin days={days} />

      {report && (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            <div className="rounded-[1.5rem] border border-border bg-card p-4 shadow-sm">
              <p className="text-xs text-muted-foreground">Collection fees (platform)</p>
              <p className="mt-1 text-xl font-extrabold">{fmt(report.collection_fees.total_minor)}</p>
              {report.collection_fees.estimate_count > 0 && (
                <p className="mt-0.5 text-xs text-warning">
                  ⚠ {report.collection_fees.estimate_count} estimated
                </p>
              )}
            </div>
            <div className="rounded-[1.5rem] border border-border bg-card p-4 shadow-sm">
              <p className="text-xs text-muted-foreground">Payout fees (vendor-borne)</p>
              <p className="mt-1 text-xl font-extrabold">{fmt(report.payout_fees.vendor_borne_minor)}</p>
            </div>
            <div className="rounded-[1.5rem] border border-border bg-card p-4 shadow-sm">
              <p className="text-xs text-muted-foreground">Payout fees (platform-borne)</p>
              <p className="mt-1 text-xl font-extrabold">{fmt(report.payout_fees.platform_borne_minor)}</p>
            </div>
            <div className="rounded-[1.5rem] border border-border bg-card p-4 shadow-sm">
              <p className="text-xs text-muted-foreground">Staged payment fees</p>
              <p className="mt-1 text-xl font-extrabold">{fmt(report.staged_fees.total_minor)}</p>
              <p className="mt-0.5 text-xs text-muted-foreground">{report.staged_fees.count} transactions</p>
            </div>
          </div>

          {/* Collection fees table */}
          {(report.collection_fees.rows?.length ?? 0) > 0 && (
            <div className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm overflow-x-auto">
              <h2 className="mb-3 text-sm font-extrabold">Collection fees — platform expense</h2>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="pb-2 pr-3">Payment</th>
                    <th className="pb-2 pr-3 text-right">Amount</th>
                    <th className="pb-2 pr-3">Source</th>
                    <th className="pb-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {report.collection_fees.rows.map((r) => (
                    <tr key={r.id} className="border-t border-border">
                      <td className="py-1 pr-3 font-mono text-muted-foreground">{(r.payment_id ?? r.id).slice(0, 8)}…</td>
                      <td className="py-1 pr-3 text-right font-mono">{fmt(r.amount_minor)}</td>
                      <td className="py-1 pr-3">
                        {r.source === 'estimate' ? (
                          <span className="text-warning">estimate</span>
                        ) : 'FLW response'}
                      </td>
                      <td className="py-1 text-muted-foreground">{new Date(r.created_at).toLocaleDateString('en-NG')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {report.plan_refunds && report.plan_refunds.rows.length > 0 ? (
            <div className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm overflow-x-auto">
              <h2 className="text-sm font-extrabold">Plan refunds</h2>
              <p className="mb-3 text-xs text-muted-foreground">
                {report.plan_refunds.count} approved: {fmt(report.plan_refunds.price_minor)} for plans and {fmt(report.plan_refunds.fee_minor)} in processing fees returned.
              </p>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="pb-2 pr-3">Payment</th>
                    <th className="pb-2 pr-3 text-right">Amount</th>
                    <th className="pb-2 pr-3">For</th>
                    <th className="pb-2 pr-3">Status</th>
                    <th className="pb-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {report.plan_refunds.rows.map((r) => (
                    <tr key={r.id} className="border-t border-border">
                      <td className="py-1 pr-3 font-mono text-muted-foreground">{r.payment_id.slice(0, 8)}…</td>
                      <td className="py-1 pr-3 text-right font-mono">{fmt(r.amount_minor)}</td>
                      <td className="py-1 pr-3">{r.covers === 'price' ? 'Plan' : 'Processing fee'}</td>
                      <td className="py-1 pr-3">{r.status === 'succeeded' ? 'Sent' : 'Not sent yet'}</td>
                      <td className="py-1 text-muted-foreground">{new Date(r.created_at).toLocaleDateString('en-NG')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          ) : null}

          {/* Payout fees table */}
          {(report.payout_fees.rows?.length ?? 0) > 0 && (
            <div className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm overflow-x-auto">
              <h2 className="mb-3 text-sm font-extrabold">Payout fees</h2>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="pb-2 pr-3">Payout</th>
                    <th className="pb-2 pr-3 text-right">Amount</th>
                    <th className="pb-2 pr-3">Bearer</th>
                    <th className="pb-2 pr-3">Source</th>
                    <th className="pb-2">Date</th>
                  </tr>
                </thead>
                <tbody>
                  {report.payout_fees.rows.map((r) => (
                    <tr key={r.id} className="border-t border-border">
                      <td className="py-1 pr-3 font-mono text-muted-foreground">{(r.payout_id ?? r.id).slice(0, 8)}…</td>
                      <td className="py-1 pr-3 text-right font-mono">{fmt(r.amount_minor)}</td>
                      <td className="py-1 pr-3">{r.bearer}</td>
                      <td className="py-1 pr-3">
                        {r.source === 'estimate' ? (
                          <span className="text-warning">estimate</span>
                        ) : 'FLW response'}
                      </td>
                      <td className="py-1 text-muted-foreground">{new Date(r.created_at).toLocaleDateString('en-NG')}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}
