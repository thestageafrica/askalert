import { describe, expect, it } from 'vitest';
import { connectionText, usesTemperature, type ConnectionTest } from './claude-config';

describe('temperature field in the admin Agent screen', () => {
  it('is hidden for generation 5 and later models, and shown for older ones', () => {
    for (const m of ['claude-haiku-5-5', 'claude-sonnet-5-5', 'claude-opus-5-5', 'claude-fable-5-2', 'claude-mythos-5-2', 'claude-haiku-6-0', 'claude-sonnet-10-1']) {
      expect(usesTemperature(m), m).toBe(false);
    }
    for (const m of ['claude-haiku-4-5', 'claude-sonnet-4-6', 'claude-3-7-sonnet']) expect(usesTemperature(m), m).toBe(true);
  });
});

describe('Test connection messages', () => {
  const t = (over: Partial<ConnectionTest>): ConnectionTest => ({ ok: false, code: 'bad_request', ...over });
  it('says something different for each status and never blames the model name for a 400', () => {
    const texts = new Map<number, string>();
    for (const s of [400, 401, 403, 404, 413, 422, 429, 500, 503, 529]) texts.set(s, connectionText(t({ status: s })));
    expect(new Set(texts.values()).size).toBe(texts.size);
    for (const text of texts.values()) expect(text).not.toMatch(/model name was refused/i);
    expect(texts.get(400)).toMatch(/rejected the request \(400\)/);
    expect(texts.get(401)).toMatch(/key/i);
    expect(texts.get(404)).toMatch(/cannot find that model for this key/i);
  });
  it('shows status, API type, API message and the names of the fields sent', () => {
    const text = connectionText(t({ status: 400, apiType: 'invalid_request_error', apiMessage: 'effort is not supported', requestFields: ['model', 'max_tokens', 'output_config'] }));
    expect(text).toContain('[HTTP 400 | type: invalid_request_error | message: effort is not supported | fields sent: model, max_tokens, output_config]');
  });
  it('keeps the specific messages for no key, no model, timeout, network and unreachable', () => {
    expect(connectionText({ ok: false, code: 'no_key' })).toMatch(/No key is set/);
    expect(connectionText({ ok: false, code: 'no_model' })).toMatch(/No model is set/);
    expect(connectionText({ ok: false, code: 'timeout' })).toMatch(/in time/);
    expect(connectionText({ ok: false, code: 'network' })).toMatch(/network/);
    expect(connectionText({ ok: false, code: 'unreachable' })).toMatch(/deployed/);
    expect(connectionText({ ok: true, model: 'm', latencyMs: 5 })).toBe('Connected. m answered in 5 ms.');
  });
});
