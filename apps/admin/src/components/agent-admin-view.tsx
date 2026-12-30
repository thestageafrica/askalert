'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import {
  fetchAgentAdminSnapshot,
  setAgentKillSwitch,
  type AgentAdminSnapshot,
} from '../lib/agent-admin';
import { ClaudeConfigPanel } from './claude-config-panel';
import { SectionTabs } from './section-tabs';
import { useAdminStore } from '../lib/admin-store';
import { canManageSettings } from '../lib/roles';

export function AgentAdminView() {
  const { role } = useAdminStore();
  const canEdit = canManageSettings(role);
  const [snapshot, setSnapshot] = useState<AgentAdminSnapshot | null>(null);
  const [message, setMessage] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [conversationKill, setConversationKill] = useState('');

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

  const addConversationKill = async () => {
    if (!canEdit || !snapshot || !conversationKill.trim()) {
      return;
    }
    setBusy(true);
    try {
      const next = Array.from(
        new Set([...(snapshot.kill_switch.conversationIds ?? []), conversationKill.trim()]),
      );
      await setAgentKillSwitch(snapshot.kill_switch.enabled, next);
      setConversationKill('');
      await refresh();
      setMessage('Per-conversation kill switch updated.');
    } catch (error) {
      setMessage(error instanceof Error ? error.message : 'Could not update conversation kill.');
    } finally {
      setBusy(false);
    }
  };

  const stats = snapshot?.suggestion_stats ?? {};

  return (
    <div className="space-y-5">
      <div>
        <h1 className="text-3xl font-extrabold tracking-tight">Agent</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Recent decisions, Assist suggestions, flags and cost. Kill switch routes everything to
          rules and humans.
        </p>
      </div>

      <SectionTabs label="Agent sections" sections={[
      { id: 'switch', label: 'Kill switch', content: <>
      <section className="rounded-[1.5rem] border border-border bg-card p-5 shadow-sm">
        <div className="flex flex-wrap items-center justify-between gap-3">
          <div>
            <p className="text-sm font-extrabold text-foreground">Global kill switch</p>
            <p className="mt-1 text-sm text-muted-foreground">
              {snapshot?.kill_switch.enabled
                ? 'ON — Claude turns are blocked; concierge falls back to humans.'
                : 'OFF — assist and autopilot may run where entitlement allows.'}
            </p>
            {snapshot?.circuit_breaker?.open ? (
              <p className="mt-1 text-sm text-warning">
                Circuit breaker is OPEN — rules and humans only until cooldown.
              </p>
            ) : null}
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
        <div className="mt-4 flex flex-wrap gap-2">
          <input
            className="min-h-11 flex-1 rounded-2xl border border-border bg-background px-3 text-sm"
            placeholder="Conversation UUID to kill"
            value={conversationKill}
            onChange={(event) => setConversationKill(event.target.value)}
          />
          <Button
            variant="secondary"
            loading={busy}
            disabled={!canEdit || !conversationKill.trim()}
            onClick={() => void addConversationKill()}
          >
            Kill conversation
          </Button>
        </div>
        {(snapshot?.kill_switch.conversationIds?.length ?? 0) > 0 ? (
          <p className="mt-2 text-xs text-muted-foreground">
            Per-conversation kills: {snapshot?.kill_switch.conversationIds?.join(', ')}
          </p>
        ) : null}
        {message ? <p className="mt-3 text-sm text-muted-foreground">{message}</p> : null}
      </section>

      <section className="grid gap-3 sm:grid-cols-2 lg:grid-cols-4">
        {[
          ['Pending', stats.pending ?? 0],
          ['Accepted', (stats.approved ?? 0) + (stats.edited ?? 0)],
          ['Skipped', stats.skipped ?? 0],
          ['Cancelled', stats.cancelled ?? 0],
        ].map(([label, value]) => (
          <div
            key={String(label)}
            className="rounded-[1.25rem] border border-border bg-card px-4 py-3 shadow-sm"
          >
            <p className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
              {label}
            </p>
            <p className="mt-1 text-2xl font-extrabold text-foreground">{value}</p>
          </div>
        ))}
      </section>
      </> },
      { id: 'cost', label: 'Cost per conversation', content: (
      <section className="overflow-hidden rounded-[1.5rem] border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between border-b border-border/70 px-5 py-3">
          <p className="text-sm font-extrabold">Cost per conversation</p>
          <Button variant="ghost" className="min-h-10 text-xs" onClick={() => void refresh()}>
            Refresh
          </Button>
        </div>
        <ul className="divide-y divide-border/60">
          {(snapshot?.cost_by_conversation ?? []).length === 0 ? (
            <li className="px-5 py-6 text-sm text-muted-foreground">No conversation costs yet.</li>
          ) : (
            snapshot?.cost_by_conversation?.map((row) => (
              <li key={row.conversation_id} className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-sm">
                <div>
                  <p className="font-bold text-foreground">
                    {row.tokens} tokens · {row.suggestions} suggestions · {row.decisions} decisions
                  </p>
                  <p className="text-xs text-muted-foreground">{row.conversation_id}</p>
                </div>
                <a
                  className="text-xs font-semibold text-orange-text underline"
                  href={`/whatsapp/?conversation=${row.conversation_id}`}
                >
                  Transcript
                </a>
              </li>
            ))
          )}
        </ul>
      </section>
      ) },
      { id: 'decisions', label: 'Recent decisions', content: (
      <section className="overflow-hidden rounded-[1.5rem] border border-border bg-card shadow-sm">
        <div className="flex items-center justify-between border-b border-border/70 px-5 py-3">
          <p className="text-sm font-extrabold">Recent decisions</p>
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
                    {row.conversation_id ? (
                      <>
                        {' · '}
                        <a
                          className="underline"
                          href={`/whatsapp/?conversation=${row.conversation_id}`}
                        >
                          transcript
                        </a>
                      </>
                    ) : null}
                  </p>
                </li>
              ))}
            </ul>
          )}
        </div>
      </section>
      ) },
      { id: 'models', label: 'Models, prices and caps', content: <ClaudeConfigPanel canEdit={canEdit} /> },
      ]} />
    </div>
  );
}
