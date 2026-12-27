import { describe, expect, it, vi } from 'vitest';
import { detectLoginCode } from './keywords';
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
  const code = vi.fn(async () => ({ result: 'ask', browser: 'Chrome', os: 'Windows', place: 'Lagos, Nigeria' }));
  const reply = vi.fn(async (_phone: string, allow: boolean) => ({ result: allow ? 'allowed' : 'blocked' }));
  store.signIn = { code, reply };
  const sent: string[] = [];
  const enqueue = store.enqueueOutbox.bind(store);
  store.enqueueOutbox = async (input) => {
    const out = await enqueue(input);
    if (out.inserted) sent.push(String(input.payload.body));
    return out;
  };
  const run = (id: string, body: string, over: Partial<WhatsAppInboundConfig> = {}) =>
    processWhatsAppWebhookJob({ config: { ...config, ...over }, payload: payload(id, body), eventIds: [id], store });
  return { store, code, reply, sent, run };
}

describe('LOGIN by WhatsApp', () => {
  it('reads only a whole LOGIN message', () => {
    expect(detectLoginCode('LOGIN 482 913')).toBe('482913');
    expect(detectLoginCode(' login:482913 ')).toBe('482913');
    expect(detectLoginCode('please LOGIN 482 913 now')).toBeNull();
    expect(detectLoginCode('LOGIN 48291')).toBeNull();
  });

  it('asks where-from, takes the number from the sender, and a retried webhook does nothing again', async () => {
    const { code, sent, run } = setup();
    await run('wamid.1', 'LOGIN 482 913');
    await run('wamid.1', 'LOGIN 482 913');
    expect(code).toHaveBeenCalledTimes(1);
    expect(code).toHaveBeenCalledWith('482913', '+2348031112222', 'wamid.1');
    expect(sent).toHaveLength(1);
    expect(sent[0]).toContain('Chrome on Windows, near Lagos, Nigeria');
    expect(sent[0]).toContain('Reply 1 to allow, 2 to block');
  });

  it('passes 1 and 2 on as the answer', async () => {
    const { reply, sent, run } = setup();
    await run('wamid.2', '2');
    expect(reply).toHaveBeenCalledWith('+2348031112222', false, 'wamid.2');
    expect(sent[0]).toMatch(/^Blocked/);
  });

  it('keeps nothing and says nothing for a number the reply mode refuses', async () => {
    // As the live store does it: a refused number is counted and nothing else.
    const { store, code, sent, run } = setup();
    store.recordRefusedContact = vi.fn(async () => {});
    await run('wamid.3', 'LOGIN 482 913', { replyMode: 'allowlist' });
    expect(code).not.toHaveBeenCalled();
    expect(sent).toHaveLength(0);
  });
});

describe('BLOCK after a reset by WhatsApp', () => {
  it('freezes and says so, and is an ordinary word otherwise', async () => {
    const { store, sent, run } = setup();
    const block = vi.fn(async () => true);
    store.signIn!.block = block;
    await run('wamid.4', ' block ');
    expect(block).toHaveBeenCalledWith('+2348031112222');
    expect(sent[0]).toContain('frozen');
    block.mockResolvedValue(false);
    await run('wamid.5', 'BLOCK');
    expect(sent.at(-1)).not.toContain('frozen');
  });
});
