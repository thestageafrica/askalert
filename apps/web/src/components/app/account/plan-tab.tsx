'use client';

import { useEffect, useState } from 'react';
import { Button } from '@askalert/ui';
import { allowanceMeters, countdownLabel, loadPlanHub, statusBadge, type PlanHub } from '../../../lib/app/plan-hub';
import { authClient } from '../../../lib/auth/supabase-auth';
import { PANEL, StatusChip } from '../settings-parts';

const UNLIMITED = 100_000;
const WORDS: Record<string, string> = { 'Lead alerts': 'Leads left', Requests: 'Requests left', 'Chat messages': 'Chat messages left' };

/** The plan, how long it runs and what is left of it. Only reads. */
export function PlanSummary({ hub }: { hub: PlanHub }) {
  const meters = allowanceMeters(hub);
  // A plan that gives nothing is not a plan yet.
  if (!meters.some((m) => m.limit > 0)) return <p className="text-base font-extrabold text-foreground">No plan yet</p>;
  const badge = statusBadge(hub);
  return (
    <>
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <p className="break-words text-base font-extrabold text-foreground">{hub.current.name}</p>
          <p className="text-sm text-muted-foreground">{hub.current.ends_at ? countdownLabel(hub.current.ends_at) : 'No end date'}</p>
        </div>
        <StatusChip tone={badge === 'Active' ? 'good' : badge === 'Free' ? 'neutral' : 'warning'}>{badge}</StatusChip>
      </div>
      <dl className="mt-3 grid grid-cols-2 gap-2">
        {meters.map((m) => (
          <div key={m.label} className="rounded-xl bg-card-muted p-3">
            <dt className="text-xs text-muted-foreground">{WORDS[m.label] ?? m.label}</dt>
            <dd className="text-lg font-extrabold tabular-nums text-foreground">{m.limit >= UNLIMITED ? 'Unlimited' : Math.max(0, m.limit - m.used)}</dd>
          </div>
        ))}
      </dl>
    </>
  );
}

export function PlanTab({ audience, planPath }: { audience: 'buyer' | 'vendor'; planPath: string }) {
  const [hub, setHub] = useState<PlanHub | null | 'loading'>('loading');
  useEffect(() => {
    const client = authClient();
    if (!client) return setHub(null);
    void loadPlanHub(client, audience).then(setHub);
  }, [audience]);
  return (
    <section aria-label="Your plan" className={`${PANEL} p-4`}>
      <div className="min-h-28" aria-busy={hub === 'loading'}>
        {hub === 'loading' ? <div className="h-28 rounded-xl bg-card-muted motion-safe:animate-pulse" />
          : hub ? <PlanSummary hub={hub} /> : <p className="text-sm text-muted-foreground">Your plan could not be loaded. Open the plan page to try again.</p>}
      </div>
      <Button href={planPath} className="mt-4 min-h-11 w-full">Open plans and credits</Button>
    </section>
  );
}
