'use client';

import Link from 'next/link';
import { useEffect, useState } from 'react';
import { loadLeaving, tapAnnouncement, type Leaving } from '../../lib/app/announcements';
import { useAuth } from '../../lib/auth/auth-provider';

/** The step before another site. It opens only a link that staff put in an announcement; an address in the page's own link is ignored. */
export function LeavingView() {
  const { user, ready } = useAuth();
  const [link, setLink] = useState<Leaving | null>(null);
  useEffect(() => {
    if (!ready) return;
    const id = new URLSearchParams(window.location.search).get('a') ?? '';
    if (!user || !/^[0-9a-f-]{36}$/.test(id)) { setLink({ found: false }); return; }
    void tapAnnouncement(id, 'clicked');
    void loadLeaving(id).then((next) => {
      if (next.found && next.known) window.location.replace(next.url);
      else setLink(next);
    });
  }, [user, ready]);
  return (
    <main className="mx-auto flex min-h-[70vh] w-full max-w-md flex-col justify-center px-4 py-10">
      <div className="rounded-[1.5rem] border border-border/60 bg-card p-6 text-center">
        <h1 className="text-xl font-extrabold text-foreground">{!link ? 'One moment…' : link.found ? 'You are leaving AskAlert' : 'This link does not work any more'}</h1>
        {link?.found ? (
          <>
            <p className="mt-3 break-words text-sm text-muted-foreground">The link opens <strong className="text-foreground">{link.site}</strong>. That site is not ours. Never type your AskAlert password there.</p>
            <a href={link.url} rel="noopener noreferrer nofollow" className="mt-5 flex min-h-12 items-center justify-center rounded-2xl bg-orange-500 px-6 text-sm font-bold text-navy-900">Continue</a>
          </>
        ) : null}
        {link ? <Link href="/app/" className="mt-2 inline-flex min-h-11 items-center justify-center px-4 text-sm font-semibold text-muted-foreground">Back to AskAlert</Link> : null}
      </div>
    </main>
  );
}
