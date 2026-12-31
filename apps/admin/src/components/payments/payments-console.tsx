'use client';

import { countOf } from '@askalert/core';
import Link from 'next/link';
import { Gate } from '../gate';
import { useAdminStore } from '../../lib/admin-store';
import { useEffect, useMemo, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import {
  adminLedgerHoldWarning,
  defaultPaymentsAdminState,
  fetchPaymentProviderSettings,
  savePaymentProviderSettings,
  type PaymentsAdminState,
} from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { searchSchema, type PaymentRow } from '../../lib/payment-page';
import { paymentHref } from '../../lib/payment-links';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { statusLabel } from '../../lib/status-tone';
import { PARTS_SWITCH, TRANSFER_SWITCH } from '../../lib/wording/payment-switches';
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
import { OnThisPage } from '../on-this-page';
import { RefundsPanel } from './refunds-panel';
import { LatePaymentsPanel } from './late-payments-panel';
import { RecordCode, RecordPeople } from '../record-code';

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

const COLUMNS: ReadonlyArray<Column<PaymentRow>> = [
  {
    key: 'amount',
    header: 'Amount',
    primary: true,
    cell: (r) => <span className="font-extrabold tabular-nums">{formatNairaFromKobo(r.total_minor)}</span>,
  },
  { key: 'status', header: 'Status', cell: (r) => <StatusBadge status={r.status} /> },
  { key: 'purpose', header: 'For', cell: (r) => statusLabel(r.purpose) },
  { key: 'provider', header: 'Provider', hideOnMobile: true, cell: (r) => <span>{r.provider}</span> },
  { key: 'ref', header: 'Payment', cell: (r) => <span className="break-all font-mono text-[11px]">{r.reference}</span> },
  { key: 'who', header: 'Buyer and vendor', hideOnMobile: true, cell: (r) =>
      r.buyer_name || r.vendor_name ? (
        <span>
          {r.buyer_name ? <span className="block">{r.buyer_name} <RecordCode id={r.buyer_user_id} /></span> : null}
          {r.vendor_name ? <span className="block">{r.vendor_name} <RecordCode id={r.vendor_profile_id} /> <RecordPeople id={r.vendor_profile_id} /></span> : null}
        </span>
      ) : '—' },
  { key: 'request', header: 'Request', cell: (r) => r.request_ref ?? '—' },
  { key: 'invoice', header: 'Invoice', hideOnMobile: true, cell: (r) => r.invoice_number ?? '—' },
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
  // Stored as staged_strategies_enabled, an old name. It only decides whether vendor payouts may go out by bank transfer.
  { key: 'strategyEnabled', ...TRANSFER_SWITCH },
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
  const { role } = useAdminStore();
  const finance = role === 'finance';
  const [state, setState] = useState<PaymentsAdminState | null>(null);
  const [rows, setRows] = useState<PaymentRow[] | null>(null);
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
    // Provider settings are not finance's: it is shown none of them.
    if (finance) setState(defaultPaymentsAdminState());
    else void fetchPaymentProviderSettings(client).then(setState);
    const sb = adminBrowserClient();
    if (!sb) return;
    // Typing waits a moment before it asks, and an older answer is dropped.
    let current = true;
    const timer = setTimeout(() => {
      void adminRpc(sb, 'admin_search_payments', { p_search: q.trim() || null, p_status: filter || null }).then(({ data, error }) => {
        if (!current) return;
        const parsed = searchSchema.safeParse(data);
        setFailed(Boolean(error) || !parsed.success);
        setRows(parsed.success ? parsed.data.rows : []);
        setTotal(parsed.success ? parsed.data.total : 0);
      });
    }, q ? 300 : 0);
    return () => {
      current = false;
      clearTimeout(timer);
    };
  }, [filter, q, attempt, finance]);

  const shown = rows ?? [];

  const stats = useMemo(() => {
    const list = rows ?? [];
    const paid = list.filter((r) => r.status === 'paid');
    return {
      paidMinor: paid.reduce((n, r) => n + r.total_minor, 0),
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
        badges={finance ? undefined : (
          <StatusBadge tone={state.sandbox ? 'accent' : 'success'}>{state.sandbox ? 'Sandbox: test money only' : 'Live payments'}</StatusBadge>
        )}
      />

      <StatGrid>
        <StatTile label="Payments" value={total} hint={filter ? `Filtered: ${filter}` : 'All statuses'} loading={rows === null} />
        <StatTile label="Paid in this view" value={formatNairaFromKobo(stats.paidMinor)} hint={countOf(stats.paidCount, 'payment')} tone="success" loading={rows === null} />
        <StatTile label="Waiting" value={stats.pending} tone={stats.pending ? 'warning' : 'neutral'} loading={rows === null} />
        <StatTile label="Failed" value={stats.failed} tone={stats.failed ? 'danger' : 'neutral'} loading={rows === null} />
      </StatGrid>

      <Notice tone="warning">
        <strong>Admin warning. </strong>
        {adminLedgerHoldWarning()}
      </Notice>

      <OnThisPage>
      <RefundsPanel />

      <LatePaymentsPanel />

      <Panel
        id="payment-list"
        title="Payment list"
        description={`Provider: Flutterwave · showing up to 100 newest`}
      >
        <div className="space-y-4">
          <FilterChips label="Payment status" value={filter} options={STATUS_OPTIONS} onChange={setFilter} />
          <FilterBar
            summary={rows === null ? 'Loading…' : active ? `${shown.length} of ${total} found` : `${rows.length} loaded`}
            onClear={
              active
                ? () => {
                    setFilter('');
                    setQ('');
                  }
                : null
            }
          >
            <SearchField value={q} onChange={setQ} placeholder="Payment ID, request ID, name or invoice" />
          </FilterBar>
          {failed ? (
            <ErrorState message="The payments could not be loaded." onRetry={() => setAttempt((n) => n + 1)} />
          ) : rows === null ? (
            <LoadingRows label="Loading payments" />
          ) : shown.length === 0 ? (
            <EmptyState
              title={active ? 'No payments match' : 'No payments yet'}
              description={active ? 'Try a different status or search.' : 'Payments appear here as buyers pay.'}
            />
          ) : (
            <DataTable caption="Payments" columns={COLUMNS} rows={shown} rowKey={(r) => r.id} rowHref={(r) => paymentHref(r.id)} />
          )}
        </div>
      </Panel>

      {finance ? null : <Panel id="provider-settings" title="Provider settings" description="Each change asks you to confirm. Saved in Supabase. Secrets stay in server env, never in the browser.">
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
                <Gate rpc="admin_save_payment_provider_settings"><Switch on={state[s.key]} label={s.label} busy={busy} onToggle={() => setAsking(s.key)} /></Gate>
              </div>
            </li>
          ))}
        </ul>
        <p className="mt-3 text-sm">{PARTS_SWITCH.elsewhere} <Link className="font-bold underline" href="/settings/?tab=features">{PARTS_SWITCH.link}</Link>.</p>
      </Panel>}
      </OnThisPage>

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
