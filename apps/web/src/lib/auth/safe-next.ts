/**
 * Where sign-in may send a person back to: a path inside this app, query string kept (detail pages are /x/detail/?id=...).
 * Anything else (another site, a protocol-relative address, a backslash trick) becomes the fallback.
 */
export function safeNextPath(raw: string | null | undefined, fallback = '/app/'): string {
  if (!raw || typeof raw !== 'string') return fallback;
  if (!(raw.startsWith('/app/') || raw.startsWith('/vendor/'))) return fallback;
  if (raw.includes('\\') || raw.startsWith('//') || /[\u0000-\u001f]/.test(raw)) return fallback;
  return raw;
}
