import { describe, expect, it } from 'vitest';
import {
  buildDecisionSupport,
  buildNowSummary,
  buildWhatsAppQuoteCard,
  canSendMilestoneNudge,
  milestoneCopy,
  milestoneFromEventKind,
  nextShortlistAction,
  parseChooseButtonReply,
  SHORTLIST_MAX_REMINDERS,
} from './buyer-milestones';

const naira = (minor: number) => `₦${(minor / 100).toLocaleString('en-NG')}`;

describe('buyer milestones mapping', () => {
  it('maps request event kinds to milestones', () => {
    expect(milestoneFromEventKind('created')).toBe('request_received');
    expect(milestoneFromEventKind('lead_sent')).toBe('vendors_contacted');
    expect(milestoneFromEventKind('shortlist_ready')).toBe('shortlist_ready');
    expect(milestoneFromEventKind('unknown')).toBeNull();
  });

  it('has plain-language copy and a notification type', () => {
    const copy = milestoneCopy('shortlist_ready');
    expect(copy.title.toLowerCase()).toMatch(/shortlist/);
    expect(copy.notificationType).toBe('quotes_ready');
    expect(copy.preferredChannels).toContain('whatsapp');
  });
});

describe('nudge limits', () => {
  it('allows the first nudge and blocks inside the interval', () => {
    const now = new Date('2026-05-01T12:00:00Z');
    expect(
      canSendMilestoneNudge({ milestone: 'shortlist_reminder', lastSentAt: null, now }),
    ).toBe(true);
    expect(
      canSendMilestoneNudge({
        milestone: 'shortlist_reminder',
        lastSentAt: new Date('2026-05-01T11:00:00Z'),
        now,
      }),
    ).toBe(false);
    expect(
      canSendMilestoneNudge({
        milestone: 'shortlist_reminder',
        lastSentAt: new Date('2026-04-30T11:00:00Z'),
        now,
      }),
    ).toBe(true);
  });

  it('parks after exactly two reminders', () => {
    expect(SHORTLIST_MAX_REMINDERS).toBe(2);
    expect(nextShortlistAction(0)).toBe('remind');
    expect(nextShortlistAction(1)).toBe('remind');
    expect(nextShortlistAction(2)).toBe('park');
    expect(nextShortlistAction(3)).toBe('none');
  });
});

describe('WhatsApp quote cards', () => {
  const options = [
    {
      quoteId: 'q1',
      vendorFirstName: 'Ada',
      amountMinor: 45_000_00,
      currency: 'NGN',
      rating: 4.8,
      slotLabel: 'Tomorrow 10am',
      reason: 'Closest and highly rated',
    },
    {
      quoteId: 'q2',
      vendorFirstName: 'Bola',
      amountMinor: 42_000_00,
      currency: 'NGN',
      rating: 4.5,
      slotLabel: null,
      reason: null,
    },
    {
      quoteId: 'q3',
      vendorFirstName: 'Chi',
      amountMinor: 50_000_00,
      currency: 'NGN',
      rating: 4.9,
      slotLabel: 'Fri',
      reason: 'Warranty included',
    },
    {
      quoteId: 'q4',
      vendorFirstName: 'Dayo',
      amountMinor: 55_000_00,
      currency: 'NGN',
      rating: 4.2,
      slotLabel: null,
      reason: null,
    },
  ];

  it('builds top-3 cards with Choose buttons and a compare link in the body', () => {
    const card = buildWhatsAppQuoteCard({
      requestId: '11111111-1111-4111-8111-111111111111',
      options,
      compareUrl: 'https://askalert.example/app/request/r1',
      formatMoney: naira,
    });
    expect(card.buttons).toHaveLength(3);
    expect(card.buttons[0]?.title).toBe('Choose 1');
    expect(card.buttons[1]?.id).toContain('bf:choose:');
    expect(card.body).toContain('See all:');
    expect(card.quoteIds).toEqual(['q1', 'q2', 'q3']);
  });

  it('parses Choose button replies', () => {
    const parsed = parseChooseButtonReply(
      'bf:choose:11111111-1111-4111-8111-111111111111:2',
    );
    expect(parsed).toEqual({
      requestId: '11111111-1111-4111-8111-111111111111',
      choice: 2,
      quoteId: null,
      listAtSeconds: null,
    });
    expect(parseChooseButtonReply('other')).toBeNull();
  });

  it('builds decision support from structured facts only', () => {
    const lines = buildDecisionSupport(options.slice(0, 2));
    expect(lines[0]?.totalMinor).toBe(45_000_00);
    expect(lines[0]?.reason).toMatch(/Closest/);
    expect(lines[1]?.reason).toMatch(/Bola/);
  });
});

describe('now summary', () => {
  it('offers reopen when parked', () => {
    const summary = buildNowSummary({
      lifecycle: 'AWAITING_BUYER',
      quoteCount: 3,
      parked: true,
      muted: false,
      vendorContactedCount: 5,
    });
    expect(summary.nextActionKind).toBe('reopen');
  });

  it('asks the buyer to compare when shortlisted', () => {
    const summary = buildNowSummary({
      lifecycle: 'SHORTLISTED',
      quoteCount: 3,
      parked: false,
      muted: false,
      vendorContactedCount: 5,
    });
    expect(summary.nextActionKind).toBe('compare');
    expect(summary.expectation.toLowerCase()).toMatch(/limited time|hold/);
  });
});
