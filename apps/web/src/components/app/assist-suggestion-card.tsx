'use client';

import { useState } from 'react';
import { Button, Input, cn } from '@askalert/ui';
import type { AssistSuggestionRow } from '../../lib/app/conversation-remote';

export function AssistSuggestionCard({
  suggestion,
  busy,
  onResolve,
}: {
  suggestion: AssistSuggestionRow;
  busy: boolean;
  onResolve: (input: {
    action: 'send' | 'edit' | 'skip';
    editedBody?: string;
    skipReason?: string;
  }) => Promise<void>;
}) {
  const [editing, setEditing] = useState(false);
  const [draft, setDraft] = useState(suggestion.draft_body);
  const [skipReason, setSkipReason] = useState('');
  const [showSkip, setShowSkip] = useState(false);

  return (
    <section
      className={cn(
        'rounded-[1.25rem] border border-border/70 bg-card-muted/80 p-3 shadow-sm',
      )}
      aria-label="AskAlert assistant suggestion"
    >
      <p className="text-[10px] font-bold uppercase tracking-wide text-orange-text">
        AskAlert assistant · draft
      </p>
      <p className="mt-1 text-xs text-muted-foreground">
        Nothing goes to the vendor until you approve.
      </p>
      {editing ? (
        <Input
          aria-label="Edit suggestion"
          className="mt-3 min-h-11 rounded-2xl"
          value={draft}
          onChange={(event) => setDraft(event.target.value)}
        />
      ) : (
        <p className="mt-3 whitespace-pre-wrap text-sm leading-relaxed text-foreground">
          {suggestion.draft_body}
        </p>
      )}
      {showSkip ? (
        <Input
          aria-label="Skip reason"
          placeholder="Why skip? (optional)"
          className="mt-3 min-h-11 rounded-2xl"
          value={skipReason}
          onChange={(event) => setSkipReason(event.target.value)}
        />
      ) : null}
      <div className="mt-3 flex flex-wrap gap-2">
        {editing ? (
          <Button
            className="min-h-11"
            loading={busy}
            onClick={() => void onResolve({ action: 'edit', editedBody: draft })}
          >
            Send edited
          </Button>
        ) : (
          <Button
            className="min-h-11"
            loading={busy}
            onClick={() => void onResolve({ action: 'send' })}
          >
            Send
          </Button>
        )}
        <Button
          variant="secondary"
          className="min-h-11"
          disabled={busy}
          onClick={() => {
            setEditing((value) => !value);
            setShowSkip(false);
          }}
        >
          {editing ? 'Cancel edit' : 'Edit'}
        </Button>
        <Button
          variant="ghost"
          className="min-h-11"
          disabled={busy}
          onClick={() => {
            if (!showSkip) {
              setShowSkip(true);
              setEditing(false);
              return;
            }
            void onResolve({ action: 'skip', skipReason: skipReason.trim() || undefined });
          }}
        >
          {showSkip ? 'Confirm skip' : 'Skip'}
        </Button>
      </div>
    </section>
  );
}
