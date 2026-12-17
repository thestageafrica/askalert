'use client';

import { useState } from 'react';
import { Button, cn } from '@askalert/ui';
import { REPORT_CATEGORIES, submitChatReport, type ReportCategory } from '../../lib/app/chat-report';

/**
 * One report flow for the buyer chat and the vendor chat: pick what went wrong, add a note,
 * and the AskAlert team sees it on the admin Disputes and support page.
 */
export function ChatReportSheet({
  conversationId,
  open,
  onClose,
  onSent,
}: {
  conversationId: string;
  open: boolean;
  onClose: () => void;
  onSent: () => void;
}) {
  const [category, setCategory] = useState<ReportCategory>('harassment');
  const [reason, setReason] = useState('');
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  if (!open) {
    return null;
  }

  const submit = () => {
    if (busy) {
      return;
    }
    setBusy(true);
    setError(null);
    void submitChatReport({
      conversationId,
      category,
      reason: reason.trim() || REPORT_CATEGORIES.find((c) => c.value === category)?.label || 'Reported',
    }).then((result) => {
      setBusy(false);
      if (!result.ok) {
        setError(result.error);
        return;
      }
      setReason('');
      setCategory('harassment');
      onSent();
    });
  };

  return (
    <div className="fixed inset-0 z-50 flex items-end justify-center bg-navy-950/60 p-0 backdrop-blur-sm sm:items-center sm:p-4" role="presentation" onClick={onClose}>
      <div
        role="dialog"
        aria-modal="true"
        aria-labelledby="report-title"
        className="max-h-[90dvh] w-full max-w-md overflow-y-auto rounded-t-[1.75rem] border border-border/70 bg-card p-5 pb-[max(1.25rem,env(safe-area-inset-bottom))] shadow-xl sm:rounded-[1.75rem]"
        onClick={(event) => event.stopPropagation()}
      >
        <h2 id="report-title" className="text-lg font-extrabold text-foreground">
          Report this chat
        </h2>
        <p className="mt-1 text-sm text-muted-foreground">
          Tell us what went wrong. The AskAlert team reads every report. The other person is not told.
        </p>
        <fieldset className="mt-4 space-y-2">
          <legend className="sr-only">What went wrong</legend>
          {REPORT_CATEGORIES.map((item) => (
            <label
              key={item.value}
              className={cn(
                'flex min-h-11 cursor-pointer items-center gap-3 rounded-2xl border px-3.5 text-sm font-semibold transition',
                category === item.value ? 'border-orange-500/60 bg-orange-500/10 text-foreground' : 'border-border/70 bg-surface-subtle text-foreground hover:border-orange-500/40',
              )}
            >
              <input
                type="radio"
                name="report-category"
                value={item.value}
                checked={category === item.value}
                onChange={() => setCategory(item.value)}
                className="size-4 accent-orange-500"
              />
              {item.label}
            </label>
          ))}
        </fieldset>
        <label htmlFor="report-note" className="mt-4 block text-sm font-bold text-foreground">
          Anything else we should know? <span className="font-normal text-muted-foreground">(optional)</span>
        </label>
        <textarea
          id="report-note"
          rows={3}
          maxLength={280}
          value={reason}
          onChange={(event) => setReason(event.target.value)}
          className="mt-1.5 w-full resize-none rounded-2xl border border-border/70 bg-surface-subtle px-3.5 py-2.5 text-sm text-foreground placeholder:text-muted-foreground focus:border-orange-500/50 focus:outline-none focus:ring-2 focus:ring-orange-500/25"
          placeholder="What happened?"
        />
        <p className="mt-1 text-right text-[11px] text-muted-foreground">{reason.length}/280</p>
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
