import { maskForClaude } from './mask';

export type AgentRole =
  | 'intake_interpreter'
  | 'buyer_concierge'
  | 'vendor_liaison'
  | 'negotiator'
  | 'assist'
  | 'summariser'
  | 'moderator'
  | 'quote_parser';

/** Roles whose output can reach a vendor. */
export const VENDOR_FACING: ReadonlySet<AgentRole> = new Set(['vendor_liaison', 'negotiator', 'assist']);

/** Keys that must never be in any context, for any role. Finding one is a bug, so it fails closed. */
const FORBIDDEN_KEYS = /ceiling|target|walk_?away|budget_?max|max_?budget|hard_?limit|phone|email|account_?(number|no)|\bbvn\b|\bnin\b|full_?name|address/i;

const COMMON = ['categoryName', 'categorySlug', 'areaSlug', 'summary', 'language'] as const;

/** The only fields each role may be given. Anything else is dropped. */
const ALLOWED: Record<AgentRole, ReadonlyArray<string>> = {
  intake_interpreter: [...COMMON, 'userMessage'],
  buyer_concierge: [...COMMON, 'userMessage', 'facts'],
  vendor_liaison: [...COMMON, 'vendorAlias', 'vendorMessage', 'facts'],
  negotiator: [...COMMON, 'vendorAlias', 'buyerAlias', 'vendorMessage', 'roundNumber', 'vendorQuoteNaira', 'counterNaira', 'reasonCodes'],
  assist: [...COMMON, 'vendorAlias', 'buyerAlias', 'vendorMessage', 'vendorQuoteNaira', 'counterNaira', 'reasonCodes'],
  summariser: [...COMMON, 'items'],
  moderator: ['message', 'senderRole'],
  quote_parser: ['vendorMessage', 'language'],
};

/** Free-text fields: masked, trimmed and fenced as untrusted data. */
const UNTRUSTED_TEXT = new Set(['userMessage', 'vendorMessage', 'message']);
const MAX_TEXT = 2_000;

export class ContextError extends Error {
  constructor(readonly code: 'forbidden_field' | 'secret_in_context') {
    super(`context_${code}`);
    this.name = 'ContextError';
  }
}

function findForbiddenKey(value: unknown, depth = 0): boolean {
  if (depth > 6 || !value || typeof value !== 'object') return false;
  for (const [k, v] of Object.entries(value as Record<string, unknown>)) {
    if (FORBIDDEN_KEYS.test(k) || findForbiddenKey(v, depth + 1)) return true;
  }
  return false;
}

export function wrapUntrusted(label: string, text: string): string {
  const safe = text.replace(/<\/?untrusted[^>]*>/gi, '');
  return `<untrusted_${label}>\n${safe}\n</untrusted_${label}>`;
}

export type BuiltContext = { fields: Record<string, unknown>; masked: number };

/**
 * Build what a role may see. `names` turns real names into aliases. `secrets` are values (such as the
 * buyer's ceiling) that must not appear anywhere in the result: the built context is inspected, not
 * the model's answer.
 */
export function buildContext(
  role: AgentRole,
  input: Readonly<Record<string, unknown>>,
  opts: { names?: Readonly<Record<string, string>>; secrets?: ReadonlyArray<string | number> } = {},
): BuiltContext {
  if (findForbiddenKey(input)) throw new ContextError('forbidden_field');
  const fields: Record<string, unknown> = {};
  let masked = 0;
  for (const key of ALLOWED[role]) {
    if (!(key in input) || input[key] === undefined || input[key] === null) continue;
    const value = input[key];
    if (typeof value === 'string') {
      const m = maskForClaude(value.slice(0, MAX_TEXT), opts.names);
      masked += m.masked;
      fields[key] = UNTRUSTED_TEXT.has(key) ? wrapUntrusted(key, m.text) : m.text;
    } else {
      fields[key] = value;
    }
  }
  const serialised = JSON.stringify(fields);
  for (const secret of opts.secrets ?? []) {
    const s = String(secret);
    if (s.length >= 3 && serialised.includes(s)) throw new ContextError('secret_in_context');
  }
  return { fields, masked };
}
