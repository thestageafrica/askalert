import { cn } from '@askalert/ui';
import type { AdminNotificationItem } from '../lib/admin-notifications';

const CHAT = 'M5 18.5V6a2 2 0 0 1 2-2h10a2 2 0 0 1 2 2v7a2 2 0 0 1-2 2H9l-4 3.5Z';
const CLOCK = 'M12 21a9 9 0 1 0 0-18 9 9 0 0 0 0 18Zm0-14v5l3 2';
const ALERT = 'M12 4 3 20h18L12 4Zm0 6v4m0 3h.01';
const PATHS: Record<string, string> = {
  human_requested: 'M12 12a4 4 0 1 0 0-8 4 4 0 0 0 0 8Zm-7 8c.6-3.6 3.4-5.5 7-5.5s6.4 1.9 7 5.5',
  new_thread: CHAT,
  inbound_waiting: CHAT,
  assigned_to_you: 'm5 12.5 4.5 4.5L19 7.5',
  handback: 'M9 7 4 12l5 5M4 12h11a5 5 0 0 1 5 5v1',
  sla_warning: CLOCK,
  sla_breach: CLOCK,
  dead_letter_alert: ALERT,
  template_failed: ALERT,
  token_or_quality_alert: ALERT,
  watchdog_alert: ALERT,
  morning_digest: 'M5 20V11M12 20V4M19 20v-6',
  weekly_summary: 'M5 20V11M12 20V4M19 20v-6',
};
const BELL = 'M6 9a6 6 0 1 1 12 0c0 3.5 1.5 5 2 6H4c.5-1 2-2.5 2-6Zm4 10a2 2 0 0 0 4 0';

/** What the notice is about. The colour repeats the severity, which is also written out. */
export function NotificationTypeIcon({ type, severity }: Pick<AdminNotificationItem, 'type' | 'severity'>) {
  return (
    <span aria-hidden className={cn('flex size-10 shrink-0 items-center justify-center rounded-xl', severity === 'critical' ? 'bg-danger/15 text-danger' : severity === 'warn' ? 'bg-warning/15 text-foreground' : 'bg-card-muted text-foreground')}>
      <svg width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round"><path d={PATHS[type] ?? BELL} /></svg>
    </span>
  );
}
