/** Human-readable labels for notification parameters.
 *
 * Rules (Block B):
 *  - Every param that could be a database code goes through one of these helpers.
 *  - Never pass meter codes, enum values, UUIDs, or raw column names as display text.
 */

const METER_LABELS: Record<string, string> = {
  request: 'Requests',
  relay_message: 'Relay Messages',
  assist_suggestion: 'AI Suggestions',
  ai_suggestion: 'AI Suggestions',
  autopilot_session: 'Autopilot Sessions',
  lead_alert: 'Lead Alerts',
  chat_message: 'Messages',
  ai_call: 'AI Calls',
  stt_minute: 'Voice Minutes',
  wa_service: 'WhatsApp Service',
  wa_template: 'WhatsApp Templates',
  vendor_reply: 'Vendor Replies',
  booking: 'Bookings',
  review_request: 'Review Requests',
  outbound_message: 'Outbound Messages',
  mission_start: 'Missions',
};

const PLAN_LABELS: Record<string, string> = {
  free: 'Free',
  starter: 'Starter',
  pro: 'Pro',
  professional: 'Professional',
  growth: 'Growth',
  business: 'Business',
  enterprise: 'Enterprise',
};

const MODE_LABELS: Record<string, string> = {
  buyer: 'buyer',
  vendor: 'vendor',
  account: 'account',
};

const STATE_LABELS: Record<string, string> = {
  active: 'Active',
  cancelled: 'Cancelled',
  expired: 'Expired',
  pending: 'Pending',
  suspended: 'Suspended',
  approved: 'Approved',
  rejected: 'Rejected',
  needs_info: 'Needs more information',
};

export function meterLabel(code: string): string {
  return METER_LABELS[code] ?? code.replace(/_/g, ' ');
}

export function planLabel(code: string): string {
  return PLAN_LABELS[code] ?? code.replace(/_/g, ' ');
}

export function modeLabel(code: string): string {
  return MODE_LABELS[code] ?? code;
}

export function stateLabel(code: string): string {
  return STATE_LABELS[code] ?? code.replace(/_/g, ' ');
}

/** "Lead Alerts and Messages" / "Lead Alerts, Messages and AI Calls" */
export function joinList(items: string[]): string {
  if (items.length === 0) return '';
  if (items.length === 1) return items[0]!;
  const last = items[items.length - 1]!;
  const rest = items.slice(0, -1);
  return `${rest.join(', ')} and ${last}`;
}

/** Format integer kobo as Naira string: formatNaira(150000) → "₦1,500.00" */
export function formatNaira(kobo: number): string {
  if (!Number.isInteger(kobo)) throw new TypeError('formatNaira: kobo must be an integer');
  return new Intl.NumberFormat('en-NG', {
    style: 'currency',
    currency: 'NGN',
    minimumFractionDigits: 2,
  }).format(kobo / 100);
}

/** Format an ISO date string in Lagos time (Africa/Lagos = UTC+1). */
export function formatDate(iso: string): string {
  const d = new Date(iso);
  return d.toLocaleDateString('en-NG', {
    timeZone: 'Africa/Lagos',
    day: 'numeric',
    month: 'long',
    year: 'numeric',
  });
}

/** Interpolate {{param}} tokens in a template string using a params map.
 *
 * Returns the rendered string. Throws if any {{token}} remains unresolved
 * (call with strict = false to skip that check).
 */
export function renderTemplate(
  template: string,
  params: Record<string, string | number>,
  strict = true,
): string {
  const rendered = template.replace(/\{\{(\w+)\}\}/g, (match, key: string) => {
    const val = params[key];
    return val !== undefined ? String(val) : match;
  });
  if (strict && /\{\{\w+\}\}/.test(rendered)) {
    const missing = rendered.match(/\{\{\w+\}\}/g) ?? [];
    throw new Error(`renderTemplate: unresolved tokens: ${missing.join(', ')}`);
  }
  return rendered;
}
