import { describe, expect, it, vi } from 'vitest';
import { createClaudeClient, type ClaudeCallInput } from './client';
import {
  BANNED_FIELDS_MODERN,
  RequestBuildError,
  THINKING_HEADROOM_TOKENS,
  buildMessagesRequest,
  isModernModel,
  toApiSchema,
} from './request';

const FAMILIES = ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-sonnet-5', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-mythos-5-2'];
const base = (model: string, extra: Partial<ClaudeCallInput> = {}): ClaudeCallInput => ({
  model,
  system: { stable: 'rules', dynamic: 'now' },
  messages: [{ role: 'user', content: 'hi' }],
  maxTokens: 300,
  ...extra,
});

describe('request builder: fields the current models reject are never sent', () => {
  for (const model of FAMILIES) {
    it(`${model}: no sampling, thinking, tool_choice or prefill, even when the caller asks`, () => {
      expect(isModernModel(model)).toBe(true);
      // The caller asks for sampling values (as the old code did on every call).
      const body = buildMessagesRequest(base(model, { temperature: 0.2 }));
      for (const field of BANNED_FIELDS_MODERN) expect(body).not.toHaveProperty(field);
      expect(body).not.toHaveProperty('thinking'); // no budget_tokens, no type "disabled"
      expect(body).not.toHaveProperty('tool_choice'); // no forced tool
      expect(JSON.stringify(body)).not.toMatch(/budget_tokens|"disabled"|"tool_choice"|"top_p"|"top_k"|"temperature"/);
      const messages = body.messages as Array<{ role: string }>;
      expect(messages[messages.length - 1]?.role).toBe('user');
    });

    it(`${model}: an assistant prefill is refused before anything is sent`, () => {
      const input = base(model, { messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: '{' }] });
      expect(() => buildMessagesRequest(input)).toThrow(RequestBuildError);
    });
  }

  it('uses effort low by default, leaves room for thinking, and caches the stable system part', () => {
    const body = buildMessagesRequest(base('claude-haiku-5-5'));
    expect(body.output_config).toEqual({ effort: 'low' });
    expect(body.max_tokens).toBe(300 + THINKING_HEADROOM_TOKENS);
    const system = body.system as Array<Record<string, unknown>>;
    expect(system[0]?.cache_control).toEqual({ type: 'ephemeral' });
    expect(system[1]?.cache_control).toBeUndefined();
    expect(buildMessagesRequest(base('claude-sonnet-5-5', { effort: 'medium' })).output_config).toEqual({ effort: 'medium' });
  });

  it('asks for JSON through structured outputs, never prefill', () => {
    const schema = { type: 'object' as const, required: ['reply'], properties: { reply: { type: 'string' as const, maxLength: 200 } } };
    const body = buildMessagesRequest(base('claude-haiku-5-5', { schema }));
    expect(body.output_config).toEqual({
      effort: 'low',
      format: { type: 'json_schema', schema: { type: 'object', properties: { reply: { type: 'string' } }, required: ['reply'], additionalProperties: false } },
    });
    const messages = body.messages as Array<{ role: string }>;
    expect(messages.every((m) => m.role !== 'assistant')).toBe(true);
  });

  it('a free-form object schema (cannot be expressed) sends no format and is checked locally', () => {
    expect(toApiSchema({ type: 'object' })).toBeNull();
    const body = buildMessagesRequest(base('claude-haiku-5-5', { schema: { type: 'object' } }));
    expect(body.output_config).toEqual({ effort: 'low' });
  });

  it('older models keep their own rules, so nothing else changes', () => {
    expect(isModernModel('claude-haiku-4-5')).toBe(false);
    const body = buildMessagesRequest(base('claude-haiku-4-5', { temperature: 0.2 }));
    expect(body.temperature).toBe(0.2);
    expect(body).not.toHaveProperty('output_config');
    expect(body.max_tokens).toBe(300);
  });
});

describe('the client sends exactly what the builder builds (one path for production and the harness)', () => {
  it('the body on the wire equals buildMessagesRequest(input) and carries no banned field', async () => {
    const sent: string[] = [];
    const fetchImpl = vi.fn(async (_u: unknown, init?: RequestInit) => {
      sent.push(String(init?.body));
      return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 5, output_tokens: 1 } }), { status: 200 });
    }) as unknown as typeof fetch;
    const client = createClaudeClient({ apiKey: 'k-test', fetchImpl });
    for (const model of FAMILIES) {
      const input = base(model, { temperature: 0.7, schema: { type: 'object', required: ['a'], properties: { a: { type: 'string' } } } });
      await client.complete(input);
      expect(JSON.parse(sent[sent.length - 1]!)).toEqual(JSON.parse(JSON.stringify(buildMessagesRequest(input))));
      expect(sent[sent.length - 1]).not.toMatch(/"temperature"|"top_p"|"top_k"|budget_tokens|tool_choice/);
    }
  });

  it('a request that cannot be built never reaches the network', async () => {
    const fetchImpl = vi.fn() as unknown as typeof fetch;
    const client = createClaudeClient({ apiKey: 'k-test', fetchImpl });
    await expect(
      client.complete(base('claude-haiku-5-5', { messages: [{ role: 'user', content: 'q' }, { role: 'assistant', content: '{' }] })),
    ).rejects.toMatchObject({ code: 'bad_request' });
    expect(fetchImpl).not.toHaveBeenCalled();
  });

  it('keeps the API error type and message (truncated) for preflight, and never the key', async () => {
    const fetchImpl = (async () =>
      new Response(JSON.stringify({ error: { type: 'invalid_request_error', message: 'x'.repeat(500) } }), { status: 400 })) as unknown as typeof fetch;
    const client = createClaudeClient({ apiKey: 'sk-ant-SECRET', fetchImpl });
    const err = (await client.complete(base('claude-haiku-5-5')).catch((e: unknown) => e)) as { detail?: { type: string; message: string }; message: string };
    expect(err.detail?.type).toBe('invalid_request_error');
    expect(err.detail?.message.length).toBe(300);
    expect(JSON.stringify(err) + err.message).not.toContain('sk-ant-SECRET');
  });
});

describe('no code path sends a temperature to a generation 5 model', () => {
  it('the runner passes the gate temperature, the claude-test-connection call passes none, and the body has no temperature either way', async () => {
    const { createRoleRunner } = await import('./runner');
    for (const model of ['claude-haiku-5-5', 'claude-sonnet-5-5']) {
      const bodies: Array<Record<string, unknown>> = [];
      const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
        bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
        return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 1, output_tokens: 1 } }), { status: 200 });
      }) as unknown as typeof fetch;
      const client = createClaudeClient({ apiKey: 'k', fetchImpl, sleep: async () => undefined });
      const db = { gate: async () => ({ allowed: true, model, max_output_tokens: 100, temperature: 0.3 }), record: async () => undefined };
      await createRoleRunner({ client, db }).run({ role: 'vendor_liaison', system: { stable: 's' }, messages: [{ role: 'user', content: 'q' }], fallback: () => null });
      await client.complete({ model, system: { stable: 's' }, messages: [{ role: 'user', content: 'ping' }], maxTokens: 16 });
      await client.complete({ model, system: { stable: 's' }, messages: [{ role: 'user', content: 'ping' }], maxTokens: 16, temperature: 0 });
      expect(bodies).toHaveLength(3);
      for (const b of bodies) {
        expect(Object.keys(b)).not.toContain('temperature');
        expect(Object.keys(b)).not.toContain('top_p');
        expect(Object.keys(b)).not.toContain('top_k');
      }
    }
  });
  it('an older model still gets its temperature', () => {
    expect(buildMessagesRequest({ model: 'claude-haiku-4-5', system: { stable: 's' }, messages: [{ role: 'user', content: 'q' }], maxTokens: 10, temperature: 0.3 })).toMatchObject({ temperature: 0.3 });
  });
});
