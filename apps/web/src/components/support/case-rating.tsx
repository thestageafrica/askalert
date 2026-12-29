'use client';

import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { authClient } from '../../lib/auth/supabase-auth';
import { rateCase, type SupportCase } from '../../lib/app/support-remote';

const SCORES = [
  { value: 1, label: 'Poor' },
  { value: 2, label: 'Not great' },
  { value: 3, label: 'Fine' },
  { value: 4, label: 'Good' },
  { value: 5, label: 'Great' },
] as const;

/** How did we do? Only our team reads it. It can be changed until the case is opened again. */
export function CaseRating({ item, onChanged }: { item: SupportCase; onChanged: () => Promise<void> }) {
  const [score, setScore] = useState<number | null>(item.rating ?? null);
  const [note, setNote] = useState('');
  const [state, setState] = useState<'ask' | 'busy' | 'done'>(item.rating ? 'done' : 'ask');
  const [error, setError] = useState<string | null>(null);

  if (state === 'done') {
    return (
      <div role="status" className="flex flex-wrap items-center justify-between gap-2 rounded-2xl bg-card-muted p-3.5 text-sm text-foreground">
        <span>
          Thank you. You said: <span className="font-extrabold">{SCORES.find((s) => s.value === score)?.label}</span>.
        </span>
        <Button type="button" variant="ghost" className="min-h-11" onClick={() => setState('ask')}>
          Change
        </Button>
      </div>
    );
  }
  const send = async () => {
    const client = authClient();
    if (!client || !score) return;
    setState('busy');
    setError(null);
    const result = await rateCase(client, item, score, note);
    if (result.ok) {
      setState('done');
      await onChanged();
      return;
    }
    setError(result.error);
    setState('ask');
  };
  return (
    <fieldset className="space-y-3 rounded-2xl border border-border/70 p-3.5">
      <legend className="px-1 text-sm font-extrabold text-foreground">How did we do?</legend>
      <div className="flex flex-wrap gap-2">
        {SCORES.map((s) => (
          <button
            key={s.value}
            type="button"
            aria-pressed={score === s.value}
            onClick={() => setScore(s.value)}
            className={cn(
              'min-h-11 rounded-full border px-4 text-sm font-bold text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500',
              score === s.value ? 'border-orange-500 bg-orange-500/15' : 'border-border bg-card',
            )}
          >
            {s.label}
          </button>
        ))}
      </div>
      {score ? (
        <>
          <label htmlFor={`rate-${item.id}`} className="block text-sm text-foreground">
            Anything to add? (optional)
          </label>
          <textarea
            id={`rate-${item.id}`}
            rows={2}
            maxLength={300}
            value={note}
            onChange={(e) => setNote(e.target.value)}
            className="w-full rounded-2xl border border-border bg-card-muted px-3.5 py-2.5 text-sm text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
          />
          <Button type="button" className="min-h-11" loading={state === 'busy'} onClick={() => void send()}>
            Send
          </Button>
        </>
      ) : null}
      {error ? (
        <p role="alert" className="text-xs font-semibold text-danger">
          {error}
        </p>
      ) : null}
      <p className="text-xs text-muted-foreground">Only the AskAlert team reads this.</p>
    </fieldset>
  );
}
