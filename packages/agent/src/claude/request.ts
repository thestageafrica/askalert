import type { ClaudeCallInput } from './client';
import type { JsonSchema } from './schema';

/**
 * The ONE place a Messages API request body is built. The production client and the eval harness
 * both go through it, so what is tested is what is sent.
 *
 * Current models (Haiku, Sonnet, Opus, Fable and Mythos from generation 5 on) reject, with a 400:
 *   - temperature, top_p or top_k set to a non-default value (so we never send them);
 *   - an assistant prefill (the last message being an assistant turn);
 *   - thinking with budget_tokens, or thinking of type "disabled";
 *   - a forced tool_choice of "any" or "tool".
 * Thinking is on by default (adaptive). We control its depth with output_config.effort, and ask for
 * JSON through output_config.format (structured outputs), never through prefill.
 */

const MODERN = /^claude-(haiku|sonnet|opus|fable|mythos)-([5-9]|\d{2,})/;

export function isModernModel(model: string): boolean {
  return MODERN.test(model);
}

export type Effort = 'low' | 'medium' | 'high' | 'xhigh' | 'max';

/** Thinking tokens come out of max_tokens, so short replies need room above their own length. */
export const THINKING_HEADROOM_TOKENS = 1024;

/** Fields that must never appear in a request body for a modern model. */
export const BANNED_FIELDS_MODERN = ['temperature', 'top_p', 'top_k'] as const;

export class RequestBuildError extends Error {
  constructor(readonly reason: 'assistant_prefill' | 'empty_messages') {
    super(`request_${reason}`);
    this.name = 'RequestBuildError';
  }
}

/**
 * Structured outputs accept a limited JSON Schema. Keep the shape (types, required, enums, nesting)
 * and drop the keywords they do not take. Our own validator still enforces the dropped limits.
 */
export function toApiSchema(schema: JsonSchema): Record<string, unknown> | null {
  if (schema.type === 'object' && !schema.properties) return null; // free-form object: not expressible
  const out: Record<string, unknown> = {};
  if (schema.type) out.type = schema.type;
  if (schema.enum) out.enum = schema.enum;
  if (schema.type === 'object') {
    out.properties = Object.fromEntries(
      Object.entries(schema.properties ?? {}).map(([k, v]) => [k, toApiSchema(v) ?? { type: 'string' }]),
    );
    out.required = schema.required ?? Object.keys(schema.properties ?? {});
    out.additionalProperties = false;
  }
  if (schema.type === 'array' && schema.items) out.items = toApiSchema(schema.items) ?? { type: 'string' };
  return out;
}

export function buildMessagesRequest(input: ClaudeCallInput): Record<string, unknown> {
  if (input.messages.length === 0) throw new RequestBuildError('empty_messages');
  const modern = isModernModel(input.model);
  const last = input.messages[input.messages.length - 1];
  if (modern && last?.role === 'assistant') throw new RequestBuildError('assistant_prefill');

  const system = [
    { type: 'text', text: input.system.stable, cache_control: { type: 'ephemeral' } },
    ...(input.system.dynamic ? [{ type: 'text', text: input.system.dynamic }] : []),
  ];

  const body: Record<string, unknown> = {
    model: input.model,
    max_tokens: modern ? input.maxTokens + THINKING_HEADROOM_TOKENS : input.maxTokens,
    system,
    messages: input.messages,
  };

  if (modern) {
    const outputConfig: Record<string, unknown> = { effort: input.effort ?? 'low' };
    const schema = input.schema ? toApiSchema(input.schema) : null;
    if (schema) outputConfig.format = { type: 'json_schema', schema };
    body.output_config = outputConfig;
    // Deliberately absent: temperature, top_p, top_k, thinking, tool_choice, prefill.
  } else if (input.temperature !== undefined) {
    body.temperature = input.temperature; // older models only
  }
  return body;
}
