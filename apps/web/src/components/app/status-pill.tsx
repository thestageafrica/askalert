import { cn } from '@askalert/ui';
import type { RequestEnding, RequestStatus } from '../../lib/app/types';

const labels: Record<RequestStatus, string> = {
  searching: 'Searching',
  asking: 'Asking vendors',
  quotes_ready: 'Quotes ready',
  booked: 'Booked',
  completed: 'Completed',
};

const tones: Record<RequestStatus, string> = {
  searching: 'bg-navy-950/8 text-navy-900 dark:bg-surface/10 dark:text-surface',
  asking: 'bg-orange-500/15 text-orange-text',
  quotes_ready: 'bg-success/15 text-navy-900 dark:bg-success/20 dark:text-surface',
  booked: 'bg-navy-950 text-surface',
  completed: 'bg-success/25 text-navy-900 dark:bg-success/30 dark:text-surface',
};

const ENDED_LABELS: Record<RequestEnding, string> = { refunded: 'Refunded', cancelled: 'Cancelled', expired: 'Ended' };

export function StatusPill({ status, underReview = false, ended, awaitingPayment = false, className }: { status: RequestStatus; underReview?: boolean; ended?: RequestEnding; awaitingPayment?: boolean; className?: string }) {
  if (underReview) {
    return (
      <span className={cn('inline-flex items-center gap-1.5 rounded-full bg-warning/20 px-2.5 py-1 text-[11px] font-bold text-navy-900 dark:text-surface', className)}>
        <span className="size-1.5 rounded-full bg-warning" aria-hidden />
        Under review
      </span>
    );
  }
  if (ended) {
    return (
      <span className={cn('inline-flex items-center gap-1.5 rounded-full bg-card-muted px-2.5 py-1 text-[11px] font-bold text-foreground', className)}>
        <span className="size-1.5 rounded-full bg-muted-foreground" aria-hidden />
        {ENDED_LABELS[ended]}
      </span>
    );
  }
  if (awaitingPayment) {
    return (
      <span className={cn('inline-flex items-center gap-1.5 rounded-full bg-orange-500/15 px-2.5 py-1 text-[11px] font-bold text-orange-text', className)}>
        <span className="size-1.5 rounded-full bg-orange-500" aria-hidden />
        Awaiting payment
      </span>
    );
  }
  return (
    <span
      className={cn(
        'inline-flex items-center gap-1.5 rounded-full px-2.5 py-1 text-[11px] font-bold',
        tones[status],
        className,
      )}
    >
      <span
        className={cn(
          'size-1.5 rounded-full',
          status === 'booked'
            ? 'bg-orange-400'
            : status === 'quotes_ready' || status === 'completed'
              ? 'bg-success'
              : status === 'asking'
                ? 'bg-orange-500'
                : 'bg-navy-700',
        )}
        aria-hidden
      />
      {labels[status]}
    </span>
  );
}
