import type { CatalogCategoryStatus } from '@askalert/catalog';
import { cn } from '@askalert/ui';

const styles: Record<CatalogCategoryStatus, string> = {
  draft: 'bg-card-muted text-muted-foreground',
  pilot: 'bg-orange-500/15 text-orange-700',
  live: 'bg-success/15 text-navy-900',
  paused: 'bg-warning/20 text-navy-900',
  archived: 'bg-card-muted text-muted-foreground line-through',
};

export function StatusChip({ status }: { status: CatalogCategoryStatus }) {
  return (
    <span
      className={cn(
        'inline-flex rounded-full px-2.5 py-1 text-xs font-bold capitalize',
        styles[status],
      )}
    >
      {status}
    </span>
  );
}
