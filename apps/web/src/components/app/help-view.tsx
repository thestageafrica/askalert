'use client';

import { MyId } from './my-id';
import { ChannelLink } from '../public/channel-link';
import { Button } from '@askalert/ui';
import Link from 'next/link';
import { useEffect, useState } from 'react';
import { useAuth } from '../../lib/auth/auth-provider';
import { useMode } from '../../lib/auth/mode-provider';
import { authClient } from '../../lib/auth/supabase-auth';
import { listSupportCases, type SupportCase, type SupportMode } from '../../lib/app/support-remote';
import { caseChip, isOpenCase, lastActivityAt, relativeTime } from '../../lib/app/support-view';
import { StatusBadge } from '../support/status-badge';

const FAQ_ITEMS = [
  {
    q: 'How long do quotes take?',
    a: 'It depends on the job and the time of day. We tell you as soon as a price arrives, so you do not have to wait on the page.',
  },
  {
    q: 'How does an inspection visit work?',
    a: 'You pay the inspection visit fee on AskAlert first, receive a 4-digit check-in code for the vendor, and then approve or decline their itemised quote. If you approve, the visit fee is credited toward the job total.',
  },
  {
    q: 'Are my phone number and address private?',
    a: 'Yes. AskAlert masks contact details in chat until payment. Once a booking is paid, phone numbers can be shared; emails, handles and links stay hidden.',
  },
];

export function HelpView() {
  const { mode } = useMode();

  return (
    <div className="mx-auto max-w-3xl space-y-8">
      <div>
        <p className="text-xs font-bold uppercase tracking-wide text-orange-text">Support</p>
        <h1 className="mt-1 text-3xl font-extrabold tracking-tight">Help and support</h1>
        <p className="mt-2 text-sm text-muted-foreground">
          Plain answers below. For anything else, write to us. A person on our Lagos team reads it.
        </p>
        <Button className="mt-4 min-h-11" href={mode === 'vendor' ? '/vendor/disputes/?new=1' : '/app/disputes/?new=1'}>
          Get help
        </Button>
      </div>
      <MyId />

      <YourMessages mode={mode === 'vendor' ? 'vendor' : 'buyer'} />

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

      <ChannelLink src="website" className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text underline underline-offset-2">Follow our WhatsApp Channel for news and tips from AskAlert</ChannelLink>
    </div>
  );
}

/** What is open now, newest first, with a mark on anything not read yet. */
export function MessageRows({ items, mode, now }: { items: readonly SupportCase[]; mode: SupportMode; now: number }) {
  const base = mode === 'vendor' ? '/vendor/disputes/' : '/app/disputes/';
  return (
    <section aria-labelledby="your-messages" className="space-y-3">
      <div className="flex items-center justify-between gap-3">
        <h2 id="your-messages" className="text-base font-extrabold text-foreground">
          Your messages
        </h2>
        <Link href={base} className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text">
          See all
        </Link>
      </div>
      <ul className="space-y-2">
        {items.map((item) => (
          <li key={item.id}>
            <Link
              href={`${base}?case=${item.id}`}
              className="flex min-h-14 items-center justify-between gap-3 rounded-2xl border border-border/70 bg-card px-4 py-3 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            >
              <span className="min-w-0">
                <span className="block truncate text-sm font-extrabold text-foreground">{item.subject || item.job_title || 'Reported issue'}</span>
                <span className="block text-xs text-muted-foreground">
                  {item.unread ? 'New reply · ' : ''}
                  {relativeTime(lastActivityAt(item), now)}
                </span>
              </span>
              <StatusBadge status={caseChip(item)} />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}

function YourMessages({ mode }: { mode: SupportMode }) {
  const { user } = useAuth();
  const [items, setItems] = useState<SupportCase[]>([]);
  const [now, setNow] = useState(0);
  useEffect(() => {
    const client = authClient();
    if (!client || !user) return;
    let live = true;
    void listSupportCases(client, mode).then((cases) => {
      if (!live) return;
      setNow(Date.now());
      setItems((cases ?? []).filter((c) => isOpenCase(c) || c.unread).sort((a, b) => Date.parse(lastActivityAt(b)) - Date.parse(lastActivityAt(a))).slice(0, 3));
    });
    return () => {
      live = false;
    };
  }, [user, mode]);
  return items.length > 0 ? <MessageRows items={items} mode={mode} now={now} /> : null;
}
