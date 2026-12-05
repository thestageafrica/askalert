'use client';

import { useEffect, useState } from 'react';
import { Button, cn } from '@askalert/ui';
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

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

export function PaymentsConsole() {
  const [state, setState] = useState<PaymentsAdminState | null>(null);
  const [rows, setRows] = useState<AdminPaymentRow[]>([]);
  const [total, setTotal] = useState(0);
  const [filter, setFilter] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const client = rpcClient();
    if (!client) {
      setState(defaultPaymentsAdminState());
      return;
    }
    void fetchPaymentProviderSettings(client).then(setState);
    void fetchAdminPayments(client, filter).then((result) => {
      setRows(result.rows);
      setTotal(result.total);
    });
  }, [filter]);

  if (!state) {
    return <div className="h-40 animate-pulse rounded-[1.75rem] bg-card-muted" aria-busy />;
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

  return (
    <div className="space-y-6">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6 sm:p-8">
        <p className="text-[11px] font-bold uppercase tracking-[0.18em] text-orange-text">
          Prompt 88 · Payments
        </p>
        <h1 className="mt-2 text-3xl font-extrabold tracking-tight text-foreground">
          Payments
        </h1>
        <p className="mt-2 max-w-2xl text-sm text-muted-foreground">
          Live list from Supabase. DIRECT_SPLIT is the default. Bookings move to paid only after
          server verification.
        </p>
        {state.sandbox ? (
          <p className="mt-4 inline-flex rounded-full bg-orange-500 px-3 py-1 text-xs font-extrabold text-navy-950">
            SANDBOX
          </p>
        ) : null}
      </header>

      {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}

      <section className="grid gap-4 lg:grid-cols-3">
        {[
          { label: 'Provider', value: 'Flutterwave' },
          { label: 'Mode', value: 'DIRECT_SPLIT' },
          { label: 'Payments', value: String(total) },
        ].map((card) => (
          <div
            key={card.label}
            className="rounded-[1.5rem] border border-border/60 bg-card p-5 shadow-sm"
          >
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">
              {card.label}
            </p>
            <p className="mt-2 text-xl font-extrabold text-foreground">{card.value}</p>
          </div>
        ))}
      </section>

      <section className="rounded-[1.75rem] border border-orange-500/30 bg-orange-500/10 p-5">
        <p className="text-sm font-extrabold text-navy-950 dark:text-surface">Admin warning</p>
        <p className="mt-2 text-sm leading-relaxed text-navy-950/80 dark:text-surface/80">
          {adminLedgerHoldWarning()}
        </p>
      </section>

      <section className="rounded-[1.75rem] border border-border/60 bg-card p-5">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <h2 className="text-lg font-extrabold text-foreground">Payment list</h2>
          <div className="flex flex-wrap gap-2">
            {[null, 'pending', 'paid', 'failed', 'refunded'].map((value) => (
              <Button
                key={value ?? 'all'}
                type="button"
                variant={filter === value ? 'primary' : 'ghost'}
                className="min-h-11"
                onClick={() => setFilter(value)}
              >
                {value ?? 'All'}
              </Button>
            ))}
          </div>
        </div>
        {rows.length === 0 ? (
          <p className="mt-4 text-sm text-muted-foreground">No payments yet.</p>
        ) : (
          <ul className="mt-4 space-y-2">
            {rows.map((row) => (
              <li
                key={row.id}
                className="flex flex-wrap items-start justify-between gap-2 rounded-xl border border-border/60 bg-card-muted/40 px-3 py-2.5 text-sm"
              >
                <div>
                  <p className="font-semibold">
                    {formatNairaFromKobo(row.amount_minor)} · {row.purpose}
                  </p>
                  <p className="text-xs text-muted-foreground">
                    {row.status} · {row.provider}
                    {row.tx_ref ? ` · ${row.tx_ref}` : ''}
                    {row.failed_reason ? ` · ${row.failed_reason}` : ''}
                  </p>
                </div>
                <p className="text-xs text-muted-foreground">
                  {new Date(row.created_at).toLocaleString('en-NG')}
                </p>
              </li>
            ))}
          </ul>
        )}
      </section>

      <section className="rounded-[1.75rem] border border-border/60 bg-card p-5">
        <h2 className="text-lg font-extrabold text-foreground">Provider settings</h2>
        <div className="mt-4 flex flex-wrap gap-3">
          <Button
            variant={state.sandbox ? 'primary' : 'ghost'}
            className="min-h-11"
            loading={busy}
            onClick={() => void persist({ ...state, sandbox: !state.sandbox })}
          >
            Sandbox {state.sandbox ? 'on' : 'off'}
          </Button>
          <Button
            variant={state.flutterwaveHoldConfirmed ? 'primary' : 'ghost'}
            className="min-h-11"
            loading={busy}
            onClick={() =>
              void persist({
                ...state,
                flutterwaveHoldConfirmed: !state.flutterwaveHoldConfirmed,
              })
            }
          >
            Flutterwave hold confirmed
          </Button>
          <Button
            variant={state.legalOpinionOnFile ? 'primary' : 'ghost'}
            className="min-h-11"
            loading={busy}
            onClick={() =>
              void persist({
                ...state,
                legalOpinionOnFile: !state.legalOpinionOnFile,
              })
            }
          >
            Legal opinion on file
          </Button>
          <Button
            variant={state.strategyEnabled ? 'primary' : 'ghost'}
            className={cn('min-h-11')}
            loading={busy}
            onClick={() =>
              void persist({
                ...state,
                strategyEnabled: !state.strategyEnabled,
              })
            }
          >
            Staged strategies {state.strategyEnabled ? 'on' : 'off'}
          </Button>
        </div>
        <p className="mt-3 text-xs text-muted-foreground">
          Saved in Supabase. Secrets stay in server env — never in the browser.
        </p>
      </section>
    </div>
  );
}
