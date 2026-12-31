'use client';

import { countOf } from '@askalert/core';
import { Button, Input } from '@askalert/ui';
import { useCallback, useEffect, useState } from 'react';
import { z } from 'zod';
import { FEATURES, run } from '../lib/account-actions';
import { adminRpc } from '../lib/admin-rpc';
import { adminBrowserClient } from '../lib/supabase-browser';
import { LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';
import { Gate } from './gate';

const n = z.coerce.number();
const modeSchema = z.object({ mode: z.enum(['off', 'preview', 'on']), would_block: z.array(z.object({ what: z.string(), times: n, people: n })) });
export type AccountMode = z.infer<typeof modeSchema>;
const WORDS = { off: 'Off: nothing is blocked', preview: 'Preview: counts only', on: 'On: actions are blocked' } as const;

/** Whether restrictions really block, and what a trial would have blocked. The switch itself is with the other features in Settings. */
export function AccountModePanel({ data }: { data?: AccountMode }) {
  const [view, setView] = useState<AccountMode | null | undefined>(data);
  const [reason, setReason] = useState('');
  const [problem, setProblem] = useState<string | null>(null);
  const load = useCallback(async () => {
    const client = adminBrowserClient();
    const parsed = modeSchema.safeParse(client ? (await adminRpc(client, 'admin_account_mode', {})).data : null);
    setView(parsed.success ? parsed.data : null);
  }, []);
  useEffect(() => { if (!data) void load(); }, [data, load]);
  const turn = async (preview: boolean) => {
    const client = adminBrowserClient();
    const said = client ? await run(client, 'admin_set_account_preview', { p_preview: preview, p_reason: reason.trim() }) : 'You are not signed in.';
    setProblem(said);
    if (!said) { setReason(''); await load(); }
  };
  if (view === undefined) return <Panel title="Is it switched on?"><LoadingRows rows={1} /></Panel>;
  if (view === null) return null;
  return (
    <Panel title="Is it switched on?" actions={<StatusBadge tone={view.mode === 'on' ? 'success' : 'warning'}>{WORDS[view.mode]}</StatusBadge>}>
      <div className="space-y-3 text-sm">
        <p className="text-muted-foreground">Turn it on under Settings, Features: “Account actions”. Use Preview first: it counts what would be blocked and blocks nothing.</p>
        {view.mode === 'preview' ? (
          view.would_block.length === 0 ? <p>Nothing would have been blocked in the last 30 days.</p> : (
            <ul className="space-y-1">{view.would_block.map((w) => <li key={w.what}>{FEATURES[w.what as keyof typeof FEATURES] ?? 'The whole app'}: {countOf(w.times, 'time')}, {countOf(w.people, 'person', 'people')}</li>)}</ul>
          )
        ) : null}
        {view.mode === 'on' ? null : (
          <Gate rpc="admin_set_account_preview">
            <div className="space-y-2">
              <Input label="Reason" hint="At least 5 characters." value={reason} maxLength={200} onChange={(event) => setReason(event.target.value)} />
              <Button variant="secondary" disabled={reason.trim().length < 5} onClick={() => void turn(view.mode !== 'preview')}>{view.mode === 'preview' ? 'Stop the preview' : 'Start the preview'}</Button>
            </div>
          </Gate>
        )}
        {problem ? <Notice tone="danger">{problem}</Notice> : null}
      </div>
    </Panel>
  );
}
