'use client';

import { Gate } from './gate';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import {
  AGENT_MODES,
  PILOT_NOTE,
  TURN_ON_WORD,
  agentModesSchema,
  canTurnOn,
  changedText,
  modeErrorText,
  type AgentMode,
  type AgentModeKey,
} from '../lib/agent-modes';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

/** Assist and Autopilot: state, who changed it, and the switch. Shown to super admins only. */
export function AgentModesPanel() {
  const [modes, setModes] = useState<AgentMode[] | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [opening, setOpening] = useState<AgentModeKey | null>(null);
  const [typed, setTyped] = useState('');
  const [reason, setReason] = useState('');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_get_agent_modes');
    if (res.error) return setNotice(modeErrorText(res.error.message));
    const parsed = agentModesSchema.safeParse(res.data);
    if (!parsed.success) return setNotice('Could not read the switches.');
    setModes(parsed.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function save(key: AgentModeKey, enabled: boolean) {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    setBusy(true);
    const res = await adminRpc(client, AGENT_MODES[key].setter, { p_enabled: enabled, p_reason: enabled ? reason.trim() : null });
    setBusy(false);
    if (res.error) return setNotice(modeErrorText(res.error.message));
    setOpening(null);
    setTyped('');
    setReason('');
    setNotice(`${AGENT_MODES[key].label} is now ${enabled ? 'on' : 'off'}.`);
    await load();
  }

  if (!modes) return notice ? <Notice tone="warning">{notice}</Notice> : <LoadingRows rows={2} label="Loading the switches" />;

  return (
    <div className="space-y-6">
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {modes.map((mode) => {
        const info = AGENT_MODES[mode.key];
        return (
          <Panel
            key={mode.key}
            id={mode.key.toLowerCase()}
            title={info.label}
            description={`${info.description} ${PILOT_NOTE}.`}
            actions={<StatusBadge tone={mode.enabled ? 'warning' : 'neutral'}>{mode.enabled ? 'On' : 'Off'}</StatusBadge>}
          >
            <p className="text-sm text-muted-foreground">{changedText(mode)}</p>
            {mode.reason ? <p className="text-sm text-muted-foreground">Reason: {mode.reason}</p> : null}
            <div className="mt-3 space-y-3">
              {mode.enabled ? (
                <Gate rpc="admin_set_assist_enabled"><Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => void save(mode.key, false)}>
                  Turn off {info.label}
                </Button></Gate>
              ) : opening === mode.key ? (
                <div className="max-w-md space-y-3">
                  <Input label="Reason (no names or contact details)" value={reason} maxLength={200} onChange={(e) => setReason(e.target.value)} />
                  <Input label={`Type ${TURN_ON_WORD} to confirm`} value={typed} autoComplete="off" onChange={(e) => setTyped(e.target.value)} />
                  <div className="flex flex-wrap gap-2">
                    <Gate rpc="admin_set_assist_enabled"><Button type="button" className="min-h-11" disabled={busy || !canTurnOn(typed, reason)} onClick={() => void save(mode.key, true)}>
                      Turn on {info.label}
                    </Button></Gate>
                    <Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => setOpening(null)}>
                      Keep it off
                    </Button>
                  </div>
                </div>
              ) : (
                <Button
                  type="button"
                  variant="ghost"
                  className="min-h-11"
                  disabled={busy}
                  onClick={() => {
                    setOpening(mode.key);
                    setTyped('');
                    setReason('');
                    setNotice(null);
                  }}
                >
                  Turn on…
                </Button>
              )}
            </div>
          </Panel>
        );
      })}
    </div>
  );
}
