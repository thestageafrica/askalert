import { describe, expect, it } from 'vitest';
import {
  deskFilterForLead,
  filterDeskLeads,
  formatExpiryCountdown,
  mapDbLeadStatus,
  openQuotesAndDeals,
  quoteNextAction,
} from './vendor-desk';
import type { VendorLead } from './types';
import { remoteLeadToVendorLead } from './vendor-quotes-remote';

function lead(partial: Partial<VendorLead> & Pick<VendorLead, 'id' | 'status'>): VendorLead {
  return {
    categorySlug: 'home-care',
    categoryName: 'Home care',
    title: 'Test lead',
    area: 'Lekki',
    budgetMinor: 50_000_00,
    summary: 'Fix a leak',
    createdAt: '2026-12-06T10:00:00.000Z',
    ...partial,
  };
}

describe('vendor desk filters', () => {
  it('keeps quoted leads under Quoted after a quote is attached', () => {
    const quoted = lead({
      id: 'lead-1',
      status: 'quoted',
      activeQuote: {
        id: 'q1',
        status: 'sent',
        amountMinor: 45_000_00,
        kind: 'custom',
        validUntil: null,
      },
    });
    expect(deskFilterForLead(quoted)).toBe('quoted');
    expect(filterDeskLeads([quoted], 'quoted', '')).toHaveLength(1);
    expect(filterDeskLeads([quoted], 'open', '')).toHaveLength(0);
  });

  it('maps accepted active quotes to Accepted', () => {
    const accepted = lead({
      id: 'lead-2',
      status: 'quoted',
      activeQuote: {
        id: 'q2',
        status: 'accepted',
        amountMinor: 40_000_00,
        kind: 'rate_card',
        validUntil: null,
      },
    });
    expect(mapDbLeadStatus('quoted', { status: 'accepted' })).toBe('accepted');
    expect(deskFilterForLead({ ...accepted, status: 'accepted' })).toBe('accepted');
  });

  it('lists open quotes with next action for the Quotes & Deals tab', () => {
    const rows = openQuotesAndDeals([
      lead({
        id: 'lead-3',
        status: 'quoted',
        updatedAt: '2026-12-06T12:00:00.000Z',
        activeQuote: {
          id: 'q3',
          status: 'viewed',
          amountMinor: 30_000_00,
          kind: 'custom',
          validUntil: null,
        },
      }),
    ]);
    expect(rows).toHaveLength(1);
    expect(rows[0]?.nextAction).toBe(quoteNextAction({ status: 'viewed' }));
  });

  it('formats expiry countdowns', () => {
    const now = Date.parse('2026-12-06T12:00:00.000Z');
    expect(formatExpiryCountdown('2026-12-06T13:00:00.000Z', now)).toBe('1h left');
    expect(formatExpiryCountdown('2026-12-06T11:00:00.000Z', now)).toBe('Expired');
  });
});

describe('quote persistence mapping', () => {
  it('remote lead mapping keeps quoted status when active_quote is present', () => {
    const mapped = remoteLeadToVendorLead({
      id: '11111111-1111-1111-1111-111111111111',
      status: 'quoted',
      payload: { summary: 'Plumbing · Lekki' },
      created_at: '2026-12-06T10:00:00.000Z',
      category_slug: 'home-care',
      area_slug: 'lekki-phase-1',
      budget_max_minor: 50_000_00,
      active_quote: {
        id: '22222222-2222-2222-2222-222222222222',
        status: 'sent',
        amount_minor: 48_000_00,
        kind: 'custom',
        valid_until: '2026-12-08T10:00:00.000Z',
      },
    });
    expect(mapped.status).toBe('quoted');
    expect(mapped.activeQuote?.amountMinor).toBe(48_000_00);
    expect(deskFilterForLead(mapped)).toBe('quoted');
  });

  it('refresh replacement with the same remote list keeps the quoted lead', () => {
    const first = remoteLeadToVendorLead({
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      status: 'quoted',
      payload: { summary: 'Deep clean' },
      created_at: '2026-12-06T09:00:00.000Z',
      active_quote: {
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        status: 'sent',
        amount_minor: 40_000_00,
        kind: 'rate_card',
      },
    });
    const refreshed = remoteLeadToVendorLead({
      id: 'aaaaaaaa-aaaa-aaaa-aaaa-aaaaaaaaaaaa',
      status: 'quoted',
      payload: { summary: 'Deep clean' },
      created_at: '2026-12-06T09:00:00.000Z',
      updated_at: '2026-12-06T11:00:00.000Z',
      active_quote: {
        id: 'bbbbbbbb-bbbb-bbbb-bbbb-bbbbbbbbbbbb',
        status: 'viewed',
        amount_minor: 40_000_00,
        kind: 'rate_card',
      },
    });
    // Simulates vendor-store setLeads(remote) after refresh — no mock seed splice.
    const afterRefresh = [refreshed];
    expect(afterRefresh.find((row) => row.id === first.id)?.status).toBe('quoted');
    expect(afterRefresh[0]?.activeQuote?.status).toBe('viewed');
  });
});
