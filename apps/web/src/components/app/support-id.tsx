'use client';

import { useState } from 'react';
import { Button } from '@askalert/ui';

/** The short reference a buyer or vendor quotes when they contact AskAlert support. */
export function SupportId({ id }: { id: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  if (!id) return null;
  return (
    <div className="flex flex-wrap items-center justify-between gap-2 rounded-2xl border border-border/60 bg-card-muted px-4 py-2 text-sm">
      <p className="text-muted-foreground">
        Reference ID <span className="select-all font-mono font-bold text-foreground">{id}</span>
        <span className="block text-xs">Quote it when you contact AskAlert support.</span>
      </p>
      <Button
        type="button"
        variant="ghost"
        className="min-h-11"
        onClick={() => void navigator.clipboard?.writeText(id).then(() => setCopied(true))}
      >
        {copied ? 'Copied' : 'Copy'}
      </Button>
    </div>
  );
}
