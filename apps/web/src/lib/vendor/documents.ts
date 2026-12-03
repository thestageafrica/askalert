import type { VendorDocumentKind } from './types';

/** Plain name for a document kind, as the vendor and the admin see it. */
export function documentKindLabel(kind: VendorDocumentKind): string {
  switch (kind) {
    case 'government_id':
      return 'Photo ID';
    case 'selfie_with_id':
      return 'Selfie with ID';
    case 'passport_photo':
      return 'Passport photo';
    case 'live_face':
      return 'Live face photo';
    case 'proof_of_address':
      return 'Proof of address';
    case 'business_registration':
      return 'Business registration';
    case 'business_address_proof':
      return 'Business address proof';
    case 'guarantor_id':
      return 'Guarantor ID';
    case 'work_sample':
      return 'Work sample';
    case 'licence':
      return 'Licence';
  }
}

/** Mask NIN/BVN for review screens — keep last 4 digits. */
export function maskIdentityNumber(value: string): string {
  const digits = value.replace(/\D/g, '');
  if (digits.length === 0) {
    return '—';
  }
  if (digits.length <= 4) {
    return '•'.repeat(digits.length);
  }
  return `${'•'.repeat(Math.max(7, digits.length - 4))}${digits.slice(-4)}`;
}

export function maskAccountNumber(accountNumber: string): string {
  const digits = accountNumber.replace(/\D/g, '');
  if (digits.length < 4) {
    return '••••';
  }
  return `${'•'.repeat(Math.max(0, digits.length - 4))}${digits.slice(-4)}`;
}
