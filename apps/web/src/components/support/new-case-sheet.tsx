'use client';

import { useEffect, useMemo, useState, type FormEvent } from 'react';
import { Button, Sheet, cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  PHOTO_TYPES,
  addCasePhoto,
  listSupportMoney,
  moneyLabel,
  optionLabel,
  submitSupportCase,
  submitSupportTicket,
  type SupportMode,
  type SupportMoney,
  type SupportOption,
} from '../../lib/app/support-remote';
import { overMb, useAppLimit } from '../../lib/app/app-limits';
import { ChevronDownIcon, ImageIcon, XIcon } from './icons';

const TOPICS = [
  { value: 'payment', label: 'Payment', text: 'A charge, refund or payout.' },
  { value: 'booking', label: 'Request or booking', text: 'A question about a job.' },
  { value: 'dispute', label: 'Dispute', text: 'Something went wrong with a job.' },
  { value: 'account', label: 'My account', text: 'Sign-in, plan or details.' },
  { value: 'other', label: 'Something else', text: 'Anything you need.' },
] as const;
type Topic = (typeof TOPICS)[number]['value'];
const MAX_PHOTOS = 5;
const fieldClass =
  'min-h-11 w-full rounded-2xl border border-border bg-card-muted px-3.5 text-sm text-foreground placeholder:text-muted-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500';

function Field({ id, label, hint, error, children }: { id: string; label: string; hint?: string; error?: string | null; children: React.ReactNode }) {
  return (
    <div className="space-y-1.5">
      <label htmlFor={id} className="text-sm font-bold text-foreground">
        {label}
      </label>
      {children}
      {error ? (
        <p id={`${id}-error`} role="alert" className="text-xs font-semibold text-danger">
          {error}
        </p>
      ) : hint ? (
        <p className="text-xs text-muted-foreground">{hint}</p>
      ) : null}
    </div>
  );
}

export function NewCaseSheet({
  open,
  onOpenChange,
  mode,
  options,
  initialRequestId,
  onCreated,
}: {
  open: boolean;
  onOpenChange: (open: boolean) => void;
  mode: SupportMode;
  options: SupportOption[];
  initialRequestId: string | null;
  onCreated: (result: { id: string; kind: 'claim' | 'ticket'; payoutFrozen: boolean; photosFailed: number }) => void;
}) {
  const photoMb = useAppLimit('case_photo_mb');
  const [topic, setTopic] = useState<Topic>('payment');
  const [money, setMoney] = useState<SupportMoney[]>([]);
  const [moneyId, setMoneyId] = useState('');
  const type = topic === 'dispute' ? 'dispute' : 'support';
  const [requestId, setRequestId] = useState('');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [files, setFiles] = useState<File[]>([]);
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState<string | null>(null);
  const [touched, setTouched] = useState(false);

  useEffect(() => {
    if (!open || !initialRequestId) return;
    setRequestId(initialRequestId);
    setTopic('dispute');
  }, [open, initialRequestId]);
  useEffect(() => {
    const client = authClient();
    if (open && client) void listSupportMoney(client, mode).then(setMoney);
  }, [open, mode]);

  const previews = useMemo(() => files.map((file) => URL.createObjectURL(file)), [files]);
  useEffect(() => () => previews.forEach((url) => URL.revokeObjectURL(url)), [previews]);

  const chosen = options.find((o) => o.request_id === requestId) ?? null;
  const about = mode === 'vendor' ? 'lead or booking' : 'request';
  const errors = {
    request: type === 'dispute' && !requestId ? `Choose the ${about} this is about.` : null,
    subject: subject.trim().length < 3 ? 'Add a short subject, at least 3 characters.' : null,
    message: message.trim().length < 10 ? 'Tell us a little more, at least 10 characters.' : null,
  };
  const invalid = Boolean(errors.request || errors.subject || errors.message);

  const submit = async (event: FormEvent) => {
    event.preventDefault();
    setTouched(true);
    const client = authClient();
    if (!client) return setProblem('Sign in first.');
    if (invalid) return;
    setBusy(true);
    setProblem(null);
    const words = { mode, requestId: topic === 'account' || topic === 'other' ? null : requestId || null, subject: subject.trim(), message: message.trim() };
    const result =
      type === 'dispute'
        ? await submitSupportCase(client, { ...words, type, category: 'general' })
        : await submitSupportTicket(client, { ...words, category: topic, money: topic === 'payment' ? (money.find((m) => m.id === moneyId) ?? null) : null });
    if (!result.ok) {
      setBusy(false);
      return setProblem(result.error);
    }
    let photosFailed = 0;
    for (const file of files) {
      const added = await addCasePhoto(client, { kind: result.kind, id: result.id }, file);
      if (!added.ok) photosFailed += 1;
    }
    setBusy(false);
    setSubject('');
    setMessage('');
    setFiles([]);
    setRequestId('');
    setMoneyId('');
    setTouched(false);
    onCreated({ id: result.id, kind: result.kind, payoutFrozen: result.payoutFrozen, photosFailed });
  };

  return (
    <Sheet open={open} onOpenChange={onOpenChange} title="Get help" className="sm:max-w-xl">
      <form onSubmit={(e) => void submit(e)} noValidate className="space-y-5">
        <fieldset>
          <legend className="text-sm font-bold text-foreground">What is it about?</legend>
          <div className="mt-2 grid grid-cols-2 gap-2 sm:grid-cols-3">
            {TOPICS.map((choice) => (
              <button
                key={choice.value}
                type="button"
                aria-pressed={topic === choice.value}
                onClick={() => setTopic(choice.value)}
                className={cn(
                  'min-h-16 rounded-2xl border p-3 text-left transition focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
                  topic === choice.value ? 'border-orange-500 bg-orange-500/10' : 'border-border bg-card hover:border-orange-500/40',
                )}
              >
                <span className="block text-sm font-extrabold text-foreground">{choice.label}</span>
                <span className="mt-0.5 block text-xs text-muted-foreground">{choice.text}</span>
              </button>
            ))}
          </div>
        </fieldset>

        {topic === 'payment' && money.length > 0 ? (
          <Field id="case-money" label="Which payment? (optional)">
            <div className="relative">
              <select id="case-money" value={moneyId} onChange={(e) => setMoneyId(e.target.value)} className={cn(fieldClass, 'appearance-none pr-10')}>
                <option value="">Not about a particular one</option>
                {money.map((m) => (
                  <option key={m.id} value={m.id}>
                    {moneyLabel(m)}
                  </option>
                ))}
              </select>
              <ChevronDownIcon size={18} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
            </div>
          </Field>
        ) : null}

        {topic === 'account' || topic === 'other' ? null : (
        <Field
          id="case-request"
          label={type === 'dispute' ? `Which ${about} is it about?` : `Which ${about}? (optional)`}
          hint={options.length === 0 ? (mode === 'vendor' ? 'You have no leads or bookings yet.' : 'You have no requests yet.') : undefined}
          error={touched ? errors.request : null}
        >
          <div className="relative">
            <select
              id="case-request"
              value={requestId}
              onChange={(e) => setRequestId(e.target.value)}
              aria-invalid={touched && Boolean(errors.request)}
              aria-describedby={touched && errors.request ? 'case-request-error' : undefined}
              className={cn(fieldClass, 'appearance-none pr-10', touched && errors.request && 'border-danger')}
            >
              <option value="">{type === 'dispute' ? 'Choose one' : 'Not about a particular one'}</option>
              {options.map((o) => (
                <option key={o.request_id} value={o.request_id}>
                  {optionLabel(o, mode)}
                </option>
              ))}
            </select>
            <ChevronDownIcon size={18} className="pointer-events-none absolute right-3.5 top-1/2 -translate-y-1/2 text-muted-foreground" />
          </div>
        </Field>
        )}

        {type === 'dispute' && chosen?.booked ? (
          <p role="status" className="rounded-2xl border border-warning/50 bg-warning/10 p-3 text-xs text-foreground">
            <span className="font-extrabold">This is a live booking.</span>{' '}
            {mode === 'vendor' ? 'Your earnings on this job' : 'Payment to the vendor'} will be paused while AskAlert reviews your dispute.
          </p>
        ) : null}

        <Field id="case-subject" label="Subject" error={touched ? errors.subject : null}>
          <input
            id="case-subject"
            value={subject}
            maxLength={160}
            onChange={(e) => setSubject(e.target.value)}
            placeholder="A few words that sum it up"
            aria-invalid={touched && Boolean(errors.subject)}
            aria-describedby={touched && errors.subject ? 'case-subject-error' : undefined}
            className={cn(fieldClass, touched && errors.subject && 'border-danger')}
          />
        </Field>

        <Field
          id="case-message"
          label="What happened?"
          hint="Say what happened, when, and what would put it right. Phone numbers and links are hidden from the other side."
          error={touched ? errors.message : null}
        >
          <textarea
            id="case-message"
            rows={5}
            maxLength={2000}
            value={message}
            onChange={(e) => setMessage(e.target.value)}
            aria-invalid={touched && Boolean(errors.message)}
            aria-describedby={touched && errors.message ? 'case-message-error' : undefined}
            className={cn(fieldClass, 'min-h-32 py-2.5', touched && errors.message && 'border-danger')}
          />
          <p className="text-right text-[11px] tabular-nums text-muted-foreground">{message.length} / 2000</p>
        </Field>

        <div className="space-y-2">
          <p className="text-sm font-bold text-foreground">
            Photos <span className="font-normal text-muted-foreground">(optional, up to {MAX_PHOTOS})</span>
          </p>
          <div className="flex flex-wrap gap-2">
            {files.map((file, index) => (
              <div key={`${file.name}-${index}`} className="relative size-20 overflow-hidden rounded-xl border border-border">
                {/* eslint-disable-next-line @next/next/no-img-element -- local preview of a chosen file */}
                <img src={previews[index]} alt={`Photo ${index + 1}`} className="size-full object-cover" />
                <button
                  type="button"
                  aria-label={`Remove photo ${index + 1}`}
                  onClick={() => setFiles((prev) => prev.filter((_, i) => i !== index))}
                  className="absolute right-1 top-1 flex size-6 items-center justify-center rounded-full bg-navy-950/80 text-surface"
                >
                  <XIcon size={14} />
                </button>
              </div>
            ))}
            {files.length < MAX_PHOTOS ? (
              <label className="flex size-20 cursor-pointer flex-col items-center justify-center gap-1 rounded-xl border border-dashed border-border text-[11px] font-bold text-muted-foreground transition hover:border-orange-500/60 hover:text-foreground focus-within:ring-2 focus-within:ring-orange-500">
                <ImageIcon size={20} />
                Add photo
                <input
                  type="file"
                  multiple
                  accept={PHOTO_TYPES.join(',')}
                  className="sr-only"
                  onChange={(e) => {
                    const picked = Array.from(e.target.files ?? []).filter((f) => PHOTO_TYPES.includes(f.type) && !overMb(f.size, 'case_photo_mb'));
                    e.target.value = '';
                    setFiles((prev) => [...prev, ...picked].slice(0, MAX_PHOTOS));
                  }}
                />
              </label>
            ) : null}
          </div>
          <p className="text-xs text-muted-foreground">JPG, PNG or WebP{photoMb === null ? '' : `, up to ${photoMb} MB each`}. Only you and AskAlert can see them.</p>
        </div>

        {problem ? (
          <p role="alert" className="rounded-2xl bg-danger/10 p-3 text-sm font-semibold text-danger">
            {problem}
          </p>
        ) : null}

        <div className="sticky bottom-0 -mx-5 -mb-5 flex gap-2 border-t border-border/60 bg-card px-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] pt-3">
          <Button type="button" variant="ghost" className="min-h-11 flex-1 sm:flex-none" onClick={() => onOpenChange(false)}>
            Cancel
          </Button>
          <Button type="submit" className="min-h-11 flex-[2] sm:flex-none sm:px-8" loading={busy} loadingText="Sending…">
            {type === 'dispute' ? 'Open dispute' : 'Send message'}
          </Button>
        </div>
      </form>
    </Sheet>
  );
}
