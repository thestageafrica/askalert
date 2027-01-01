'use client';

import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import type { AskAlertSupabase } from '@askalert/db';
import { useAdminAuth } from '../../lib/admin-auth';
import { useAdminStore } from '../../lib/admin-store';
import { formatNairaFromKobo } from '../../lib/format-naira';
import { can } from '../../lib/permissions';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { dueLabel, fetchRelated, supportAction, type AdminSupportCase, type SupportQueue, type SupportRelated } from '../../lib/support-admin';
import { FILTER_FIELD_CLASS, Notice, StatusBadge } from '../admin-ui';
import { StaffFaceOf } from '../staff-avatar';

const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
const textLink = 'inline-flex min-h-11 items-center text-sm font-bold text-orange-text underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** For staff only: who has the case, the reply target, private notes, and what the case is linked to. */
export function CaseTools({ item, staff, onChanged, onOpen }: { item: AdminSupportCase; staff: SupportQueue['staff']; onChanged: () => Promise<void>; onOpen: (id: string) => void }) {
  const { role } = useAdminStore();
  const { user } = useAdminAuth();
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [related, setRelated] = useState<SupportRelated | null>(null);
  const mayAssign = can(role, 'admin_support_assign');
  const open = item.status !== 'resolved' && item.status !== 'closed';
  const due = item.due_at && open ? dueLabel(item.due_at) : null;

  const run = async (fn: string, args: Record<string, unknown>): Promise<boolean> => {
    const db: AskAlertSupabase | null = adminBrowserClient();
    if (!db) return false;
    setBusy(true);
    setProblem(null);
    const failed = await supportAction(db, fn, args);
    if (failed) setProblem(failed);
    else await onChanged();
    setBusy(false);
    return failed === null;
  };
  const assign = (to: string) => void run('admin_support_assign', { p_kind: item.kind, p_id: item.id, p_assignee: to || null });
  const link = (kind: 'claim' | 'payment' | 'payout', id: string | null) => run('admin_support_link', { p_ticket_id: item.id, p_kind: kind, p_id: id });
  const loadRelated = async () => {
    const db = adminBrowserClient();
    if (!db) return;
    const next = await fetchRelated(db, item.id);
    setRelated(next);
    if (!next) setProblem('Their other cases could not be loaded.');
  };

  return (
    <div className="space-y-3 border-b border-border/60 bg-card-muted/40 px-4 py-4 sm:px-5" aria-label="For staff only">
      <div className="flex flex-wrap items-end gap-2">
        <div className="min-w-44">
          <label htmlFor={`assignee-${item.id}`} className="mb-1 block text-xs font-semibold text-muted-foreground">
            Who has it
          </label>
          <div className="flex items-center gap-2"><StaffFaceOf who={item.assignee?.id} size="md" />
          <select id={`assignee-${item.id}`} value={item.assignee?.id ?? ''} disabled={busy || !mayAssign} onChange={(e) => assign(e.target.value)} className={cn(FILTER_FIELD_CLASS, 'w-full text-sm')}>
            <option value="">Nobody</option>
            {item.assignee && !staff.some((s) => s.id === item.assignee?.id) ? <option value={item.assignee.id}>{item.assignee.name}</option> : null}
            {staff.map((s) => (
              <option key={s.id} value={s.id}>
                {s.name}
              </option>
            ))}
          </select></div>
        </div>
        {mayAssign && user && item.assignee?.id !== user.id && staff.some((s) => s.id === user.id) ? (
          <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => assign(user.id)}>
            Take it
          </Button>
        ) : null}
        {due ? <StatusBadge tone={due.tone}>Reply target: {due.label}</StatusBadge> : null}
        {item.escalated && open ? <StatusBadge tone="danger">With a super admin</StatusBadge> : null}
        {item.joined_ref ? <StatusBadge tone="neutral">Joined with {item.joined_ref}</StatusBadge> : null}
      </div>

      {item.linked || item.linked_from.length > 0 ? (
        <p className="flex flex-wrap items-center gap-x-3 text-sm">
          <span className="text-muted-foreground">Linked to</span>
          {[...(item.linked ? [item.linked] : []), ...item.linked_from].map((l) => (
            <button key={l.id} type="button" className={textLink} onClick={() => onOpen(l.id)}>
              {l.ref}
            </button>
          ))}
        </p>
      ) : null}

      <details>
        <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">
          Private notes{item.notes.length ? ` (${item.notes.length})` : ''}
        </summary>
        <p className="text-xs text-muted-foreground">Only staff can read these.</p>
        <ul className="mt-2 space-y-2">
          {item.notes.map((n) => (
            <li key={n.id} className="rounded-xl border border-border/60 bg-card p-3 text-sm">
              <p className="whitespace-pre-line break-words">{n.body}</p>
              <p className="mt-1 flex items-center gap-1.5 text-xs text-muted-foreground">
                <StaffFaceOf who={n.by} /> {n.by} · {when(n.at)}
              </p>
            </li>
          ))}
        </ul>
        {can(role, 'admin_support_note') ? (
          <form
            className="mt-2 space-y-2"
            onSubmit={(e) => {
              e.preventDefault();
              void run('admin_support_note', { p_kind: item.kind, p_id: item.id, p_body: note.trim() }).then((ok) => ok && setNote(''));
            }}
          >
            <label htmlFor={`note-${item.id}`} className="sr-only">
              Add a private note
            </label>
            <textarea id={`note-${item.id}`} rows={2} maxLength={2000} value={note} onChange={(e) => setNote(e.target.value)} placeholder="A note for the team" className={cn(FILTER_FIELD_CLASS, 'w-full py-2.5 text-sm')} />
            <Button type="submit" variant="secondary" className="min-h-11" disabled={busy || note.trim().length < 2}>
              Add note
            </Button>
          </form>
        ) : null}
      </details>

      {item.kind === 'ticket' && can(role, 'admin_support_link') ? (
        <details onToggle={(e) => (e.currentTarget.open && !related ? void loadRelated() : undefined)}>
          <summary className="flex min-h-11 cursor-pointer items-center text-sm font-bold">Link or join</summary>
          {related ? (
            <div className="grid gap-3 sm:grid-cols-2">
              <Pick id={`claim-${item.id}`} label="Dispute" disabled={busy} value={item.linked?.id ?? ''} options={related.claims.map((c) => [c.id, `${c.ref} · ${c.subject}`])} onPick={(id) => void link('claim', id || null)} />
              <Pick
                id={`money-${item.id}`}
                label="Payment or payout"
                disabled={busy}
                value={item.money?.id ?? ''}
                options={related.money.map((m) => [m.id, `${m.kind === 'payout' ? 'Payout' : 'Payment'} · ${formatNairaFromKobo(m.amount_minor)} · ${when(m.at)}`])}
                onPick={(id) => void link(related.money.find((m) => m.id === id)?.kind ?? 'payment', id || null)}
              />
              {related.tickets.length > 0 && open ? <Join tickets={related.tickets} busy={busy} onJoin={(into) => void run('admin_support_join', { p_ticket_id: item.id, p_into: into }).then((ok) => ok && onOpen(into))} /> : null}
            </div>
          ) : (
            <p className="text-sm text-muted-foreground">Loading…</p>
          )}
        </details>
      ) : null}
      {problem ? <Notice tone="danger">{problem}</Notice> : null}
    </div>
  );
}

function Pick({ id, label, value, options, disabled, onPick }: { id: string; label: string; value: string; options: readonly (readonly [string, string])[]; disabled: boolean; onPick: (id: string) => void }) {
  return (
    <div className="min-w-0">
      <label htmlFor={id} className="mb-1 block text-xs font-semibold text-muted-foreground">
        {label}
      </label>
      <select id={id} value={value} disabled={disabled} onChange={(e) => onPick(e.target.value)} className={cn(FILTER_FIELD_CLASS, 'w-full text-sm')}>
        <option value="">None</option>
        {options.map(([v, text]) => (
          <option key={v} value={v}>
            {text}
          </option>
        ))}
      </select>
    </div>
  );
}

/** Joining cannot be undone, so it takes two steps. */
function Join({ tickets, busy, onJoin }: { tickets: SupportRelated['tickets']; busy: boolean; onJoin: (into: string) => void }) {
  const [into, setInto] = useState('');
  return (
    <div className="space-y-2 sm:col-span-2">
      <Pick id="join-into" label="Join with their other message" disabled={busy} value={into} options={tickets.map((t) => [t.id, `${t.ref} · ${t.subject}`])} onPick={setInto} />
      {into ? (
        <div className="space-y-2">
          <p className="text-xs text-muted-foreground">Everything here moves to that message and this one closes. This cannot be undone.</p>
          <Button type="button" variant="secondary" className="min-h-11" disabled={busy} onClick={() => onJoin(into)}>
            Join them
          </Button>
        </div>
      ) : null}
    </div>
  );
}
