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
