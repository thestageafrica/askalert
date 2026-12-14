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
