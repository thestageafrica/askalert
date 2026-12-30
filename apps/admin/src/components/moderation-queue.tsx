'use client';

import { RecordPeople } from './record-code';
import { Gate } from './gate';
import { useCallback, useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { z } from 'zod';
import { adminBrowserClient } from '../lib/supabase-browser';
import { adminRpc } from '../lib/admin-rpc';
import { viewerErrorText } from '../lib/chat-viewer';
import { useAdminStore } from '../lib/admin-store';
import { OpenWithReason } from './open-with-reason';
import { ConfirmDialog, EmptyState, LoadingRows, Notice, Panel, StatGrid, StatTile, StatusBadge } from './admin-ui';

const queueSchema = z.object({
  mode: z.enum(['off', 'shadow', 'enforce']),
  effective_mode: z.enum(['off', 'shadow', 'enforce', 'rules_only']),
  since: z.string().nullable(),
  counts: z.object({
    waiting_for_model: z.number(),
    needs_person: z.number(),
    overdue: z.number(),
    shadow_checked: z.number(),
    shadow_would_stop: z.number(),
  }),
  items: z.array(
    z.object({
      id: z.string(),
      sender_role: z.string(),
      state: z.enum(['pending_model', 'needs_person']),
      flags: z.array(z.string()),
      reason_code: z.string().nullable(),
      created_at: z.string(),
      due_at: z.string().nullable(),
      page_level: z.number(),
      overdue: z.boolean(),
    }),
  ),
  recent: z.array(
    z.object({
      id: z.string(),
      state: z.string(),
      decided_by: z.string().nullable(),
      flags: z.array(z.string()),
      reason_code: z.string().nullable(),
      decided_at: z.string().nullable(),
    }),
  ),
});
type Queue = z.infer<typeof queueSchema>;

const FLAG_TEXT: Record<string, string> = {
  contact_leak: 'Contact detail',
  scam: 'Scam',
  abuse: 'Abuse',
  prompt_injection: 'Orders to the assistant',
  off_platform_pay: 'Pay outside AskAlert',
  anger: 'Anger',
};

function whenText(iso: string | null) {
  if (!iso) return 'No time set';
  return new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));
}

/** The messages that wait for a person, the decision, and the switch for the model checker. */
export function ModerationQueue() {
  const [data, setData] = useState<Queue | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const { role } = useAdminStore();
  const [texts, setTexts] = useState<Record<string, string>>({});
  const [busy, setBusy] = useState(false);
  const [confirm, setConfirm] = useState<{ id: string; action: 'release' | 'block' } | null>(null);

  const load = useCallback(async () => {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const res = await adminRpc(sb, 'admin_moderation_queue');
    if (res.error) { setNotice(res.error.message.includes('permission_denied') ? 'Your role cannot open this page.' : 'Could not load the queue.'); return; }
    const parsed = queueSchema.safeParse(res.data);
    if (!parsed.success) { setNotice('Could not read the queue.'); return; }
    setData(parsed.data);
  }, []);

  useEffect(() => {
    void load();
    const timer = window.setInterval(() => { if (document.visibilityState === 'visible') void load(); }, 30_000);
    return () => window.clearInterval(timer);
  }, [load]);

  async function openMessage(id: string, reason: string, note: string) {
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    const res = await adminRpc<{ body?: string }>(sb, 'admin_open_review_message', { p_review_id: id, p_reason_code: reason, p_note: note || null });
    if (res.error || typeof res.data?.body !== 'string') { setNotice(viewerErrorText(res.error?.message)); return; }
    const body = res.data.body;
    setTexts((current) => ({ ...current, [id]: body }));
  }

  async function decide() {
    if (!confirm) return;
    const sb = adminBrowserClient();
    if (!sb) { setNotice('Sign in required.'); return; }
    setBusy(true);
    const res = await adminRpc<{ ok?: boolean; error?: string }>(sb, 'admin_moderation_decide', { p_review_id: confirm.id, p_action: confirm.action });
    setBusy(false);
    setConfirm(null);
    if (res.error) setNotice(res.error.message.includes('permission_denied') ? 'Your role cannot do this.' : 'Could not save.');
    else if (res.data && res.data.ok === false) setNotice('Someone already dealt with this one.');
    else setNotice(confirm.action === 'release' ? 'Delivered.' : 'Stopped. The sender sees that it was not sent.');
    await load();
  }

  if (!data) return notice ? <Notice tone="warning">{notice}</Notice> : <LoadingRows rows={4} label="Loading the queue" />;

  return (
    <div className="space-y-6">
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      {data.effective_mode === 'rules_only' ? (
        <Notice tone="danger">
          The message checker has been failing, so chat messages are going through the rules only{data.since ? ` since ${whenText(data.since)}` : ''}.
          It switches back by itself when the checker answers. Messages already waiting stay here for a person.
        </Notice>
      ) : null}
      <StatGrid className="lg:grid-cols-4">
        <StatTile label="Needs a person" value={data.counts.needs_person} tone={data.counts.needs_person ? 'warning' : 'neutral'} />
        <StatTile label="Overdue (15 minutes, 08:00 to 20:00 Lagos)" value={data.counts.overdue} tone={data.counts.overdue ? 'danger' : 'neutral'} />
        <StatTile label="Waiting for the checker" value={data.counts.waiting_for_model} />
        <StatTile label="Test mode: checker would have stopped" value={`${data.counts.shadow_would_stop} of ${data.counts.shadow_checked}`} hint="Messages the rules delivered" tone="info" />
      </StatGrid>

      <Panel
        id="queue"
        title="Messages under review"
        description="Nothing here is released by a timer. Release delivers the message to the other side. Stop tells the sender it was not sent."
      >
        {data.items.length === 0 ? (
          <EmptyState title="Nothing is waiting" description="Messages the checker is unsure about appear here." />
        ) : (
          <ul className="space-y-3">
            {data.items.map((item) => (
              <li key={item.id} className="rounded-2xl border border-border bg-card-muted/40 p-4">
                <div className="flex flex-wrap items-center gap-2">
                  <StatusBadge tone={item.overdue ? 'danger' : item.state === 'needs_person' ? 'warning' : 'neutral'}>
                    {item.state === 'pending_model' ? 'With the checker' : item.overdue ? 'Overdue' : 'Needs a person'}
                  </StatusBadge>
                  <span className="text-sm font-semibold text-foreground">From the {item.sender_role}</span>
                  <RecordPeople id={item.id} />
                  <span className="text-xs text-muted-foreground">Sent {whenText(item.created_at)} · due {whenText(item.due_at)}</span>
                  {item.flags.map((f) => (
                    <StatusBadge key={f} tone="warning">{FLAG_TEXT[f] ?? f}</StatusBadge>
                  ))}
                </div>
                {item.id in texts ? (
                  <p className="mt-2 whitespace-pre-wrap break-words rounded-xl border border-border bg-card p-3 text-sm text-foreground">{texts[item.id] || 'No text'}</p>
                ) : role !== 'read_only' ? (
                  <Gate rpc="admin_open_review_message"><OpenWithReason label="Show the message (recorded)" initialReason="moderation_flag" onOpen={(reason, note) => openMessage(item.id, reason, note)} /></Gate>
                ) : null}
                {item.reason_code ? <p className="mt-1 text-xs text-muted-foreground">Why it is here: {item.reason_code.replace(/_/g, ' ')}</p> : null}
                <div className="mt-3 flex flex-wrap gap-2">
                  <Gate rpc="admin_moderation_decide"><Button type="button" variant="primary" disabled={busy || !(item.id in texts)} onClick={() => setConfirm({ id: item.id, action: 'release' })}>Release</Button></Gate>
                  <Gate rpc="admin_moderation_decide"><Button type="button" variant="ghost" disabled={busy || !(item.id in texts)} onClick={() => setConfirm({ id: item.id, action: 'block' })}>Stop</Button></Gate>
                </div>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      {data.recent.length > 0 ? (
        <Panel id="recent" title="Recently decided" description="Ids and reasons only.">
          <ul className="space-y-1 text-sm text-muted-foreground">
            {data.recent.map((r) => (
              <li key={r.id}>
                {r.state === 'released' ? 'Delivered' : 'Stopped'} by {r.decided_by === 'person' ? 'a person' : r.decided_by === 'model' ? 'the checker' : 'the system'} · {whenText(r.decided_at)}
                {r.flags.length ? ` · ${r.flags.map((f) => FLAG_TEXT[f] ?? f).join(', ')}` : ''}
              </li>
            ))}
          </ul>
        </Panel>
      ) : null}

      <ConfirmDialog
        open={confirm !== null}
        title={confirm?.action === 'release' ? 'Deliver this message?' : 'Stop this message?'}
        description={confirm?.action === 'release' ? 'The other side sees it now.' : 'The sender is told it was not sent because it breaks the chat rules.'}
        confirmLabel={confirm?.action === 'release' ? 'Deliver' : 'Stop it'}
        danger={confirm?.action === 'block'}
        busy={busy}
        onConfirm={() => void decide()}
        onCancel={() => setConfirm(null)}
      />
    </div>
  );
}
