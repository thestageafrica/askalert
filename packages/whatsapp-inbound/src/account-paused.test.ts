import { describe, expect, it, vi } from 'vitest';
import { createMemoryStore } from './memory-store';
import { processWhatsAppWebhookJob } from './process-job';
import type { WhatsAppInboundConfig } from './process-job';

const config: WhatsAppInboundConfig = {
  replyMode: 'live',
  allowlist: [],
  phoneHashSecret: 'test-secret',
  inboundRatePerMinute: 30,
  siteUrl: 'https://askalert.test',
  mediaDownload: false,
  pilotCaptureOverride: false,
} as WhatsAppInboundConfig;

const payload = (id: string, body: string) => ({
  object: 'whatsapp_business_account',
  entry: [
    {
      id: 'waba-1',
      changes: [
        {
          field: 'messages',
          value: {
            messaging_product: 'whatsapp',
            metadata: { display_phone_number: '2348000000000', phone_number_id: 'pn-1' },
            contacts: [{ wa_id: '2348031112222', profile: { name: 'Tunde' } }],
            messages: [{ id, from: '2348031112222', timestamp: String(Math.floor(Date.now() / 1000)), type: 'text', text: { body } }],
          },
        },
      ],
    },
  ],
});

function setup() {
  const store = createMemoryStore();
  let told = false;
  store.accountCheck = vi.fn(async () => {
    if (told) return { state: 'banned' as const };
    told = true;
    return { state: 'banned' as const, notice: 'Your AskAlert account is closed.' };
  });
  const sent: string[] = [];
  const enqueue = store.enqueueOutbox.bind(store);
  store.enqueueOutbox = async (input) => {
    const out = await enqueue(input);
    if (out.inserted) sent.push(String(input.payload.body));
    return out;
  };
  const run = (id: string, body: string, over: Partial<WhatsAppInboundConfig> = {}) =>
    processWhatsAppWebhookJob({ config: { ...config, ...over }, payload: payload(id, body), eventIds: [id], store });
  return { store, sent, run };
}

describe('a stopped account on WhatsApp', () => {
  it('gets one notice, then silence, and no request is started', async () => {
    const { sent, run } = setup();
    await run('wamid.a1', 'I need an AC repair in Lekki');
    await run('wamid.a2', 'Hello?');
    await run('wamid.a3', 'menu');
    expect(sent).toEqual(['Your AskAlert account is closed.']);
  });
  it('can still stop our messages', async () => {
    const { store, run } = setup();
    await run('wamid.b1', 'STOP');
    expect(store.accountCheck).not.toHaveBeenCalled();
  });
});
