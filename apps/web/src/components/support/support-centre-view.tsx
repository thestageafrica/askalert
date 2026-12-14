'use client';

import { useCallback, useEffect, useState, type FormEvent } from 'react';
import { useSearchParams } from 'next/navigation';
import { Button, Input, cn } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  CASE_STATUS_LABEL,
  PHOTO_TYPES,
  addCasePhoto,
  canReply,
  casePhotoUrl,
  listSupportCases,
  listSupportOptions,
  optionLabel,
  replyToCase,
  submitSupportCase,
  type CaseType,
  type SupportCase,
  type SupportMode,
  type SupportOption,
} from '../../lib/app/support-remote';
import { EmptyState } from '../app/empty-state';

const fieldClass = 'min-h-11 w-full rounded-2xl border border-border bg-card-muted px-3.5 text-sm text-foreground';

const TOPICS = [
  { value: 'general', label: 'General question' },
  { value: 'request', label: 'A request or job' },
  { value: 'payment', label: 'Payments' },
  { value: 'vendor', label: 'Vendor account or vendors' },
  { value: 'account', label: 'My account' },
];

function when(iso: string): string {
  return new Date(iso).toLocaleString('en-NG', { dateStyle: 'medium', timeStyle: 'short', timeZone: 'Africa/Lagos' });
}

export function SupportCentreView({ mode }: { mode: SupportMode }) {
  const { user, supabaseConfigured } = useAuth();
  const params = useSearchParams();
  const openId = params.get('case');
  const wantsNew = params.get('new') === '1';
  const [cases, setCases] = useState<SupportCase[] | null>(null);
  const [options, setOptions] = useState<SupportOption[]>([]);
  const [loading, setLoading] = useState(true);
  const [showForm, setShowForm] = useState(wantsNew);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) {
      setCases([]);
      setLoading(false);
      return;
    }
    const [nextCases, nextOptions] = await Promise.all([listSupportCases(client, mode), listSupportOptions(client, mode)]);
    setCases(nextCases);
    setOptions(nextOptions ?? []);
    setLoading(false);
  }, [supabaseConfigured, user, mode]);

  useEffect(() => {
    void load();
  }, [load]);

  useEffect(() => {
    if (wantsNew) setShowForm(true);
  }, [wantsNew]);

  return (
    <div className="mx-auto max-w-3xl">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-3xl font-extrabold tracking-tight">Dispute/Support</h1>
          <p className="mt-2 text-sm text-muted-foreground">
            {mode === 'vendor'
              ? 'Report a problem with a lead or booking, or ask our team for help.'
              : 'Report a problem with a request or booking, or ask our team for help.'}
          </p>
        </div>
        <Button className="min-h-11" onClick={() => setShowForm((v) => !v)}>
          {showForm ? 'Close form' : 'New request'}
        </Button>
      </div>

      {notice ? (
        <p role="status" className="mt-5 rounded-2xl border border-orange-500/30 bg-orange-500/10 p-4 text-sm font-semibold text-foreground">
          {notice}
        </p>
      ) : null}

      {showForm ? (
        <NewCaseForm
          mode={mode}
          options={options}
          onSent={(message) => {
            setShowForm(false);
            setNotice(message);
            void load();
          }}
        />
      ) : null}

      <div className="mt-6">
        {loading ? (
          <div className="h-24 animate-pulse rounded-2xl bg-card-muted" aria-busy="true" />
        ) : cases === null ? (
          <div className="rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
            <p>We could not load your cases.</p>
            <Button variant="secondary" className="mt-3 min-h-11" onClick={() => void load()}>
              Try again
            </Button>
          </div>
        ) : cases.length === 0 ? (
          <EmptyState title="Nothing raised yet" description="Tap New request if something has gone wrong or you need help." />
        ) : (
          <ul className="space-y-3">
            {cases.map((item) => (
              <CaseCard key={item.id} item={item} startOpen={item.id === openId} onChanged={load} />
            ))}
          </ul>
        )}
      </div>
    </div>
  );
}

function NewCaseForm({
  mode,
  options,
  onSent,
}: {
  mode: SupportMode;
  options: SupportOption[];
  onSent: (notice: string) => void;
}) {
  const [type, setType] = useState<CaseType>('dispute');
  const [requestId, setRequestId] = useState('');
  const [category, setCategory] = useState('general');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const about = mode === 'vendor' ? 'Lead or booking' : 'Request';

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    const client = authClient();
    if (!client) {
      setError('Sign in first.');
      return;
    }
    if (type === 'dispute' && !requestId) {
      setError('Choose what the dispute is about.');
      return;
    }
    setBusy(true);
    setError(null);
    const result = await submitSupportCase(client, {
      mode,
      type,
      requestId: requestId || null,
      category,
      subject,
      message,
    });
    setBusy(false);
    if (!result.ok) {
      setError(result.error);
      return;
    }
    onSent(
      type === 'support'
        ? 'Sent. Our team will reply here.'
        : result.payoutFrozen
          ? `Dispute opened. ${mode === 'vendor' ? 'Your earnings on this job are' : 'Payment to the vendor is'} paused while our team reviews it. You can add photos below.`
          : 'Dispute opened. Our team will reply here. You can add photos below.',
    );
  };

  return (
    <form onSubmit={(e) => void submit(e)} className="mt-6 space-y-4 rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm">
      <fieldset>
        <legend className="text-sm font-semibold text-foreground">What do you need?</legend>
        <div className="mt-2 grid grid-cols-2 gap-2">
          {(
            [
              { value: 'dispute', label: 'Dispute' },
              { value: 'support', label: 'General support' },
            ] as const
          ).map((choice) => (
            <button
              key={choice.value}
              type="button"
              aria-pressed={type === choice.value}
              onClick={() => setType(choice.value)}
              className={cn(
                'min-h-11 rounded-2xl border text-sm font-bold transition',
                type === choice.value ? 'border-navy-950 bg-navy-950 text-surface' : 'border-border bg-card-muted text-foreground',
              )}
            >
              {choice.label}
            </button>
          ))}
        </div>
      </fieldset>

      {type === 'support' ? (
        <div className="space-y-1.5">
          <label htmlFor="case-topic" className="text-sm font-semibold text-foreground">
            Topic
          </label>
          <select id="case-topic" value={category} onChange={(e) => setCategory(e.target.value)} className={fieldClass}>
            {TOPICS.map((t) => (
              <option key={t.value} value={t.value}>
                {t.label}
              </option>
            ))}
          </select>
        </div>
      ) : null}

      <div className="space-y-1.5">
        <label htmlFor="case-request" className="text-sm font-semibold text-foreground">
          {type === 'dispute' ? `${about} in dispute` : `${about} (optional)`}
        </label>
        <select id="case-request" value={requestId} onChange={(e) => setRequestId(e.target.value)} className={fieldClass}>
          <option value="">{type === 'dispute' ? 'Choose one' : 'Not about a particular one'}</option>
          {options.map((o) => (
            <option key={o.request_id} value={o.request_id}>
              {optionLabel(o, mode)}
            </option>
          ))}
        </select>
        {options.length === 0 ? (
          <p className="text-xs text-muted-foreground">
            {mode === 'vendor' ? 'You have no leads or bookings yet.' : 'You have no requests yet.'}
          </p>
        ) : null}
      </div>

      <Input label="Subject" value={subject} onChange={(e) => setSubject(e.target.value.slice(0, 160))} placeholder="Short summary" />

      <div className="space-y-1.5">
        <label htmlFor="case-message" className="text-sm font-semibold text-foreground">
          Details
        </label>
        <textarea
          id="case-message"
          rows={4}
          maxLength={2000}
          value={message}
          onChange={(e) => setMessage(e.target.value)}
          placeholder="What happened, when, and what would put it right."
          className="min-h-28 w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground"
        />
      </div>

      {error ? (
        <p role="alert" className="text-sm text-danger">
          {error}
        </p>
      ) : null}
      <Button type="submit" className="min-h-11" loading={busy}>
        Send
      </Button>
    </form>
  );
}

function CaseCard({ item, startOpen, onChanged }: { item: SupportCase; startOpen: boolean; onChanged: () => Promise<void> }) {
  const [open, setOpen] = useState(startOpen);
  const [body, setBody] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  const run = async (action: () => Promise<{ ok: true } | { ok: false; error: string }>) => {
    setBusy(true);
    setError(null);
    const result = await action();
    if (!result.ok) setError(result.error);
    else await onChanged();
    setBusy(false);
    return result.ok;
  };

  const send = async (event: FormEvent) => {
    event.preventDefault();
    const client = authClient();
    if (!client || !body.trim()) return;
    if (await run(() => replyToCase(client, item, body))) setBody('');
  };

  return (
    <li className="rounded-[1.5rem] border border-border/70 bg-card shadow-sm">
      <button type="button" aria-expanded={open} onClick={() => setOpen((v) => !v)} className="min-h-11 w-full p-5 text-left">
        <span className="flex flex-wrap items-center justify-between gap-2">
          <span className="text-xs font-bold uppercase tracking-wide text-muted-foreground">
            {item.kind === 'claim' ? 'Dispute' : 'Support'}
            {item.job_ref ? ` · ${item.job_ref}` : ''}
          </span>
          <span className="rounded-full border border-border bg-card-muted px-2.5 py-0.5 text-xs font-bold text-foreground">
            {CASE_STATUS_LABEL[item.status]}
          </span>
        </span>
        <span className="mt-2 block text-sm font-extrabold text-foreground">{item.subject || item.job_title || 'Reported issue'}</span>
        <span className="mt-1 block text-xs text-muted-foreground">
          {when(item.created_at)}
          {item.messages.length ? ` · ${item.messages.length} ${item.messages.length === 1 ? 'reply' : 'replies'}` : ''}
        </span>
      </button>

      {open ? (
        <div className="space-y-3 border-t border-border/60 p-5">
          {item.job_title ? <p className="text-xs font-semibold text-muted-foreground">About: {item.job_title}</p> : null}
          <p className="whitespace-pre-line text-sm text-foreground">{item.message}</p>
          {item.resolution_note ? (
            <p className="rounded-xl bg-card-muted px-3 py-2 text-xs text-foreground">
              <span className="font-bold">Decision:</span> {item.resolution_note}
            </p>
          ) : null}

          {item.messages.length ? (
            <ul className="space-y-2">
              {item.messages.map((m) => (
                <li
                  key={m.id}
                  className={cn('max-w-[85%] rounded-2xl px-3 py-2 text-sm', m.mine ? 'ml-auto bg-orange-500/10' : 'bg-card-muted')}
                >
                  <p className="text-[11px] font-bold text-muted-foreground">
                    {m.mine ? 'You' : m.role === 'admin' ? 'AskAlert' : m.role === 'vendor' ? 'Vendor' : 'Buyer'} · {when(m.created_at)}
                  </p>
                  <p className="mt-0.5 whitespace-pre-line text-foreground">{m.body}</p>
                </li>
              ))}
            </ul>
          ) : null}

          {item.photos.length ? (
            <ul className="flex flex-wrap gap-2">
              {item.photos.map((p, index) => (
                <li key={p.id}>
                  <PhotoButton path={p.path} status={p.status} label={`Photo ${index + 1}`} />
                </li>
              ))}
            </ul>
          ) : null}

          {error ? (
            <p role="alert" className="text-sm text-danger">
              {error}
            </p>
          ) : null}

          {canReply(item) ? (
            <form onSubmit={(e) => void send(e)} className="space-y-2">
              <label htmlFor={`reply-${item.id}`} className="text-sm font-semibold text-foreground">
                Reply
              </label>
              <textarea
                id={`reply-${item.id}`}
                rows={2}
                maxLength={2000}
                value={body}
                onChange={(e) => setBody(e.target.value)}
                className="w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm text-foreground"
              />
              <div className="flex flex-wrap items-center gap-2">
                <Button type="submit" className="min-h-11" loading={busy} disabled={body.trim().length < 2}>
                  Send reply
                </Button>
                <label className="inline-flex min-h-11 cursor-pointer items-center rounded-full border border-border px-4 text-sm font-bold text-foreground focus-within:ring-2 focus-within:ring-orange-500">
                  Add photo
                  <input
                    type="file"
                    accept={PHOTO_TYPES.join(',')}
                    className="sr-only"
                    disabled={busy}
                    onChange={(e) => {
                      const file = e.target.files?.[0];
                      e.target.value = '';
                      const client = authClient();
                      if (file && client) void run(() => addCasePhoto(client, item, file));
                    }}
                  />
                </label>
              </div>
              <p className="text-xs text-muted-foreground">Photos are seen only by you and AskAlert.</p>
            </form>
          ) : null}
        </div>
      ) : null}
    </li>
  );
}

function PhotoButton({ path, status, label }: { path: string; status: SupportCase['photos'][number]['status']; label: string }) {
  const [problem, setProblem] = useState(false);
  if (status === 'scanning') return <span className="text-xs text-muted-foreground">{label}: being checked</span>;
  if (status === 'rejected') return <span className="text-xs text-danger">{label}: not accepted</span>;
  return (
    <button
      type="button"
      className="min-h-11 rounded-full border border-border px-4 text-sm font-semibold text-foreground"
      onClick={async () => {
        const client = authClient();
        const url = client ? await casePhotoUrl(client, path) : null;
        setProblem(!url);
        if (url) window.location.assign(url);
      }}
    >
      {problem ? `${label}: could not open` : `View ${label.toLowerCase()}`}
    </button>
  );
}
