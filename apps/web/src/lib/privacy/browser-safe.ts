/** What may be written to localStorage or sessionStorage: choices, never names, contacts, addresses or ID details. */
import type { AccountSettings } from '../app/types';
import type { VendorProfileDraft } from '../vendor/types';

export function browserSafeDraft(draft: VendorProfileDraft): VendorProfileDraft {
  return {
    ...draft,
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
    idLast4: '',
    payout: { bankName: '', accountName: '', accountNumber: '' },
    documents: [],
    reviewReason: null,
  };
}

export function browserSafeAccount(account: AccountSettings): AccountSettings {
  return { ...account, phone: '' };
}
