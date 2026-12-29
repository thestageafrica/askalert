import { DEFAULT_QUIET_HOURS, type QuietHours } from '@askalert/core';

/** Africa/Lagos is UTC+1 year-round (no DST). */
function lagosHour(now: Date): number {
  return (now.getUTCHours() + 1) % 24;
}

export function isInQuietHours(
  now: Date,
  quiet: QuietHours = DEFAULT_QUIET_HOURS,
  _timeZone = 'Africa/Lagos',
): boolean {
  void _timeZone;
  const hour = lagosHour(now);
  const { startHour, endHour } = quiet;
  if (startHour === endHour) return false;
  if (startHour < endHour) {
    return hour >= startHour && hour < endHour;
  }
  // Wraps midnight (e.g. 21 → 7)
  return hour >= startHour || hour < endHour;
}

/** The next time the clock in Lagos shows endHour (default 07:00). */
export function nextQuietHoursEnd(
  now: Date,
  quiet: QuietHours = DEFAULT_QUIET_HOURS,
  _timeZone = 'Africa/Lagos',
): Date {
  void _timeZone;
  const hoursUntilEnd = (quiet.endHour - lagosHour(now) + 24) % 24 || 24;
  return new Date(Math.floor(now.getTime() / 3_600_000) * 3_600_000 + hoursUntilEnd * 3_600_000);
}
