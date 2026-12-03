import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import {
  VENDOR_STEP_IDS,
  canResubmit,
  highestTierLabel,
  leadsUnlocked,
  onboardingStepHref,
  reviewItemLabel,
  stepForReviewItem,
  stepFromSearch,
  vendorStatusView,
  type VendorStatus,
} from './vendor-feedback';
import { REQUEST_INFO_ITEMS } from './vendor-review';

const fixture = JSON.parse(
  readFileSync(join(__dirname, 'vendor-steps.fixture.json'), 'utf8'),
) as Array<[string, string]>;

const STATUSES: VendorStatus[] = [
  'draft',
  'pending_review',
  'needs_info',
  'approved',
  'rejected',
  'suspended',
];

const view = (status: VendorStatus, extra: Partial<Parameters<typeof vendorStatusView>[0]> = {}) =>
  vendorStatusView({ status, reviewReason: null, reviewItems: [], tiers: ['phone'], ...extra });

describe('"Fix this" goes to the right step', () => {
  it('matches the shared fixture, which the database check also reads', () => {
    for (const [code, step] of fixture) {
      expect(stepForReviewItem(code), code).toBe(step);
    }
  });

  it('only ever names a real onboarding step', () => {
    for (const [code] of fixture) {
      expect(VENDOR_STEP_IDS).toContain(stepForReviewItem(code));
    }
  });

  it('covers every item an admin can ask for', () => {
    for (const item of REQUEST_INFO_ITEMS) {
      expect(fixture.some(([code]) => code === item.code), item.code).toBe(true);
    }
  });

  it('reads the step from a link and ignores anything else', () => {
    expect(stepFromSearch('?step=documents')).toBe('documents');
    expect(stepFromSearch('?step=rate_cards&x=1')).toBe('rate_cards');
    expect(stepFromSearch('?step=admin')).toBeNull();
    expect(stepFromSearch('?step=')).toBeNull();
    expect(stepFromSearch('')).toBeNull();
  });

  it('builds a link the wizard can read back', () => {
    for (const step of VENDOR_STEP_IDS) {
      const link = new URL(onboardingStepHref(step), 'https://app.test');
      expect(link.pathname).toBe('/vendor/onboarding/');
      expect(stepFromSearch(link.search)).toBe(step);
    }
  });
});

describe('each status view', () => {
  it('pending review: says we are checking, with the 1 to 2 working days line', () => {
    const v = view('pending_review');
    expect(v.body).toBe('We are checking your details. Most checks take 1 to 2 working days.');
    expect(v.tone).toBe('waiting');
    expect(v.items).toEqual([]);
    expect(v.leadsUnlocked).toBe(false);
  });

  it('needs info: lists the exact items, each with its step, and shows the admin message', () => {
    const v = view('needs_info', {
      reviewReason: '  The photo is blurry.  ',
      reviewItems: ['doc:government_id', 'home_address', 'rate_cards'],
    });
    expect(v.message).toBe('The photo is blurry.');
    expect(v.items).toEqual([
      { code: 'doc:government_id', label: 'Photo of the government ID', step: 'documents' },
      { code: 'home_address', label: 'Home address', step: 'who' },
      { code: 'rate_cards', label: 'A price for at least one service', step: 'rate_cards' },
    ]);
    expect(v.canResubmit).toBe(true);
    expect(v.leadsUnlocked).toBe(false);
  });

  it('needs info with no listed items still tells the vendor to read the note', () => {
    const v = view('needs_info', { reviewReason: 'Call us.' });
    expect(v.items).toEqual([]);
    expect(v.body).toMatch(/note/i);
  });

  it('rejected: shows the reason and says they can apply again', () => {
    const v = view('rejected', { reviewReason: 'The ID did not match.' });
    expect(v.message).toBe('The ID did not match.');
    expect(v.canReapply).toBe(true);
    expect(v.canResubmit).toBe(true);
    expect(v.body).toMatch(/apply again/i);
  });

  it('approved: shows the tier and opens leads', () => {
    const v = view('approved', { tiers: ['phone', 'id', 'business'] });
    expect(v.tierLabel).toBe('Business verified');
    expect(v.leadsUnlocked).toBe(true);
    expect(v.canResubmit).toBe(false);
    expect(view('approved', { tiers: ['phone', 'id'] }).tierLabel).toBe('ID checked');
  });

  it('suspended: shows the reason and the support route, and cannot resubmit', () => {
    const v = view('suspended', { reviewReason: 'Complaints about no-shows.' });
    expect(v.message).toBe('Complaints about no-shows.');
    expect(v.support).toEqual({ label: 'Contact support', href: '/contact/' });
    expect(v.canResubmit).toBe(false);
    expect(v.leadsUnlocked).toBe(false);
  });

  it('only an approved vendor has leads open', () => {
    for (const status of STATUSES) {
      expect(leadsUnlocked(status), status).toBe(status === 'approved');
      expect(view(status).leadsUnlocked).toBe(status === 'approved');
    }
  });

  it('only a draft, needs-info or rejected profile can be sent in', () => {
    for (const status of STATUSES) {
      expect(canResubmit(status), status).toBe(
        status === 'draft' || status === 'needs_info' || status === 'rejected',
      );
    }
  });

  it('a blank reason is treated as no reason', () => {
    expect(view('rejected', { reviewReason: '   ' }).message).toBeNull();
  });
});

describe('labels', () => {
  it('names a licence in plain words and falls back for unknown codes', () => {
    expect(
      reviewItemLabel('licence:plumbing/pipe-repair:plumbing-licence', {
        serviceName: () => 'Pipe repair',
        documentLabel: () => 'your plumbing licence',
      }),
    ).toBe('Your plumbing licence for Pipe repair');
    expect(reviewItemLabel('mystery')).toBe('Something on your profile');
  });

  it('picks the highest tier', () => {
    expect(highestTierLabel([])).toBe('Phone checked');
    expect(highestTierLabel(['phone', 'trusted', 'id'])).toBe('Trusted');
  });
});
