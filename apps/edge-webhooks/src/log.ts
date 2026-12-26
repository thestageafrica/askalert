/** Safe structured logs — never include message bodies or phone numbers. */
export function logInfo(
  action: string,
  fields: Record<string, string | number | boolean> = {},
): void {
  console.log(JSON.stringify({ level: 'info', action, ...fields }));
}

export function logError(
  action: string,
  fields: Record<string, string | number | boolean> = {},
): void {
  console.error(JSON.stringify({ level: 'error', action, ...fields }));
}

/** An event name from a provider, cut down to what a name can be, so nothing else from a body reaches a log. */
export function safeName(value: string): string {
  return value.replace(/[^a-z0-9._-]/gi, '').slice(0, 40);
}
