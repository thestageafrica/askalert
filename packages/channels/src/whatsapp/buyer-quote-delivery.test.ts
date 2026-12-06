import { describe, expect, it } from 'vitest';
import {
  buildBuyerQuoteCardPayload,
  buyerQuoteOutboxPayload,
  decideBuyerQuoteDelivery,
  parseAskQuestionButtonReply,
} from './buyer-quote-delivery';

const base = {
  lastInboundAt: new Date().toISOString(),
  whatsappEnabled: true,
  freeNudgeAvailable: false,
  liveEnabled: true,
  replyMode: 'allowlist' as const,
  phoneE164: '+2348011111111',
  allowlist: new Set(['+2348011111111']),
  quietHours: false,
};

describe('decideBuyerQuoteDelivery', () => {
  it('sends an interactive card when the window is open', () => {
    const decision = decideBuyerQuoteDelivery(base);
    expect(decision).toEqual({ action: 'interactive', reason: 'window_open' });
  });

  it('uses the quotes_ready template when the window is closed', () => {
    const decision = decideBuyerQuoteDelivery({
      ...base,
      lastInboundAt: new Date(Date.now() - 25 * 60 * 60 * 1000).toISOString(),
    });
    expect(decision).toEqual({
      action: 'template',
      templateEvent: 'quotes_ready',
      reason: 'window_closed',
    });
  });

  it('offers a free nudge template when WhatsApp is not entitled', () => {
    const decision = decideBuyerQuoteDelivery({
      ...base,
      whatsappEnabled: false,
      freeNudgeAvailable: true,
    });
    expect(decision.action).toBe('template');
    if (decision.action === 'template') {
      expect(decision.reason).toBe('free_nudge');
    }
  });

  it('skips when quiet hours or entitlement block without a free nudge', () => {
    expect(
      decideBuyerQuoteDelivery({ ...base, quietHours: true }).reason,
    ).toBe('quiet_hours');
    expect(
      decideBuyerQuoteDelivery({
        ...base,
        whatsappEnabled: false,
        freeNudgeAvailable: false,
      }).reason,
    ).toBe('entitlement_blocked');
  });
});

describe('buyer quote outbox payloads', () => {
  it('builds interactive buttons and template payloads', () => {
    const interactive = buyerQuoteOutboxPayload({
      requestId: '11111111-1111-4111-8111-111111111111',
      deliveryId: '22222222-2222-4222-8222-222222222222',
      mode: 'interactive',
      body: 'Your top options',
      buttons: [{ id: 'bf:choose:11111111-1111-4111-8111-111111111111:1', title: 'Choose 1' }],
      compareUrl: 'https://askalert.com/app/request/r1',
    });
    expect(interactive.kind).toBe('buttons');

    const template = buyerQuoteOutboxPayload({
      requestId: '11111111-1111-4111-8111-111111111111',
      deliveryId: '22222222-2222-4222-8222-222222222222',
      mode: 'template',
      body: '',
      templateValues: { name: 'Ada', count: '2', request_ref: 'WA-1' },
      compareUrl: 'https://askalert.com/app/request/r1',
      freeNudge: true,
    });
    expect(template.notificationEvent).toBe('quotes_ready');
    expect(template.freeNudge).toBe(true);
  });

  it('builds a quote card with Choose buttons', () => {
    const built = buildBuyerQuoteCardPayload({
      requestId: '11111111-1111-4111-8111-111111111111',
      deliveryId: '22222222-2222-4222-8222-222222222222',
      compareUrl: 'https://askalert.com/app/request/r1',
      formatMoney: (minor) => `₦${(minor / 100).toLocaleString('en-NG')}`,
      options: [
        {
          quoteId: 'q1',
          vendorFirstName: 'Ada',
          amountMinor: 45_000_00,
          currency: 'NGN',
          rating: 4.8,
          slotLabel: 'Tomorrow',
          reason: null,
        },
        {
          quoteId: 'q2',
          vendorFirstName: 'Bola',
          amountMinor: 42_000_00,
          currency: 'NGN',
          rating: null,
          slotLabel: null,
          reason: null,
        },
      ],
    });
    expect(built.card.buttons).toHaveLength(2);
    expect(built.outbox.kind).toBe('buttons');
    expect(built.quoteIds).toEqual(['q1', 'q2']);
  });

  it('parses Ask a question button ids for the P101 hub hook', () => {
    expect(
      parseAskQuestionButtonReply(
        'bf:ask:11111111-1111-4111-8111-111111111111:33333333-3333-4333-8333-333333333333',
      ),
    ).toEqual({
      requestId: '11111111-1111-4111-8111-111111111111',
      quoteId: '33333333-3333-4333-8333-333333333333',
    });
    expect(parseAskQuestionButtonReply('bf:choose:x:1')).toBeNull();
  });
});
