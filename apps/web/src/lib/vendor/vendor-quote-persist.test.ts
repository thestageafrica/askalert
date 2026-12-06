import { describe, expect, it } from 'vitest';
import { readFileSync } from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import { deskFilterForLead } from './vendor-desk';
import type { VendorLead } from './types';

const ROOT = fileURLToPath(new URL('../../../../../', import.meta.url));

describe('Prompt 98 quote persistence guards', () => {
  it('vendor-store no longer imports mock-leads or SEED_VENDOR_LEADS', () => {
    const source = readFileSync(
      path.join(ROOT, 'apps/web/src/lib/vendor/vendor-store.tsx'),
      'utf8',
    );
    expect(source).not.toMatch(/mock-leads/);
    expect(source).not.toMatch(/\bSEED_VENDOR_LEADS\b/);
    expect(source).toMatch(/vendor-demo-mode/);
    expect(source).toMatch(/webSupabaseEnabled/);
  });

  it('revise and withdraw keep the lead visible under the right desk filter', () => {
    const quoted: VendorLead = {
      id: 'lead-rev',
      categorySlug: 'events',
      categoryName: 'Events',
      title: 'Catering',
      area: 'VI',
      budgetMinor: 200_000_00,
      summary: '40 guests',
      status: 'quoted',
      createdAt: '2026-12-06T10:00:00.000Z',
      activeQuote: {
        id: 'q-rev',
        status: 'sent',
        amountMinor: 180_000_00,
        kind: 'custom',
        validUntil: null,
      },
    };
    expect(deskFilterForLead(quoted)).toBe('quoted');

    const revised: VendorLead = {
      ...quoted,
      activeQuote: { ...quoted.activeQuote!, amountMinor: 170_000_00, status: 'sent' },
    };
    expect(deskFilterForLead(revised)).toBe('quoted');

    const withdrawn: VendorLead = {
      ...quoted,
      status: 'new',
      activeQuote: null,
    };
    expect(deskFilterForLead(withdrawn)).toBe('open');
  });

  it('accepted quotes route to Accepted / Bookings filter', () => {
    const accepted: VendorLead = {
      id: 'lead-acc',
      categorySlug: 'shortlets',
      categoryName: 'Shortlets',
      title: 'Weekend stay',
      area: 'Lekki',
      budgetMinor: 150_000_00,
      summary: 'Fri–Sun',
      status: 'accepted',
      createdAt: '2026-12-06T10:00:00.000Z',
      activeQuote: {
        id: 'q-acc',
        status: 'accepted',
        amountMinor: 150_000_00,
        kind: 'rate_card',
        validUntil: null,
      },
    };
    expect(deskFilterForLead(accepted)).toBe('accepted');
  });
});
