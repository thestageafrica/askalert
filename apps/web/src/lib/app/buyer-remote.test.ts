import { describe, expect, it } from 'vitest';
import {
  createClaimInputSchema,
  createSupportTicketInputSchema,
  remoteBuyerRequestSchema,
  remoteRequestToAppRequest,
} from './buyer-remote';

describe('buyer-remote mapping and validation', () => {
  it('maps a remote request with offers into AppRequest quotes_ready', () => {
    const row = remoteBuyerRequestSchema.parse({
      id: 'req-1',
      request_ref: 'ASK-1234ABCD',
      category_slug: 'home-care',
      area_slug: 'lagos:lekki',
      need_payload: {
        title: 'Kitchen sink leak',
        categoryName: 'Home care',
        involvement: 'assist',
      },
      status: 'active',
      mission_id: 'mis-1',
      mission_status: 'AWAITING_USER',
      created_at: '2026-12-04T00:00:00.000Z',
      updated_at: '2026-12-04T00:00:00.000Z',
      offers: [
        {
          id: 'off-1',
          vendor_profile_id: 'vp-1',
          vendor_name: 'Lekki Flow Plumbing',
          verification_tiers: ['phone', 'id'],
          amount_minor: 4500000,
          currency: 'NGN',
          message: 'Available tomorrow at 9am',
          status: 'pending',
          rank_reason: 'Fast response in Lekki',
          created_at: '2026-12-04T00:05:00.000Z',
        },
      ],
      booking: null,
    });

    const mapped = remoteRequestToAppRequest(row);
    expect(mapped.status).toBe('quotes_ready');
    expect(mapped.title).toBe('Kitchen sink leak');
    expect(mapped.quotes).toHaveLength(1);
    expect(mapped.quotes[0]?.verified).toBe(true);
    expect(mapped.quotes[0]?.priceMinor).toBe(4500000);
  });

  it('validates claim and support ticket inputs', () => {
    expect(
      createClaimInputSchema.safeParse({
        kind: 'warranty_fault_returned',
        summary: 'Too short',
      }).success,
    ).toBe(false);
    expect(
      createClaimInputSchema.safeParse({
        kind: 'warranty_fault_returned',
        summary: 'The repaired tap started dripping again two days later.',
      }).success,
    ).toBe(true);

    expect(
      createSupportTicketInputSchema.safeParse({
        category: 'payment',
        subject: 'Hi',
        message: 'Short',
      }).success,
    ).toBe(false);
    expect(
      createSupportTicketInputSchema.safeParse({
        category: 'payment',
        subject: 'Receipt needed',
        message: 'Please help me locate my receipt for my recent booking.',
      }).success,
    ).toBe(true);
  });
});
