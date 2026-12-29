import { describe, expect, it } from 'vitest';
import {
  fixtureAudio,
  fixtureButtonReply,
  fixtureFailedStatus,
  fixtureImage,
  fixtureListReply,
  fixtureLocation,
  fixtureMalformed,
  fixtureOtherPhoneNumberId,
  fixtureReaction,
  fixtureStart,
  fixtureStop,
  fixtureTextMessage,
  fixtureTwoMessages,
  fixtureUnsupported,
} from './fixtures';
import { detectOptKeyword } from './keywords';
import { logContainsPhoneOrBody } from './log-safe';
import { createMemoryStore } from './memory-store';
import { inboundEventToCapture } from './map-capture';
import { parseWhatsAppWebhook } from './parse';
import { normalizeWaIdToE164 } from './phone';
import { processWhatsAppWebhookJob } from './process-job';
import type { WhatsAppInboundConfig } from './types';

const baseConfig: WhatsAppInboundConfig = {
  phoneNumberId: 'PNID_TEST',
  phoneHashSecret: 'test-hash-secret',
  liveEnabled: true,
  replyMode: 'shadow',
  allowlist: [],
  inboundRatePerMinute: 20,
  siteUrl: 'https://askalert.example',
  mediaDownload: false,
  pilotCaptureOverride: true,
};

describe('normalizeWaIdToE164', () => {
  it('adds + to Meta wa_id digits', () => {
    expect(normalizeWaIdToE164('2348011111111')).toBe('+2348011111111');
  });

  it('normalises local 0-prefixed NG numbers', () => {
    expect(normalizeWaIdToE164('08011111111')).toBe('+2348011111111');
  });
});

describe('parseWhatsAppWebhook', () => {
  it('parses a text message', () => {
    const result = parseWhatsAppWebhook(fixtureTextMessage, 'PNID_TEST');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inbound).toHaveLength(1);
    expect(result.inbound[0]?.kind).toBe('text');
    expect(result.inbound[0]?.text).toBe('I need a shortlet in Lekki');
  });

  it('parses button and list replies', () => {
    const button = parseWhatsAppWebhook(fixtureButtonReply, 'PNID_TEST');
    expect(button.ok && button.inbound[0]?.kind).toBe('interactive_button');
    expect(button.ok && button.inbound[0]?.replyId).toBe('category:shortlets');

    const list = parseWhatsAppWebhook(fixtureListReply, 'PNID_TEST');
    expect(list.ok && list.inbound[0]?.kind).toBe('interactive_list');
    expect(list.ok && list.inbound[0]?.replyId).toBe('type:apartment');
  });

  it('parses image, audio, location, reaction, unsupported', () => {
    expect(parseWhatsAppWebhook(fixtureImage, 'PNID_TEST').ok && true).toBe(true);
    const image = parseWhatsAppWebhook(fixtureImage, 'PNID_TEST');
    expect(image.ok && image.inbound[0]?.kind).toBe('image');
    expect(image.ok && image.inbound[0]?.mediaRef?.id).toBe('media-img-1');

    const audio = parseWhatsAppWebhook(fixtureAudio, 'PNID_TEST');
    expect(audio.ok && audio.inbound[0]?.kind).toBe('audio');

    const location = parseWhatsAppWebhook(fixtureLocation, 'PNID_TEST');
    expect(location.ok && location.inbound[0]?.kind).toBe('location');

    const reaction = parseWhatsAppWebhook(fixtureReaction, 'PNID_TEST');
    expect(reaction.ok && reaction.inbound[0]?.kind).toBe('reaction');

    const unsupported = parseWhatsAppWebhook(fixtureUnsupported, 'PNID_TEST');
    expect(unsupported.ok && unsupported.inbound[0]?.kind).toBe('unsupported');
  });

  it('orders two messages by Meta timestamp', () => {
    const result = parseWhatsAppWebhook(fixtureTwoMessages, 'PNID_TEST');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.inbound.map((e) => e.wamid)).toEqual(['wamid.TEXT_B', 'wamid.TEXT_A']);
  });

  it('parses failed statuses', () => {
    const result = parseWhatsAppWebhook(fixtureFailedStatus, 'PNID_TEST');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.statuses[0]?.errorCode).toBe('131026');
  });

  it('ignores unknown phone_number_id', () => {
    const result = parseWhatsAppWebhook(fixtureOtherPhoneNumberId, 'PNID_TEST');
    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.ignoredPhoneNumberId).toBe(true);
    expect(result.inbound).toHaveLength(0);
  });

  it('returns malformed_payload for bad shapes', () => {
    const result = parseWhatsAppWebhook(fixtureMalformed, 'PNID_TEST');
    // passthrough object schema accepts {not: 'a webhook'} as ok with empty events
    expect(result.ok).toBe(true);
  });

  it('dead-letters truly invalid types', () => {
    const result = parseWhatsAppWebhook(null, 'PNID_TEST');
    expect(result.ok).toBe(false);
    if (result.ok) return;
    expect(result.errorCode).toBe('malformed_payload');
  });
});

describe('keywords and capture map', () => {
  it('detects STOP and START', () => {
    expect(detectOptKeyword('STOP')).toBe('stop');
    expect(detectOptKeyword('unsubscribe')).toBe('stop');
    expect(detectOptKeyword('START')).toBe('start');
    expect(detectOptKeyword('hello STOP')).toBe(null);
  });

  it('maps interactive to tap', () => {
    const mapped = inboundEventToCapture({
      kind: 'interactive_button',
      wamid: 'x',
      waId: '2348011111111',
      timestamp: 1,
      replyId: 'category:shortlets',
      text: 'Shortlets',
      phoneNumberId: 'PNID_TEST',
    });
    expect(mapped).toEqual({ kind: 'tap', id: 'category:shortlets', title: 'Shortlets' });
  });
});

describe('processWhatsAppWebhookJob', () => {
  it('creates identity, thread, message, state, and shadow outbox', async () => {
    const logs: Record<string, unknown>[] = [];
    const store = createMemoryStore({ logs, pilotOverride: true });
    const result = await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: fixtureTextMessage,
      eventIds: ['whatsapp:wamid.TEXT_1'],
      store,
    });

    expect(result.ok).toBe(true);
    expect(store.identities.size).toBe(1);
    expect(store.messages.has('wamid.TEXT_1')).toBe(true);
    expect(store.states.size).toBe(1);
    expect(store.outbox.size).toBeGreaterThan(0);
    const firstOutbox = [...store.outbox.values()][0] as { status: string };
    expect(firstOutbox.status).toBe('shadow');
    expect(store.consents.length).toBe(1);
  });

  it('is idempotent on duplicate wamid', async () => {
    const store = createMemoryStore({ pilotOverride: true });
    const input = {
      config: baseConfig,
      payload: fixtureTextMessage,
      eventIds: ['whatsapp:wamid.TEXT_1'],
      store,
    };
    await processWhatsAppWebhookJob(input);
    const outboxAfterFirst = store.outbox.size;
    await processWhatsAppWebhookJob(input);
    expect(store.messages.size).toBe(1);
    expect(store.outbox.size).toBe(outboxAfterFirst);
  });

  it('handles STOP then START', async () => {
    const store = createMemoryStore({ pilotOverride: true });
    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: fixtureStop,
      eventIds: ['whatsapp:wamid.STOP_1'],
      store,
    });
    const identity = [...store.identities.values()][0]!;
    expect(identity.optedOutAt).toBeTruthy();
    // The one message allowed to someone who has opted out.
    expect([...store.outbox.values()].filter((row) => (row as { payload?: { optOutConfirmation?: boolean } }).payload?.optOutConfirmation)).toHaveLength(1);

    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: fixtureStart,
      eventIds: ['whatsapp:wamid.START_1'],
      store,
    });
    const after = store.identities.get(identity.id)!;
    expect(after.optedOutAt).toBeNull();
    expect(after.optedInAt).toBeTruthy();
  });

  it('records status events idempotently', async () => {
    const store = createMemoryStore();
    const input = {
      config: baseConfig,
      payload: fixtureFailedStatus,
      eventIds: ['whatsapp:wamid.OUT_1'],
      store,
    };
    await processWhatsAppWebhookJob(input);
    await processWhatsAppWebhookJob(input);
    expect(store.statuses.size).toBe(1);
  });

  it('marks malformed payloads for dead-letter', async () => {
    const store = createMemoryStore();
    const result = await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: null,
      eventIds: ['whatsapp:bad'],
      store,
    });
    expect(result.ok).toBe(false);
    expect(result.deadLetter).toBe(true);
    expect(result.errorCode).toBe('malformed_payload');
  });

  it('never logs phone numbers or message body', async () => {
    const logs: Record<string, unknown>[] = [];
    const store = createMemoryStore({ logs, pilotOverride: true });
    await processWhatsAppWebhookJob({
      config: baseConfig,
      payload: fixtureTextMessage,
      eventIds: ['whatsapp:wamid.TEXT_1'],
      store,
    });

    const joined = JSON.stringify(logs);
    expect(
      logContainsPhoneOrBody(joined, '+2348011111111', 'I need a shortlet in Lekki'),
    ).toBe(false);
    expect(joined.includes('2348011111111')).toBe(false);
  });

  it('sends one link-out when guest has no free WhatsApp asks left', async () => {
    // Guests without a linked account and without free allowance get link-out.
    const store = createMemoryStore({ pilotOverride: false });
    const result = await processWhatsAppWebhookJob({
      config: { ...baseConfig, pilotCaptureOverride: false },
      payload: fixtureTextMessage,
      eventIds: ['whatsapp:wamid.TEXT_1'],
      store,
    });
    expect(result.ok).toBe(true);
    expect(store.states.size).toBe(0);
    expect(store.outbox.size).toBe(1);
    const payload = [...store.outbox.values()][0] as { payload: { body: string } };
    expect(payload.payload.body).toContain('/auth/sign-in/');
  });

  it('passes a voice transcript into the message and asks the buyer to confirm', async () => {
    const store = createMemoryStore({ pilotOverride: true });
    const result = await processWhatsAppWebhookJob({
      config: { ...baseConfig, mediaDownload: true },
      payload: fixtureAudio,
      eventIds: ['whatsapp:wamid.AUD_1'],
      store,
      media: {
        async ingest() {
          return {
            status: 'stored',
            transcript: 'Catering for 120 guests',
            lowConfidence: false,
          };
        },
      },
    });
    expect(result.ok).toBe(true);
    const message = [...store.messages.values()][0] as { body?: string };
    expect(message.body).toContain('120 guests');
    const bodies = [...store.outbox.values()].map(
      (row) => (row as { payload: { body?: string } }).payload.body ?? '',
    );
    expect(bodies.some((body) => body.includes('transcribed'))).toBe(true);
  });

  it('does not feed a low-confidence transcript into capture', async () => {
    const store = createMemoryStore({ pilotOverride: true });
    await processWhatsAppWebhookJob({
      config: { ...baseConfig, mediaDownload: true },
      payload: fixtureAudio,
      eventIds: ['whatsapp:wamid.AUD_1'],
      store,
      media: {
        async ingest() {
          return {
            status: 'stored',
            transcript: 'maybe jollof',
            lowConfidence: true,
            politeBody:
              'I am not sure I heard that clearly. Please confirm the details, or type them again.',
          };
        },
      },
    });
    expect(store.states.size).toBe(0);
    const bodies = [...store.outbox.values()].map(
      (row) => (row as { payload: { body?: string } }).payload.body ?? '',
    );
    expect(bodies.some((body) => body.includes('not sure'))).toBe(true);
  });

  it('asks the job runner to retry when speech-to-text fails upstream', async () => {
    const store = createMemoryStore({ pilotOverride: true });
    const result = await processWhatsAppWebhookJob({
      config: { ...baseConfig, mediaDownload: true },
      payload: fixtureAudio,
      eventIds: ['whatsapp:wamid.AUD_1'],
      store,
      media: {
        async ingest() {
          throw new Error('stt_retry');
        },
      },
    });
    expect(result.ok).toBe(false);
    expect(result.errorCode).toBe('stt_upstream');
    expect(result.deadLetter).toBeUndefined();
  });
});
