import type { VendorReviewClient } from '@askalert/db';
import { adminBrowserClient } from './supabase-browser';

/** The signed-in admin's database client, or null when this build has no Supabase. */
export function vendorReviewClient(): VendorReviewClient | null {
  return adminBrowserClient() as unknown as VendorReviewClient | null;
}

/** "victoria-island" becomes "Victoria island". For slugs shown to people. */
export function labelForSlug(slug: string): string {
  // An area may carry its state in front, as in "lagos:lekki".
  const spaced = slug.replace(/^[a-z-]+:/, '').replace(/[-_]+/g, ' ').trim();
  return spaced.length === 0 ? slug : spaced.charAt(0).toUpperCase() + spaced.slice(1);
}

/** "2026-06-01T10:00:00Z" as a short local date and time. */
export function formatWhen(value: string | null): string {
  if (!value) {
    return 'Not yet';
  }
  const date = new Date(value);
  return Number.isNaN(date.getTime()) ? 'Not yet' : date.toLocaleString('en-NG');
}

export function daysWaitingText(days: number | null): string | null {
  if (days === null) {
    return null;
  }
  if (days === 0) {
    return 'Waiting since today';
  }
  return days === 1 ? 'Waiting 1 day' : `Waiting ${days} days`;
}

const IDENTITY_TEXT: Readonly<Record<string, string>> = {
  self_declared: 'Live photo only',
  matched: 'Face matched',
  mismatch: 'Face did not match once',
  mismatch_final: 'Face did not match. Needs a person',
  manual: 'Needs a person to check the face',
};

export function identityCheckText(status: string): string {
  return IDENTITY_TEXT[status] ?? status;
}

const FILE_KIND_TEXT: Readonly<Record<string, string>> = {
  government_id: 'Government ID',
  selfie_with_id: 'Selfie holding the ID',
  passport_photo: 'Passport photo',
  live_face: 'Live face photo',
  proof_of_address: 'Proof of home address',
  business_registration: 'Business registration',
  business_address_proof: 'Proof of business address',
  guarantor_id: 'Guarantor ID',
  work_sample: 'Work sample',
  licence: 'Licence or permit',
};

export function fileKindLabel(kind: string): string {
  return FILE_KIND_TEXT[kind] ?? labelForSlug(kind);
}

/** Size as a short sentence. Whole kilobytes under 1 MB, one decimal above. */
export function fileSizeText(bytes: number): string {
  if (bytes < 1024 * 1024) {
    return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  }
  return `${(bytes / (1024 * 1024)).toFixed(1)} MB`;
}

/** Tailwind classes (design tokens only) for a file status chip. */
export function fileStatusClass(status: string): string {
  switch (status) {
    case 'clean':
      return 'bg-success/15 text-navy-900 dark:text-surface';
    case 'rejected':
    case 'expired':
      return 'bg-danger/15 text-danger';
    case 'uploaded':
    case 'scanning':
    case 'scan_not_configured':
      return 'bg-warning/20 text-navy-900 dark:text-surface';
    default:
      return 'bg-card-muted text-muted-foreground';
  }
}

/** Tailwind classes (design tokens only) for a status chip. */
export function statusChipClass(status: string): string {
  switch (status) {
    case 'approved':
      return 'bg-success/15 text-navy-900 dark:text-surface';
    case 'pending_review':
      return 'bg-orange-500/15 text-orange-800 dark:text-orange-300';
    case 'needs_info':
      return 'bg-warning/20 text-navy-900 dark:text-surface';
    case 'rejected':
    case 'suspended':
      return 'bg-danger/15 text-danger';
    default:
      return 'bg-card-muted text-muted-foreground';
  }
}
