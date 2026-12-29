'use client';

import { useState } from 'react';
import { Button, Input, cn } from '@askalert/ui';
import { useAdminStore } from '../../lib/admin-store';
import { can } from '../../lib/permissions';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { supportAction, type ReadyReply } from '../../lib/support-admin';
import { FILTER_FIELD_CLASS, Notice, Panel } from '../admin-ui';

const NEW: ReadyReply = { id: '', title: '', body: '' };

/** The short answers offered above the reply box. Operations and super admins keep them. */
export function ReadyReplies({ replies, onSaved }: { replies: readonly ReadyReply[]; onSaved: () => Promise<void> }) {
  const { role } = useAdminStore();
  const [draft, setDraft] = useState<ReadyReply | null>(null);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  if (!can(role, 'admin_save_ready_reply')) return null;

  const save = async (active: boolean) => {
    const db = adminBrowserClient();
    if (!db || !draft) return;
    setBusy(true);
    const failed = await supportAction(db, 'admin_save_ready_reply', { p_id: draft.id || null, p_title: draft.title, p_body: draft.body, p_active: active });
    setBusy(false);
    setProblem(failed);
    if (failed) return;
    setDraft(null);
    await onSaved();
  };

  return (
    <Panel title="Ready replies" description="Short answers the team can add to a reply with one tap.">
      <ul className="space-y-2">
        {replies.map((r) => (
          <li key={r.id} className="flex items-center justify-between gap-3 rounded-xl border border-border/60 px-3 py-2">
            <span className="min-w-0">
              <span className="block text-sm font-bold">{r.title}</span>
              <span className="block truncate text-xs text-muted-foreground">{r.body}</span>
            </span>
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setDraft(r)} aria-label={`Change ${r.title}`}>
              Change
            </Button>
          </li>
        ))}
      </ul>
      {draft ? (
        <form
          className="mt-3 space-y-3"
          onSubmit={(e) => {
            e.preventDefault();
            void save(true);
          }}
        >
          <Input label="Short name" maxLength={60} value={draft.title} onChange={(e) => setDraft({ ...draft, title: e.target.value })} />
          <label className="block text-sm font-medium">
            Reply
            <textarea rows={3} maxLength={1000} value={draft.body} onChange={(e) => setDraft({ ...draft, body: e.target.value })} className={cn(FILTER_FIELD_CLASS, 'mt-1.5 w-full py-2.5 text-sm')} />
          </label>
          <div className="flex flex-wrap gap-2">
            <Button type="submit" className="min-h-11" loading={busy} disabled={draft.title.trim().length < 2 || draft.body.trim().length < 2}>
              Save
            </Button>
            {draft.id ? (
              <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => void save(false)}>
                Stop using it
              </Button>
            ) : null}
            <Button type="button" variant="ghost" className="min-h-11" onClick={() => setDraft(null)}>
              Cancel
            </Button>
          </div>
        </form>
      ) : (
        <Button type="button" variant="secondary" className="mt-3 min-h-11" onClick={() => setDraft(NEW)}>
          Add a reply
        </Button>
      )}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
    </Panel>
  );
}
