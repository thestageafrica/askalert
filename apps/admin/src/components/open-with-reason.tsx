'use client';

import { useState } from 'react';
import { Button, Input } from '@askalert/ui';
import { VIEW_REASONS, isViewReason, type ViewReason } from '../lib/chat-viewer';

/** Ask why before showing chat text or contact details. The server records the opening. */
export function OpenWithReason({
  label,
  initialReason,
  noteRequired = false,
  onOpen,
}: {
  label: string;
  initialReason?: ViewReason;
  /** True when only a note is asked for (contact details). */
  noteRequired?: boolean;
  onOpen: (reason: ViewReason, note: string) => Promise<unknown>;
}) {
  const [reason, setReason] = useState<ViewReason>(initialReason ?? 'report');
  const [note, setNote] = useState('');
  const [busy, setBusy] = useState(false);
  const needsNote = noteRequired || reason === 'safety_check';

  return (
    <div className="mt-2 flex max-w-2xl flex-wrap items-end gap-2">
      {noteRequired ? null : (
        <label className="block text-sm font-semibold text-foreground">
          Reason
          <select
            className="mt-1 block min-h-11 rounded-xl border border-border bg-card px-3 text-sm focus:outline-none focus-visible:ring-2 focus-visible:ring-orange-500"
            value={reason}
            onChange={(e) => {
              if (isViewReason(e.target.value)) setReason(e.target.value);
            }}
          >
            {VIEW_REASONS.map((r) => (
              <option key={r.value} value={r.value}>
                {r.label}
              </option>
            ))}
          </select>
        </label>
      )}
      <div className="min-w-0 flex-1">
        <Input label={needsNote ? 'Why (no names or contact details)' : 'Note (optional)'} value={note} maxLength={200} onChange={(e) => setNote(e.target.value)} />
      </div>
      <Button
        type="button"
        variant="secondary"
        className="min-h-11"
        disabled={busy || (needsNote && note.trim().length < 5)}
        onClick={() => {
          setBusy(true);
          void onOpen(reason, note.trim()).finally(() => setBusy(false));
        }}
      >
        {label}
      </Button>
    </div>
  );
}
