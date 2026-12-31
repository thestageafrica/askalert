import { countOf } from '@askalert/core';
import type { AdminRpcClient } from '@askalert/db';
import { adminBrowserClient } from './supabase-browser';

export { formatWhen, labelForSlug } from './vendor-review';

/** The signed-in admin's database client, or null when this build has no Supabase. */
export function requestAdminClient(): AdminRpcClient | null {
  return adminBrowserClient() as unknown as AdminRpcClient | null;
}

/** "Waiting 3 hours". Short and plain. */
export function waitingText(hours: number | null): string | null {
  if (hours === null) {
    return null;
  }
  if (hours < 1) {
    return 'Waiting under an hour';
  }
  if (hours < 48) {
    return hours === 1 ? 'Waiting 1 hour' : `Waiting ${hours} hours`;
  }
  const days = Math.floor(hours / 24);
  return `Waiting ${countOf(days, 'day')}`;
}

/** Tailwind classes (design tokens only) for a request status chip. */
export function requestStatusClass(status: string): string {
  switch (status) {
    case 'awaiting_user':
    case 'booked':
      return 'bg-success/15 text-navy-900 dark:text-surface';
    case 'outreach':
    case 'collecting':
    case 'ranking':
    case 'searching':
    case 'matching':
    case 'submitted':
    case 'shortlisted':
    case 'negotiating':
      return 'bg-orange-500/15 text-orange-800 dark:text-orange-300';
    case 'cancelled':
    case 'expired':
    case 'unmet':
    case 'needs_admin':
      return 'bg-danger/15 text-danger';
    default:
      return 'bg-card-muted text-muted-foreground';
  }
}

/** The Lagos calendar day as YYYY-MM-DD, some days back. For the date filters. */
export function dateDaysAgo(days: number, now: Date = new Date()): string {
  const shifted = new Date(now.getTime() - days * 24 * 60 * 60 * 1000);
  return new Intl.DateTimeFormat('en-CA', { timeZone: 'Africa/Lagos' }).format(shifted);
}
