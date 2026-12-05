'use client';

import { useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Button, Input, Select } from '@askalert/ui';
import {
  defaultPaymentsAdminState,
  fetchPaymentProviderSettings,
  savePaymentProviderSettings,
  type PaymentsAdminState,
} from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';

function rpcClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

export function ProviderSettings() {
  const [state, setState] = useState<PaymentsAdminState | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  useEffect(() => {
    const client = rpcClient();
    if (!client) {
      setState(defaultPaymentsAdminState());
      return;
    }
    void fetchPaymentProviderSettings(client).then(setState);
  }, []);

  if (!state) {
    return <div className="h-40 animate-pulse rounded-[1.75rem] bg-card-muted" aria-busy />;
  }

  const persist = async (next: PaymentsAdminState) => {
    setState(next);
    const client = rpcClient();
    if (!client) {
      setNotice('Sign in to save.');
      return;
    }
    setBusy(true);
    const result = await savePaymentProviderSettings(client, next);
    setBusy(false);
    setNotice(result.ok ? 'Saved to Supabase.' : result.error);
  };

  return (
    <div className="space-y-6">
      <header className="rounded-[1.75rem] border border-border/60 bg-card p-6">
        <h1 className="text-3xl font-extrabold tracking-tight">Provider settings</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Live configuration from Supabase. Flutterwave secrets stay in server env.
        </p>
      </header>

      {notice ? <p className="text-sm text-muted-foreground">{notice}</p> : null}

      <section className="space-y-4 rounded-[1.75rem] border border-border/60 bg-card p-5">
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Redirect base URL</span>
          <Input
            value={state.redirectBaseUrl}
            onChange={(event) =>
              setState({ ...state, redirectBaseUrl: event.target.value })
            }
          />
        </label>
        <label className="block space-y-1.5 text-sm">
          <span className="font-medium">Commission %</span>
          <Input
            type="number"
            value={String(state.commissionPct)}
            onChange={(event) =>
              setState({ ...state, commissionPct: Number(event.target.value) || 0 })
            }
          />
        </label>
        <Select
          label="Fee bearer"
          value={state.feeBearer}
          options={[
            { value: 'platform', label: 'Platform' },
            { value: 'vendor', label: 'Vendor' },
          ]}
          onChange={(event) =>
            setState({
              ...state,
              feeBearer: event.target.value === 'vendor' ? 'vendor' : 'platform',
            })
          }
        />
        <div className="flex flex-wrap gap-2">
          <Button
            type="button"
            className="min-h-11"
            loading={busy}
            onClick={() => void persist(state)}
          >
            Save
          </Button>
          <Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => void persist({ ...state, sandbox: !state.sandbox })}
          >
            Sandbox {state.sandbox ? 'on' : 'off'}
          </Button>
        </div>
      </section>
    </div>
  );
}
