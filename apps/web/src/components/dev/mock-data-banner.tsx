'use client';

import { cn } from '@askalert/ui';

/**
 * Prompt 96: visible in development when a shell still falls back to mock seeds.
 * Never shown in production builds.
 */
export function MockDataBanner({
  active,
  surfaces,
}: {
  active: boolean;
  surfaces: string[];
}) {
  if (process.env.NODE_ENV === 'production' || !active || surfaces.length === 0) {
    return null;
  }

  return (
    <div
      role="status"
      className={cn(
        'sticky top-0 z-50 border-b border-orange-500/40 bg-orange-500 px-3 py-2 text-center',
        'text-xs font-extrabold uppercase tracking-wide text-navy-950',
      )}
    >
      MOCK DATA — {surfaces.join(' · ')}. Not live marketplace data.
    </div>
  );
}
