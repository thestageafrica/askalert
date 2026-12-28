import type { AskAlertSupabase } from './client';

/**
 * Vendor document rules. The same rules live in SQL
 * (supabase/migrations/20260359000002_vendor_documents_real.sql).
 * This file is what the unit tests check.
 */

export const VENDOR_DOCUMENT_KINDS = [
  'government_id',
  'selfie_with_id',
  'passport_photo',
  'live_face',
  'proof_of_address',
  'business_registration',
  'business_address_proof',
  'guarantor_id',
  'work_sample',
  'licence',
] as const;

export type VendorDocumentKind = (typeof VENDOR_DOCUMENT_KINDS)[number];

/** Old names that rows and local drafts may still carry. */
const LEGACY_KIND_NAMES: Readonly<Record<string, VendorDocumentKind>> = {
  id: 'government_id',
  id_selfie: 'selfie_with_id',
  business_proof: 'business_registration',
  portfolio: 'work_sample',
};

export function normalizeDocumentKind(value: string): VendorDocumentKind | null {
  const mapped = LEGACY_KIND_NAMES[value] ?? value;
  return (VENDOR_DOCUMENT_KINDS as readonly string[]).includes(mapped)
    ? (mapped as VendorDocumentKind)
    : null;
}

export const VENDOR_DOCUMENT_STATUSES = [
  'pending_upload',
  'uploaded',
  'scanning',
  'scan_not_configured',
  'clean',
  'rejected',
  'expired',
] as const;

export type VendorDocumentStatus = (typeof VENDOR_DOCUMENT_STATUSES)[number];

export const VENDOR_DOCUMENT_BUCKET = 'vendor-documents';
/** 2 MB, used while the setting cannot be read. The database checks the setting itself. */
export const VENDOR_DOCUMENT_MAX_BYTES = 2 * 1024 * 1024;
/** The most the scanner reads, and the most the setting allows. */
export const SCANNER_MAX_BYTES = 5 * 1024 * 1024;
/** Admin file links stop working after this many seconds. */
export const ADMIN_SIGNED_URL_SECONDS = 300;

export const VENDOR_DOCUMENT_MIME_TYPES = [
  'image/jpeg',
  'image/png',
  'image/webp',
  'application/pdf',
] as const;

export type VendorDocumentMime = (typeof VENDOR_DOCUMENT_MIME_TYPES)[number];

export function isAllowedDocumentMime(mime: string): mime is VendorDocumentMime {
  return (VENDOR_DOCUMENT_MIME_TYPES as readonly string[]).includes(mime);
}

/** Read the real file type from the first bytes. The file name and the browser type are not trusted. */
export function sniffDocumentMime(bytes: Uint8Array): VendorDocumentMime | null {
  if (bytes.length >= 3 && bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) {
    return 'image/jpeg';
  }
  if (
    bytes.length >= 8 &&
    bytes[0] === 0x89 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x4e &&
    bytes[3] === 0x47 &&
    bytes[4] === 0x0d &&
    bytes[5] === 0x0a &&
    bytes[6] === 0x1a &&
    bytes[7] === 0x0a
  ) {
    return 'image/png';
  }
  if (
    bytes.length >= 12 &&
    bytes[0] === 0x52 &&
    bytes[1] === 0x49 &&
    bytes[2] === 0x46 &&
    bytes[3] === 0x46 &&
    bytes[8] === 0x57 &&
    bytes[9] === 0x45 &&
    bytes[10] === 0x42 &&
    bytes[11] === 0x50
  ) {
    return 'image/webp';
  }
  if (
    bytes.length >= 5 &&
    bytes[0] === 0x25 &&
    bytes[1] === 0x50 &&
    bytes[2] === 0x44 &&
    bytes[3] === 0x46 &&
    bytes[4] === 0x2d
  ) {
    return 'application/pdf';
  }
  return null;
}

const EXTENSIONS: Readonly<Record<VendorDocumentMime, string>> = {
  'image/jpeg': 'jpg',
  'image/png': 'png',
  'image/webp': 'webp',
  'application/pdf': 'pdf',
};

/** Object path inside the private bucket: <vendor_profile_id>/<kind>/<uuid>.<ext> */
export function buildDocumentStoragePath(
  vendorProfileId: string,
  kind: VendorDocumentKind,
  documentId: string,
  mime: VendorDocumentMime,
): string {
  return `${vendorProfileId}/${kind}/${documentId}.${EXTENSIONS[mime]}`;
}

const UUID = '[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}';
const STORAGE_PATH = new RegExp(`^(${UUID})/([a-z_]+)/(${UUID})\\.(jpg|png|webp|pdf)$`);

/** Mirrors can_write_vendor_file(): the folder must be the vendor's own profile id. */
export function canVendorWritePath(
  path: string,
  ownProfileId: string | null,
  profileStatus: string,
): boolean {
  const match = STORAGE_PATH.exec(path);
  if (!match || !ownProfileId || match[1] !== ownProfileId) {
    return false;
  }
  const editable = ['draft', 'needs_info', 'rejected'].includes(profileStatus);
  return editable || match[2] === 'live_face';
}

/** Mirrors the storage select policy. Admins need a fresh audit row for this exact path. */
export function canReadStoragePath(input: {
  path: string;
  ownProfileId: string | null;
  isAdmin: boolean;
  /** Seconds since this admin opened the file through admin_open_vendor_document. Null if never. */
  secondsSinceAuditedOpen: number | null;
}): boolean {
  const folder = input.path.split('/')[0] ?? '';
  if (input.ownProfileId && folder === input.ownProfileId) {
    return true;
  }
  return (
    input.isAdmin &&
    input.secondsSinceAuditedOpen !== null &&
    input.secondsSinceAuditedOpen >= 0 &&
    input.secondsSinceAuditedOpen <= 120
  );
}

/** What happens to a status after the file is stored. */
export function statusAfterUpload(scannerConfigured: boolean): VendorDocumentStatus {
  return scannerConfigured ? 'uploaded' : 'scan_not_configured';
}

type DocumentLike = {
  id: string;
  kind: string;
  status: string;
  expiresAt: string | null;
  createdAt?: string;
  serviceRef?: string | null;
  requirementKey?: string | null;
};

const USABLE_STATUSES = ['uploaded', 'scanning', 'scan_not_configured', 'clean'];

/** Same rule as vendor_usable_documents(): stored, not rejected, not past expiry. */
function isUsable(doc: DocumentLike, now: Date): boolean {
  return USABLE_STATUSES.includes(doc.status) && !isPastExpiry(doc.expiresAt, now);
}

/** A newer usable file of the same kind, service and requirement has replaced this one. */
function isReplaced(doc: DocumentLike, documents: readonly DocumentLike[], now: Date): boolean {
  if (doc.createdAt === undefined) {
    return false;
  }
  const createdAt = Date.parse(doc.createdAt);
  return documents.some(
    (other) =>
      other.id !== doc.id &&
      other.kind === doc.kind &&
      (other.serviceRef ?? null) === (doc.serviceRef ?? null) &&
      (other.requirementKey ?? null) === (doc.requirementKey ?? null) &&
      other.createdAt !== undefined &&
      Date.parse(other.createdAt) > createdAt &&
      isUsable(other, now),
  );
}

export type DocumentBlockReason = 'scanning' | 'rejected' | 'expired';

export type DocumentBlocker = {
  documentId: string;
  kind: string;
  reason: DocumentBlockReason;
};

function isPastExpiry(expiresAt: string | null, now: Date): boolean {
  return expiresAt !== null && new Date(expiresAt).getTime() < now.getTime();
}

/**
 * Files that stop an approval. Mirrors vendor_document_approval_blockers().
 * scan_not_configured and clean do not block. A person can still review.
 * A file that a newer usable file replaced does not block.
 */
export function documentApprovalBlockers(
  documents: readonly DocumentLike[],
  options: { scannerConfigured: boolean; now: Date },
): DocumentBlocker[] {
  const blockers: DocumentBlocker[] = [];
  for (const doc of documents) {
    if (doc.status === 'pending_upload' || isReplaced(doc, documents, options.now)) {
      continue;
    }
    let reason: DocumentBlockReason | null = null;
    if (doc.status === 'rejected') {
      reason = 'rejected';
    } else if (doc.status === 'expired' || isPastExpiry(doc.expiresAt, options.now)) {
      reason = 'expired';
    } else if (
      doc.status === 'scanning' ||
      (doc.status === 'uploaded' && options.scannerConfigured)
    ) {
      reason = 'scanning';
    }
    if (reason) {
      blockers.push({ documentId: doc.id, kind: doc.kind, reason });
    }
  }
  return blockers;
}

/** Why a file was not scanned. Stored in scan_result.reason. */
export const NOT_SCANNED_REASONS = [
  'scanner_not_set_up',
  'scanner_unreachable',
  'scanner_timeout',
  'scanner_error',
  'file_too_large',
  'file_missing',
] as const;

export type NotScannedReason = (typeof NOT_SCANNED_REASONS)[number];

const NOT_SCANNED_TEXT: Readonly<Record<NotScannedReason, string>> = {
  scanner_not_set_up: 'The virus scanner is not set up yet.',
  scanner_unreachable: 'The virus scanner could not be reached.',
  scanner_timeout: 'The virus scanner took too long to answer.',
  scanner_error: 'The virus scanner returned an error.',
  file_too_large: 'The file is too big for the scanner.',
  file_missing: 'The file could not be found in storage.',
};

export function isNotScannedReason(value: unknown): value is NotScannedReason {
  return typeof value === 'string' && (NOT_SCANNED_REASONS as readonly string[]).includes(value);
}

export function notScannedReasonText(reason: NotScannedReason): string {
  return NOT_SCANNED_TEXT[reason];
}

/**
 * What an admin sees on the scan chip. A file nobody scanned says so and says why.
 * scan_result is the jsonb column. It may be null or something we do not know.
 */
export function documentScanDetail(
  status: string,
  scanResult: unknown,
): { label: string; reason: string | null } {
  const label = documentScanLabel(status);
  if (status === 'scan_not_configured') {
    const raw =
      typeof scanResult === 'object' && scanResult !== null
        ? (scanResult as Record<string, unknown>).reason
        : null;
    return {
      label,
      reason: isNotScannedReason(raw) ? NOT_SCANNED_TEXT[raw] : NOT_SCANNED_TEXT.scanner_not_set_up,
    };
  }
  if (status === 'rejected') {
    const signature =
      typeof scanResult === 'object' && scanResult !== null
        ? (scanResult as Record<string, unknown>).signature
        : null;
    return {
      label,
      reason:
        typeof signature === 'string' && signature.length > 0
          ? `The scanner found: ${signature.slice(0, 80)}`
          : 'The scanner found a problem with this file.',
    };
  }
  return { label, reason: null };
}

/** Plain-English chip text for the scan state. Never says "clean" for a file nobody scanned. */
export function documentScanLabel(status: string): string {
  switch (status) {
    case 'pending_upload':
      return 'Uploading';
    case 'uploaded':
      return 'Waiting to be scanned';
    case 'scanning':
      return 'Scanning';
    case 'scan_not_configured':
      return 'Not scanned. A person will check it.';
    case 'clean':
      return 'Scanned, no problems';
    case 'rejected':
      return 'Rejected';
    case 'expired':
      return 'Expired';
    case 'file_deleted':
      return 'Deleted, time was up';
    default:
      return 'Unknown';
  }
}

export type ExpiryReminder =
  | { state: 'none' }
  | { state: 'ok'; daysLeft: number }
  | { state: 'soon'; daysLeft: number }
  | { state: 'expired'; daysAgo: number };

const DAY_MS = 24 * 60 * 60 * 1000;

/** Reminder for a document that has an expiry date. Starts 30 days before by default. */
export function expiryReminder(
  expiresAt: string | null,
  now: Date,
  windowDays = 30,
): ExpiryReminder {
  if (!expiresAt) {
    return { state: 'none' };
  }
  const diff = new Date(expiresAt).getTime() - now.getTime();
  if (diff < 0) {
    return { state: 'expired', daysAgo: Math.max(1, Math.ceil(-diff / DAY_MS)) };
  }
  const daysLeft = Math.ceil(diff / DAY_MS);
  return daysLeft <= windowDays ? { state: 'soon', daysLeft } : { state: 'ok', daysLeft };
}

export type OpenDocumentResult =
  | { ok: true; url: string; expiresInSeconds: number }
  | { ok: false; error: string };

type DocumentBackend = {
  rpc: (
    name: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
    };
  };
};

/**
 * Admin: open one file. The audit row is written first. The link lasts 5 minutes.
 * Storage only signs the link when that audit row exists (see the storage select policy).
 */
export async function openVendorDocumentForAdmin(
  client: AskAlertSupabase,
  storagePath: string,
): Promise<OpenDocumentResult> {
  const backend = client as unknown as DocumentBackend;

  const audit = await backend.rpc('admin_open_vendor_document', { p_storage_path: storagePath });
  if (audit.error) {
    return { ok: false, error: 'You cannot open this file.' };
  }

  const signed = await backend.storage
    .from(VENDOR_DOCUMENT_BUCKET)
    .createSignedUrl(storagePath, ADMIN_SIGNED_URL_SECONDS);
  if (signed.error || !signed.data?.signedUrl) {
    return { ok: false, error: 'Could not open the file. Try again.' };
  }
  return { ok: true, url: signed.data.signedUrl, expiresInSeconds: ADMIN_SIGNED_URL_SECONDS };
}
