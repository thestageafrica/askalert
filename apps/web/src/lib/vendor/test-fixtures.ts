import { DEFAULT_WEEKLY_HOURS, type VendorDocument, type VendorProfileDraft } from './types';

/** A blank vendor draft for tests. Pass only what the test cares about. */
export function makeDraft(overrides: Partial<VendorProfileDraft> = {}): VendorProfileDraft {
  return {
    entityType: 'individual',
    displayName: '',
    legalName: '',
    dateOfBirth: '',
    address: '',
    businessName: '',
    businessAddress: '',
    businessDescription: '',
    rcOrBnNumber: '',
    guarantorName: '',
    guarantorRelationship: '',
    guarantorPhone: '',
    guarantorPhoneLast4: '',
    ninOrBvn: '',
    idKind: 'nin',
    idLast4: '',
    categorySlugs: [],
    typeSlugsByCategory: {},
    serviceSlugsByCategory: {},
    serviceRateCards: [],
    areaSlugs: [],
    rateCards: [],
    weeklyHours: DEFAULT_WEEKLY_HOURS,
    blackoutDates: [],
    documents: [],
    payout: { bankName: '', accountName: '', accountNumber: '' },
    status: 'draft',
    verificationTiers: ['phone'],
    currentStep: 'who',
    submittedAt: null,
    identityCheckStatus: 'self_declared',
    reviewReason: null,
    reviewItems: [],
    updatedAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}

let counter = 0;

/** A stored, usable document for tests. */
export function makeDocument(
  kind: VendorDocument['kind'],
  overrides: Partial<VendorDocument> = {},
): VendorDocument {
  counter += 1;
  return {
    id: `doc_${counter}`,
    kind,
    fileName: `${kind}.jpg`,
    mime: 'image/jpeg',
    bytes: 1200,
    path: `u/${kind}.jpg`,
    ownerUserId: 'u',
    scanned: false,
    status: 'scan_not_configured',
    expiresAt: null,
    createdAt: '2026-01-01T00:00:00.000Z',
    ...overrides,
  };
}
