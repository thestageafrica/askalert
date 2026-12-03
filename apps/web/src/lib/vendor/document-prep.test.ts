import { describe, expect, it } from 'vitest';
import { normalizeLocalDocuments } from './migrate-draft';
import { prepareVendorDocument, sha256Hex } from './document-prep';

describe('prepareVendorDocument', () => {
  it('accepts a PDF by its content and fingerprints it', async () => {
    const file = new File(['%PDF-1.7 hello'], 'licence.pdf', { type: 'application/pdf' });
    const result = await prepareVendorDocument(file);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.prepared.mime).toBe('application/pdf');
      expect(result.prepared.sha256).toMatch(/^[0-9a-f]{64}$/);
      expect(result.prepared.fileName).toBe('licence.pdf');
    }
  });

  it('rejects a text file that is named .jpg and says it is an image', async () => {
    const file = new File(['<script>alert(1)</script>'], 'id.jpg', { type: 'image/jpeg' });
    const result = await prepareVendorDocument(file);
    expect(result).toEqual({ ok: false, error: 'Use a JPEG, PNG, WebP or PDF file.' });
  });

  it('rejects a PDF over 2 MB with a clear note', async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024 + 1);
    bytes.set(new TextEncoder().encode('%PDF-1.7'));
    const result = await prepareVendorDocument(new File([bytes], 'big.pdf'));
    expect(result).toEqual({
      ok: false,
      error: 'That file is over 2 MB. Choose a smaller file, or take a photo of the page.',
    });
  });

  it('accepts a PDF of exactly 2 MB', async () => {
    const bytes = new Uint8Array(2 * 1024 * 1024);
    bytes.set(new TextEncoder().encode('%PDF-1.7'));
    const result = await prepareVendorDocument(new File([bytes], 'edge.pdf'));
    expect(result.ok).toBe(true);
  });

  it('rejects a huge photo before trying to shrink it', async () => {
    const bytes = new Uint8Array(15 * 1024 * 1024 + 1);
    bytes.set([0xff, 0xd8, 0xff]);
    const result = await prepareVendorDocument(new File([bytes], 'huge.jpg'));
    expect(result).toEqual({ ok: false, error: 'That photo is too large to read. Take a new photo.' });
  });

  it('gives the same fingerprint for the same bytes', async () => {
    const bytes = new TextEncoder().encode('same').buffer;
    expect(await sha256Hex(bytes)).toBe(await sha256Hex(bytes));
  });
});

describe('normalizeLocalDocuments', () => {
  const old = {
    id: 'doc_1',
    kind: 'id',
    fileName: 'id.jpg',
    mime: 'image/jpeg',
    bytes: 10,
    path: 'blob:x',
    ownerUserId: 'u',
    scanned: true,
    createdAt: '2026-01-01T00:00:00.000Z',
  };

  it('renames old kinds, drops unknown ones and never keeps scanned = true', () => {
    const result = normalizeLocalDocuments([old, { ...old, id: 'doc_2', kind: 'passport' }]);
    expect(result).toHaveLength(1);
    expect(result[0]?.kind).toBe('government_id');
    expect(result[0]?.scanned).toBe(false);
    expect(result[0]?.status).toBe('scan_not_configured');
    expect(result[0]?.expiresAt).toBeNull();
  });

  it('handles a draft with no documents', () => {
    expect(normalizeLocalDocuments(undefined)).toEqual([]);
  });
});
