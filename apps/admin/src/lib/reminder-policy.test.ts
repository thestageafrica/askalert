import { describe, expect, it } from 'vitest';
import { reminderPolicyFromRow, validateReminderPolicy } from './reminder-policy';

describe('reminder policy', () => {
  it('reads the saved row', () => {
    expect(reminderPolicyFromRow({ reminder_wa_free_enabled: false, reminder_wa_free_per_month: 1 })).toEqual({ enabled: false, perMonth: 1 });
    expect(reminderPolicyFromRow({ reminder_wa_free_enabled: 'yes' })).toBeNull();
    expect(reminderPolicyFromRow(null)).toBeNull();
  });

  it('accepts 0 to 10 whole numbers only', () => {
    expect(validateReminderPolicy(true, '3')).toEqual({ ok: true, enabled: true, perMonth: 3 });
    expect(validateReminderPolicy(true, '11').ok).toBe(false);
    expect(validateReminderPolicy(true, '1.5').ok).toBe(false);
    expect(validateReminderPolicy(true, '').ok).toBe(false);
  });
});
