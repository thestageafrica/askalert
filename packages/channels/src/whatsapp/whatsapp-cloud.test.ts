import { describe, expect, it, vi } from 'vitest';
import {
  buildCtaUrlMessage,
  buildListMessage,
  buildReplyButtonsMessage,
  buildTextMessage,
  buildTemplateMessage,
  buildMarkAsRead,
  buildFromOutboxPayload,
} from './builders';
import { mapWhatsAppError } from './errors';
import { postWhatsAppGraph } from './http';
import { decideSendGate, isWithinCustomerCareWindow } from './send-gate';
import { processWhatsAppOutboxBatch, reactToStatusEvent } from './outbox-worker';
import type { OutboxRowClaim, OutboxStore } from './outbox-worker';
import { WHATSAPP_CLOUD_LIMITS } from './limits';

describe('payload builders', () => {
  it('builds text within limits', () => {
    const result = buildTextMessage('+2348011111111', 'Hello Lekki');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.type).toBe('text');
    expect((result.payload.text as { body: string }).body).toBe('Hello Lekki');
  });

  it('rejects too many reply buttons', () => {
    const buttons = [
      { id: '1', title: 'A' },
      { id: '2', title: 'B' },
      { id: '3', title: 'C' },
      { id: '4', title: 'D' },
    ];
    expect(buildReplyButtonsMessage('2348011111111', 'Pick', buttons).ok).toBe(false);
  });

  it('builds list with max 10 rows', () => {
    const rows = Array.from({ length: 10 }, (_, i) => ({
      id: `r${i}`,
      title: `Row ${i}`,
    }));
    const result = buildListMessage('2348011111111', 'Choose', 'Menu', [{ rows }]);
    expect(result.ok).toBe(true);
  });

  it('rejects 11 list rows', () => {
    const rows = Array.from({ length: 11 }, (_, i) => ({
      id: `r${i}`,
      title: `Row ${i}`,
    }));
    expect(buildListMessage('2348011111111', 'Choose', 'Menu', [{ rows }]).ok).toBe(false);
  });

  it('builds template and mark-as-read', () => {
    expect(buildTemplateMessage('2348011111111', 'hello_world', 'en_US').ok).toBe(true);
    expect(buildMarkAsRead('wamid.1').ok).toBe(true);
  });

  it('maps outbox capture payloads', () => {
    const text = buildFromOutboxPayload('2348011111111', {
      kind: 'text',
      body: 'Thanks',
    });
    expect(text.ok).toBe(true);
    const buttons = buildFromOutboxPayload('2348011111111', {
      kind: 'buttons',
      body: 'Pick',
      buttons: [{ id: 'a', title: 'Yes' }],
    });
    expect(buttons.ok).toBe(true);
  });

  it('builds a tappable link message and caps the label at 20 characters', () => {
    const result = buildCtaUrlMessage(
      '+2348011111111',
      'Your booking is confirmed.',
      'View booking',
      'https://www.askalert.com/app',
    );
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.payload.type).toBe('interactive');
    expect(result.payload.to).toBe('2348011111111');
    expect(result.payload.interactive).toEqual({
      type: 'cta_url',
      body: { text: 'Your booking is confirmed.' },
      action: {
        name: 'cta_url',
        parameters: { display_text: 'View booking', url: 'https://www.askalert.com/app' },
      },
    });

    const long = buildCtaUrlMessage('2348011111111', 'Hi', 'x'.repeat(40), 'https://askalert.com');
    expect(long.ok).toBe(true);
    if (!long.ok) return;
    const params = (long.payload.interactive as { action: { parameters: { display_text: string } } })
      .action.parameters;
    expect(params.display_text.length).toBeLessThanOrEqual(
      WHATSAPP_CLOUD_LIMITS.ctaDisplayTextMaxChars,
    );
  });

  it('rejects link messages with no body, no label, or a non-https link', () => {
    expect(buildCtaUrlMessage('2348011111111', '', 'Open', 'https://askalert.com').ok).toBe(false);
    expect(buildCtaUrlMessage('2348011111111', 'Hi', '', 'https://askalert.com').ok).toBe(false);
    expect(buildCtaUrlMessage('2348011111111', 'Hi', 'Open', 'http://askalert.com').ok).toBe(false);
    expect(buildCtaUrlMessage('2348011111111', 'Hi', 'Open', 'not a url').ok).toBe(false);
  });

  it('maps cta_url outbox payloads', () => {
    const built = buildFromOutboxPayload('2348011111111', {
      kind: 'cta_url',
      body: 'Hello',
      displayText: 'Open',
      url: 'https://www.askalert.com/app',
    });
    expect(built.ok).toBe(true);
  });

  it('enforces button title length', () => {
    const long = 'x'.repeat(WHATSAPP_CLOUD_LIMITS.buttonTitleMaxChars + 1);
    expect(
      buildReplyButtonsMessage('2348011111111', 'Hi', [{ id: '1', title: long }]).ok,
    ).toBe(false);
  });
});

describe('error mapping', () => {
  it('maps Meta codes', () => {
    expect(mapWhatsAppError(131047).needsTemplate).toBe(true);
    expect(mapWhatsAppError(131026).markUnreachable).toBe(true);
    expect(mapWhatsAppError(130429).retry).toBe(true);
    expect(mapWhatsAppError(80007).type).toBe('rate_limited');
    expect(mapWhatsAppError(190).alert).toBe('critical');
    expect(mapWhatsAppError(132000).disableTemplate).toBe(true);
  });
});

describe('customer care window', () => {
  const now = new Date('2026-11-29T12:00:00.000Z');

  it('allows within 24h minus margin', () => {
    expect(
      isWithinCustomerCareWindow('2026-11-29T01:00:00.000Z', now),
    ).toBe(true);
  });

  it('blocks after 25 hours', () => {
    expect(
      isWithinCustomerCareWindow('2026-11-28T10:00:00.000Z', now),
    ).toBe(false);
  });
});

describe('send gate', () => {
  const identity = {
    phoneE164: '+2348011111111',
    optedOutAt: null,
    blocked: false,
    unreachable: false,
    lastInboundAt: '2026-11-29T11:00:00.000Z',
  };
  const now = new Date('2026-11-29T12:00:00.000Z');

  it('shadows when live disabled', () => {
    const decision = decideSendGate({
      config: { liveEnabled: false, replyMode: 'shadow', allowlist: [] },
      identity,
      body: 'Hello',
      planState: null,
      now,
    });
    expect(decision.action).toBe('shadow');
  });

  it('skips non-allowlisted numbers', () => {
    const decision = decideSendGate({
      config: {
        liveEnabled: true,
        replyMode: 'allowlist',
        allowlist: ['2348099999999'],
      },
      identity,
      body: 'Hello',
      planState: null,
      now,
    });
    expect(decision.action).toBe('skip');
    if (decision.action === 'skip') expect(decision.reason).toBe('not_allowlisted');
  });

  it('sends allowlisted numbers', () => {
    const decision = decideSendGate({
      config: {
        liveEnabled: true,
        replyMode: 'allowlist',
        allowlist: ['2348011111111'],
      },
      identity,
      body: 'Hello',
      planState: null,
      now,
    });
    expect(decision.action).toBe('send');
  });

  it('requires template outside window', () => {
    const decision = decideSendGate({
      config: { liveEnabled: true, replyMode: 'live', allowlist: [] },
      identity: { ...identity, lastInboundAt: '2026-11-28T01:00:00.000Z' },
      body: 'Hello',
      planState: null,
      now,
    });
    expect(decision.action).toBe('require_template');
  });

  it('masks contact details in body', () => {
    const decision = decideSendGate({
      config: { liveEnabled: false, replyMode: 'shadow', allowlist: [] },
      identity,
      body: 'Call me on 08031234567',
      planState: null,
      now,
    });
    expect(decision.action).toBe('shadow');
    if (decision.action === 'shadow') {
      expect(decision.masked).toBe(true);
      expect(decision.body).toContain('[hidden]');
    }
  });
});

describe('graph http client', () => {
  it('returns wamid on success', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({
        messaging_product: 'whatsapp',
        messages: [{ id: 'wamid.OUT_1' }],
      }),
    );
    const result = await postWhatsAppGraph(
      {
        accessToken: 'token',
        graphVersion: 'v21.0',
        phoneNumberId: 'PNID',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
      { messaging_product: 'whatsapp', to: '2348011111111', type: 'text', text: { body: 'Hi' } },
    );
    expect(result.ok).toBe(true);
    if (result.ok) expect(result.wamid).toBe('wamid.OUT_1');
  });

  it('maps 131026 without retry', async () => {
    const fetchImpl = vi.fn(async () =>
      Response.json({ error: { code: 131026, title: 'undeliverable' } }, { status: 400 }),
    );
    const result = await postWhatsAppGraph(
      {
        accessToken: 'token',
        graphVersion: 'v21.0',
        phoneNumberId: 'PNID',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        maxRetries: 0,
      },
      { messaging_product: 'whatsapp', to: '2348011111111', type: 'text', text: { body: 'Hi' } },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) {
      expect(result.error.markUnreachable).toBe(true);
      expect(result.error.retry).toBe(false);
    }
  });

  it('does not retry ambiguous timeout', async () => {
    const fetchImpl = vi.fn(async () => {
      const err = new Error('abort');
      err.name = 'AbortError';
      throw err;
    });
    const result = await postWhatsAppGraph(
      {
        accessToken: 'token',
        graphVersion: 'v21.0',
        phoneNumberId: 'PNID',
        fetchImpl: fetchImpl as unknown as typeof fetch,
        timeoutMs: 1,
        maxRetries: 3,
      },
      { messaging_product: 'whatsapp', to: '2348011111111', type: 'text', text: { body: 'Hi' } },
    );
    expect(result.ok).toBe(false);
    if (!result.ok) expect(result.ambiguousTimeout).toBe(true);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
  });
});

describe('outbox worker', () => {
  function makeStore(rows: OutboxRowClaim[]): OutboxStore & { statuses: string[] } {
    const statuses: string[] = [];
    return {
      statuses,
      async claimBatch() {
        return rows;
      },
      async markStatus(_id, status) {
        statuses.push(status);
      },
      async markIdentityUnreachable() {},
      log() {},
    };
  }

  const baseRow: OutboxRowClaim = {
    id: 'o1',
    identityId: 'id1',
    threadId: 't1',
    messageId: null,
    idempotencyKey: 'k1',
    payload: { kind: 'text', body: 'Hello' },
    status: 'queued',
    phoneE164: '+2348011111111',
    optedOutAt: null,
    blocked: false,
    unreachable: false,
    lastInboundAt: new Date().toISOString(),
  };

  it('marks shadow without calling graph', async () => {
    const store = makeStore([baseRow]);
    const fetchImpl = vi.fn();
    const result = await processWhatsAppOutboxBatch(store, {
      liveEnabled: false,
      replyMode: 'shadow',
      allowlist: [],
      graph: {
        accessToken: 't',
        graphVersion: 'v21.0',
        phoneNumberId: 'PNID',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    });
    expect(result.shadow).toBe(1);
    expect(fetchImpl).not.toHaveBeenCalled();
    expect(store.statuses).toContain('shadow');
  });

  it('skips non-allowlisted', async () => {
    const store = makeStore([baseRow]);
    const result = await processWhatsAppOutboxBatch(store, {
      liveEnabled: true,
      replyMode: 'allowlist',
      allowlist: ['2348099999999'],
      graph: {
        accessToken: 't',
        graphVersion: 'v21.0',
        phoneNumberId: 'PNID',
        fetchImpl: vi.fn() as unknown as typeof fetch,
      },
    });
    expect(result.skipped).toBe(1);
  });

  it('sends once for allowlisted (at-most-once)', async () => {
    const store = makeStore([baseRow]);
    const fetchImpl = vi.fn(async () =>
      Response.json({ messages: [{ id: 'wamid.SENT' }] }),
    );
    const result = await processWhatsAppOutboxBatch(store, {
      liveEnabled: true,
      replyMode: 'allowlist',
      allowlist: ['2348011111111'],
      graph: {
        accessToken: 't',
        graphVersion: 'v21.0',
        phoneNumberId: 'PNID',
        fetchImpl: fetchImpl as unknown as typeof fetch,
      },
    });
    expect(result.sent).toBe(1);
    expect(fetchImpl).toHaveBeenCalledTimes(1);
    expect(store.statuses).toContain('sent');
  });
});

describe('status reactions', () => {
  it('marks unreachable on 131026', () => {
    const reaction = reactToStatusEvent({ status: 'failed', errorCode: '131026' });
    expect(reaction.markUnreachable).toBe(true);
  });

  it('flags template need on 131047', () => {
    const reaction = reactToStatusEvent({ status: 'failed', errorCode: '131047' });
    expect(reaction.mappedType).toBe('reengagement_required');
  });
});
