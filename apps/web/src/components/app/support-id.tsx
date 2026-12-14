'use client';

import { useState } from 'react';

/** The short reference a buyer or vendor quotes when they contact AskAlert support. */
export function SupportId({ id }: { id: string | null | undefined }) {
  const [copied, setCopied] = useState(false);
  if (!id) return null;
  return (
    <section className="rounded-[1.5rem] border border-border/70 bg-card p-4 shadow-sm">
      <div className="flex items-start justify-between gap-3">
        <div className="min-w-0">
          <h2 className="text-xs font-bold uppercase tracking-wide text-orange-text">Reference ID</h2>
          <p className="mt-1 select-all break-all font-mono text-base font-extrabold text-foreground">{id}</p>
        </div>
        <button
          type="button"
          aria-label={copied ? 'Reference ID copied' : 'Copy reference ID'}
          title={copied ? 'Copied' : 'Copy'}
          className="-mr-1 -mt-1 flex h-11 w-11 shrink-0 items-center justify-center rounded-xl border border-border/60 text-muted-foreground hover:text-foreground"
          onClick={() => void navigator.clipboard?.writeText(id).then(() => setCopied(true))}
        >
          <svg aria-hidden viewBox="0 0 24 24" className="h-5 w-5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round">
            {copied ? (
              <path d="M20 6 9 17l-5-5" />
            ) : (
              <>
                <rect x="9" y="9" width="12" height="12" rx="2" />
                <path d="M5 15H4a2 2 0 0 1-2-2V4a2 2 0 0 1 2-2h9a2 2 0 0 1 2 2v1" />
              </>
            )}
          </svg>
        </button>
      </div>
      <p className="mt-1 text-xs text-muted-foreground" aria-live="polite">
        {copied ? 'Copied.' : 'Quote it when you contact AskAlert support.'}
      </p>
    </section>
  );
}
