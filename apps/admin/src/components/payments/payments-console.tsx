'use client';

import { useEffect, useMemo, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import {
  adminLedgerHoldWarning,
  defaultPaymentsAdminState,
  fetchAdminPayments,
  fetchPaymentProviderSettings,
  savePaymentProviderSettings,
  type AdminPaymentRow,
  type PaymentsAdminState,
} from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { statusLabel } from '../../lib/status-tone';
import {
  ConfirmDialog,
  DataTable,
  EmptyState,
  ErrorState,
  FilterBar,
  FilterChips,
  LoadingRows,
  Notice,
  PageHeader,
  Panel,
  SearchField,
  StatGrid,
  StatTile,
  StatusBadge,
  type Column,
} from '../admin-ui';
import { RefundsPanel } from './refunds-panel';

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

const STATUS_OPTIONS = [
  { value: '', label: 'All' },
  { value: 'pending', label: 'Pending' },
  { value: 'paid', label: 'Paid' },
  { value: 'failed', label: 'Failed' },
  { value: 'refunded', label: 'Refunded' },
] as const;

const when = (iso: string) => new Date(iso).toLocaleString('en-NG');

const COLUMNS: ReadonlyArray<Column<AdminPaymentRow>> = [
  {
    key: 'amount',
    header: 'Amount',
    primary: true,
    cell: (r) => <span className="font-extrabold tabular-nums">{formatNairaFromKobo(r.amount_minor)}</span>,
  },
  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
  { key: 'purpose', header: 'For', cell: (r) => statusLabel(r.purpose) },
  { key: 'provider', header: 'Provider', hideOnMobile: true, cell: (r) => <span className="capitalize">{r.provider}</span> },
  {
    key: 'ref',
    header: 'Reference',
    cell: (r) => (r.tx_ref ? <span className="break-all font-mono text-[11px]">{r.tx_ref}</span> : <span className="text-muted-foreground">—</span>),
  },
  {
    key: 'note',
    header: 'Note',
    hideOnMobile: true,
    cell: (r) => (r.failed_reason ? <span className="text-danger">{r.failed_reason}</span> : <span className="text-muted-foreground">—</span>),
  },
  { key: 'created', header: 'Created', cell: (r) => <span className="text-xs text-muted-foreground">{when(r.created_at)}</span> },
];

type SettingKey = 'sandbox' | 'flutterwaveHoldConfirmed' | 'legalOpinionOnFile' | 'strategyEnabled';

const SETTINGS: ReadonlyArray<{ key: SettingKey; label: string; help: string }> = [
  { key: 'sandbox', label: 'Sandbox mode', help: 'On: payments use Flutterwave test keys and no real money moves. Off: real money moves.' },
  { key: 'flutterwaveHoldConfirmed', label: 'Flutterwave hold confirmed', help: 'Confirms the provider agreement for this payment flow is in place.' },
  { key: 'legalOpinionOnFile', label: 'Legal opinion on file', help: 'Confirms the written legal opinion is stored.' },
  { key: 'strategyEnabled', label: 'Staged strategies', help: 'Lets buyers split a booking payment where a booking allows it.' },
];

function Switch({ on, label, busy, onToggle }: { on: boolean; label: string; busy: boolean; onToggle: () => void }) {
  return (
    <button
      type="button"
      role="switch"
      aria-checked={on}
      aria-label={label}
      disabled={busy}
      onClick={onToggle}
      className="inline-flex h-11 w-16 shrink-0 items-center justify-center rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 disabled:opacity-60"
    >
      <span className={`flex h-7 w-12 items-center rounded-full p-0.5 transition ${on ? 'bg-orange-500' : 'bg-border'}`}>
        <span className={`size-6 rounded-full bg-surface shadow transition-transform ${on ? 'translate-x-5' : 'translate-x-0'}`} />
      </span>
    </button>
  );
}

export function PaymentsConsole() {
  const [state, setState] = useState<PaymentsAdminState | null>(null);
  const [rows, setRows] = useState<AdminPaymentRow[] | null>(null);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState('');
  const [q, setQ] = useState('');
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [asking, setAsking] = useState<SettingKey | null>(null);
  const [attempt, setAttempt] = useState(0);
  const [failed, setFailed] = useState(false);

  useEffect(() => {
    const client = rpcClient();
    if (!client) {
      setState(defaultPaymentsAdminState());
      setRows([]);
      return;
    }
    setRows(null);
    void fetchPaymentProviderSettings(client).then(setState);
    void fetchAdminPayments(client, filter || null)
      .then((result) => {
        setFailed(false);
        setRows(result.rows);
        setTotal(result.total);
      })
      .catch(() => {
        setFailed(true);
        setRows([]);
      });
  }, [filter, attempt]);

  const shown = useMemo(() => {
    const needle = q.trim().toLowerCase();
    if (!needle) return rows ?? [];
    return (rows ?? []).filter((r) =>
      [r.tx_ref, r.purpose, r.status, r.failed_reason].some((f) => (f ?? '').toLowerCase().includes(needle)),
    );
  }, [rows, q]);

  const stats = useMemo(() => {
    const list = rows ?? [];
    const paid = list.filter((r) => r.status === 'paid');
    return {
      paidMinor: paid.reduce((n, r) => n + r.amount_minor, 0),
      paidCount: paid.length,
      pending: list.filter((r) => r.status === 'pending' || r.status === 'pending_payment' || r.status === 'processing').length,
      failed: list.filter((r) => r.status === 'failed').length,
    };
  }, [rows]);

  if (!state) {
    return <LoadingRows rows={3} label="Loading payments" />;
  }

  const persist = async (next: PaymentsAdminState) => {
    setState(next);
    const client = rpcClient();
    if (!client) {
      setNotice('Sign in to save provider settings.');
      return;
    }
    setBusy(true);
    const result = await savePaymentProviderSettings(client, next);
    setBusy(false);
    setNotice(result.ok ? 'Settings saved.' : result.error);
  };

  const confirmToggle = async () => {
    if (!asking) return;
    const key = asking;
    setAsking(null);
    await persist({ ...state, [key]: !state[key] });
  };

  const askingMeta = SETTINGS.find((s) => s.key === asking);
  const goingLive = asking === 'sandbox' && state.sandbox;
  const active = filter !== '' || q !== '';

  return (
    <div className="space-y-6">
      <PageHeader
        eyebrow="Money"
        title="Payments"
        description="Live list from Supabase. AskAlert collects each payment and pays vendors itself. Bookings move to paid only after server verification."
        badges={
          <StatusBadge tone={state.sandbox ? 'accent' : 'success'}>{state.sandbox ? 'Sandbox: test money only' : 'Live payments'}</StatusBadge>
        }
      />

      <StatGrid>
        <StatTile label="Payments" value={total} hint={filter ? `Filtered: ${filter}` : 'All statuses'} loading={rows === null} />
        <StatTile label="Paid in this view" value={formatNairaFromKobo(stats.paidMinor)} hint={`${stats.paidCount} payments`} tone="success" loading={rows === null} />
        <StatTile label="Waiting" value={stats.pending} tone={stats.pending ? 'warning' : 'neutral'} loading={rows === null} />
        <StatTile label="Failed" value={stats.failed} tone={stats.failed ? 'danger' : 'neutral'} loading={rows === null} />
      </StatGrid>

      <Notice tone="warning">
        <strong>Admin warning. </strong>
        {adminLedgerHoldWarning()}
      </Notice>

      <RefundsPanel />

      <Panel
        id="payment-list"
        title="Payment list"
        description={`Provider: Flutterwave · showing up to 100 newest`}
      >
        <div className="space-y-4">
          <FilterChips label="Payment status" value={filter} options={STATUS_OPTIONS} onChange={setFilter} />
          <FilterBar
            summary={rows === null ? 'Loading…' : active ? `Showing ${shown.length} of ${rows.length}` : `${rows.length} loaded`}
            onClear={
              active
                ? () => {
                    setFilter('');
                    setQ('');
                  }
                : null
            }
          >
            <SearchField value={q} onChange={setQ} placeholder="Reference, purpose or note" />
          </FilterBar>
          {failed ? (
            <ErrorState message="The payments could not be loaded." onRetry={() => setAttempt((n) => n + 1)} />
          ) : rows === null ? (
            <LoadingRows label="Loading payments" />
          ) : shown.length === 0 ? (
            <EmptyState
              title={rows.length === 0 ? 'No payments yet' : 'No payments match'}
              description={rows.length === 0 ? 'Payments appear here as buyers pay.' : 'Try a different status or search.'}
            />
          ) : (
            <DataTable caption="Payments" columns={COLUMNS} rows={shown} rowKey={(r) => r.id} />
          )}
        </div>
      </Panel>

      <Panel id="provider-settings" title="Provider settings" description="Each change asks you to confirm. Saved in Supabase. Secrets stay in server env, never in the browser.">
        {notice ? <Notice tone="info" className="mb-3">{notice}</Notice> : null}
        <ul className="divide-y divide-border/60">
          {SETTINGS.map((s) => (
            <li key={s.key} className="flex items-center justify-between gap-3 py-2">
              <div className="min-w-0">
                <p className="text-sm font-bold">{s.label}</p>
                <p className="text-xs text-muted-foreground">{s.help}</p>
              </div>
              <div className="flex shrink-0 items-center gap-2">
                <span className="hidden text-xs font-bold text-muted-foreground sm:inline">{state[s.key] ? 'On' : 'Off'}</span>
                <Switch on={state[s.key]} label={s.label} busy={busy} onToggle={() => setAsking(s.key)} />
              </div>
            </li>
          ))}
        </ul>
      </Panel>

      <ConfirmDialog
        open={asking !== null}
        busy={busy}
        danger={goingLive}
        title={goingLive ? 'Switch to live payments?' : `Turn ${asking && state[asking] ? 'off' : 'on'} “${askingMeta?.label ?? ''}”?`}
        description={goingLive ? 'Real money will move on every payment. Only do this when the provider and legal checks are done.' : askingMeta?.help}
        confirmLabel={goingLive ? 'Go live' : 'Save'}
        onCancel={() => setAsking(null)}
        onConfirm={() => void confirmToggle()}
      />
    </div>
  );
}
