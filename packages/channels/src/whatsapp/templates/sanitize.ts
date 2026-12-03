export type SanitizeResult =
  | { ok: true; value: string }
  | { ok: false; error: string };

const MAX_VAR_LENGTH = 60;

/** Fail closed: strip newlines/tabs, collapse spaces, enforce max length. */
export function sanitizeTemplateVariable(
  raw: unknown,
  options?: { maxLength?: number; allowEmpty?: boolean },
): SanitizeResult {
  if (raw == null) {
    return options?.allowEmpty ? { ok: true, value: '' } : { ok: false, error: 'missing_variable' };
  }
  if (typeof raw !== 'string' && typeof raw !== 'number' && typeof raw !== 'boolean') {
    return { ok: false, error: 'invalid_variable_type' };
  }
  let value = String(raw);
  if (/[\r\n\t]/.test(value)) {
    value = value.replace(/[\r\n\t]+/g, ' ');
  }
  value = value.replace(/ {2,}/g, ' ').trim();
  const max = options?.maxLength ?? MAX_VAR_LENGTH;
  if (value.length > max) {
    return { ok: false, error: 'variable_too_long' };
  }
  if (!value && !options?.allowEmpty) {
    return { ok: false, error: 'empty_variable' };
  }
  return { ok: true, value };
}

export function sanitizeVariableMap(
  names: string[],
  values: Record<string, unknown>,
): { ok: true; positional: string[] } | { ok: false; error: string } {
  const positional: string[] = [];
  for (const name of names) {
    const result = sanitizeTemplateVariable(values[name]);
    if (!result.ok) {
      return { ok: false, error: `${name}:${result.error}` };
    }
    positional.push(result.value);
  }
  if (Object.keys(values).length < names.length) {
    return { ok: false, error: 'parameter_count_mismatch' };
  }
  return { ok: true, positional };
}
