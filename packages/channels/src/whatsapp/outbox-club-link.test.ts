import { afterEach, describe, expect, it, vi } from 'vitest';
import { processWhatsAppOutboxBatch, type OutboxStore } from './outbox-worker';

const LINK = 'https://chat.whatsapp.com/AbCdEf123456';

async function send(link: string | null, hoursAgo = 1) {
  const sent: string[] = [];
  const kept: unknown[] = [];
  vi.stubGlobal('fetch', vi.fn(async (_url: unknown, init: { body: string }) => {
    sent.push(init.body);
    return new Response(JSON.stringify({ messages: [{ id: 'wamid.1' }] }), { status: 200 });
  }));
  const clubGroupLink = vi.fn(async () => link);
  const store: OutboxStore = {
    claimBatch: async () => [{
      id: 'row-1', identityId: 'identity-1', threadId: 'thread-1', messageId: null, idempotencyKey: 'club-join:1',
      payload: { kind: 'text', body: 'Your WhatsApp group: [group link]', serviceWindowOnly: true, clubGroupLink: 'import' },
      status: 'queued', phoneE164: '+2348000000001', optedOutAt: null, blocked: false, unreachable: false, lastInboundAt: new Date(Date.now() - hoursAgo * 3_600_000).toISOString(),
    }],
    markStatus: async (_id, status, patch) => void kept.push({ status, code: patch?.errorCode }),
    markIdentityUnreachable: async () => {},
    insertOutboundMessage: async (input) => void kept.push(input),
    clubGroupLink,
    log: (fields) => void kept.push(fields),
  };
  await processWhatsAppOutboxBatch(store, { liveEnabled: true, replyMode: 'live', allowlist: [], graph: { accessToken: 'test-token', phoneNumberId: 'PNID' } });
  return { sent, kept: JSON.stringify(kept), clubGroupLink };
}
afterEach(() => vi.unstubAllGlobals());

describe('the club group link', () => {
  it('is put in only as the message leaves; no record keeps it', async () => {
    const t = await send(LINK);
    expect(t.sent[0]).toContain(LINK);
    expect(t.kept).not.toContain('chat.whatsapp.com');
    expect(t.kept).toContain('[group link]');
  });
  it('is not sent to someone who is no longer a member, nor outside the 24 hours', async () => {
    const gone = await send(null);
    expect([gone.sent.length, gone.kept.includes('club_link_unavailable')]).toEqual([0, true]);
    const late = await send(LINK, 30);
    expect([late.sent.length, late.clubGroupLink.mock.calls.length]).toEqual([0, 0]);
  });
});
