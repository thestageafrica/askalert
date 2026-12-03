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

/** Next local morning at endHour (default 07:00 Africa/Lagos). */
export function nextQuietHoursEnd(
  now: Date,
  quiet: QuietHours = DEFAULT_QUIET_HOURS,
  _timeZone = 'Africa/Lagos',
): Date {
  void _timeZone;
  const hour = lagosHour(now);
  let hoursUntilEnd: number;
  if (hour < quiet.endHour) {
    hoursUntilEnd = quiet.endHour - hour;
  } else {
    hoursUntilEnd = 24 - hour + quiet.endHour;
  }
  hoursUntilEnd = Math.min(12, Math.max(1, hoursUntilEnd));
  return new Date(now.getTime() + hoursUntilEnd * 60 * 60 * 1000);
}
