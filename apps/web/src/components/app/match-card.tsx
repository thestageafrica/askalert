'use client';

import { useEffect, useState } from 'react';
import { z } from 'zod';
import type { SupabaseClient } from '@supabase/supabase-js';
import { Button } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';

const stateSchema = z.object({ state: z.enum(['hidden', 'offer', 'asked']) });
type State = z.infer<typeof stateSchema>['state'];

/** After a long wait with no price, the buyer can ask staff to find a vendor. Shows nothing until the server says so. */
export function MatchCard({ requestId }: { requestId: string }) {
  const [state, setState] = useState<State>('hidden');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [problem, setProblem] = useState(false);
  useEffect(() => {
    let live = true;
    const client = authClient() as unknown as SupabaseClient | null;
    void client?.rpc('buyer_match_state', { p_request: requestId }).then(({ data }) => {
      const parsed = stateSchema.safeParse(data);
      if (live && parsed.success) setState(parsed.data.state);
    });
    return () => {
      live = false;
    };
  }, [requestId]);
  const ask = async () => {
    const client = authClient() as unknown as SupabaseClient | null;
    if (!client) return;
    setBusy(true);
    setProblem(false);
    const { data } = await client.rpc('buyer_ask_match', { p_request: requestId, p_note: note.trim() || null });
    const parsed = stateSchema.safeParse(data);
    setBusy(false);
    if (parsed.success) setState(parsed.data.state);
    else setProblem(true);
  };
  if (state === 'hidden') return null;
  return (
    <section aria-live="polite" className="space-y-3 rounded-[1.5rem] border border-orange-500/40 bg-card p-4 shadow-sm">
      {state === 'asked' ? (
        <>
          <h2 className="text-base font-extrabold text-foreground">Manual match requested</h2>
          <p className="text-sm text-muted-foreground">Our team is looking for a vendor for you. You get a notification when one is asked.</p>
        </>
      ) : (
        <>
          <h2 className="text-base font-extrabold text-foreground">Not hearing back?</h2>
          <p className="text-sm text-muted-foreground">Ask our team to match you with a vendor.</p>
          <label className="block text-sm font-semibold text-foreground">
            Anything we should know? (optional)
            <textarea value={note} maxLength={300} rows={2} onChange={(event) => setNote(event.target.value)}
              className="mt-1 w-full rounded-xl border border-border bg-background px-3 py-2 text-base font-normal text-foreground focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500" />
          </label>
          {problem ? <p role="alert" className="text-sm font-semibold text-foreground">We could not send that. Try again.</p> : null}
          <Button type="button" className="min-h-11 w-full" loading={busy} onClick={() => void ask()}>Ask our team to match me</Button>
        </>
      )}
    </section>
  );
}
