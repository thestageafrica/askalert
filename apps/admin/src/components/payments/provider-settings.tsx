'use client';

import { Gate } from '../gate';
import { useCallback, useEffect, useState } from 'react';
import type { AdminRpcClient } from '@askalert/db';
import { Button, Input, Select } from '@askalert/ui';
import {
  defaultPaymentsAdminState,
  fetchPaymentProviderSettings,
  savePaymentProviderSettings,
  type PaymentsAdminState,
} from '../../lib/payments-admin';
import { adminBrowserClient } from '../../lib/supabase-browser';

type ConfigStatus = {
  flw_secret_present: boolean;
  flw_key_mode: 'test' | 'live' | 'unknown';
  flw_key_name_read: string;
  webhook_hash_present: boolean;
  sandbox_mode: boolean;
  mode_key_mismatch: boolean;
  reachability_status: number | null;
  reachability_ok: boolean;
  instructions: string[];
  checked_at: string;
};

function StatusRow({ ok, label, detail }: { ok: boolean; label: string; detail?: string }) {
  return (
    <div className="flex items-start gap-3 py-2">
      <span
        className={`mt-0.5 size-3 shrink-0 rounded-full ${ok ? 'bg-green-500' : 'bg-red-500'}`}
        aria-hidden
      />
      <div className="min-w-0">
        <p className={`text-sm font-semibold ${ok ? 'text-foreground' : 'text-red-600 dark:text-red-400'}`}>
          {label}
        </p>
        {detail ? <p className="mt-0.5 text-xs text-muted-foreground">{detail}</p> : null}
      </div>
    </div>
  );
}

function PaymentsHealthCard() {
  const [status, setStatus] = useState<ConfigStatus | null>(null);
  const [loading, setLoading] = useState(false);
  const [err, setErr] = useState<string | null>(null);

  const check = useCallback(async () => {
    setLoading(true);
    setErr(null);
    try {
      const client = adminBrowserClient();
      if (!client) { setErr('Sign in to check.'); setLoading(false); return; }
      const { data, error } = await client.functions.invoke('payments-config-status', { method: 'GET' });
      if (error) {
        const ctx = (error as unknown as { context?: Response }).context;
        const httpStatus = ctx?.status ?? 0;
        if (httpStatus === 401) {
          setErr('Your admin session expired. Sign in again.');
        } else if (httpStatus === 403) {
          setErr('You need admin access to see this.');
        } else {
          setErr((error as { message?: string }).message ?? 'Failed to reach function.');
        }
      } else {
        setStatus(data as ConfigStatus);
      }
    } catch (e) {
      setErr(e instanceof Error ? e.message : 'Network error');
    }
    setLoading(false);
  }, []);

  return (
    <section className="space-y-4 rounded-[1.75rem] border border-border/60 bg-card p-5">
      <div className="flex items-center justify-between gap-3">
        <div>
          <h2 className="text-base font-extrabold">Payments health</h2>
          <p className="mt-0.5 text-sm text-muted-foreground">
            Checks Flutterwave secrets and live reachability. Keys are never shown.
          </p>
        </div>
        <Button type="button" variant="secondary" className="min-h-9 shrink-0 text-xs" loading={loading} onClick={() => void check()}>
          {status ? 'Re-check' : 'Run check'}
        </Button>
      </div>

      {err ? (
        <p className="rounded-xl border border-red-300/40 bg-red-50 px-3 py-2 text-sm text-red-700 dark:bg-red-950/30 dark:text-red-300">{err}</p>
      ) : null}

      {status ? (
        <>
          <div className="divide-y divide-border/50">
            <StatusRow
              ok={status.flw_secret_present}
              label={status.flw_secret_present ? `FLW secret key present (reads ${status.flw_key_name_read})` : 'FLW secret key missing'}
              detail={status.flw_secret_present ? `Mode: ${status.flw_key_mode}` : undefined}
            />
            <StatusRow
              ok={!status.mode_key_mismatch}
              label={status.mode_key_mismatch ? `Key/sandbox mismatch — key is ${status.flw_key_mode}, sandbox is ${status.sandbox_mode ? 'on' : 'off'}` : `Sandbox ${status.sandbox_mode ? 'on' : 'off'} — key mode matches`}
            />
            <StatusRow
              ok={status.webhook_hash_present}
              label={status.webhook_hash_present ? 'FLW webhook hash present (Cloudflare Worker)' : 'FLW_SECRET_HASH missing from Cloudflare Worker'}
            />
            <StatusRow
              ok={status.reachability_ok}
              label={status.reachability_ok ? 'Flutterwave API reachable (HTTP 200)' : `Flutterwave API unreachable (HTTP ${status.reachability_status ?? 'timeout'})`}
              detail={!status.flw_secret_present ? 'Add key first to enable reachability check' : undefined}
            />
          </div>

          {status.instructions.length > 0 ? (
            <ul className="space-y-1.5 rounded-xl border border-orange-300/40 bg-orange-50 p-3 dark:bg-orange-950/20">
              {status.instructions.map((ins, i) => (
                <li key={i} className="text-xs text-orange-800 dark:text-orange-300">↳ {ins}</li>
              ))}
            </ul>
          ) : (
            <p className="text-xs text-green-700 dark:text-green-400">
              All checks passed. Flutterwave is configured and reachable.
            </p>
          )}
          <p className="text-[11px] text-muted-foreground/60">Checked at {new Date(status.checked_at).toLocaleTimeString('en-NG', { hour: '2-digit', minute: '2-digit', second: '2-digit' })}</p>
        </>
      ) : null}
    </section>
  );
}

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

      <PaymentsHealthCard />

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
          <Gate rpc="admin_save_payment_provider_settings"><Button
            type="button"
            className="min-h-11"
            loading={busy}
            onClick={() => void persist(state)}
          >
            Save
          </Button></Gate>
          <Gate rpc="admin_save_payment_provider_settings"><Button
            type="button"
            variant="ghost"
            className="min-h-11"
            onClick={() => void persist({ ...state, sandbox: !state.sandbox })}
          >
            Sandbox {state.sandbox ? 'on' : 'off'}
          </Button></Gate>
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
      <Gate rpc="publish-avatar"><Button type="button" loading={busy} onClick={() => void save()}>
        Save assistant avatar
      </Button></Gate>
    </section>
  );
}
