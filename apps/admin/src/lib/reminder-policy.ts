import { z } from 'zod';

const rowSchema = z.object({
  reminder_wa_free_enabled: z.boolean(),
  reminder_wa_free_per_month: z.number().int().min(0).max(10),
});

/** The saved reminder rules from the settings row, or null when the row is not in the expected shape. */
export function reminderPolicyFromRow(row: unknown): { enabled: boolean; perMonth: number } | null {
  const parsed = rowSchema.safeParse(row);
  if (!parsed.success) return null;
  return { enabled: parsed.data.reminder_wa_free_enabled, perMonth: parsed.data.reminder_wa_free_per_month };
}

/** Checks what the admin typed. The limit matches the database check. */
export function validateReminderPolicy(
  enabled: boolean,
  perMonthText: string,
): { ok: true; enabled: boolean; perMonth: number } | { ok: false; error: string } {
  const n = Number(perMonthText);
  if (perMonthText.trim() === '' || !Number.isInteger(n) || n < 0 || n > 10) {
    return { ok: false, error: 'Enter a whole number from 0 to 10.' };
  }
  return { ok: true, enabled, perMonth: n };
}
