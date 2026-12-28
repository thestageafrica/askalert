import { readFileSync } from 'node:fs';
import { join } from 'node:path';
import { describe, expect, it } from 'vitest';
import { VENDOR_DOCUMENT_MAX_BYTES } from './vendor-documents';

/**
 * The limit started at 2 MB in the app, the table check, the upload check and the bucket. Since migration 401 it is the
 * setting vendor_document_mb; the app figure below is used only while that cannot be read.
 */
const migration = readFileSync(
  join(__dirname, '..', '..', '..', 'supabase', 'migrations', '20260360000001_vendor_document_scanner.sql'),
  'utf8',
);

describe('vendor document size limit', () => {
  it('is 2 MB in the app', () => {
    expect(VENDOR_DOCUMENT_MAX_BYTES).toBe(2 * 1024 * 1024);
  });

  it('is the same number in the table check, the upload check and the bucket', () => {
    const limit = String(VENDOR_DOCUMENT_MAX_BYTES);
    expect(migration).toContain(`bytes <= ${limit}`);
    expect(migration).toContain(`v_size > ${limit}`);
    expect(migration).toContain(`file_size_limit = ${limit}`);
  });

  it('only the scanner worker can record scan results', () => {
    expect(migration).toContain(
      'grant execute on function public.record_vendor_document_not_scanned(uuid, text) to service_role;',
    );
    expect(migration).toContain(
      'revoke all on function public.record_vendor_document_not_scanned(uuid, text) from public, anon, authenticated;',
    );
  });

  it('a file that was not scanned never sets scanned = true', () => {
    const block = migration.slice(migration.indexOf('record_vendor_document_not_scanned'));
    expect(block).toContain('scanned = false');
    expect(block).not.toContain('scanned = true');
  });
});
