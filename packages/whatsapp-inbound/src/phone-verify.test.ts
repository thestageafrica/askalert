import { describe, expect, it, vi } from 'vitest';
import { detectPhoneVerifyCode, phoneVerifyReplyBody } from './keywords';
import { createMemoryStore } from './memory-store';
import { processWhatsAppWebhookJob } from './process-job';

describe('Prompt 77: WhatsApp VERIFY code detection and handling', () => {
  it('detects VERIFY AA-XXXXXX tolerating lowercase, extra words, and spacing', () => {
    expect(detectPhoneVerifyCode('VERIFY AA-7K3M9Q')).toBe('AA-7K3M9Q');
    expect(detectPhoneVerifyCode('  verify aa 7k3m9q  ')).toBe('AA-7K3M9Q');
    expect(detectPhoneVerifyCode('Hi AskAlert please verify AA7K3M9Q thanks')).toBe('AA-7K3M9Q');
    expect(detectPhoneVerifyCode('VERIFY something else')).toBeNull();
    expect(detectPhoneVerifyCode('I need a plumber')).toBeNull();
  });

  it('produces clear replies for every verification outcome', () => {
    expect(phoneVerifyReplyBody('verified')).toMatch(/verified on AskAlert/i);
    expect(phoneVerifyReplyBody('verified', { mergedRequests: 2 })).toMatch(/2 previous requests/i);
    expect(phoneVerifyReplyBody('number_mismatch', { senderAvailable: true })).toMatch(
      /Use this WhatsApp number instead/i,
    );
    expect(phoneVerifyReplyBody('already_verified_elsewhere')).toMatch(/already linked/i);
    expect(phoneVerifyReplyBody('expired')).toMatch(/expired/i);
    expect(phoneVerifyReplyBody('rate_limited')).toMatch(/wait an hour/i);
  });

  it('intercepts VERIFY code in inbound pipeline and queues confirmation reply', async () => {
    const store = createMemoryStore();
    const completePhoneVerification = vi.fn().mockResolvedValue({
      outcome: 'verified' as const,
      mergedRequests: 1,
      vendorLinked: false,
    });
    store.completePhoneVerification = completePhoneVerification;

    const payload = {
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
                messages: [
                  {
                    id: 'wamid.verify.1',
                    from: '2348031112222',
                    timestamp: String(Math.floor(Date.now() / 1000)),
                    type: 'text',
                    text: { body: 'verify aa-7k3m9q' },
                  },
                ],
              },
            },
          ],
        },
      ],
    };

    const result = await processWhatsAppWebhookJob({
      payload,
      store,
      config: {
        phoneHashSecret: 'test-secret-0123456789',
        liveEnabled: true,
        replyMode: 'live',
        allowlist: [],
      },
    });

    expect(completePhoneVerification).toHaveBeenCalledWith(
      expect.objectContaining({
        senderPhoneE164: '+2348031112222',
        code: 'AA-7K3M9Q',
        wamid: 'wamid.verify.1',
      }),
    );
    expect(result.outboxWritten).toBe(1);
    const first = [...store.outbox.values()][0] as { payload?: { body?: string } } | undefined;
    expect(first?.payload?.body).toMatch(/verified on AskAlert/i);
    expect(first?.payload?.body).toMatch(/1 previous request/i);
  });
});
