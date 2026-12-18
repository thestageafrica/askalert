import { afterEach, describe, expect, it, vi } from 'vitest';
import { processWhatsAppOutboxBatch, type OutboxStore, type OutboxWorkerConfig } from './outbox-worker';

const HOUR = 60 * 60 * 1000;

function setup(lastInboundAt: string) {
  const statuses: Array<{ status: string; errorCode?: string | undefined }> = [];
  const lookupTemplate = vi.fn(async () => ({ name: 'askalert_quotes_ready', languageCode: 'en' }));
  const consumeEntitlement = vi.fn(async () => ({ blocked: true, reason: 'plan_limit_reached' }));
  const sent: string[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: { body: string }) => {
    sent.push(init.body);
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
  }));
  const store: OutboxStore = {
    claimBatch: async () => [{
      id: 'row-1', identityId: 'identity-1', threadId: null, messageId: null, idempotencyKey: 'relay:m1',
      payload: { kind: 'text', body: 'Question from Ade: what time?', serviceWindowOnly: true, notificationEvent: 'chat' },
      status: 'queued', phoneE164: '+2348000000001', optedOutAt: null, blocked: false, unreachable: false, lastInboundAt,
    }],
    markStatus: async (_id, status, patch) => { statuses.push({ status, errorCode: patch?.errorCode }); },
    markIdentityUnreachable: async () => {},
    lookupTemplate,
    consumeEntitlement,
    log: () => {},
  };
  const config: OutboxWorkerConfig = {
    liveEnabled: true,
    replyMode: 'live',
    allowlist: [],
    graph: { accessToken: 'test-token', phoneNumberId: 'PNID' },
  };
  return { store, config, statuses, sent, lookupTemplate, consumeEntitlement };
}

afterEach(() => vi.unstubAllGlobals());

describe('a relay to a buyer without WhatsApp chat', () => {
  it('inside the 24-hour window is sent free-form and not metered', async () => {
    const t = setup(new Date(Date.now() - HOUR).toISOString());
    const result = await processWhatsAppOutboxBatch(t.store, t.config);
    expect(result.sent).toBe(1);
    expect(t.sent).toHaveLength(1);
    expect(JSON.parse(t.sent[0] ?? '{}').type).toBe('text');
    expect(t.consumeEntitlement).not.toHaveBeenCalled();
    expect(t.lookupTemplate).not.toHaveBeenCalled();
  });

  it('outside the window is skipped, never a template', async () => {
    const t = setup(new Date(Date.now() - 30 * HOUR).toISOString());
    const result = await processWhatsAppOutboxBatch(t.store, t.config);
    expect(result).toMatchObject({ sent: 0, skipped: 1 });
    expect(t.statuses).toEqual([{ status: 'skipped', errorCode: 'window_closed_service_only' }]);
    expect(t.sent).toHaveLength(0);
    expect(t.lookupTemplate).not.toHaveBeenCalled();
  });
});

describe('a relayed message that is not sent to the recipient', () => {
  it('tells the sender when the recipient chat allowance is used up (window open, metering blocks)', async () => {
    const t = setup(new Date(Date.now() - HOUR).toISOString());
    const notices: Array<{ idempotencyKey: string; reason: string }> = [];
    const claimed = await t.store.claimBatch(1, 60, 'w');
    t.store.claimBatch = async () => claimed.map((row) => ({ ...row, payload: { kind: 'text', body: 'Hi' } }));
    t.store.onRelayNotDelivered = async (input) => { notices.push(input); };
    const result = await processWhatsAppOutboxBatch(t.store, t.config);
    expect(result.skipped).toBe(1);
    expect(t.statuses).toEqual([{ status: 'skipped', errorCode: 'plan_limit_reached' }]);
    expect(notices).toEqual([{ idempotencyKey: 'relay:m1', reason: 'plan_limit_reached' }]);
  });

  it('tells the sender when the window is closed, and survives a notice that fails', async () => {
    const t = setup(new Date(Date.now() - 30 * HOUR).toISOString());
    let called = 0;
    t.store.onRelayNotDelivered = async () => { called += 1; throw new Error('database down'); };
    const result = await processWhatsAppOutboxBatch(t.store, t.config);
    expect(result.skipped).toBe(1);
    expect(called).toBe(1);
  });

  it('does not send a notice for a row that is not a relay', async () => {
    const t = setup(new Date(Date.now() - 30 * HOUR).toISOString());
    const claimed = await t.store.claimBatch(1, 60, 'w');
    t.store.claimBatch = async () => claimed.map((row) => ({ ...row, idempotencyKey: 'relay-text:abc' }));
    const notice = vi.fn(async () => {});
    t.store.onRelayNotDelivered = notice;
    await processWhatsAppOutboxBatch(t.store, t.config);
    expect(notice).not.toHaveBeenCalled();
  });
});

describe('an answer to a message the person just sent', () => {
  it('is never metered and never held back by the plan, even when the allowance is used up', async () => {
    const t = setup(new Date(Date.now() - HOUR).toISOString());
    const claimed = await t.store.claimBatch(1, 60, 'w');
    t.store.claimBatch = async () => claimed.map((row) => ({
      ...row,
      idempotencyKey: 'relay-text:abc',
      payload: { kind: 'text', body: 'Sent to the buyer for Generator repair ✓', replyToInbound: true },
    }));
    const result = await processWhatsAppOutboxBatch(t.store, t.config);
    expect(result.sent).toBe(1);
    expect(t.consumeEntitlement).not.toHaveBeenCalled();
  });

  it('a relayed human message without that mark is still metered', async () => {
    const t = setup(new Date(Date.now() - HOUR).toISOString());
    const claimed = await t.store.claimBatch(1, 60, 'w');
    t.store.claimBatch = async () => claimed.map((row) => ({ ...row, payload: { kind: 'text', body: 'Question from a buyer' } }));
    const result = await processWhatsAppOutboxBatch(t.store, t.config);
    expect(t.consumeEntitlement).toHaveBeenCalledTimes(1);
    expect(result.skipped).toBe(1);
  });
});
