import { cn } from '@askalert/ui';
import type { JobTone } from '../../lib/app/buyer-jobs';

const TONES: Record<JobTone, string> = {
  good: 'bg-success/15 text-navy-900 dark:bg-success/25 dark:text-surface',
  info: 'bg-blue-500/15 text-blue-800 dark:text-blue-200',
  wait: 'bg-warning/20 text-navy-900 dark:text-surface',
  quiet: 'bg-card-muted text-muted-foreground',
};

/** A plain-word state at the end of a row, the same on the buyer's and the vendor's screens. */
export function Pill({ tone, children, className }: { tone: JobTone; children: string; className?: string }) {
  return <span className={cn('inline-flex shrink-0 items-center rounded-full px-2.5 py-1 text-xs font-bold', TONES[tone], className)}>{children}</span>;
}
