'use client';

import { useCallback, useEffect, useState } from 'react';
import { loadAccountState, pauseDay, type AccountState } from '../../lib/auth/account-state';
import { AppealForm, AppealResult } from './account-stopped';

/** On the account page: what is paused, until when, and the way to ask again. Shows nothing when nothing is paused. */
export function PausedFeatures() {
  const [state, setState] = useState<AccountState | null>(null);
  const [asking, setAsking] = useState<string | null>(null);
  const load = useCallback(() => loadAccountState().then(setState), []);
  useEffect(() => { void load(); }, [load]);
  if (!state || state.restrictions.length === 0) return null;
  const cases = [...new Map(state.restrictions.map((r) => [r.case_id, r])).values()];
  return (
    <section id="paused" aria-labelledby="paused-title" className="rounded-2xl border border-warning bg-warning/10 p-4">
      <h2 id="paused-title" className="text-base font-extrabold text-foreground">Paused on your account</h2>
      <ul className="mt-3 space-y-4">
        {cases.map((one) => (
          <li key={one.case_id} className="space-y-2">
            <p className="text-sm font-semibold text-foreground">{state.restrictions.filter((r) => r.case_id === one.case_id).map((r) => r.name).join(', ')}</p>
            <p className="text-sm text-muted-foreground">Until {pauseDay(one.until)}. Reason: {one.reason}.</p>
            {one.appeal ? <AppealResult appeal={one.appeal} />
              : asking === one.case_id ? <AppealForm caseId={one.case_id} longest={state.appeal_text} photosMax={state.appeal_photos} onSent={() => { setAsking(null); void load(); }} />
              : <button type="button" onClick={() => setAsking(one.case_id)} className="inline-flex min-h-11 items-center text-sm font-bold text-orange-text underline underline-offset-2">Ask us to look again</button>}
          </li>
        ))}
      </ul>
    </section>
  );
}
