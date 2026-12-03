import { describe, expect, it, vi } from 'vitest';
import type { AskAlertSupabase } from './client';
import {
  ADMIN_SIGNED_URL_SECONDS,
  buildDocumentStoragePath,
  canReadStoragePath,
  canVendorWritePath,
  documentApprovalBlockers,
  documentScanLabel,
  expiryReminder,
  normalizeDocumentKind,
  openVendorDocumentForAdmin,
  sniffDocumentMime,
  statusAfterUpload,
} from './vendor-documents';

const PROFILE_A = '11111111-1111-4111-8111-111111111111';
const PROFILE_B = '22222222-2222-4222-8222-222222222222';
const DOC = '33333333-3333-4333-8333-333333333333';
const NOW = new Date('2026-06-01T00:00:00.000Z');

describe('document kinds', () => {
  it('maps old names to the new set', () => {
    expect(normalizeDocumentKind('id')).toBe('government_id');
    expect(normalizeDocumentKind('id_selfie')).toBe('selfie_with_id');
    expect(normalizeDocumentKind('business_proof')).toBe('business_registration');
    expect(normalizeDocumentKind('portfolio')).toBe('work_sample');
  });

  it('keeps licence and the new names, and rejects unknown ones', () => {
    expect(normalizeDocumentKind('licence')).toBe('licence');
    expect(normalizeDocumentKind('live_face')).toBe('live_face');
    expect(normalizeDocumentKind('passport')).toBeNull();
  });
});

describe('content type check', () => {
  it('reads the real type from the first bytes', () => {
    expect(sniffDocumentMime(Uint8Array.from([0xff, 0xd8, 0xff, 0xe0, 0]))).toBe('image/jpeg');
    expect(
      sniffDocumentMime(Uint8Array.from([0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])),
    ).toBe('image/png');
    expect(
      sniffDocumentMime(
        Uint8Array.from([0x52, 0x49, 0x46, 0x46, 0, 0, 0, 0, 0x57, 0x45, 0x42, 0x50]),
      ),
    ).toBe('image/webp');
    expect(sniffDocumentMime(new TextEncoder().encode('%PDF-1.7'))).toBe('application/pdf');
  });

  it('rejects a script renamed to .jpg', () => {
    expect(sniffDocumentMime(new TextEncoder().encode('<script>alert(1)</script>'))).toBeNull();
    expect(sniffDocumentMime(new Uint8Array())).toBeNull();
  });
});

describe('storage paths and access', () => {
  const path = buildDocumentStoragePath(PROFILE_A, 'government_id', DOC, 'image/jpeg');

  it('builds <vendor>/<kind>/<uuid>.<ext>', () => {
    expect(path).toBe(`${PROFILE_A}/government_id/${DOC}.jpg`);
  });

  it('lets a vendor write only in their own folder', () => {
    expect(canVendorWritePath(path, PROFILE_A, 'draft')).toBe(true);
    expect(canVendorWritePath(path, PROFILE_B, 'draft')).toBe(false);
    expect(canVendorWritePath(path, null, 'draft')).toBe(false);
    expect(canVendorWritePath(`${PROFILE_A}/../x.jpg`, PROFILE_A, 'draft')).toBe(false);
  });

  it('locks uploads while the profile is under review, except live_face', () => {
    expect(canVendorWritePath(path, PROFILE_A, 'pending_review')).toBe(false);
    expect(canVendorWritePath(path, PROFILE_A, 'approved')).toBe(false);
    expect(canVendorWritePath(path, PROFILE_A, 'needs_info')).toBe(true);
    const face = buildDocumentStoragePath(PROFILE_A, 'live_face', DOC, 'image/jpeg');
    expect(canVendorWritePath(face, PROFILE_A, 'approved')).toBe(true);
  });

  it('denies a cross-vendor read', () => {
    expect(
      canReadStoragePath({
        path,
        ownProfileId: PROFILE_B,
        isAdmin: false,
        secondsSinceAuditedOpen: null,
      }),
    ).toBe(false);
  });

  it('lets an admin read only right after an audited open', () => {
    const base = { path, ownProfileId: null, isAdmin: true };
    expect(canReadStoragePath({ ...base, secondsSinceAuditedOpen: null })).toBe(false);
    expect(canReadStoragePath({ ...base, secondsSinceAuditedOpen: 30 })).toBe(true);
    expect(canReadStoragePath({ ...base, secondsSinceAuditedOpen: 600 })).toBe(false);
    expect(
      canReadStoragePath({ ...base, isAdmin: false, secondsSinceAuditedOpen: 30 }),
    ).toBe(false);
  });
});

describe('scan states', () => {
  it('does not pretend an unscanned file is clean', () => {
    expect(statusAfterUpload(false)).toBe('scan_not_configured');
    expect(documentScanLabel('scan_not_configured')).toMatch(/not scanned/i);
    expect(documentScanLabel('scan_not_configured')).not.toMatch(/clean|no problems/i);
  });

  it('queues a scan only when a scanner is set up', () => {
    expect(statusAfterUpload(true)).toBe('uploaded');
  });

  it('does not block approval when no scanner is configured', () => {
    const docs = [
      { id: 'a', kind: 'government_id', status: 'scan_not_configured', expiresAt: null },
      { id: 'b', kind: 'selfie_with_id', status: 'clean', expiresAt: null },
    ];
    expect(documentApprovalBlockers(docs, { scannerConfigured: false, now: NOW })).toEqual([]);
  });

  it('blocks approval while a configured scan is running or waiting', () => {
    const docs = [
      { id: 'a', kind: 'government_id', status: 'scanning', expiresAt: null },
      { id: 'b', kind: 'selfie_with_id', status: 'uploaded', expiresAt: null },
    ];
    const blockers = documentApprovalBlockers(docs, { scannerConfigured: true, now: NOW });
    expect(blockers.map((row) => row.reason)).toEqual(['scanning', 'scanning']);
    expect(documentApprovalBlockers([docs[1]!], { scannerConfigured: false, now: NOW })).toEqual(
      [],
    );
  });

  it('blocks approval for rejected and expired files', () => {
    const docs = [
      { id: 'a', kind: 'government_id', status: 'rejected', expiresAt: null },
      { id: 'b', kind: 'licence', status: 'clean', expiresAt: '2026-05-01T00:00:00.000Z' },
      { id: 'c', kind: 'work_sample', status: 'pending_upload', expiresAt: null },
    ];
    const blockers = documentApprovalBlockers(docs, { scannerConfigured: false, now: NOW });
    expect(blockers).toEqual([
      { documentId: 'a', kind: 'government_id', reason: 'rejected' },
      { documentId: 'b', kind: 'licence', reason: 'expired' },
    ]);
  });

  it('a newer usable file of the same kind, service and requirement replaces an expired one', () => {
    const docs = [
      { id: 'old', kind: 'passport_photo', status: 'clean', expiresAt: '2026-05-01T00:00:00.000Z', createdAt: '2026-04-01T00:00:00.000Z' },
      { id: 'new', kind: 'passport_photo', status: 'clean', expiresAt: null, createdAt: '2026-05-10T00:00:00.000Z' },
      { id: 'gas', kind: 'licence', status: 'rejected', expiresAt: null, createdAt: '2026-04-01T00:00:00.000Z', serviceRef: 'plumbing/gas', requirementKey: 'permit' },
      { id: 'drain', kind: 'licence', status: 'clean', expiresAt: null, createdAt: '2026-05-10T00:00:00.000Z', serviceRef: 'plumbing/drain', requirementKey: 'permit' },
    ];
    expect(documentApprovalBlockers(docs, { scannerConfigured: false, now: NOW })).toEqual([
      { documentId: 'gas', kind: 'licence', reason: 'rejected' },
    ]);
  });

  it('a newer file that is itself rejected replaces nothing', () => {
    const docs = [
      { id: 'old', kind: 'passport_photo', status: 'clean', expiresAt: '2026-05-01T00:00:00.000Z', createdAt: '2026-04-01T00:00:00.000Z' },
      { id: 'new', kind: 'passport_photo', status: 'rejected', expiresAt: null, createdAt: '2026-05-10T00:00:00.000Z' },
    ];
    expect(documentApprovalBlockers(docs, { scannerConfigured: false, now: NOW })).toEqual([
      { documentId: 'old', kind: 'passport_photo', reason: 'expired' },
      { documentId: 'new', kind: 'passport_photo', reason: 'rejected' },
    ]);
  });
});

describe('expiry reminders', () => {
  it('says nothing when there is no expiry date', () => {
    expect(expiryReminder(null, NOW)).toEqual({ state: 'none' });
  });

  it('warns 30 days before and after expiry', () => {
    expect(expiryReminder('2026-06-11T00:00:00.000Z', NOW)).toEqual({ state: 'soon', daysLeft: 10 });
    expect(expiryReminder('2026-12-01T00:00:00.000Z', NOW).state).toBe('ok');
    expect(expiryReminder('2026-05-29T00:00:00.000Z', NOW)).toEqual({
      state: 'expired',
      daysAgo: 3,
    });
  });
});

describe('admin opens a file', () => {
  function client(options: { auditError?: boolean; signError?: boolean }) {
    const calls: string[] = [];
    const rpc = vi.fn(async () => {
      calls.push('rpc');
      return { data: {}, error: options.auditError ? { message: 'not_authorised' } : null };
    });
    const createSignedUrl = vi.fn(async (_path: string, _seconds: number) => {
      calls.push('sign');
      return options.signError
        ? { data: null, error: { message: 'denied' } }
        : { data: { signedUrl: 'https://example.test/signed' }, error: null };
    });
    const supabase = {
      rpc,
      storage: { from: () => ({ createSignedUrl }) },
    } as unknown as AskAlertSupabase;
    return { supabase, calls, rpc, createSignedUrl };
  }

  it('audits first, then signs a link that lasts 5 minutes', async () => {
    const { supabase, calls, createSignedUrl } = client({});
    const path = buildDocumentStoragePath(PROFILE_A, 'licence', DOC, 'application/pdf');
    const result = await openVendorDocumentForAdmin(supabase, path);
    expect(result).toEqual({
      ok: true,
      url: 'https://example.test/signed',
      expiresInSeconds: ADMIN_SIGNED_URL_SECONDS,
    });
    expect(ADMIN_SIGNED_URL_SECONDS).toBe(300);
    expect(calls).toEqual(['rpc', 'sign']);
    expect(createSignedUrl).toHaveBeenCalledWith(path, 300);
  });

  it('does not sign a link when the audit step fails', async () => {
    const { supabase, createSignedUrl } = client({ auditError: true });
    const result = await openVendorDocumentForAdmin(supabase, 'x/y/z.pdf');
    expect(result.ok).toBe(false);
    expect(createSignedUrl).not.toHaveBeenCalled();
  });

  it('returns a plain error when signing fails', async () => {
    const { supabase } = client({ signError: true });
    const result = await openVendorDocumentForAdmin(supabase, 'x/y/z.pdf');
    expect(result).toEqual({ ok: false, error: 'Could not open the file. Try again.' });
  });
});
