import { cn } from '@askalert/ui';
import { CASE_STATUS_LABEL, type SupportCase } from '../../lib/app/support-remote';

const TONE: Record<SupportCase['status'], string> = {
  open: 'bg-orange-500/15 text-foreground',
  under_review: 'bg-navy-700/12 text-foreground dark:bg-surface/10',
  in_progress: 'bg-navy-700/12 text-foreground dark:bg-surface/10',
  resolved: 'bg-success/15 text-foreground',
  closed: 'bg-card-muted text-muted-foreground',
};
const DOT: Record<SupportCase['status'], string> = {
  open: 'bg-orange-500',
  under_review: 'bg-navy-700 dark:bg-surface',
  in_progress: 'bg-navy-700 dark:bg-surface',
  resolved: 'bg-success',
  closed: 'bg-muted-foreground',
};

/** Colour never carries the meaning alone: the word is always there. */
export function StatusBadge({ status, className }: { status: SupportCase['status']; className?: string }) {
  return (
    <span className={cn('inline-flex shrink-0 items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold', TONE[status], className)}>
      <span className={cn('size-1.5 rounded-full', DOT[status])} aria-hidden />
      {CASE_STATUS_LABEL[status]}
    </span>
  );
}
