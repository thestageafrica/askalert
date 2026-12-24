import { describe, expect, it } from 'vitest';
import type { VendorProfileDraft } from '../vendor/types';
import { browserSafeAccount, browserSafeDraft } from './browser-safe';

describe('what may be written to browser storage', () => {
  it('a vendor draft keeps choices and drops every personal field', () => {
    const draft = {
      documents: [], reviewReason: null,
      displayName: 'P1', legalName: 'P2', dateOfBirth: '1990-01-01', address: 'P3', businessName: 'P4', businessAddress: 'P5',
      businessDescription: 'P6', rcOrBnNumber: 'P7', guarantorName: 'P8', guarantorRelationship: 'P9', guarantorPhone: 'P10',
      guarantorPhoneLast4: '1234', ninOrBvn: 'P11', idLast4: '5678',
      payout: { bankName: 'P12', accountName: 'P13', accountNumber: 'P14' },
      categorySlugs: ['events'],
    };
    const safe = browserSafeDraft(draft as unknown as VendorProfileDraft);
    expect(JSON.stringify(safe)).not.toMatch(/P\d|1990|1234|5678/);
    expect(safe.categorySlugs).toEqual(['events']);
  });

  it('account settings drop the phone number', () => {
    const account = { phone: '+2348031234567', notifyQuotes: true, notifyChat: true, notifyMarketing: false, language: 'en' as const, savedReplies: [] };
    expect(browserSafeAccount(account)).toEqual({ ...account, phone: '' });
  });
});
