'use client';

import { RecordPeople } from '../record-code';
import { Gate } from '../gate';
import { useCallback, useEffect, useMemo, useState } from 'react';
import Link from 'next/link';
import { Button, cn } from '@askalert/ui';
import { adminBrowserClient } from '../../lib/supabase-browser';
import { adminRpc } from '../../lib/admin-rpc';
import { useAdminStore } from '../../lib/admin-store';
import {
  categoryLabel,
  pauseDays,
  PERSON_ACTIONS,
  reportedName,
  reportErrorText,
  openedReportSchema,
  reporterContactSchema,
  reportListSchema,
  sortReports,
  type ChatReportRow,
  type OpenedReport,
  type PersonAction,
  type ReporterContact,
  type ReportView,
} from '../../lib/chat-reports';
import { chatViewerHref, viewerErrorText } from '../../lib/chat-viewer';
import { OpenWithReason } from '../open-with-reason';
import type { Tone } from '../../lib/status-tone';
import { AdminChatPhotos } from './admin-chat-photos';
import { showsText } from '../../lib/chat-photos';
import { EmptyState, ErrorState, FilterChips, LoadingRows, Notice, PageHeader, StatGrid, StatTile, StatusBadge } from '../admin-ui';

const STATUS_TONE: Record<ChatReportRow['status'], Tone> = {
  open: 'warning',
  reviewing: 'accent',
  resolved: 'success',
  dismissed: 'neutral',
};
const STATUS_WORD: Record<ChatReportRow['status'], string> = {
  open: 'New',
  reviewing: 'Reviewing',
  resolved: 'Resolved',
  dismissed: 'Dismissed',
};
const urgent = (r: ChatReportRow) => r.category === 'harassment' || r.category === 'scam';
const when = (iso: string) => new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
const roleWord = (role: string | null) => (role === 'vendor' ? 'Vendor' : role === 'buyer' ? 'Buyer' : 'Someone');
const speaker = (role: string) => (role === 'buyer' ? 'Buyer' : role === 'vendor' ? 'Vendor' : role === 'admin' ? 'Team' : 'AskAlert');

export function ChatReportsDesk() {
  const { role } = useAdminStore();
  const mayAct = role === 'super_admin' || role === 'operations' || role === 'support';
  const [view, setView] = useState<ReportView>('open');
  const [rows, setRows] = useState<ChatReportRow[] | null | undefined>(undefined);
  const [openId, setOpenId] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const db = adminBrowserClient();
    if (!db) {
      setRows(null);
      return;
    }
    const res = await adminRpc(db, 'admin_list_chat_reports', { p_status: view });
    const parsed = reportListSchema.safeParse(res.data);
    setRows(!res.error && parsed.success ? sortReports(parsed.data) : null);
  }, [view]);

  useEffect(() => {
    setRows(undefined);
    void load();
  }, [load]);

  const counts = useMemo(() => {
    const list = rows ?? [];
    return { total: list.length, urgent: list.filter((r) => urgent(r) && (r.status === 'open' || r.status === 'reviewing')).length };
  }, [rows]);

  return (
    <div className="space-y-5">
      <PageHeader
        eyebrow="Trust and safety"
        title="Chat reports"
        description="Buyers and vendors flag chats from the app. Read the last messages, decide, and leave a note. The reporter is not shown to the other side."
      />
      {notice ? <Notice tone="success">{notice}</Notice> : null}
      <StatGrid>
        <StatTile label={view === 'open' ? 'Waiting' : view === 'done' ? 'Closed' : 'All reports'} value={rows ? counts.total : '—'} loading={rows === undefined} />
        <StatTile label="Safety issues waiting" value={rows ? counts.urgent : '—'} tone={counts.urgent > 0 ? 'danger' : 'neutral'} hint="Threats and scams" loading={rows === undefined} />
      </StatGrid>
      <FilterChips
        label="Show"
        value={view}
        onChange={setView}
        options={[
          { value: 'open', label: 'Needs a decision' },
          { value: 'done', label: 'Closed' },
          { value: 'all', label: 'All' },
        ]}
      />
      {rows === undefined ? <LoadingRows rows={3} /> : null}
      {rows === null ? <ErrorState message="Could not load chat reports." onRetry={() => void load()} /> : null}
      {rows && rows.length === 0 ? <EmptyState title={view === 'open' ? 'No reports waiting' : 'Nothing here'} description="Reports from the buyer and vendor chat appear here." /> : null}
      <ul className="space-y-3">
        {(rows ?? []).map((r) => (
          <ReportCard
            key={r.id}
            row={r}
            open={openId === r.id}
            onToggle={() => setOpenId(openId === r.id ? null : r.id)}
            mayAct={mayAct}
            onChanged={(message) => {
              setNotice(message);
              void load();
            }}
          />
        ))}
      </ul>
    </div>
  );
}

function ReporterBlock({ row, mayOpen }: { row: ChatReportRow; mayOpen: boolean }) {
  const [contact, setContact] = useState<ReporterContact | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function reveal(_reason: string, note: string) {
    const db = adminBrowserClient();
    if (!db) return;
    const res = await adminRpc(db, 'admin_reveal_report_contact', { p_report_id: row.id, p_note: note });
    const parsed = reporterContactSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setProblem(viewerErrorText(res.error?.message));
    setProblem(null);
    setContact(parsed.data);
  }

  const name = row.reporter_business ?? row.reporter_name ?? 'No name on file';
  const facts: Array<[string, string]> = [
    ['Role', roleWord(row.reporter_role)],
    ['Joined', row.reporter_joined_at ? when(row.reporter_joined_at) : 'Unknown'],
    ['Reports sent', String(row.reporter_report_count)],
  ];
  return (
    <div className="rounded-xl border border-border/60 bg-surface-subtle px-3 py-3">
      <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Reported by</p>
      <p className="mt-1 text-sm font-extrabold text-foreground [overflow-wrap:anywhere]">
        {name}
        {row.reporter_business && row.reporter_name ? <span className="font-normal text-muted-foreground"> · {row.reporter_name}</span> : null}
      </p>
      <dl className="mt-2 grid gap-x-4 gap-y-1.5 text-sm sm:grid-cols-2">
        {facts.map(([label, value]) => (
          <div key={label} className="min-w-0">
            <dt className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">{label}</dt>
            <dd className="text-foreground [overflow-wrap:anywhere]">{value}</dd>
          </div>
        ))}
      </dl>
      {contact ? (
        <dl className="mt-2 grid gap-x-4 text-sm sm:grid-cols-2">
          <div><dt className="text-[11px] font-bold uppercase text-muted-foreground">Email</dt><dd className="[overflow-wrap:anywhere]">{contact.email ?? 'None'}</dd></div>
          <div><dt className="text-[11px] font-bold uppercase text-muted-foreground">Phone</dt><dd>{contact.phone ?? 'None'}</dd></div>
        </dl>
      ) : mayOpen ? (
        <OpenWithReason label="Show email and phone (recorded)" noteRequired onOpen={reveal} />
      ) : null}
      {problem ? <p className="mt-1 text-sm font-semibold text-danger" role="alert">{problem}</p> : null}
      {row.reporter_report_count > 3 ? (
        <p className="mt-2 text-xs font-semibold text-warning">This person has sent several reports. Check the pattern before deciding.</p>
      ) : null}
    </div>
  );
}

/** Who the report is about, and what staff can do about their chat. Every action needs a note and is recorded. */
export function ReportedPerson({ row, mayAct, onChanged }: { row: ChatReportRow; mayAct: boolean; onChanged: (message: string) => void }) {
  const [note, setNote] = useState('');
  const [days, setDays] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function act(action: PersonAction) {
    if (!note.trim()) return setError('Add a short note first. Only the team sees it.');
    const length = pauseDays(days);
    if (action === 'restrict' && !length.ok) return setError('Use between 1 and 90 days.');
    const db = adminBrowserClient();
    if (!db) return;
    setBusy(true);
    setError(null);
    const res = await adminRpc(db, 'admin_chat_report_action', { p_report_id: row.id, p_action: action, p_note: note.trim(), p_days: action === 'restrict' && length.ok ? length.days : null });
    setBusy(false);
    if (res.error) return setError(reportErrorText(res.error.message));
    setNote('');
    setDays('');
    onChanged(PERSON_ACTIONS[action].done);
  }

  const field = 'mt-1 w-full rounded-xl border border-border/70 bg-card px-3 py-2 text-sm placeholder:text-muted-foreground focus:border-orange-500/50 focus:outline-none focus:ring-2 focus:ring-orange-500/25';
  return (
    <section aria-label="The person reported" className="space-y-3 rounded-xl border border-border/60 bg-surface-subtle px-3 py-3">
      <div>
        <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">About</p>
        <p className="mt-1 text-sm font-extrabold text-foreground [overflow-wrap:anywhere]">{reportedName(row)} <span className="font-normal text-muted-foreground">· {roleWord(row.reported_role)}</span></p>
        <p className="mt-1 text-sm text-foreground">
          Blocked or reported by {row.people_count} {row.people_count === 1 ? 'person' : 'people'} · {row.warnings} {row.warnings === 1 ? 'warning' : 'warnings'} so far
        </p>
        {row.chat_paused_until ? <p className="mt-1 text-sm font-semibold text-warning">Chat paused until {when(row.chat_paused_until)}</p> : null}
      </div>
      {mayAct ? (
        <>
          <label className="block text-sm font-bold text-foreground">
            Note for the team <span className="font-normal text-muted-foreground">(needed; the person does not see it)</span>
            <input className={cn(field, 'min-h-11')} maxLength={500} value={note} onChange={(event) => setNote(event.target.value)} placeholder="Why?" />
          </label>
          {row.chat_paused_until ? null : (
            <label className="block text-sm font-bold text-foreground">
              Pause for how many days? <span className="font-normal text-muted-foreground">(empty: the usual length from settings)</span>
              <input className={cn(field, 'min-h-11 max-w-32')} inputMode="numeric" maxLength={2} value={days} onChange={(event) => setDays(event.target.value)} />
            </label>
          )}
          {error ? <p className="text-sm font-semibold text-danger" role="alert">{error}</p> : null}
          <div className="flex flex-wrap gap-2">
            {row.reported_has_account ? <Gate rpc="admin_chat_report_action"><Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void act('warn')}>{PERSON_ACTIONS.warn.label}</Button></Gate> : null}
            <Gate rpc="admin_chat_report_action"><Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void act(row.chat_paused_until ? 'lift' : 'restrict')}>{PERSON_ACTIONS[row.chat_paused_until ? 'lift' : 'restrict'].label}</Button></Gate>
          </div>
          <p className="text-xs text-muted-foreground">A pause stops their chat messages only. Bookings, payments and refunds continue.</p>
        </>
      ) : null}
    </section>
  );
}

function ReportCard({
  row,
  open,
  onToggle,
  mayAct,
  onChanged,
}: {
  row: ChatReportRow;
  open: boolean;
  onToggle: () => void;
  mayAct: boolean;
  onChanged: (message: string) => void;
}) {
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const waiting = row.status === 'open' || row.status === 'reviewing';
  const [opened, setOpened] = useState<OpenedReport | null>(null);
  const [problem, setProblem] = useState<string | null>(null);

  async function openMessages(reason: string, why: string) {
    const db = adminBrowserClient();
    if (!db) return;
    const res = await adminRpc(db, 'admin_open_chat_report', { p_report_id: row.id, p_reason_code: reason, p_note: why || null });
    const parsed = openedReportSchema.safeParse(res.data);
    if (res.error || !parsed.success) return setProblem(viewerErrorText(res.error?.message));
    setProblem(null);
    setOpened(parsed.data);
  }

  const set = async (status: ChatReportRow['status'], message: string) => {
    if ((status === 'resolved' || status === 'dismissed') && !note.trim()) {
      setError('Add a short note before closing a report. The reporter will see it.');
      return;
    }
    const db = adminBrowserClient();
    if (!db) return;
    setBusy(true);
    setError(null);
    const res = await adminRpc(db, 'admin_set_chat_report_status', { p_report_id: row.id, p_status: status, p_note: note.trim() || null });
    setBusy(false);
    if (res.error) {
      setError(reportErrorText(res.error.message));
      return;
    }
    setNote('');
    onChanged(message);
  };

  return (
    <li className={cn('overflow-hidden rounded-2xl border bg-card shadow-sm', urgent(row) && waiting ? 'border-danger/40' : 'border-border/70')}>
      <button
        type="button"
        onClick={onToggle}
        aria-expanded={open}
        className="flex min-h-14 w-full items-start gap-3 px-4 py-3 text-left transition hover:bg-surface-subtle focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-orange-500"
      >
        <div className="min-w-0 flex-1 space-y-1">
          <div className="flex flex-wrap items-center gap-1.5">
            <StatusBadge tone={STATUS_TONE[row.status]}>{STATUS_WORD[row.status]}</StatusBadge>
            <StatusBadge tone={urgent(row) || row.source === 'auto' ? 'danger' : 'neutral'}>{row.source === 'auto' ? 'Several people' : categoryLabel(row.category)}</StatusBadge>
            {row.source === 'whatsapp' ? <StatusBadge tone="neutral">From WhatsApp</StatusBadge> : null}
            {row.request_ref ? <span className="text-xs font-bold text-orange-text">{row.request_ref}</span> : null}
          </div>
          <p className="line-clamp-2 text-sm font-semibold text-foreground [overflow-wrap:anywhere]">{row.reason}</p>
          <p className="text-xs text-muted-foreground">
            {row.source === 'auto' ? `About ${reportedName(row)}` : `${row.reporter_business ?? row.reporter_name ?? roleWord(row.reporter_role)} reported`} · {when(row.created_at)}
          </p>
        </div>
        <span aria-hidden className={cn('mt-1 text-muted-foreground transition', open && 'rotate-180')}>
          ▾
        </span>
      </button>

      {open ? (
        <div className="space-y-4 border-t border-border/60 px-4 py-4">
          <RecordPeople id={row.conversation_id} />
          {row.source === 'auto' ? null : <ReporterBlock row={row} mayOpen={mayAct} />}
          {row.reported_known ? <ReportedPerson row={row} mayAct={mayAct} onChanged={onChanged} /> : null}
          {!opened && mayAct ? <OpenWithReason label="Show the messages (recorded)" initialReason="report" onOpen={openMessages} /> : null}
          {problem ? <p className="text-sm font-semibold text-danger" role="alert">{problem}</p> : null}
          {opened?.reported_message ? (
            <div className="rounded-xl border border-danger/30 bg-danger/5 px-3 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-danger">Message they flagged</p>
              <p className="mt-1 text-sm text-foreground [overflow-wrap:anywhere]">{opened.reported_message}</p>
            </div>
          ) : null}
          {row.conversation_kind === 'buyer_vendor' ? (
            <Link href={chatViewerHref(row.conversation_id, 'report', row.id)} className="inline-flex min-h-11 items-center text-sm font-bold underline">
              Open the full chat (recorded)
            </Link>
          ) : null}
          {opened ? (
          <div>
            <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Last messages in the chat</p>
            {opened.recent_messages.length === 0 ? (
              <p className="mt-1 text-sm text-muted-foreground">No messages.</p>
            ) : (
              <ul className="mt-2 space-y-2">
                {opened.recent_messages.map((m) => (
                  <li key={m.id} className="rounded-xl bg-surface-subtle px-3 py-2">
                    <p className="text-[11px] font-bold text-muted-foreground">
                      {speaker(m.role)} · {when(m.at)}
                    </p>
                    {showsText(m.body, m.photos) || m.photos.length === 0 ? (
                      <p className="mt-0.5 text-sm text-foreground [overflow-wrap:anywhere]">{m.body || '(no text)'}</p>
                    ) : null}
                    <AdminChatPhotos photos={m.photos} />
                  </li>
                ))}
              </ul>
            )}
          </div>
          ) : null}
          {row.request_id ? (
            <a href={`/requests/detail/?id=${encodeURIComponent(row.request_id)}`} className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text underline underline-offset-2">
              Open the request
            </a>
          ) : null}

          {waiting ? (
            mayAct ? (
              <div className="space-y-3 rounded-2xl border border-border/60 bg-surface-subtle p-3">
                <label htmlFor={`note-${row.id}`} className="text-sm font-bold text-foreground">
                  Your note <span className="font-normal text-muted-foreground">{row.source === 'auto' ? '(needed to close)' : '(needed to close; the reporter sees it)'}</span>
                </label>
                <textarea
                  id={`note-${row.id}`}
                  rows={2}
                  maxLength={500}
                  value={note}
                  onChange={(event) => setNote(event.target.value)}
                  placeholder="What did you check, and what did you decide?"
                  className="w-full resize-none rounded-xl border border-border/70 bg-card px-3 py-2 text-sm placeholder:text-muted-foreground focus:border-orange-500/50 focus:outline-none focus:ring-2 focus:ring-orange-500/25"
                />
                {error ? (
                  <p className="text-sm font-semibold text-danger" role="alert">
                    {error}
                  </p>
                ) : null}
                <div className="flex flex-wrap gap-2">
                  {row.status === 'open' ? (
                    <Gate rpc="admin_set_chat_report_status"><Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void set('reviewing', 'Marked as being reviewed.')}>
                      Start review
                    </Button></Gate>
                  ) : null}
                  <Gate rpc="admin_set_chat_report_status"><Button className="min-h-11" disabled={busy} onClick={() => void set('resolved', 'Report resolved.')}>
                    Resolve
                  </Button></Gate>
                  <Gate rpc="admin_set_chat_report_status"><Button variant="secondary" className="min-h-11" disabled={busy} onClick={() => void set('dismissed', 'Report dismissed.')}>
                    Dismiss
                  </Button></Gate>
                </div>
              </div>
            ) : (
              <Notice tone="info">Your role can read reports but not decide them.</Notice>
            )
          ) : (
            <div className="rounded-xl bg-surface-subtle px-3 py-2.5">
              <p className="text-[11px] font-bold uppercase tracking-wide text-muted-foreground">Decision{row.resolved_at ? ` · ${when(row.resolved_at)}` : ''}</p>
              <p className="mt-1 text-sm text-foreground [overflow-wrap:anywhere]">{row.resolution_note ?? 'No note.'}</p>
            </div>
          )}
        </div>
      ) : null}
    </li>
  );
}
