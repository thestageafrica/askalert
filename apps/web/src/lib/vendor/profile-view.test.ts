import { describe, expect, it } from 'vitest';
import { DEFAULT_PRESENCE_RULES } from '@askalert/db';
import { filesOpen, profileSteps, shownName, verificationChecks } from './profile-view';
import type { VendorDocument, VendorProfileDraft } from './types';

const doc = (kind: VendorDocument['kind'], status: VendorDocument['status'] = 'clean'): VendorDocument => ({ id: kind, kind, fileName: '', mime: 'image/jpeg', bytes: 1, path: '', ownerUserId: 'u', scanned: true, status, expiresAt: null, createdAt: '' });
const draft = (over: Partial<VendorProfileDraft> = {}): VendorProfileDraft => ({
  entityType: 'individual', displayName: 'Ada', legalName: '', dateOfBirth: '', address: '', businessName: '', businessAddress: '', businessDescription: '', rcOrBnNumber: '', guarantorName: '', guarantorRelationship: '',
  guarantorPhone: '', guarantorPhoneLast4: '', ninOrBvn: '', idKind: 'nin', idLast4: '', categorySlugs: [], typeSlugsByCategory: {}, serviceSlugsByCategory: {}, serviceRateCards: [], areaSlugs: [], weeklyHours: [], blackoutDates: [],
  documents: [], payout: { bankName: '', accountName: '', accountNumber: '' }, status: 'draft', verificationTiers: ['phone'], currentStep: 'who', submittedAt: null, identityCheckStatus: 'self_declared', reviewReason: null, reviewItems: [], updatedAt: '', ...over,
});
const at = (d: VendorProfileDraft, label: string) => verificationChecks(d, DEFAULT_PRESENCE_RULES, { onFile: true, verified: false }).find((c) => c.label === label);

describe('the vendor profile page', () => {
  it('uses the business name when there is one, like the card buyers see', () => {
    expect(shownName({ businessName: 'Ada Tiling Ltd', displayName: 'Ada' })).toBe('Ada Tiling Ltd');
    expect(shownName({ businessName: ' ', displayName: 'Ada' })).toBe('Ada');
  });

  it('counts only what is really there', () => {
    expect(profileSteps(draft(), DEFAULT_PRESENCE_RULES, null)).toMatchObject({ percent: 0, next: { id: 'about' } });
    const half = profileSteps(draft({ businessDescription: 'Tiles', areaSlugs: ['lagos:lekki-phase-1'], status: 'approved' }), DEFAULT_PRESENCE_RULES, 0);
    expect(half.percent).toBe(50);
    expect(half.next?.id).toBe('services');
    expect(half.steps.map((s) => s.id)).toContain('photos');
    // Work photos cannot be added before approval, so they are not counted against anyone.
    expect(profileSteps(draft(), DEFAULT_PRESENCE_RULES, null).steps.map((s) => s.id)).not.toContain('photos');
  });

  it('does not call a number verified unless a code was typed', () => {
    expect(at(draft(), 'Phone number')?.state).toBe('On file');
    expect(verificationChecks(draft(), DEFAULT_PRESENCE_RULES, { onFile: true, verified: true })[0]?.state).toBe('Verified');
  });

  it('says where the ID stands from the files and the level staff gave', () => {
    expect(at(draft(), 'ID document')?.state).toBe('Not added');
    expect(at(draft({ documents: [doc('government_id')] }), 'ID document')?.state).toBe('Not complete');
    expect(at(draft({ documents: [doc('government_id', 'rejected'), doc('selfie_with_id')] }), 'ID document')?.state).toBe('Needs a new file');
    expect(at(draft({ documents: [doc('government_id'), doc('selfie_with_id')], status: 'pending_review' }), 'ID document')?.state).toBe('Under review');
    expect(at(draft({ verificationTiers: ['phone', 'id'], status: 'approved' }), 'ID document')?.state).toBe('Approved');
  });

  it('lists business papers and a guarantor only where they are needed', () => {
    expect(at(draft(), 'Business documents')).toBeUndefined();
    expect(at(draft(), 'Guarantor')).toBeUndefined();
    expect(at(draft({ entityType: 'business' }), 'Business documents')?.state).toBe('Not added');
    const security = draft({ categorySlugs: ['security'], serviceSlugsByCategory: { security: ['event-security'] } });
    expect(at(security, 'Guarantor')?.state).toBe('Not added');
  });

  it('closes the files while they are reviewed and after approval', () => {
    expect(['draft', 'needs_info', 'rejected', 'pending_review', 'approved', 'suspended'].map((s) => filesOpen(s as VendorProfileDraft['status']))).toEqual([true, true, true, false, false, false]);
  });
});
