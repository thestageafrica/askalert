'use client';

/**
 * /newsletter/?i=<id>&t=<token>: the link in the confirmation email. The page asks before confirming (a button, not the page
 * load), so a mail scanner that opens links cannot confirm an address for someone.
 */
import Link from './site-link';
import { useEffect, useState } from 'react';
import { webBrowserClient } from '../../lib/supabase-browser';

type Outcome = 'ready' | 'busy' | 'confirmed' | 'already' | 'expired' | 'not_found' | 'failed' | 'missing';
const TEXT: Record<Outcome, [string, string]> = {
  ready: ['Confirm your email', 'Tap the button to start getting AskAlert news. We email rarely.'],
  busy: ['Confirming…', 'One moment.'],
  confirmed: ['You are subscribed', 'Thank you. Every email has a one-tap unsubscribe link.'],
  already: ['You are already subscribed', 'Nothing more to do.'],
  expired: ['This link has expired', 'Links work for 7 days. Sign up again from the box at the bottom of askalert.com.'],
  not_found: ['This link did not work', 'It may have been used already, or copied only in part.'],
  failed: ['That did not go through', 'Please try again in a minute.'],
  missing: ['This link did not work', 'Open the link from the email again.'],
};

export function NewsletterConfirm() {
  const [outcome, setOutcome] = useState<Outcome>('ready');
  const [params, setParams] = useState<{ i: string; t: string } | null>(null);
  useEffect(() => {
    const q = new URLSearchParams(window.location.search);
    const i = q.get('i') ?? '';
    const t = q.get('t') ?? '';
    if (!i || !t) setOutcome('missing');
    else setParams({ i, t });
  }, []);

  async function confirm() {
    const client = webBrowserClient();
    if (!client || !params) return setOutcome('failed');
    setOutcome('busy');
    const { data, error } = await client.functions.invoke('newsletter', { body: { action: 'confirm', id: params.i, token: params.t } });
    const code = (data as { code?: string } | null)?.code;
    setOutcome(error ? 'failed' : code === 'confirmed' || code === 'already' || code === 'expired' || code === 'not_found' ? code : 'failed');
  }

  const [title, body] = TEXT[outcome];
  return (
    <main id="main" className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-[1.5rem] border border-border/60 bg-card p-6 text-center">
        <h1 className="text-xl font-extrabold text-foreground">{title}</h1>
        <p role="status" aria-live="polite" className="mt-3 text-sm text-muted-foreground">{body}</p>
        {outcome === 'ready' ? (
          <button type="button" onClick={() => void confirm()} className="mt-5 inline-flex min-h-12 items-center justify-center rounded-full bg-orange-500 px-6 text-sm font-extrabold text-navy-900">Confirm my email</button>
        ) : (
          <Link href="/" className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full border border-border px-6 text-sm font-bold text-foreground">Back to AskAlert</Link>
        )}
      </div>
    </main>
  );
}
