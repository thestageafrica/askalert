'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { confirmUnsubscribe, settingsPath, PREF_GROUPS, type UnsubscribeOutcome } from '../../lib/notifications/prefs';

export function UnsubscribeView() {
  const [outcome, setOutcome] = useState<UnsubscribeOutcome | 'working'>('working');

  useEffect(() => {
    const token = new URLSearchParams(window.location.search).get('t') ?? '';
    void confirmUnsubscribe(token, process.env.NEXT_PUBLIC_SUPABASE_URL ?? '').then(setOutcome);
  }, []);

  const group = outcome !== 'working' && outcome.ok ? PREF_GROUPS.find((g) => g.key === outcome.group) : undefined;

  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-[1.5rem] border border-border/60 bg-card p-6 text-center">
        <h1 className="text-xl font-extrabold text-foreground">
          {outcome === 'working' ? 'Updating your emails…' : outcome.ok ? 'You are unsubscribed' : 'This link did not work'}
        </h1>
        <p role="status" aria-live="polite" className="mt-3 text-sm text-muted-foreground">
          {outcome === 'working' ? 'One moment.' : null}
          {outcome !== 'working' && outcome.ok && group
            ? `You will no longer get "${group.label[outcome.mode]}" emails in ${outcome.mode} mode. Other emails are not affected.`
            : null}
          {outcome !== 'working' && outcome.ok && outcome.group === 'newsletter' ? 'You will no longer get the AskAlert newsletter. If you have an account, its emails are not affected.' : null}
          {outcome !== 'working' && outcome.ok && outcome.group === 'offers' ? 'You will no longer get offers and news by email. Emails about your account are not affected.' : null}
          {outcome !== 'working' && !outcome.ok && outcome.reason === 'expired' ? 'This link has expired. Open your notification settings to change your emails.' : null}
          {outcome !== 'working' && !outcome.ok && outcome.reason === 'invalid' ? 'This link is not valid. Open your notification settings to change your emails.' : null}
          {outcome !== 'working' && !outcome.ok && outcome.reason === 'failed' ? 'We could not save that just now. Try the link again, or open your notification settings.' : null}
        </p>
        <Link
          href={outcome !== 'working' && outcome.ok ? (outcome.group === 'newsletter' ? '/' : settingsPath(outcome.mode)) : '/app/notifications/settings/'}
          className="mt-5 inline-flex min-h-11 items-center justify-center rounded-full bg-orange-500 px-6 text-sm font-bold text-navy-900"
        >
          {outcome !== 'working' && outcome.ok && outcome.group === 'newsletter' ? 'Back to AskAlert' : 'Notification settings'}
        </Link>
      </div>
    </main>
  );
}
