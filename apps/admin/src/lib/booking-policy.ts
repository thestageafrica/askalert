import { z } from 'zod';

/** One editable booking rule. The limits match the database checks, so a bad value is caught before saving. */
export type PolicyField =
  | { key: string; label: string; hint: string; kind: 'number'; unit: string; min: number; max: number; step: number }
  | { key: string; label: string; hint: string; kind: 'switch' }
  | { key: string; label: string; hint: string; kind: 'choice'; options: Array<{ value: string; label: string }> };

export const POLICY_GROUPS: Array<{ title: string; fields: PolicyField[] }> = [
  {
    title: 'Visits',
    fields: [
      { key: 'checkin_opens_minutes', label: 'Check-in opens before the visit', hint: 'How early the check-in code box opens for the vendor. 120 means 2 hours before.', kind: 'number', unit: 'minutes', min: 0, max: 1440, step: 5 },
      { key: 'checkin_grace_minutes', label: 'Late after the visit time', hint: 'After this long with no check-in the vendor is shown as late and gets late reminders. Nothing is cancelled.', kind: 'number', unit: 'minutes', min: 0, max: 240, step: 5 },
      { key: 'visit_silence_hours', label: 'Review an unconfirmed visit after', hint: 'If a visit is still not confirmed this many hours after its time, admins are notified to contact both sides. Nothing is cancelled or refunded automatically.', kind: 'number', unit: 'hours', min: 1, max: 168, step: 1 },
      { key: 'visit_max_days_ahead', label: 'Furthest visit date', hint: 'How many days ahead a visit can be set.', kind: 'number', unit: 'days', min: 1, max: 90, step: 1 },
      { key: 'arrival_code_tries', label: 'Arrival code tries', hint: 'Wrong codes allowed before check-in locks.', kind: 'number', unit: 'tries', min: 1, max: 20, step: 1 },
      { key: 'require_visit_time_on_offer', label: 'Require a visit time on every inspection offer', hint: 'Leave off until the WhatsApp quote flow asks for a date.', kind: 'switch' },
      { key: 'require_arrival_before_visit_done', label: "Require the buyer's code before the visit can be marked done", hint: 'Off lets a vendor mark a visit done with no check-in.', kind: 'switch' },
    ],
  },
  {
    title: 'Reschedule and cancel',
    fields: [
      { key: 'reschedule_limit', label: 'Changes allowed per booking', hint: 'Set 0 to switch rescheduling off.', kind: 'number', unit: 'changes', min: 0, max: 10, step: 1 },
      { key: 'reschedule_cutoff_hours', label: 'No changes within', hint: 'Hours before the visit when changing is closed.', kind: 'number', unit: 'hours', min: 0, max: 168, step: 1 },
      { key: 'cancel_free_hours', label: 'Free cancellation until', hint: 'Hours before the visit.', kind: 'number', unit: 'hours', min: 0, max: 720, step: 1 },
      { key: 'late_cancel_refund_pct', label: 'Late cancellation: share of the fee returned', hint: 'Applied to the fee less AskAlert commission.', kind: 'number', unit: '%', min: 0, max: 100, step: 1 },
    ],
  },
  {
    title: 'Missed visits and strikes',
    fields: [
      { key: 'noshow_review_days', label: 'Days an admin can overturn the outcome', hint: 'Review window after a missed visit.', kind: 'number', unit: 'days', min: 1, max: 60, step: 1 },
      { key: 'vendor_strike_limit', label: 'Strikes before the vendor is reviewed', hint: 'Counted for vendor no-shows and late cancellations.', kind: 'number', unit: 'strikes', min: 1, max: 20, step: 1 },
    ],
  },
  {
    title: 'Job and payment timing',
    fields: [
      { key: 'no_job_price_days', label: 'Days to send a job price after the visit', hint: 'After this a case opens for you to decide. Nothing is refunded by itself.', kind: 'number', unit: 'days', min: 1, max: 60, step: 1 },
      { key: 'change_cap_pct', label: 'Job price change cap', hint: 'Extra work above this share needs a new agreement.', kind: 'number', unit: '%', min: 0, max: 1000, step: 1 },
      { key: 'fee_auto_confirm_hours', label: 'Visit auto-confirms after', hint: 'Hours after the vendor marks the visit done.', kind: 'number', unit: 'hours', min: 0, max: 720, step: 1 },
      { key: 'job_auto_confirm_hours', label: 'Job auto-confirms after', hint: 'Hours after the vendor marks the job done with no report from the buyer. The buyer sees "auto-confirms in Nh" and gets a reminder 24 hours before.', kind: 'number', unit: 'hours', min: 1, max: 720, step: 1 },
      { key: 'bank_change_pause_hours', label: 'Payout pause after a bank change', hint: 'When a vendor changes the payout account, payouts are paused for this many hours and the vendor is told. 0 turns the pause off.', kind: 'number', unit: 'hours', min: 0, max: 720, step: 1 },
      { key: 'payout_release_mode', label: 'Payout release', hint: 'Manual means an admin releases each payout.', kind: 'choice', options: [{ value: 'manual', label: 'Manual' }, { value: 'automatic', label: 'Automatic' }] },
      { key: 'conditional_payout_release', label: 'Pay the inspection share only after the job price is sent', hint: 'Also turns on the payout review below. Off: payable after the visit confirm window, as before.', kind: 'switch' },
      { key: 'payout_review_mode', label: 'Inspection payout review', hint: 'Which inspection payouts an admin must approve first.', kind: 'choice', options: [{ value: 'manual_all', label: 'All of them' }, { value: 'manual_new_vendors', label: 'New vendors only' }, { value: 'auto_with_flags', label: 'Only flagged bookings' }] },
      { key: 'new_vendor_jobs', label: 'Jobs before a vendor is no longer new', hint: 'Used when only new vendors are reviewed.', kind: 'number', unit: 'jobs', min: 0, max: 1000, step: 1 },
      { key: 'review_target_hours', label: 'Target time for an admin decision', hint: 'Past this a super admin is alerted.', kind: 'number', unit: 'hours', min: 1, max: 336, step: 1 },
    ],
  },
];

const ALL_FIELDS: PolicyField[] = POLICY_GROUPS.flatMap((g) => g.fields);

/** The settings row as the database returns it. Unknown columns are ignored. */
export const policyRowSchema = z.record(z.string(), z.unknown());
export type PolicyRow = z.infer<typeof policyRowSchema>;

export type PolicyEdits = Record<string, string | boolean>;

/** The values the admin changed, ready to send. Returns an error text when a value is out of range. */
export function buildPolicyPatch(
  current: PolicyRow,
  edits: PolicyEdits,
): { ok: true; patch: Record<string, number | boolean | string> } | { ok: false; error: string } {
  const patch: Record<string, number | boolean | string> = {};
  for (const field of ALL_FIELDS) {
    if (!(field.key in edits)) continue;
    const raw = edits[field.key];
    if (field.kind === 'switch') {
      if (typeof raw === 'boolean' && raw !== current[field.key]) patch[field.key] = raw;
    } else if (field.kind === 'choice') {
      if (typeof raw === 'string' && field.options.some((o) => o.value === raw) && raw !== current[field.key]) patch[field.key] = raw;
    } else {
      const n = Number(raw);
      if (typeof raw !== 'string' || raw.trim() === '' || !Number.isFinite(n)) return { ok: false, error: `${field.label}: enter a number.` };
      if (n < field.min || n > field.max) return { ok: false, error: `${field.label}: use a value from ${field.min} to ${field.max}.` };
      if (field.step >= 1 && !Number.isInteger(n)) return { ok: false, error: `${field.label}: use a whole number.` };
      if (n !== Number(current[field.key])) patch[field.key] = n;
    }
  }
  return { ok: true, patch };
}
