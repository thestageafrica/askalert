import { z } from 'zod';

export const WEEKDAYS = ['mon', 'tue', 'wed', 'thu', 'fri', 'sat', 'sun'] as const;

export type Weekday = (typeof WEEKDAYS)[number];

export type DayHours = {
  start: string;
  end: string;
};

export type BusinessHours = Record<Weekday, DayHours>;

const TIME_RE = /^([01]\d|2[0-3]):[0-5]\d$/;

const daySchema = z
  .object({
    start: z.string(),
    end: z.string(),
  })
  .superRefine((day, ctx) => {
    const closed = day.start === '' && day.end === '';
    if (closed) return;
    if (!TIME_RE.test(day.start) || !TIME_RE.test(day.end) || day.start >= day.end) {
      ctx.addIssue({ code: z.ZodIssueCode.custom, message: 'Enter a start and end, or leave both blank.' });
    }
  });

export const businessHoursSchema = z.object({
  mon: daySchema,
  tue: daySchema,
  wed: daySchema,
  thu: daySchema,
  fri: daySchema,
  sat: daySchema,
  sun: daySchema,
});

export const deskSettingsSchema = z.object({
  timezone: z.string().trim().min(1).max(64),
  businessHours: businessHoursSchema,
  awayMessage: z.string().trim().min(1).max(500),
  slaWarnMinutes: z.number().int().min(1).max(1439),
  slaBreachMinutes: z.number().int().min(2).max(1440),
  operationsEmail: z.string().trim().email().or(z.literal('')),
  escalationEnabled: z.boolean(),
}).superRefine((value, ctx) => {
  if (value.slaBreachMinutes <= value.slaWarnMinutes) {
    ctx.addIssue({
      code: z.ZodIssueCode.custom,
      path: ['slaBreachMinutes'],
      message: 'Breach must be later than the warning.',
    });
  }
});

export type DeskSettingsInput = z.infer<typeof deskSettingsSchema>;

export function defaultBusinessHours(): BusinessHours {
  const open = { start: '08:00', end: '20:00' };
  return {
    mon: { ...open },
    tue: { ...open },
    wed: { ...open },
    thu: { ...open },
    fri: { ...open },
    sat: { ...open },
    sun: { start: '10:00', end: '16:00' },
  };
}

export function defaultDeskSettings(): DeskSettingsInput {
  return {
    timezone: 'Africa/Lagos',
    businessHours: defaultBusinessHours(),
    awayMessage:
      'Thanks for messaging AskAlert. Our team is away right now. A team member will reply at {{next_open}}.',
    slaWarnMinutes: 5,
    slaBreachMinutes: 15,
    operationsEmail: '',
    escalationEnabled: true,
  };
}

const WEEKDAY_FROM_SHORT: Record<string, Weekday> = {
  Mon: 'mon',
  Tue: 'tue',
  Wed: 'wed',
  Thu: 'thu',
  Fri: 'fri',
  Sat: 'sat',
  Sun: 'sun',
};

const WEEKDAY_LABEL: Record<Weekday, string> = {
  mon: 'Mon',
  tue: 'Tue',
  wed: 'Wed',
  thu: 'Thu',
  fri: 'Fri',
  sat: 'Sat',
  sun: 'Sun',
};

export type ZonedClock = {
  weekday: Weekday;
  minutes: number;
};

export function zonedClock(at: Date, timeZone: string): ZonedClock {
  const fmt = new Intl.DateTimeFormat('en-GB', {
    timeZone,
    weekday: 'short',
    hour: '2-digit',
    minute: '2-digit',
    hourCycle: 'h23',
  });
  const parts = fmt.formatToParts(at);
  const weekdayShort = parts.find((part) => part.type === 'weekday')?.value ?? 'Mon';
  const weekday = WEEKDAY_FROM_SHORT[weekdayShort] ?? 'mon';
  let hour = Number(parts.find((part) => part.type === 'hour')?.value ?? '0');
  const minute = Number(parts.find((part) => part.type === 'minute')?.value ?? '0');
  if (hour === 24) hour = 0;
  return { weekday, minutes: hour * 60 + minute };
}

export function toMinutes(value: string): number | null {
  if (!TIME_RE.test(value)) return null;
  const [hour, minute] = value.split(':');
  return Number(hour) * 60 + Number(minute);
}

export function isWithinBusinessHours(
  at: Date,
  timeZone: string,
  hours: BusinessHours,
): boolean {
  const clock = zonedClock(at, timeZone);
  const day = hours[clock.weekday];
  if (!day || day.start === '' || day.end === '') return false;
  const start = toMinutes(day.start);
  const end = toMinutes(day.end);
  if (start == null || end == null || start >= end) return false;
  return clock.minutes >= start && clock.minutes < end;
}

export function nextOpeningLabel(at: Date, timeZone: string, hours: BusinessHours): string {
  const nowClock = zonedClock(at, timeZone);
  for (let add = 0; add < 8; add += 1) {
    const probe = new Date(at.getTime() + add * 24 * 60 * 60 * 1000);
    const clock = add === 0 ? nowClock : zonedClock(probe, timeZone);
    const day = hours[clock.weekday];
    if (!day || day.start === '' || day.end === '') continue;
    const start = toMinutes(day.start);
    if (start == null) continue;
    if (add === 0 && nowClock.minutes >= start) continue;
    if (add === 0) return `today at ${day.start}`;
    if (add === 1) return `tomorrow at ${day.start}`;
    return `${WEEKDAY_LABEL[clock.weekday]} at ${day.start}`;
  }
  return 'the next opening time';
}

export function parseDeskSettings(input: unknown): DeskSettingsInput | null {
  const parsed = deskSettingsSchema.safeParse(input);
  return parsed.success ? parsed.data : null;
}
