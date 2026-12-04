'use client';

import { useCallback, useEffect, useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import {
  createSupportTicket,
  listSupportTickets,
  type SupportTicketRow,
} from '../../lib/app/buyer-remote';

const FAQ_ITEMS = [
  {
    q: 'How long do quotes take?',
    a: 'Most Lekki requests receive first quotes within 1 to 2 hours during business hours.',
  },
  {
    q: 'How does an inspection visit work?',
    a: 'You pay the inspection visit fee on AskAlert first, receive a 4-digit check-in code for the vendor, and then approve or decline their itemised quote. If you approve, the visit fee is credited toward the job total.',
  },
  {
    q: 'Are my phone number and address private?',
    a: 'Yes. AskAlert masks contact details in chat until a booking is confirmed.',
  },
];

const CATEGORY_LABELS: Record<SupportTicketRow['category'], string> = {
  general: 'General question',
  request: 'My request or quotes',
  payment: 'Payment or receipt',
  vendor: 'Vendor issue',
  account: 'Account or sign-in',
};

export function HelpView() {
  const { user, supabaseConfigured } = useAuth();
  const [tickets, setTickets] = useState<SupportTicketRow[]>([]);
  const [category, setCategory] = useState<SupportTicketRow['category']>('general');
  const [subject, setSubject] = useState('');
  const [message, setMessage] = useState('');
  const [submitting, setSubmitting] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [notice, setNotice] = useState<string | null>(null);

  const load = useCallback(async () => {
    const client = authClient();
    if (!supabaseConfigured || !client || !user) return;
    const res = await listSupportTickets(client);
    if (res.ok) {
      setTickets(res.items);
    }
  }, [supabaseConfigured, user]);

  useEffect(() => {
    void load();
  }, [load]);

  const onSubmit = async (event: React.FormEvent) => {
    event.preventDefault();
    const client = authClient();
    if (!client || !user) {
      setError('Sign in to send a support message.');
      return;
    }
    setSubmitting(true);
    setError(null);
    setNotice(null);
    const res = await createSupportTicket(client, user.id, { category, subject, message });
    setSubmitting(false);
    if (!res.ok) {
      setError(res.error);
      return;
    }
    setTickets((prev) => [res.item, ...prev]);
    setSubject('');
    setMessage('');
    setNotice('Message sent to AskAlert support. We reply during Lagos business hours.');
  };

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Support</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Help and support</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Plain answers below, or send a note straight to our Lagos operations desk.
        </p>
      </div>

      <section aria-labelledby="faq-heading" className="space-y-3">
        <h2 id="faq-heading" className="text-base font-extrabold text-foreground">
          Common questions
        </h2>
        {FAQ_ITEMS.map((item) => (
          <details
            key={item.q}
            className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm"
          >
            <summary className="cursor-pointer text-sm font-bold text-foreground">
              {item.q}
            </summary>
            <p className="mt-2 text-sm text-muted-foreground">{item.a}</p>
          </details>
        ))}
      </section>

      <section aria-labelledby="ticket-heading">
        <h2 id="ticket-heading" className="text-base font-extrabold text-foreground">
          Message our team
        </h2>
        {notice ? (
          <p
            role="status"
            className="mt-3 rounded-2xl border border-orange-500/30 bg-orange-500/10 p-4 text-sm font-semibold text-foreground"
          >
            {notice}
          </p>
        ) : null}
        {error ? (
          <p className="mt-3 rounded-2xl border border-danger/30 bg-danger/5 p-4 text-sm text-danger">
            {error}
          </p>
        ) : null}

        <form
          onSubmit={(event) => void onSubmit(event)}
          className="mt-4 space-y-4 rounded-[1.5rem] border border-border/70 bg-card p-5 shadow-sm"
        >
          <div className="space-y-1.5">
            <label htmlFor="support-category" className="text-sm font-semibold text-foreground">
              Topic
            </label>
            <select
              id="support-category"
              value={category}
              onChange={(event) => setCategory(event.target.value as SupportTicketRow['category'])}
              className="min-h-11 w-full rounded-2xl border border-border bg-card-muted px-3.5 text-sm text-foreground"
            >
              {(Object.keys(CATEGORY_LABELS) as SupportTicketRow['category'][]).map((key) => (
                <option key={key} value={key}>
                  {CATEGORY_LABELS[key]}
                </option>
              ))}
            </select>
          </div>
          <Input
            label="Subject"
            value={subject}
            onChange={(event) => setSubject(event.target.value.slice(0, 160))}
            placeholder="Short summary of what you need help with"
          />
          <div className="space-y-1.5">
            <label htmlFor="support-message" className="text-sm font-semibold text-foreground">
              Message
            </label>
            <textarea
              id="support-message"
              rows={4}
              maxLength={2000}
              value={message}
              onChange={(event) => setMessage(event.target.value)}
              placeholder="Include your request reference if you have one."
              className="min-h-28 w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground"
            />
          </div>
          <Button type="submit" className="min-h-11" disabled={submitting}>
            {submitting ? 'Sending…' : 'Send message'}
          </Button>
        </form>
      </section>

      {tickets.length > 0 ? (
        <section aria-labelledby="past-tickets-heading" className="space-y-3">
          <h2 id="past-tickets-heading" className="text-base font-extrabold text-foreground">
            Your recent messages
          </h2>
          <ul className="space-y-3">
            {tickets.map((t) => (
              <li
                key={t.id}
                className="rounded-2xl border border-border/70 bg-card p-4 shadow-sm"
              >
                <div className="flex flex-wrap items-center justify-between gap-2">
                  <p className="text-sm font-bold text-foreground">{t.subject}</p>
                  <span className="rounded-full border border-border bg-card-muted px-2.5 py-0.5 text-xs font-bold capitalize text-foreground">
                    {t.status.replace('_', ' ')}
                  </span>
                </div>
                <p className="mt-1 text-sm text-muted-foreground">{t.message}</p>
              </li>
            ))}
          </ul>
        </section>
      ) : null}
    </div>
  );
}
