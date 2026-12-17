/** A small JSON-schema subset, enough to hold a model to a strict shape. No dependencies. */
export type JsonSchema = {
  type?: 'object' | 'array' | 'string' | 'number' | 'integer' | 'boolean' | 'null';
  properties?: Record<string, JsonSchema>;
  required?: string[];
  additionalProperties?: boolean;
  items?: JsonSchema;
  enum?: ReadonlyArray<string | number | boolean | null>;
  minLength?: number;
  maxLength?: number;
  minimum?: number;
  maximum?: number;
  maxItems?: number;
};

export function validateAgainstSchema(schema: JsonSchema, value: unknown, path = '$'): string[] {
  const errors: string[] = [];
  const t = schema.type;
  const kind = Array.isArray(value) ? 'array' : value === null ? 'null' : typeof value;
  if (t === 'integer') {
    if (typeof value !== 'number' || !Number.isInteger(value)) errors.push(`${path}: expected integer`);
  } else if (t && kind !== t) {
    errors.push(`${path}: expected ${t}`);
    return errors;
  }
  if (schema.enum && !schema.enum.includes(value as never)) errors.push(`${path}: not an allowed value`);
  if (typeof value === 'string') {
    if (schema.minLength != null && value.length < schema.minLength) errors.push(`${path}: too short`);
    if (schema.maxLength != null && value.length > schema.maxLength) errors.push(`${path}: too long`);
  }
  if (typeof value === 'number') {
    if (schema.minimum != null && value < schema.minimum) errors.push(`${path}: below minimum`);
    if (schema.maximum != null && value > schema.maximum) errors.push(`${path}: above maximum`);
  }
  if (Array.isArray(value)) {
    if (schema.maxItems != null && value.length > schema.maxItems) errors.push(`${path}: too many items`);
    if (schema.items) value.forEach((v, i) => errors.push(...validateAgainstSchema(schema.items as JsonSchema, v, `${path}[${i}]`)));
  }
  if (value && typeof value === 'object' && !Array.isArray(value)) {
    const obj = value as Record<string, unknown>;
    for (const key of schema.required ?? []) if (!(key in obj)) errors.push(`${path}.${key}: missing`);
    for (const [key, sub] of Object.entries(schema.properties ?? {})) {
      if (key in obj) errors.push(...validateAgainstSchema(sub, obj[key], `${path}.${key}`));
    }
    if (schema.additionalProperties === false) {
      for (const key of Object.keys(obj)) if (!(key in (schema.properties ?? {}))) errors.push(`${path}.${key}: not allowed`);
    }
  }
  return errors;
}

/**
 * A short code for why an answer failed the schema, for logs and the call record: the field and the kind of problem, such as
 * "$.reason:too_long" or "$.flags[]:not_allowed_value". It never contains the model's text: a key the model invented is
 * reported as "extra_key", and array positions are dropped.
 */
export function schemaProblemCode(errors: ReadonlyArray<string>): string {
  const codes = errors.slice(0, 3).map((e) => {
    const i = e.indexOf(': ');
    if (i < 0) return 'other';
    const kind = e.slice(i + 2).trim().replace(/\s+/g, '_');
    if (kind === 'not_allowed') return 'extra_key';
    const path = e.slice(0, i).replace(/\[\d+\]/g, '[]').replace(/[^A-Za-z0-9_.$\[\]]/g, '');
    return `${path}:${kind}`;
  });
  return codes.join(',').slice(0, 60) || 'other';
}

/** Pull the first JSON object out of model text (it may be wrapped in a code fence or prose). */
export function parseJsonObject(text: string): unknown {
  const start = text.indexOf('{');
  const end = text.lastIndexOf('}');
  if (start < 0 || end <= start) return undefined;
  try {
    return JSON.parse(text.slice(start, end + 1));
  } catch {
    return undefined;
  }
}
