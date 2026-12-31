'use client';

/** askalert.com/channel and askalert.com/community: straight on to WhatsApp, or a friendly page while there is no link. */
import { useEffect, useState } from 'react';
import Link from 'next/link';
import { Logo } from '@askalert/ui';
import { countClick, readLinks } from '../../lib/channel';

const BUTTON = 'flex min-h-12 w-full items-center justify-center rounded-full bg-orange-500 px-5 text-base font-extrabold text-navy-950 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500 focus-visible:ring-offset-2 focus-visible:ring-offset-background';

export function ChannelLanding({ kind }: { kind: 'channel' | 'community' }) {
  const [link, setLink] = useState<string | null | undefined>(undefined);
  useEffect(() => {
    let live = true;
    void readLinks().then((links) => {
      if (!live) return;
      const to = links[kind];
      setLink(to);
      if (!to) return;
      if (kind === 'channel') countClick(new URLSearchParams(window.location.search).get('src'));
      window.location.replace(to);
    });
    return () => { live = false; };
  }, [kind]);
  const name = kind === 'channel' ? 'Channel' : 'Community';
  return (
    <main className="flex min-h-screen flex-col items-center justify-center gap-6 bg-background p-5 text-foreground">
      <Logo className="h-10 w-auto" />
      <section role="status" className="w-full max-w-md space-y-4 rounded-3xl border border-border bg-surface p-6">
        <h1 className="text-2xl font-extrabold">{link === null ? `Our WhatsApp ${name} is not open yet` : `Opening our WhatsApp ${name}`}</h1>
        <p className="text-base text-muted-foreground">
          {link === null ? 'Please check again soon. You can still use AskAlert to find vendors and compare prices in Lagos.' : 'News and tips from AskAlert. WhatsApp opens in a moment.'}
        </p>
        {link ? <a href={link} rel="noopener noreferrer" className={BUTTON}>Open WhatsApp</a> : null}
        {link === null ? <Link href="/" className={BUTTON}>Go to AskAlert</Link> : null}
      </section>
    </main>
  );
}
