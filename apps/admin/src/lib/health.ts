// Words and limits for the Health page. No imports, so tests can load it directly.

export type HealthState = 'green' | 'amber' | 'red';

export type HealthDetail = {
  name: string;
  waiting?: number;
  stuck?: number;
  failed?: number;
  count?: number;
  bad?: boolean;
  last_good_at?: string | null;
};

export type HealthRow = {
  area: string;
  label: string;
  state: HealthState;
  problems: number;
  last_good_at: string | null;
  red_since: string | null;
  summary: string;
  details: HealthDetail[];
};

export type HealthOverview = {
  checked_at: string;
  rows: HealthRow[];
  settings: Record<string, number>;
  can_edit: boolean;
};

export const STATE_WORDS: Record<HealthState, string> = { green: 'Working', amber: 'Check', red: 'Problem' };

export const STATE_TONES: Record<HealthState, 'success' | 'warning' | 'danger'> = { green: 'success', amber: 'warning', red: 'danger' };

export const THRESHOLD_FIELDS: ReadonlyArray<{ key: string; label: string; min: number; max: number }> = [
  { key: 'red_alert_minutes', label: 'Alert admins when red for (minutes)', min: 5, max: 1440 },
  { key: 'pending_payment_minutes', label: 'A payment is pending too long after (minutes)', min: 5, max: 10080 },
  { key: 'webhook_grace_minutes', label: 'Provider message is missing after (minutes)', min: 5, max: 1440 },
  { key: 'stuck_job_minutes', label: 'A job or message is stuck after (minutes)', min: 2, max: 1440 },
  { key: 'payout_unpaid_days', label: 'A released payout is late after (days)', min: 1, max: 60 },
  { key: 'payout_settlement_days', label: 'Waiting for settlement is late after (days)', min: 1, max: 60 },
  { key: 'failure_red_count', label: 'Red from this many failures in a day', min: 1, max: 10000 },
  { key: 'failure_red_pct', label: 'and this failure rate (percent)', min: 1, max: 100 },
];

/** The first thing wrong with the typed values, or null when they can be saved. */
export function thresholdProblem(values: Record<string, string>, reason: string): string | null {
  for (const field of THRESHOLD_FIELDS) {
    const value = Number(values[field.key]);
    if (!Number.isInteger(value) || value < field.min || value > field.max) {
      return `${field.label}: enter a whole number from ${field.min} to ${field.max}.`;
    }
  }
  return reason.trim().length < 5 ? 'Say why you are changing this (at least 5 characters).' : null;
}

export function detailText(detail: HealthDetail): string {
  if (detail.waiting !== undefined) return `${detail.waiting} waiting, ${detail.stuck ?? 0} stuck`;
  if (detail.failed !== undefined) return `${detail.failed} gave up in 24 hours`;
  if (detail.count !== undefined) return String(detail.count);
  return detail.bad ? 'Failing or late' : detail.last_good_at ? 'On time' : 'Not run yet';
}

export function plainName(name: string): string {
  const words = name.replace(/^askalert[-_]/, '').replace(/[-_]/g, ' ');
  return words.charAt(0).toUpperCase() + words.slice(1);
}
