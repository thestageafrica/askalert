import { describe, expect, it } from 'vitest';
import { buildEvalCases } from '../evals/v2/cases';
import { preflight, runLiveModel } from '../evals/v2/live-runner';
import { ClaudeError, createClaudeClient } from './client';
import { connectionTestInput, describeConnectionFailure } from './connection-test';
import { buildMessagesRequest } from './request';

const MODELS = ['claude-haiku-5-5', 'claude-sonnet-5-5'];

/** The real request bodies the client puts on the wire, captured from a fake fetch. */
function capture() {
  const bodies: Array<Record<string, unknown>> = [];
  const headers: Array<string[]> = [];
  const fetchImpl = (async (_u: unknown, init?: RequestInit) => {
    bodies.push(JSON.parse(String(init?.body)) as Record<string, unknown>);
    headers.push(Object.keys((init?.headers ?? {}) as Record<string, string>).sort());
    return new Response(JSON.stringify({ content: [{ type: 'text', text: 'ok' }], usage: { input_tokens: 5, output_tokens: 2 } }), { status: 200 });
  }) as unknown as typeof fetch;
  return { bodies, headers, client: createClaudeClient({ apiKey: 'k', fetchImpl, sleep: async () => undefined }) };
}

describe('Test connection sends what the eval sends', () => {
  for (const model of MODELS) {
    it(`${model}: the test function request and the eval preflight are the same body, and the eval case body has the same fields`, async () => {
      const t = capture();
      await t.client.complete(connectionTestInput(model)); // what claude-test-connection sends
      const p = capture();
      await preflight(p.client, [model]); // what the eval preflight sends
      const e = capture();
      await runLiveModel(e.client, model, { in: 0.1, out: 0.5 }, buildEvalCases().filter((c) => c.role !== 'moderator').slice(0, 1), { capUsd: 5, sleep: async () => undefined });

      expect(t.bodies[0]).toEqual(p.bodies[0]); // identical, value for value
      expect(Object.keys(t.bodies[0]!).sort()).toEqual(Object.keys(e.bodies[0]!).sort()); // same field names as a real eval case
      expect(t.bodies[0]).toMatchObject({ model, output_config: { effort: 'low' } });
      expect((e.bodies[0] as { output_config: unknown }).output_config).toEqual((t.bodies[0] as { output_config: unknown }).output_config);
      for (const b of [t.bodies[0]!, e.bodies[0]!]) {
        for (const banned of ['temperature', 'top_p', 'top_k', 'thinking', 'tool_choice']) expect(Object.keys(b)).not.toContain(banned);
      }
      expect(t.headers[0]).toEqual(e.headers[0]); // same header names: content-type, x-api-key, anthropic-version
      expect(t.headers[0]).toEqual(['anthropic-version', 'content-type', 'x-api-key']);
    });
  }

  it('the test request is built by the shared builder: model, max_tokens with headroom, one system block, one user message', () => {
    const body = buildMessagesRequest(connectionTestInput('claude-haiku-5-5')) as Record<string, unknown>;
    expect(Object.keys(body).sort()).toEqual(['max_tokens', 'messages', 'model', 'output_config', 'system']);
    expect(body.max_tokens).toBe(64 + 1024);
    expect((body.system as unknown[]).length).toBe(1);
    expect((body.messages as unknown[]).length).toBe(1);
  });
});

describe('describeConnectionFailure', () => {
  it('returns code, status, API type and a masked, truncated message', () => {
    const e = new ClaudeError('bad_request', 400);
    e.detail = { type: 'invalid_request_error', message: `max_tokens bad. call 08012345678 ${'x'.repeat(400)}` };
    const f = describeConnectionFailure(e);
    expect(f).toMatchObject({ code: 'bad_request', status: 400, apiType: 'invalid_request_error' });
    expect(f.apiMessage!.length).toBeLessThanOrEqual(300);
    expect(f.apiMessage).not.toContain('08012345678');
    expect(f.apiMessage).toContain('[number]');
  });
  it('a failure with no API body, and an unknown error, carry no message', () => {
    expect(describeConnectionFailure(new ClaudeError('timeout'))).toEqual({ code: 'timeout', status: 0, apiType: null, apiMessage: null });
    expect(describeConnectionFailure(new Error('boom with a secret'))).toEqual({ code: 'error', status: 0, apiType: null, apiMessage: null });
  });
});
