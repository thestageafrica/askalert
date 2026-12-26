'use client';

import { Gate } from './gate';
import { useCallback, useEffect, useState } from 'react';
import Link from 'next/link';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import { chatViewerHref } from '../lib/chat-viewer';
import { CATEGORY_TEXT, falsePositivePct, moderationReviewSchema, readiness, type ModerationReview } from '../lib/moderation-review';
import { adminBrowserClient } from '../lib/supabase-browser';
import { EmptyState, LoadingRows, Notice, Panel, StatusBadge } from './admin-ui';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

/** What the checker flagged, how often it was wrong, and whether it is ready to decide delivery. No message text here. */
export function ModerationReviewView({ canConfirm }: { canConfirm: boolean }) {
  const [data, setData] = useState<ModerationReview | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);
  const [evalNote, setEvalNote] = useState('');

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_moderation_review', { p_days: 14 });
    if (res.error) return setNotice(res.error.message.includes('permission_denied') ? 'Your role cannot open this page.' : 'Could not load the review.');
    const parsed = moderationReviewSchema.safeParse(res.data);
    if (!parsed.success) return setNotice('Could not read the review.');
    setData(parsed.data);
  }, []);

  useEffect(() => {
    void load();
  }, [load]);

  async function run(fn: string, args: Record<string, unknown>, saved: string) {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    setBusy(true);
    const res = await adminRpc<{ ok?: boolean }>(client, fn, args);
    setBusy(false);
    setNotice(res.error || res.data?.ok === false ? 'Could not save.' : saved);
    await load();
  }

  if (!data) return notice ? <Notice tone="warning">{notice}</Notice> : <LoadingRows rows={4} label="Loading the review" />;

  return (
    <div className="space-y-6">
      {notice ? <Notice tone="info">{notice}</Notice> : null}

      <Panel id="ready" title="Ready to turn it on?" description={`The checker is ${data.mode === 'shadow' ? 'in test mode' : data.mode === 'off' ? 'off' : 'on'}. All lines should be done first.`}>
        <ul className="space-y-2">
          {readiness(data).map((item) => (
            <li key={item.label} className="flex flex-wrap items-center gap-2 text-sm">
              <StatusBadge tone={item.done ? 'success' : 'warning'}>{item.done ? 'Done' : 'Not yet'}</StatusBadge>
              <span className="font-semibold text-foreground">{item.label}</span>
              <span className="text-muted-foreground">{item.detail}</span>
            </li>
          ))}
        </ul>
        {canConfirm ? (
          <div className="mt-4 flex max-w-xl flex-wrap items-end gap-2">
            <div className="min-w-0 flex-1">
              <Input label="108-case result (model and date, no names)" value={evalNote} maxLength={200} onChange={(e) => setEvalNote(e.target.value)} />
            </div>
            <Button
              type="button"
              variant="secondary"
              className="min-h-11"
              disabled={busy || evalNote.trim().length < 5}
              onClick={() => void run('admin_confirm_moderation_eval', { p_reason: evalNote.trim() }, 'Recorded.')}
            >
              The set passed
            </Button>
          </div>
        ) : null}
      </Panel>

      <Panel id="daily" title="Verdicts per day" description="Last 14 days, Lagos time.">
        {data.daily.length === 0 ? (
          <EmptyState title="Nothing checked yet" description="Counts appear once test mode is on and messages are sent." />
        ) : (
          <table className="w-full text-left text-sm">
            <thead className="text-muted-foreground">
              <tr><th className="py-1 pr-4">Day</th><th className="py-1 pr-4">Category</th><th className="py-1 text-right">Messages</th></tr>
            </thead>
            <tbody>
              {data.daily.map((row) => (
                <tr key={`${row.day}:${row.category}`} className="border-t border-border">
                  <td className="py-1 pr-4">{row.day}</td>
                  <td className="py-1 pr-4">{CATEGORY_TEXT[row.category] ?? row.category}</td>
                  <td className="py-1 text-right">{row.count}</td>
                </tr>
              ))}
            </tbody>
          </table>
        )}
      </Panel>

      <Panel id="rates" title="False positives by category" description="From the flags staff have marked.">
        {data.rates.length === 0 ? (
          <p className="text-sm text-muted-foreground">Nothing marked yet.</p>
        ) : (
          <ul className="space-y-1 text-sm">
            {data.rates.map((r) => (
              <li key={r.category} className="flex flex-wrap gap-2">
                <span className="font-semibold text-foreground">{CATEGORY_TEXT[r.category] ?? r.category}</span>
                <span className="text-muted-foreground">{falsePositivePct(r)}% wrong ({r.wrong} of {r.correct + r.wrong})</span>
              </li>
            ))}
          </ul>
        )}
      </Panel>

      <Panel id="flagged" title="Flagged messages" description="Open a message to read it. Every opening is recorded.">
        {data.flagged.length === 0 ? (
          <EmptyState title="Nothing flagged" description="Messages the checker would not have delivered appear here." />
        ) : (
          <ul className="space-y-3">
            {data.flagged.map((item) => (
              <li key={item.message_id} className="flex flex-wrap items-center gap-2 rounded-2xl border border-border bg-card-muted/40 p-3 text-sm">
                <StatusBadge tone="warning">{CATEGORY_TEXT[item.category] ?? item.category}</StatusBadge>
                <span className="text-muted-foreground">
                  {when(item.created_at)} · score {item.score === null ? 'none' : item.score.toFixed(2)} · {item.mode === 'shadow' ? 'test mode' : 'on'}
                </span>
                {item.mark ? <StatusBadge tone={item.mark === 'correct' ? 'success' : 'neutral'}>{item.mark === 'correct' ? 'Correct flag' : 'Wrong flag'}</StatusBadge> : null}
                <span className="ml-auto flex flex-wrap items-center gap-2">
                  {item.conversation_id ? (
                    <Link href={chatViewerHref(item.conversation_id, 'moderation_flag', item.message_id)} className="inline-flex min-h-11 items-center px-2 text-sm font-bold underline">
                      Open message
                    </Link>
                  ) : null}
                  <Gate rpc="admin_moderation_mark"><Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => void run('admin_moderation_mark', { p_message_id: item.message_id, p_mark: 'correct' }, 'Marked.')}>
                    Correct flag
                  </Button></Gate>
                  <Gate rpc="admin_moderation_mark"><Button type="button" variant="ghost" className="min-h-11" disabled={busy} onClick={() => void run('admin_moderation_mark', { p_message_id: item.message_id, p_mark: 'wrong' }, 'Marked.')}>
                    Wrong flag
                  </Button></Gate>
                </span>
              </li>
            ))}
          </ul>
        )}
      </Panel>
    </div>
  );
}
