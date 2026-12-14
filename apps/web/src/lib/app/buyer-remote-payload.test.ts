import { describe, expect, it } from 'vitest';
import { remoteBuyerRequestSchema, remoteRequestToAppRequest } from './buyer-remote';

const row = (need_payload: Record<string, unknown>) =>
  remoteBuyerRequestSchema.parse({
    id: 'r1',
    category_slug: 'home-care',
    area_slug: 'lagos:lekki-phase-1',
    need_payload,
    status: 'open',
    created_at: '2026-12-14T09:00:00Z',
    updated_at: '2026-12-14T09:00:00Z',
  });

describe('a request as the server stores it', () => {
  it('gets an area even without a location object, and invents no service names', () => {
    const request = remoteRequestToAppRequest(
      row({ structured: { typeSlug: 'house', locationSlug: 'lagos:ikate', items: [{ serviceSlug: 'ac-repair', quantity: 1 }] } }),
    );
    expect(request.payload?.location.locationSlug).toBe('lagos:ikate');
    expect(request.payload?.items[0]?.serviceName).toBe('');
  });

  it('falls back to the request area when the structured part is empty', () => {
    const request = remoteRequestToAppRequest(row({ structured: {} }));
    expect(request.payload?.location.locationSlug).toBe('lagos:lekki-phase-1');
    expect(request.payload?.items).toEqual([]);
  });
});

describe('a finished job', () => {
  it('reads as Completed once the booking is completed, not Booked', () => {
    const base = row({});
    const booking = { id: 'b1', offer_id: null, vendor_profile_id: 'v1', vendor_name: 'V', status: 'completed', total_minor: 1000, currency: 'NGN', created_at: base.created_at };
    const parsed = remoteBuyerRequestSchema.parse({ ...base, lifecycle: 'BOOKED', booking });
    expect(remoteRequestToAppRequest(parsed).status).toBe('completed');
  });
});
