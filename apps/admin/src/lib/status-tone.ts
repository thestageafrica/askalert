/** One colour meaning for every status in the admin app. */
export type Tone = 'neutral' | 'info' | 'success' | 'warning' | 'danger' | 'accent';

const SUCCESS = new Set([
  'paid', 'done', 'completed', 'released', 'approved', 'active', 'live', 'matched', 'booked',
  'verified', 'delivered', 'sent', 'buyer_confirmed', 'successful', 'settled', 'resolved', 'closed',
]);
const WARNING = new Set([
  'pending', 'ready', 'pending_review', 'awaiting_review', 'awaiting_user', 'unsettled',
  'difference', 'paused', 'uncollected', 'not_scanned', 'draft', 'needs_admin', 'suspended', 'pending_charge',
]);
const DANGER = new Set([
  'failed', 'rejected', 'cancelled', 'canceled', 'expired', 'unmet', 'disputed', 'buyer_rejected',
  'refused', 'error', 'declined', 'frozen',
]);
const ACCENT = new Set([
  'processing', 'scanning', 'outreach', 'collecting', 'ranking', 'searching', 'matching', 'submitted',
  'shortlisted', 'negotiating', 'refunded', 'in_progress', 'service', 'visit',
]);

/** Maps a raw status word (snake_case or plain) to a tone. Unknown words are neutral. */
export function toneForStatus(status: string | null | undefined): Tone {
  const key = (status ?? '').trim().toLowerCase().replaceAll(' ', '_');
  if (SUCCESS.has(key)) return 'success';
  if (DANGER.has(key)) return 'danger';
  if (WARNING.has(key)) return 'warning';
  if (ACCENT.has(key)) return 'accent';
  return 'neutral';
}

/** Turns snake_case into a sentence-case label. */
export function statusLabel(status: string | null | undefined): string {
  const text = (status ?? '').replaceAll('_', ' ').trim();
  return text ? text.charAt(0).toUpperCase() + text.slice(1) : '—';
}
