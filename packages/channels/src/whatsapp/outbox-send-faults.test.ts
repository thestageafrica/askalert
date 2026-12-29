import { afterEach, describe, expect, it, vi } from 'vitest';
import { processWhatsAppOutboxBatch, type OutboxRowClaim, type OutboxStore, type OutboxWorkerConfig } from './outbox-worker';
import { vendorAlertTemplatePayload } from './vendor-alert-wa';

const APPROVED = { name: 'askalert_bank_changed', languageCode: 'en' };
const alert = vendorAlertTemplatePayload({ alertId: 'a1', kind: 'bank_changed', values: { name: 'Ada', last4: '1234', until: 'Friday' } });

async function run(row: Partial<OutboxRowClaim> & { hoursAgo: number }, config: Partial<OutboxWorkerConfig> = {}, text: string | null = 'Your payout account was changed to one ending 1234.') {
  const sent: Array<Record<string, unknown>> = [];
  const marks: Array<{ status: string; code?: string | undefined }> = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: { body: string }) => {
    sent.push(JSON.parse(init.body) as Record<string, unknown>);
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
  }));
  const { hoursAgo, ...over } = row;
  const store: OutboxStore = {
    claimBatch: async () => [{
      id: 'row-1', identityId: 'identity-1', threadId: null, messageId: null, idempotencyKey: 'vendor_alert:a1', payload: alert, status: 'queued',
      phoneE164: '+2348000000001', optedOutAt: null, blocked: false, unreachable: false, lastInboundAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(), ...over,
    }],
    markStatus: async (_id, status, patch) => void marks.push({ status, code: patch?.errorCode }),
    markIdentityUnreachable: async () => {},
    lookupTemplate: async () => APPROVED,
    templateText: async () => text,
    log: () => {},
  };
  await processWhatsAppOutboxBatch(store, { liveEnabled: true, replyMode: 'live', allowlist: [], graph: { accessToken: 'test-token', phoneNumberId: 'PNID' }, ...config });
  return { sent, marks };
}
afterEach(() => vi.unstubAllGlobals());

describe('an approved template outside the 24 hours', () => {
  it('goes to nobody in shadow mode, with live sending off, or off the allowlist', async () => {
    for (const [config, mark] of [
      [{ replyMode: 'shadow' }, { status: 'shadow', code: undefined }],
      [{ liveEnabled: false }, { status: 'shadow', code: undefined }],
      [{ replyMode: 'allowlist', allowlist: ['2348099999999'] }, { status: 'skipped', code: 'not_allowlisted' }],
      [{ replyMode: 'off' }, { status: 'skipped', code: 'reply_mode_off' }],
    ] as const) {
      const t = await run({ hoursAgo: 30 }, { ...config, allowlist: 'allowlist' in config ? [...config.allowlist] : [] });
      expect(t.sent).toEqual([]);
      expect(t.marks).toEqual([mark]);
    }
  });
  it('still goes when live, or to a number on the allowlist', async () => {
    for (const config of [{}, { replyMode: 'allowlist' as const, allowlist: ['2348000000001'] }]) {
      expect((await run({ hoursAgo: 30 }, config)).sent[0]).toMatchObject({ type: 'template', template: { name: 'askalert_bank_changed' } });
    }
  });
});

describe('a template row whose person wrote in the last 24 hours', () => {
  it('goes as plain text', async () => {
    const t = await run({ hoursAgo: 1 });
    expect(t.marks).toEqual([{ status: 'sent', code: undefined }]);
    expect(t.sent[0]).toMatchObject({ type: 'text', text: { body: 'Your payout account was changed to one ending 1234.' } });
  });
  it('is skipped, not failed, when its words cannot be filled in', async () => {
    const t = await run({ hoursAgo: 1 }, {}, null);
    expect([t.sent.length, t.marks]).toEqual([0, [{ status: 'skipped', code: 'template_text_unavailable' }]]);
  });
});

describe('the answer to STOP', () => {
  const stop = { idempotencyKey: 'optout:wamid.9', payload: { kind: 'text', body: 'You are unsubscribed.', serviceWindowOnly: true, optOutConfirmation: true }, optedOutAt: new Date().toISOString() };
  it('arrives once the person has opted out', async () => {
    expect((await run({ hoursAgo: 0, ...stop })).sent).toHaveLength(1);
  });
  it('is the only thing that does', async () => {
    for (const other of [{ idempotencyKey: 'capture:1' }, { payload: { kind: 'text', body: 'Hello' } }, { blocked: true }, { lastInboundAt: new Date(Date.now() - 30 * 3_600_000).toISOString() }]) {
      expect((await run({ hoursAgo: 0, ...stop, ...other })).sent).toEqual([]);
    }
    expect((await run({ hoursAgo: 0, ...stop }, { replyMode: 'shadow' })).sent).toEqual([]);
  });
});
