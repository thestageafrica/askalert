'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';
import { adminBrowserClient } from '../../../lib/supabase-browser';
import { adminRpc } from '../../../lib/admin-rpc';

type Period = 'day' | 'week' | 'month' | 'year';

interface VatRow {
  invoice_number: string | null;
  purpose: string;
  paid_at: string;
  net_minor: number;
  vat_minor: number;
  gross_minor: number;
  vat_rate_pct: number;
}

interface VatReport {
  period: string;
  from: string;
  to: string;
  total_vat_collected_minor: number;
  total_vat_refunded_minor: number;
  by_source: {
    bookings_commission: number;
    plans: number;
    credits: number;
    staged_fee: number;
  };
  rows: VatRow[];
}

function fmt(minor: number): string {
  return new Intl.NumberFormat('en-NG', { style: 'currency', currency: 'NGN' }).format(minor / 100);
}

function purposeLabel(p: string): string {
  const map: Record<string, string> = {
    booking: 'Booking', booking_fee: 'Booking', service_payment: 'Service',
    inspection_fee: 'Inspection', inspection_balance: 'Job balance',
    change_order: 'Extra work', plan: 'Plan', buyer_starter: 'Buyer plan',
    vendor_pro: 'Vendor plan', credit_topup: 'Credits', staged_fee: 'Staged fee',
  };
  return map[p] ?? p;
}

function toCSV(report: VatReport): string {
  const header = 'Invoice,Purpose,Paid At,Net (₦),VAT (₦),Gross (₦),VAT Rate %';
  const rows = (report.rows ?? []).map((r) =>
    [
      r.invoice_number ?? '',
      purposeLabel(r.purpose),
      new Date(r.paid_at).toISOString(),
      (r.net_minor / 100).toFixed(2),
      (r.vat_minor / 100).toFixed(2),
      (r.gross_minor / 100).toFixed(2),
      r.vat_rate_pct,
    ].join(',')
  );
  return [header, ...rows].join('\n');
}

export default function VatReportPage() {
  const [period, setPeriod] = useState<Period>('month');
  const [report, setReport] = useState<VatReport | null>(null);
  const [loading, setLoading] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function run() {
    setLoading(true);
    setError(null);
    const sb = adminBrowserClient();
    if (!sb) { setError('Supabase not configured'); setLoading(false); return; }
    const { data, error: err } = await adminRpc<VatReport>(sb, 'admin_vat_report', { p_period: period });
    setLoading(false);
    if (err || !data) {
      setError(err?.message ?? 'Failed to load VAT report');
      return;
    }
    setReport(data);
  }

  function downloadCSV() {
    if (!report) return;
    const csv = toCSV(report);
    const blob = new Blob([csv], { type: 'text/csv' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `vat-report-${period}-${new Date().toISOString().slice(0, 10)}.csv`;
    a.click();
    URL.revokeObjectURL(url);
  }

  const src = report?.by_source;

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">VAT Report</h1>
        <p className="mt-1 text-sm text-muted-foreground">
          VAT collected, reversed and payable — split by source.
        </p>
      </div>

      <div className="flex items-center gap-3">
        <select
          className="rounded-md border border-input bg-background px-3 py-1.5 text-sm"
          value={period}
          onChange={(e) => setPeriod(e.target.value as Period)}
        >
          <option value="day">Today</option>
          <option value="week">Last 7 days</option>
          <option value="month">Last 30 days</option>
          <option value="year">Last 365 days</option>
        </select>
        <Button size="md" onClick={() => void run()} disabled={loading}>
          {loading ? 'Loading…' : 'Run report'}
        </Button>
        {report && (
          <Button size="md" variant="secondary" onClick={downloadCSV}>
            Export CSV
          </Button>
        )}
      </div>

      {error && <p className="text-sm text-destructive">{error}</p>}

      {report && (
        <>
          {/* Summary cards */}
          <div className="grid grid-cols-2 gap-4 md:grid-cols-4">
            {[
              { label: 'VAT collected', value: report.total_vat_collected_minor },
              { label: 'VAT reversed (refunds)', value: report.total_vat_refunded_minor },
              { label: 'VAT payable (net)', value: report.total_vat_collected_minor - report.total_vat_refunded_minor },
            ].map(({ label, value }) => (
              <div key={label} className="rounded-[1.5rem] border border-border bg-card p-4 shadow-sm">
                <p className="text-xs text-muted-foreground">{label}</p>
                <p className="mt-1 text-xl font-extrabold">{fmt(value)}</p>
              </div>
            ))}
          </div>

          {/* By source */}
          {src && (
            <div className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
              <h2 className="mb-3 text-sm font-extrabold">By source</h2>
              <table className="w-full text-sm">
                <thead>
                  <tr className="text-left text-xs text-muted-foreground">
                    <th className="pb-2">Source</th>
                    <th className="pb-2 text-right">VAT (₦)</th>
                  </tr>
                </thead>
                <tbody>
                  {[
                    ['Booking commission', src.bookings_commission],
                    ['Plans', src.plans],
                    ['Credits', src.credits],
                    ['Staged payment fee', src.staged_fee],
                  ].map(([label, val]) => (
                    <tr key={label as string} className="border-t border-border">
                      <td className="py-1.5">{label}</td>
                      <td className="py-1.5 text-right font-mono">{fmt(val as number)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {/* Row detail */}
          {report.rows && report.rows.length > 0 && (
            <div className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm overflow-x-auto">
              <h2 className="mb-3 text-sm font-extrabold">Transactions with VAT</h2>
              <table className="w-full text-xs">
                <thead>
                  <tr className="text-left text-muted-foreground">
                    <th className="pb-2 pr-3">Invoice</th>
                    <th className="pb-2 pr-3">Type</th>
                    <th className="pb-2 pr-3">Date</th>
                    <th className="pb-2 pr-3 text-right">Net</th>
                    <th className="pb-2 pr-3 text-right">VAT</th>
                    <th className="pb-2 text-right">Gross</th>
                  </tr>
                </thead>
                <tbody>
                  {report.rows.map((r, i) => (
                    <tr key={i} className="border-t border-border">
                      <td className="py-1 pr-3 font-mono">{r.invoice_number ?? '—'}</td>
                      <td className="py-1 pr-3">{purposeLabel(r.purpose)}</td>
                      <td className="py-1 pr-3 text-muted-foreground">
                        {new Date(r.paid_at).toLocaleDateString('en-NG')}
                      </td>
                      <td className="py-1 pr-3 text-right font-mono">{fmt(r.net_minor)}</td>
                      <td className="py-1 pr-3 text-right font-mono">{fmt(r.vat_minor)}</td>
                      <td className="py-1 text-right font-mono">{fmt(r.gross_minor)}</td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}

          {report.rows?.length === 0 && (
            <p className="text-sm text-muted-foreground">No transactions with VAT in this period.</p>
          )}
        </>
      )}
    </div>
  );
}
