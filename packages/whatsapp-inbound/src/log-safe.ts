const PHONE_LIKE = /\+?\d[\d\s\-().]{7,}\d/g;
const EMAIL_LIKE = /[A-Z0-9._%+-]+@[A-Z0-9.-]+\.[A-Z]{2,}/gi;

/** Strip phone numbers and emails from any string destined for logs. */
export function sanitizeForLog(value: string): string {
  return value.replace(PHONE_LIKE, '[redacted]').replace(EMAIL_LIKE, '[redacted]');
}

export function assertLogSafe(fields: Record<string, unknown>): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  for (const [key, raw] of Object.entries(fields)) {
    if (typeof raw === 'string') {
      out[key] = sanitizeForLog(raw);
    } else if (raw && typeof raw === 'object' && !Array.isArray(raw)) {
      out[key] = assertLogSafe(raw as Record<string, unknown>);
    } else {
      out[key] = raw;
    }
  }
  return out;
}

/** True if a log line contains raw phone digits (test helper). */
export function logContainsPhoneOrBody(logLine: string, phone: string, body: string): boolean {
  const digits = phone.replace(/\D/g, '');
  if (digits && logLine.includes(digits)) {
    return true;
  }
  if (body && logLine.includes(body)) {
    return true;
  }
  return false;
}
