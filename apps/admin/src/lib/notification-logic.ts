export type NotificationAudience = 'all' | 'role' | 'admin';

export type NotificationRow = {
  id: string;
  dedupeKey: string | null;
  audience: NotificationAudience;
  audienceRole: string | null;
  audienceAdminId: string | null;
  createdAt: string;
};

export type NotificationRead = {
  notificationId: string;
  adminId: string;
  readAt: string | null;
};

const PHONE_PATTERN = /\+?\d[\d\s().-]{6,}\d/g;

/** Keep the last 4 digits of a phone-like number. Short numbers stay as written. */
export function maskNotificationText(text: string): string {
  const masked = text.replace(PHONE_PATTERN, (match) => {
    const digits = match.replace(/\D/g, '');
    if (digits.length < 8) return match;
    return `····${digits.slice(-4)}`;
  });
  return masked.trim().slice(0, 180);
}

export function insertNotification<T extends { dedupeKey: string | null }>(
  rows: readonly T[],
  incoming: T,
): { rows: T[]; inserted: boolean } {
  if (incoming.dedupeKey && rows.some((row) => row.dedupeKey === incoming.dedupeKey)) {
    return { rows: [...rows], inserted: false };
  }
  return { rows: [...rows, incoming], inserted: true };
}

export function notificationVisible(
  row: Pick<NotificationRow, 'audience' | 'audienceRole' | 'audienceAdminId'>,
  adminId: string,
  roles: readonly string[],
): boolean {
  if (row.audience === 'all') return true;
  if (row.audience === 'admin') return row.audienceAdminId === adminId;
  return row.audienceRole != null && roles.includes(row.audienceRole);
}

export function unreadForAdmin(input: {
  notifications: readonly NotificationRow[];
  reads: readonly NotificationRead[];
  adminId: string;
  roles: readonly string[];
}): number {
  const readIds = new Set(
    input.reads
      .filter((read) => read.adminId === input.adminId && read.readAt)
      .map((read) => read.notificationId),
  );
  return input.notifications.filter(
    (row) => notificationVisible(row, input.adminId, input.roles) && !readIds.has(row.id),
  ).length;
}

/** Static export uses a trailing slash before the query string. */
export function notificationHref(deepLink: string | null): string {
  if (!deepLink || !deepLink.startsWith('/')) return '/notifications/';
  const queryAt = deepLink.indexOf('?');
  const path = queryAt === -1 ? deepLink : deepLink.slice(0, queryAt);
  const query = queryAt === -1 ? '' : deepLink.slice(queryAt);
  const withSlash = path.endsWith('/') ? path : `${path}/`;
  // Stored links start with /admin, but this app is served from the root of its own site.
  return `${withSlash.replace(/^\/admin\//, '/')}${query}`;
}

/** Tab title uses the larger of the bell and the Live WhatsApp badge. */
export function combinedTitleCount(unread: number, attention: number): number {
  return Math.max(0, unread, attention);
}

export type SlaLevel = 'none' | 'warn' | 'breach';

export function slaLevel(input: {
  waitingMinutes: number;
  warnMinutes: number;
  breachMinutes: number;
  withinHours: boolean;
  escalationEnabled: boolean;
  paused: boolean;
}): SlaLevel {
  if (!input.escalationEnabled || !input.withinHours || input.paused) return 'none';
  if (input.waitingMinutes >= input.breachMinutes) return 'breach';
  if (input.waitingMinutes >= input.warnMinutes) return 'warn';
  return 'none';
}

export function shouldSendAway(input: {
  withinHours: boolean;
  lastAwayAtMs: number | null;
  nowMs: number;
  windowOpen: boolean;
  windowMs?: number;
}): boolean {
  if (input.withinHours || !input.windowOpen) return false;
  const windowMs = input.windowMs ?? 24 * 60 * 60 * 1000;
  if (input.lastAwayAtMs == null) return true;
  return input.nowMs - input.lastAwayAtMs >= windowMs;
}

export function isSameDayInZone(iso: string, now: Date, timeZone: string): boolean {
  const fmt = new Intl.DateTimeFormat('en-CA', {
    timeZone,
    year: 'numeric',
    month: '2-digit',
    day: '2-digit',
  });
  const created = new Date(iso);
  if (Number.isNaN(created.getTime())) return false;
  return fmt.format(created) === fmt.format(now);
}

/** Newest first, under Today, Yesterday or the full date, in the desk's own time. */
export function notificationDays<T extends { createdAt: string }>(items: readonly T[], now: Date, timeZone: string): { label: string; items: T[] }[] {
  const yesterday = new Date(now.getTime() - 86_400_000);
  const days: { label: string; items: T[] }[] = [];
  for (const item of items) {
    const label = isSameDayInZone(item.createdAt, now, timeZone) ? 'Today'
      : isSameDayInZone(item.createdAt, yesterday, timeZone) ? 'Yesterday'
        : new Date(item.createdAt).toLocaleDateString('en-GB', { timeZone, weekday: 'long', day: 'numeric', month: 'long', year: 'numeric' });
    const last = days.at(-1);
    if (last?.label === label) last.items.push(item);
    else days.push({ label, items: [item] });
  }
  return days;
}

export function notificationTime(iso: string, timeZone: string): string {
  return new Date(iso).toLocaleTimeString('en-GB', { timeZone, hour: '2-digit', minute: '2-digit' });
}
