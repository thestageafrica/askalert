'use client';

import { cn } from './lib/cn';
import { useToast } from './toast';

/** A readable ID with a copy button: the same small chip in the app menus and in Admin. The button is small to look at and 44 px to touch. */
export function IdChip({ label, code, dark = false }: { label: string; code: string; dark?: boolean }) {
  const { toast } = useToast();
  const copy = async () => {
    try {
      await navigator.clipboard.writeText(code);
      toast({ title: 'Copied', tone: 'success', durationMs: 2000 });
    } catch {
      toast({ title: 'Could not copy. Press and hold the ID instead.', tone: 'warning' });
    }
  };
  return (
    <span className={cn('inline-flex h-7 items-center gap-1.5 whitespace-nowrap rounded-full border pl-2.5 text-xs', dark ? 'border-surface/20 bg-surface/10 text-surface' : 'border-border bg-card-muted text-foreground')}>
      <span className={dark ? 'text-surface/75' : 'text-muted-foreground'}>{label}</span>
      <span className="select-all font-mono font-bold">{code}</span>
      <button type="button" aria-label={`Copy ${label} ${code}`} onClick={() => void copy()}
        className="relative inline-flex h-7 w-8 items-center justify-center rounded-full after:absolute after:-inset-x-1.5 after:-inset-y-2 after:content-[''] hover:opacity-80 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-orange-500">
        <svg viewBox="0 0 24 24" className="size-3.5" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" aria-hidden>
          <rect x="9" y="9" width="11" height="11" rx="2.5" /><path d="M15 5.5A1.5 1.5 0 0 0 13.5 4H5.5A1.5 1.5 0 0 0 4 5.5v8A1.5 1.5 0 0 0 5.5 15" />
        </svg>
      </button>
    </span>
  );
}
