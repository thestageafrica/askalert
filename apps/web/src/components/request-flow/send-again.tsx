'use client';

import { useSearchParams } from 'next/navigation';
import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { AppHeader } from '../app/app-header';
import { NewRequestFlow } from '../app/new-request-flow';
import { getRemoteBuyerRequest } from '../../lib/app/buyer-remote';
import type { AppRequest } from '../../lib/app/types';
import { useAuth } from '../../lib/auth/auth-provider';
import { authClient } from '../../lib/auth/supabase-auth';

/** /app/new/again/?id=<request>: the same request, with a new date. The server only gives a buyer their own requests. */
export function SendAgain() {
  const id = useSearchParams().get('id') ?? '';
  const { ready, user } = useAuth();
  const [turn, setTurn] = useState(0);
  const [found, setFound] = useState<{ request: AppRequest } | { error: string } | null>(null);
  useEffect(() => {
    if (!ready) return;
    const client = authClient();
    if (!id || !client || !user) {
      setFound({ error: 'We cannot find that request.' });
      return;
    }
    let live = true;
    setFound(null);
    void getRemoteBuyerRequest(client, id).then((res) => {
      if (live) setFound(res.ok ? { request: res.request } : { error: res.error });
    });
    return () => {
      live = false;
    };
  }, [id, ready, user, turn]);

  if (found && 'request' in found) return <NewRequestFlow key={id} categorySlug={found.request.categorySlug} again={found.request} />;
  if (!found) {
    return (
      <div className="py-4" aria-busy="true">
        <AppHeader title="Send it again" subtitle="Getting your last request." />
        <div className="mt-6 h-40 rounded-2xl bg-card-muted motion-safe:animate-pulse" />
      </div>
    );
  }
  return (
    <div className="py-4">
      <AppHeader title="Send it again" />
      <div role="alert" className="mt-6 space-y-3 rounded-2xl border border-dashed border-border bg-card p-5 text-center">
        <p className="text-sm text-foreground">{found.error}</p>
        <div className="flex flex-wrap justify-center gap-2">
          <Button type="button" onClick={() => setTurn((n) => n + 1)}>Try again</Button>
          <Button href="/app/new/" variant="secondary">Start a new request</Button>
        </div>
      </div>
    </div>
  );
}
