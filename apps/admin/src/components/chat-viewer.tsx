'use client';

import { countOf } from '@askalert/core';
import { RecordPeople } from './record-code';
import { Gate } from './gate';
import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { adminRpc } from '../lib/admin-rpc';
import {
  VIEW_REASONS,
  chatViewsSchema,
  conversationViewSchema,
  isViewReason,
  reasonLabel,
  speakerLabel,
  surfaceLabel,
  viewerErrorText,
  type ChatViews,
  type ConversationView,
  type ViewReason,
} from '../lib/chat-viewer';
import { showsText } from '../lib/chat-photos';
import { CATEGORY_TEXT } from '../lib/moderation-review';
import { adminBrowserClient } from '../lib/supabase-browser';
import { EmptyState, Notice, Panel, StatusBadge } from './admin-ui';
import { AdminChatPhotos } from './support/admin-chat-photos';

const when = (iso: string) =>
  new Intl.DateTimeFormat('en-GB', { timeZone: 'Africa/Lagos', dateStyle: 'medium', timeStyle: 'short' }).format(new Date(iso));

const FIELD =
  'min-h-11 w-full rounded-xl border border-border bg-card px-3 text-sm text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

/** Opens one buyer and vendor chat. Nothing loads until a reason is chosen and Open is pressed. */
export function ChatViewer({
  initialConversation,
  initialReason,
  caseId,
}: {
  initialConversation: string;
  initialReason: string | null;
  caseId: string | null;
}) {
  const [conversation, setConversation] = useState(initialConversation);
  const [reason, setReason] = useState<ViewReason | ''>(isViewReason(initialReason) ? initialReason : '');
  const [note, setNote] = useState('');
  const [view, setView] = useState<ConversationView | null>(null);
  const [notice, setNotice] = useState<string | null>(null);
  const [busy, setBusy] = useState(false);

  async function open() {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    setBusy(true);
    setNotice(null);
    setView(null);
    const res = await adminRpc(client, 'admin_open_conversation', {
      p_conversation_id: conversation.trim(),
      p_reason_code: reason,
      p_note: note.trim() || null,
      // A case id from the link only belongs to the chat and reason it came with.
      p_case_id: conversation.trim() === initialConversation && reason === initialReason ? caseId : null,
    });
    setBusy(false);
    if (res.error) return setNotice(viewerErrorText(res.error.message));
    const parsed = conversationViewSchema.safeParse(res.data);
    if (!parsed.success) return setNotice('Could not read the chat.');
    setView(parsed.data);
  }

  async function markMissed(messageId: string) {
    const client = adminBrowserClient();
    if (!client) return;
    const res = await adminRpc<{ ok?: boolean }>(client, 'admin_moderation_mark', { p_message_id: messageId, p_mark: 'missed' });
    if (res.error?.message.includes('permission_denied')) return setNotice(viewerErrorText(res.error.message));
    if (res.error || res.data?.ok === false) return setNotice('Could not mark it. Only checked messages that were not flagged can be marked missed.');
    setView((v) => (v ? { ...v, messages: v.messages.map((m) => (m.id === messageId ? { ...m, mark: 'missed' } : m)) } : v));
  }

  return (
    <div className="space-y-6">
      {notice ? <Notice tone="warning">{notice}</Notice> : null}
      <Panel id="open" title="Open a chat" description="Each opening is recorded with your name, the time and the reason.">
        <form
          className="grid max-w-2xl gap-3 sm:grid-cols-2"
          onSubmit={(e) => {
            e.preventDefault();
            void open();
          }}
        >
          <div className="sm:col-span-2">
            <Input label="Chat id" value={conversation} onChange={(e) => setConversation(e.target.value)} />
          </div>
          <label className="block text-sm font-semibold text-foreground">
            Reason
            <select className={`${FIELD} mt-1`} value={reason} onChange={(e) => setReason(isViewReason(e.target.value) ? e.target.value : '')}>
              <option value="">Choose a reason</option>
              {VIEW_REASONS.map((r) => (
                <option key={r.value} value={r.value}>
                  {r.label}
                </option>
              ))}
            </select>
          </label>
          <Input label="Short note (no names or contact details)" value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
          <div className="sm:col-span-2">
            <Gate rpc="admin_open_conversation"><Button type="submit" className="min-h-11" disabled={busy || !conversation.trim() || !reason || (reason === 'safety_check' && note.trim().length < 5)}>
              {busy ? 'Opening…' : 'Open chat'}
            </Button></Gate>
          </div>
        </form>
      </Panel>

      {view ? (
        <Panel
          id="chat"
          title={`${view.buyer_label} and ${view.vendor_label}`}
          description={`${view.request_ref ? `Request ${view.request_ref}. ` : ''}${countOf(view.messages.length, 'message')}, as the two of them saw them. Contact details stay hidden.`}
        >
          <RecordPeople id={view.conversation_id} className="mb-3 block" />
          {view.messages.length === 0 ? (
            <EmptyState title="No messages" description="Nothing has been sent in this chat." />
          ) : (
            <ol className="space-y-3">
              {view.messages.map((m) => (
                <li key={m.id} className="rounded-2xl border border-border bg-card-muted/40 p-3 text-sm">
                  <div className="flex flex-wrap items-center gap-2">
                    <span className="font-bold text-foreground">{speakerLabel(m.role, view)}</span>
                    <span className="text-muted-foreground">{when(m.at)}</span>
                    {m.not_delivered ? <StatusBadge tone="warning">Not delivered to the other side</StatusBadge> : null}
                    {m.flag ? <StatusBadge tone="warning">Flagged: {CATEGORY_TEXT[m.flag] ?? m.flag}</StatusBadge> : null}
                    {m.mark === 'missed' ? <StatusBadge tone="neutral">Marked missed</StatusBadge> : null}
                    {!m.flag && !m.mark && (m.role === 'buyer' || m.role === 'vendor') ? (
                      <Gate rpc="admin_moderation_mark"><Button type="button" variant="ghost" className="ml-auto min-h-11" onClick={() => void markMissed(m.id)}>
                        Checker missed this
                      </Button></Gate>
                    ) : null}
                  </div>
                  {showsText(m.body, m.photos) ? <p className="mt-1 whitespace-pre-wrap text-foreground [overflow-wrap:anywhere]">{m.body}</p> : null}
                  <AdminChatPhotos photos={m.photos} />
                </li>
              ))}
            </ol>
          )}
        </Panel>
      ) : null}
    </div>
  );
}

/** Super admin: who opened which chat, and the hourly limit. No export. */
export function ChatViewAudit() {
  const [data, setData] = useState<ChatViews | null>(null);
  const [staff, setStaff] = useState<{ id: string; name: string } | null>(null);
  const [conversation, setConversation] = useState<string | null>(null);
  const [limit, setLimit] = useState('');
  const [why, setWhy] = useState('');
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_list_chat_views', { p_staff_id: staff?.id ?? null, p_conversation_id: conversation });
    if (res.error) return setNotice(viewerErrorText(res.error.message));
    const parsed = chatViewsSchema.safeParse(res.data);
    if (!parsed.success) return setNotice('Could not read the record.');
    setData(parsed.data);
  }, [staff, conversation]);

  useEffect(() => {
    void load();
  }, [load]);

  async function saveLimit() {
    const client = adminBrowserClient();
    if (!client) return setNotice('Sign in required.');
    const res = await adminRpc(client, 'admin_set_chat_view_limit', { p_per_hour: Number(limit), p_reason: why.trim() });
    if (res.error) return setNotice(viewerErrorText(res.error.message));
    setLimit('');
    setWhy('');
    setNotice('Saved.');
    await load();
  }

  return (
    <div className="space-y-6">
      {notice ? <Notice tone="info">{notice}</Notice> : null}
      <Panel id="limit" title="Openings per staff member per hour" description={data ? `Now ${data.per_hour}.` : 'Loading…'}>
        <div className="flex max-w-2xl flex-wrap items-end gap-2">
          <Input label="New limit" type="number" min={1} max={500} value={limit} onChange={(e) => setLimit(e.target.value)} />
          <div className="min-w-0 flex-1">
            <Input label="Why" value={why} maxLength={200} onChange={(e) => setWhy(e.target.value)} />
          </div>
          <Gate rpc="admin_set_chat_view_limit"><Button type="button" variant="secondary" className="min-h-11" disabled={!limit || why.trim().length < 5} onClick={() => void saveLimit()}>
            Save limit
          </Button></Gate>
        </div>
      </Panel>
      <Panel id="views" title="Who opened what" description="Newest 200. Choose a name or a chat id to filter.">
        {staff || conversation ? (
          <Button
            type="button"
            variant="ghost"
            className="mb-2 min-h-11"
            onClick={() => {
              setStaff(null);
              setConversation(null);
            }}
          >
            Showing {staff ? staff.name : 'one chat'} only. Show all
          </Button>
        ) : null}
        {!data || data.views.length === 0 ? (
          <EmptyState title="No openings recorded" description="Openings appear here as soon as staff read a chat." />
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="text-muted-foreground">
                <tr>
                  <th className="py-1 pr-4">When</th>
                  <th className="py-1 pr-4">Staff</th>
                  <th className="py-1 pr-4">Chat</th>
                  <th className="py-1 pr-4">Opened</th>
                  <th className="py-1 pr-4">Reason</th>
                  <th className="py-1 text-right">Messages</th>
                </tr>
              </thead>
              <tbody>
                {data.views.map((v) => (
                  <tr key={v.id} className="border-t border-border align-top">
                    <td className="py-1 pr-4 whitespace-nowrap">{when(v.viewed_at)}</td>
                    <td className="py-1 pr-4">
                      <button type="button" className="min-h-11 font-semibold underline" onClick={() => setStaff({ id: v.staff_id, name: v.staff_name })}>
                        {v.staff_name}
                      </button>
                    </td>
                    <td className="py-1 pr-4">
                      <button type="button" className="min-h-11 font-mono underline" onClick={() => setConversation(v.conversation_id)}>
                        {v.conversation_id.slice(0, 8)}
                      </button>
                      <RecordPeople id={v.conversation_id} className="block" />
                    </td>
                    <td className="py-1 pr-4">{surfaceLabel(v.surface)}</td>
                    <td className="py-1 pr-4">
                      {reasonLabel(v.reason_code)}
                      {v.note ? <span className="block text-muted-foreground">{v.note}</span> : null}
                    </td>
                    <td className="py-1 text-right">{v.message_count}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        )}
      </Panel>
    </div>
  );
}
