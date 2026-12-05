'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import {
  fetchAgentAdminSnapshot,
  setAgentKillSwitch,
  type AgentAdminSnapshot,
} from '../lib/agent-admin';
import { useAdminStore } from '../lib/admin-store';
import { canManageSettings } from '../lib/roles';

export function AgentAdminView() {
  const { role } = useAdminStore();
  const canEdit = canManageSettings(role);
  const [snapshot, setSnapshot] = useState<AgentAdminSnapshot | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  const refresh = useCallback(async () => {
    try {
      const next = await fetchAgentAdminSnapshot(40);
      setSnapshot(next);
      setMessage(null);
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not load agent decisions.');
    }
  }, []);

  useEffect(() => {
    void refresh();
  }, [refresh]);

  const toggleKill = async () => {
    if (!canEdit || !snapshot) {
      return;
    }
    setBusy(true);
    try {
      await setAgentKillSwitch(!snapshot.kill_switch.enabled, snapshot.kill_switch.conversationIds ?? []);
      await refresh();
      setMessage(
        !snapshot.kill_switch.enabled
          ? 'Global agent kill switch is ON. Rules and humans only.'
          : 'Agent kill switch is OFF.',
      );
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update kill switch.');
    } finally {
      setBusy(false);
    }
  };

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Agent</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Recent orchestrator decisions, flags and costs. Kill switch routes everything to rules and
          humans.
        </p>
      </div>

      <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-extrabold text-foreground">Kill switch</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {snapshot?.kill_switch.enabled
                ? 'ON — Claude turns are blocked; concierge falls back to humans.'
                : 'OFF — assist and autopilot may run where entitlement allows.'}
            </p>
          </div>
          <Button
            variant={snapshot?.kill_switch.enabled ? 'primary' : 'secondary'}
            loading={busy}
            disabled={!canEdit}
            onClick={() => void toggleKill()}
          >
            {snapshot?.kill_switch.enabled ? 'Turn off' : 'Turn on'}
          </Button>
        </div>
        {message ? <p className="mt-3 text-sm text-muted-foreground">{message}</p> : null}
      </section>

      <section className="overflow-hidden rounded-[1.5rem] border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between border-b border-border/70 px-5 py-3">
          <p className="text-sm font-extrabold">Recent decisions</p>
          <Button variant="ghost" className="min-h-10 text-xs" onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
        <div className="aa-scroll max-h-[32rem] overflow-y-auto">
          {(snapshot?.decisions ?? []).length === 0 ? (
            <p className="px-5 py-8 text-sm text-muted-foreground">No agent decisions yet.</p>
          ) : (
            <ul className="divide-y divide-border/60">
              {snapshot?.decisions.map((row) => (
                <li key={row.id} className="px-5 py-3 text-sm">
                  <div className="flex flex-wrap items-center justify-between gap-2">
                    <p className="font-bold text-foreground">
                      {row.role} · {row.outcome}
                    </p>
                    <p className="text-xs text-muted-foreground">
                      {new Date(row.created_at).toLocaleString('en-NG')}
                    </p>
                  </div>
                  <p className="mt-1 text-muted-foreground">{row.summary || '—'}</p>
                  <p className="mt-1 text-xs text-muted-foreground">
                    {row.model ?? 'rules'} · in {row.input_tokens} / out {row.output_tokens}
                    {row.flags?.length ? ` · ${row.flags.join(', ')}` : ''}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
    </div>
  );
}
