import { describe, expect, it, vi } from 'vitest';
import { VENDOR_STEP_IDS, stepForReviewItem, vendorStatusView } from '@askalert/db';
import type { AskAlertSupabase } from '@askalert/db';
import { STEP_ORDER } from './schemas';
import { submitForReview } from './status';
import { makeDraft } from './test-fixtures';
import { ONBOARDING_STEPS } from './types';
import {
  applyVendorFeedback,
  draftToRow,
  loadVendorFeedback,
  rowToDraft,
  submitRemoteVendor,
  vendorRowSchema,
  type VendorFeedback,
} from './vendor-remote';
import { MISSING_LABEL_CONTEXT } from './verification';

const feedback: VendorFeedback = {
  status: 'needs_info',
  verificationTiers: ['phone'],
  reviewReason: 'The photo is blurry.',
  reviewItems: ['doc:government_id', 'home_address'],
  identityCheckStatus: 'manual',
};

function clientReturning(data: unknown, failed = false) {
  const columns: string[] = [];
  const client = {
    from: () => ({
      select: (list: string) => {
        columns.push(list);
        return {
          eq: () => ({
            maybeSingle: async () =>
              failed ? { data: null, error: { message: 'x' } } : { data, error: null },
          }),
        };
      },
    }),
  } as unknown as AskAlertSupabase;
  return { client, columns };
}

describe('"Fix this" steps are real wizard steps', () => {
  it('the wizard and the shared rules use the same step list', () => {
    expect([...VENDOR_STEP_IDS]).toEqual([...ONBOARDING_STEPS]);
    expect([...STEP_ORDER]).toEqual([...ONBOARDING_STEPS]);
  });

  it('every item an admin can list lands on a step the wizard has', () => {
    for (const code of ['doc:government_id', 'legal_name', 'rate_cards', 'weekly_hours', 'areas', 'categories', 'guarantor_details', 'nonsense']) {
      expect(ONBOARDING_STEPS).toContain(stepForReviewItem(code));
    }
  });

  it('builds the panel from a server row, with the vendor wording for licences', () => {
    const row = vendorRowSchema.parse({
      id: 'p1',
      entity_type: 'individual',
      display_name: 'Ada',
      date_of_birth: null,
      business_name: null,
      id_number_kind: null,
      nin_last4: null,
      category_slugs: [],
      area_slugs: [],
      weekly_hours: [],
      blackout_dates: [],
      current_step: 'who',
      bvn_last4: null,
      status: 'needs_info',
      verification_tiers: ['phone'],
      submitted_at: null,
      updated_at: '2026-02-02T00:00:00.000Z',
      review_reason: 'Please resend.',
      review_items: ['doc:proof_of_address'],
      onboarding_data: {},
    });
    const draft = rowToDraft(row, null, makeDraft());
    expect(draft.reviewReason).toBe('Please resend.');
    expect(draft.reviewItems).toEqual(['doc:proof_of_address']);
    const view = vendorStatusView({
      status: draft.status,
      reviewReason: draft.reviewReason,
      reviewItems: draft.reviewItems,
      tiers: draft.verificationTiers,
      labelContext: MISSING_LABEL_CONTEXT,
    });
    expect(view.items).toEqual([
      { code: 'doc:proof_of_address', label: 'Proof of home address', step: 'documents' },
    ]);
  });

  it('treats a missing review list as empty', () => {
    const row = vendorRowSchema.parse({
      id: 'p1',
      entity_type: 'individual',
      display_name: 'Ada',
      date_of_birth: null,
      business_name: null,
      id_number_kind: null,
      nin_last4: null,
      category_slugs: [],
      area_slugs: [],
      weekly_hours: [],
      blackout_dates: [],
      current_step: 'who',
      bvn_last4: null,
      status: 'pending_review',
      verification_tiers: ['phone'],
      submitted_at: null,
      updated_at: '2026-02-02T00:00:00.000Z',
      review_items: null,
      onboarding_data: {},
    });
    expect(row.review_items).toEqual([]);
  });
});

describe('reading the decision from the server', () => {
  it('asks only for the decision fields', async () => {
    const { client, columns } = clientReturning({
      status: 'approved',
      verification_tiers: ['phone', 'id'],
      review_reason: null,
      review_items: [],
      identity_check_status: 'matched',
    });
    const result = await loadVendorFeedback(client, 'user-1');
    expect(columns).toEqual(['status, verification_tiers, review_reason, review_items, identity_check_status']);
    expect(result).toEqual({
      status: 'approved',
      verificationTiers: ['phone', 'id'],
      reviewReason: null,
      reviewItems: [],
      identityCheckStatus: 'matched',
    });
  });

  it('returns null, so the screen stays as it is, when it cannot read or the row looks wrong', async () => {
    expect(await loadVendorFeedback(clientReturning(null).client, 'u')).toBeNull();
    expect(await loadVendorFeedback(clientReturning(null, true).client, 'u')).toBeNull();
    expect(await loadVendorFeedback(clientReturning({ status: 'teapot' }).client, 'u')).toBeNull();
  });
});

describe('applyVendorFeedback', () => {
  it('shows the new decision and leaves everything the vendor typed alone', () => {
    const typed = makeDraft({ displayName: 'Ada', status: 'pending_review', updatedAt: 'stamp-1' });
    const next = applyVendorFeedback(typed, feedback);
    expect(next.status).toBe('needs_info');
    expect(next.reviewReason).toBe('The photo is blurry.');
    expect(next.reviewItems).toEqual(['doc:government_id', 'home_address']);
    expect(next.identityCheckStatus).toBe('manual');
    expect(next.displayName).toBe('Ada');
    expect(next.updatedAt).toBe('stamp-1');
  });

  it('returns the same object when nothing changed, so there is no redraw and no save', () => {
    const current = applyVendorFeedback(makeDraft({ updatedAt: 'stamp-1' }), feedback);
    expect(applyVendorFeedback(current, { ...feedback })).toBe(current);
  });
});

describe('a vendor cannot change their own status', () => {
  it('the save never sends status, tiers, the admin note or the list of items', () => {
    const row = draftToRow(
      makeDraft({
        status: 'approved',
        verificationTiers: ['phone', 'id', 'business', 'trusted'],
        reviewReason: 'x',
        reviewItems: ['doc:government_id'],
      }),
      'user-1',
    );
    for (const key of ['status', 'verification_tiers', 'review_reason', 'review_items', 'reviewed_at']) {
      expect(key in row).toBe(false);
    }
  });

  it('the only status move is submit, which sends no values at all', async () => {
    const rpc = vi.fn(async () => ({ error: null }));
    const client = { rpc } as unknown as AskAlertSupabase;
    expect(await submitRemoteVendor(client)).toEqual({ ok: true });
    expect(rpc).toHaveBeenCalledTimes(1);
    expect(rpc).toHaveBeenCalledWith('submit_vendor_profile');
  });
});

describe('resubmit', () => {
  it('moves needs-info and rejected profiles back to review, and nothing else', () => {
    expect(submitForReview('needs_info')).toEqual({ ok: true, status: 'pending_review' });
    expect(submitForReview('rejected')).toEqual({ ok: true, status: 'pending_review' });
    for (const status of ['pending_review', 'approved', 'suspended'] as const) {
      expect(submitForReview(status).ok).toBe(false);
    }
  });

  it('puts the server message in plain English when the profile is still incomplete', async () => {
    const rpc = vi.fn(async () => ({ error: { message: 'incomplete:home_address,rate_cards' } }));
    const client = { rpc } as unknown as AskAlertSupabase;
    expect(await submitRemoteVendor(client)).toEqual({
      ok: false,
      error: 'Add your home address, prices for your services before you submit.',
    });
  });
});
