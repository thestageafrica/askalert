'use client';

import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { REPORT_CATEGORIES, type ReportCategory } from '../../lib/app/chat-report';
import { problemChoices, REPORT_PROBLEM, submitProblem, type ProblemChoice } from '../../lib/app/report-problem';

/** One report form for the buyer and vendor chats. messageId null means the whole chat. */
export function ReportProblemSheet({
  conversationId,
  relay,
  target,
  onClose,
  onSent,
}: {
  conversationId: string;
  /** True in a buyer and vendor chat. */
  relay: boolean;
  /** null = closed. */
  target: { messageId: string | null; hidden?: boolean } | null;
  onClose: () => void;
  onSent: (thanks: string) => void;
}) {
  const [choice, setChoice] = useState<ProblemChoice | null>(null);
  const [abuseCategory, setAbuseCategory] = useState<ReportCategory>('harassment');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!target) return null;
  const choices = problemChoices(relay, Boolean(target.hidden));
  // From "My message was wrongly hidden" that choice is already picked.
  const wanted = choice ?? (target.hidden ? 'blocked' : 'abuse');
  const picked = choices.some((c) => c.value === wanted) ? wanted : 'abuse';

  const submit = () => {
    if (busy) return;
    setBusy(true);
    setError(null);
    void submitProblem({ choice: picked, abuseCategory, conversationId, messageId: target.messageId, note }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setNote('');
      setChoice(null);
      setAbuseCategory('harassment');
      onSent(result.thanks);
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-950/60 backdrop-blur-sm sm:items-center sm:p-4" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="problem-title"
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-[1.75rem] border border-border/70 bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="problem-title" className="text-lg font-extrabold text-foreground">
          {REPORT_PROBLEM}
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          {target.messageId ? 'About the message you picked.' : 'About this chat.'} The AskAlert team may read the chat to check it. The other person is not told.
        </p>
        <fieldset className="mt-4 space-y-2">
          <legend className="sr-only">What went wrong</legend>
          {choices.map((item) => (
            <label
              key={item.value}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border px-3.5 text-sm font-semibold text-foreground transition',
                picked === item.value ? 'border-orange-500/60 bg-orange-500/10' : 'border-border/70 bg-surface-subtle hover:border-orange-500/40',
              )}
            >
              <input
                type="radio"
                name="problem-choice"
                value={item.value}
                checked={picked === item.value}
                onChange={() => setChoice(item.value)}
                className="size-4 accent-orange-500"
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        {picked === 'abuse' ? (
          <label className="mt-4 block text-sm font-bold text-foreground">
            What kind?
            <select
              className="mt-1.5 block min-h-11 w-full rounded-2xl border border-border/70 bg-surface-subtle px-3 text-sm font-semibold focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
              value={abuseCategory}
              onChange={(event) => {
                const next = REPORT_CATEGORIES.find((c) => c.value === event.target.value);
                if (next) setAbuseCategory(next.value);
              }}
            >
              {REPORT_CATEGORIES.map((item) => (
                <option key={item.value} value={item.value}>
                  {item.label}
                </option>
              ))}
            </select>
          </label>
        ) : null}
        <label htmlFor="problem-note" className="mt-4 block text-sm font-bold text-foreground">
          Short note <span className="font-normal text-muted-foreground">(optional, no names, numbers or addresses)</span>
        </label>
        <textarea
          id="problem-note"
          rows={3}
          maxLength={280}
          value={note}
          onChange={(event) => setNote(event.target.value)}
          className="mt-1.5 w-full resize-none rounded-2xl border border-border/70 bg-surface-subtle px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-orange-500/50 focus:outline-none focus:ring-2 focus:ring-orange-500/25"
          placeholder="What happened?"
        />
        {error ? (
          <p className="mt-2 text-sm font-semibold text-danger" role="alert">
            {error}
          </p>
        ) : null}
        <div className="mt-4 flex gap-2">
          <Button variant="secondary" className="min-h-11 flex-1" onClick={onClose}>
            Cancel
          </Button>
          <Button className="min-h-11 flex-1" disabled={busy} onClick={submit}>
            {busy ? 'Sending…' : 'Send report'}
          </Button>
        </div>
      </div>
    </div>
  );
}
