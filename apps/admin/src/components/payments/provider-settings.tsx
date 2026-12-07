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

type AskAlertSupabaseLike = {
  rpc: (fn: string, args: Record<string, unknown>) => Promise<{ data: unknown; error: { message?: string } | null }>;
};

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

      <AssistantAvatarSection />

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

function AssistantAvatarSection() {
  const [url, setUrl] = useState('');
  const [loaded, setLoaded] = useState(false);
  const [busy, setBusy] = useState(false);
  const [notice, setNotice] = useState<string | null>(null);

  useEffect(() => {
    const client = adminBrowserClient() as unknown as AskAlertSupabaseLike | null;
    if (!client) return;
    void client.rpc('get_app_setting', { p_key: 'assistant_avatar_url' }).then(({ data }) => {
      if (typeof data === 'string' && data) setUrl(data);
      setLoaded(true);
    });
  }, []);

  const save = async () => {
    const client = adminBrowserClient() as unknown as AskAlertSupabaseLike | null;
    if (!client) {
      setNotice('Not signed in.');
      return;
    }
    setBusy(true);
    setNotice(null);
    const { error } = await client.rpc('set_app_setting', {
      p_key: 'assistant_avatar_url',
      p_value: url.trim(),
    });
    setBusy(false);
    setNotice(error ? (error.message ?? 'Failed to save.') : 'Saved. Users see the new icon on next load.');
  };

  if (!loaded) return null;

  return (
    <section className="space-y-4 rounded-[1.75rem] border border-border/60 bg-card p-5">
      <div>
        <h2 className="text-base font-extrabold">AskAlert Assistant avatar</h2>
        <p className="mt-1 text-sm text-muted-foreground">
          URL of the assistant logo shown in chats. Leave blank to use the default maskable icon.
        </p>
      </div>
      {url ? (
        // eslint-disable-next-line @next/next/no-img-element
        <img src={url} alt="Assistant avatar preview" className="size-14 rounded-2xl object-cover" />
      ) : null}
      <Input
        label="Assistant avatar URL"
        placeholder="https://…/icon.png"
        value={url}
        onChange={(e) => setUrl(e.target.value)}
      />
      {notice ? <p className="text-xs text-muted-foreground">{notice}</p> : null}
      <Button type="button" loading={busy} onClick={() => void save()}>
        Save assistant avatar
      </Button>
    </section>
  );
}
