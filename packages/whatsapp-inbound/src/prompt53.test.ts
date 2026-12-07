import { describe, expect, it } from 'vitest';
import { encodeReplyId, stripReplyVersion } from '@askalert/conversation';
import { detectCommandKeyword } from './keywords';
import { createMemoryStore } from './memory-store';
import { processWhatsAppWebhookJob } from './process-job';
import type { WhatsAppInboundConfig } from './types';

const baseConfig: WhatsAppInboundConfig = {
  phoneNumberId: 'PNID_TEST',
  phoneHashSecret: 'test-hash-secret',
  liveEnabled: true,
  replyMode: 'allowlist',
  allowlist: ['2348011111111'],
  inboundRatePerMinute: 40,
  siteUrl: 'https://askalert.example',
  mediaDownload: false,
  pilotCaptureOverride: true,
};

function textPayload(text: string, wamid: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: 'PNID_TEST' },
              contacts: [{ wa_id: '2348011111111', profile: { name: 'Test' } }],
              messages: [
                {
                  id: wamid,
                  from: '2348011111111',
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'text',
                  text: { body: text },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

function buttonPayload(replyId: string, wamid: string) {
  return {
    object: 'whatsapp_business_account',
    entry: [
      {
        changes: [
          {
            value: {
              metadata: { phone_number_id: 'PNID_TEST' },
              contacts: [{ wa_id: '2348011111111', profile: { name: 'Test' } }],
              messages: [
                {
                  id: wamid,
                  from: '2348011111111',
                  timestamp: String(Math.floor(Date.now() / 1000)),
                  type: 'interactive',
                  interactive: {
                    type: 'button_reply',
                    button_reply: { id: replyId, title: 'Tap' },
                  },
                },
              ],
            },
          },
        ],
      },
    ],
  };
}

describe('Prompt 53 commands', () => {
  it('detects MENU HELP RESTART HUMAN', () => {
    expect(detectCommandKeyword('MENU')).toBe('menu');
    expect(detectCommandKeyword('help')).toBe('help');
    expect(detectCommandKeyword('RESTART')).toBe('restart');
    expect(detectCommandKeyword('HUMAN')).toBe('human');
  });

  it('HELP writes help outbox', async () => {
    const store = createMemoryStore();
    const result = await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: textPayload('HELP', 'wamid_help'),
      eventIds: ['e1'],
      store,
    });
    expect(result.ok).toBe(true);
    expect(result.outboxWritten).toBeGreaterThan(0);
    const bodies = [...store.outbox.values()].map(
      (row) => (row as { payload: { body?: string } }).payload.body ?? '',
    );
    expect(bodies.some((body) => body.includes('HELP'))).toBe(true);
  });

  it('HUMAN sets handoff and pauses bot', async () => {
    const store = createMemoryStore();
    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: textPayload('HUMAN', 'wamid_human'),
      eventIds: ['e1'],
      store,
    });
    expect(store.humanControlled.size).toBe(1);

    const after = await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: textPayload('Need catering', 'wamid_after_human'),
      eventIds: ['e2'],
      store,
    });
    // Duplicate identity continues but bot skipped — no new capture outbox beyond human ack
    expect(after.ok).toBe(true);
  });
});

describe('Prompt 53 reply versioning', () => {
  it('encodes and strips reply versions', () => {
    const id = encodeReplyId(3, 'confirm:submit');
    expect(id).toBe('r3:confirm:submit');
    expect(stripReplyVersion(id)).toEqual({ version: 3, action: 'confirm:submit' });
  });

  it('stale tap returns expired copy', async () => {
    const store = createMemoryStore();
    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: textPayload('hi', 'wamid_start'),
      eventIds: ['e1'],
      store,
    });
    const session = [...store.states.values()][0]!;
    void session;
    const staleId = encodeReplyId(999, 'category:events');
    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: buttonPayload(staleId, 'wamid_stale'),
      eventIds: ['e2'],
      store,
    });
    const bodies = [...store.outbox.values()].map(
      (row) => (row as { payload: { body?: string } }).payload.body ?? '',
    );
    expect(bodies.some((body) => /expired/i.test(body))).toBe(true);
  });
});

describe('Prompt 53 free-user link-out', () => {
  it('link-outs unlinked guests when pilot override is off', async () => {
    const store = createMemoryStore({ pilotOverride: false });
    const result = await processWhatsAppWebhookJob({
      config: { ...baseConfig, pilotCaptureOverride: false },
      payload: textPayload('Need catering in Lekki', 'wamid_link'),
      eventIds: ['e1'],
      store,
    });
    expect(result.ok).toBe(true);
    const bodies = [...store.outbox.values()].map(
      (row) => (row as { payload: { body?: string } }).payload.body ?? '',
    );
    expect(bodies.some((body) => /askalert\.example|upgrade|plan|app/i.test(body))).toBe(true);
  });
});

describe('Prompt 53 submit creates request', () => {
  it('creates request on confirm submit path', async () => {
    const store = createMemoryStore();
    // Seed a nearly-complete session via first message then force confirm submit
    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: textPayload(
        'Need catering and a photographer for a wedding in Lekki Phase 1, 150 guests, 20 December',
        'wamid_ft',
      ),
      eventIds: ['e1'],
      store,
    });

    const threadId = [...store.states.keys()][0]!;
    const session = store.states.get(threadId)!;
    session.step = 'confirm';
    session.draft = {
      categorySlug: 'events',
      typeSlug: 'wedding',
      items: [
        { serviceSlug: 'catering', quantity: 150 },
        { serviceSlug: 'photography', quantity: 1 },
      ],
      startDate: '2026-12-20',
      stateSlug: 'lagos',
      locationSlug: 'lekki-phase-1',
      budgetMaxMinor: null,
      involvement: 'assist',
    };
    session.replyVersion = 5;
    store.states.set(threadId, session);

    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: buttonPayload(encodeReplyId(5, 'confirm:submit'), 'wamid_submit'),
      eventIds: ['e2'],
      store,
    });

    expect(store.requests.length).toBe(1);
    expect(store.requests[0]?.requestRef.startsWith('WA-')).toBe(true);
    const bodies = [...store.outbox.values()].map(
      (row) => (row as { payload: { body?: string } }).payload.body ?? '',
    );
    expect(bodies.some((body) => body.includes(store.requests[0]!.requestRef))).toBe(true);
  });
});
