import { cn } from '@askalert/ui';

/** Stars filled to a tenth, so 4.3 is not rounded up to look better than it is. */
export function Stars({ tenths, className }: { tenths: number; className?: string }) {
  return (
    <span className={cn('relative inline-block text-base leading-none tracking-wide text-border', className)} role="img" aria-label={`${(tenths / 10).toFixed(tenths % 10 ? 1 : 0)} out of 5 stars`}>
      <span aria-hidden>★★★★★</span>
      <span aria-hidden className="absolute inset-0 overflow-hidden whitespace-nowrap text-orange-500" style={{ width: `${tenths * 2}%` }}>★★★★★</span>
    </span>
  );
}
