import type { AskAlertSupabase } from '@askalert/db';
import { describe, expect, it } from 'vitest';
import type { PreparedDocument } from './document-prep';
import {
  deleteRemoteDocument,
  describeUploadError,
  rowToDocument,
  uploadRemoteDocument,
  vendorDocumentRowSchema,
} from './vendor-documents-remote';

const PROFILE_ID = '11111111-1111-4111-8111-111111111111';

const prepared: PreparedDocument = {
  blob: new Blob(['%PDF-1.4']),
  mime: 'application/pdf',
  bytes: 8,
  sha256: 'a'.repeat(64),
  fileName: 'licence.pdf',
};

type Step = 'insert' | 'upload' | 'complete' | 'remove-file' | 'delete-row';

function fakeClient(options: { failAt?: Step; completeMessage?: string; status?: string }) {
  const calls: Step[] = [];
  let insertedId = '';
  let insertedPath = '';
  const fail = (step: Step) => options.failAt === step;

  const client = {
    from: () => ({
      insert: async (row: { id: string; storage_path: string }) => {
        calls.push('insert');
        insertedId = row.id;
        insertedPath = row.storage_path;
        return { error: fail('insert') ? { message: 'denied' } : null };
      },
      delete: () => ({
        eq: async () => {
          calls.push('delete-row');
          return { error: null };
        },
      }),
      select: () => ({
        eq: () => ({
          single: async () => ({
            data: {
              id: insertedId,
              vendor_profile_id: PROFILE_ID,
              owner_user_id: 'user-1',
              kind: 'licence',
              file_name: 'licence.pdf',
              mime: 'application/pdf',
              bytes: 8,
              storage_path: insertedPath,
              scanned: false,
              status: options.status ?? 'scan_not_configured',
              expires_at: null,
              created_at: '2026-01-01T00:00:00.000Z',
            },
            error: null,
          }),
        }),
      }),
    }),
    storage: {
      from: () => ({
        upload: async () => {
          calls.push('upload');
          return { error: fail('upload') ? { message: 'network' } : null };
        },
        remove: async () => {
          calls.push('remove-file');
          return { error: null };
        },
      }),
    },
    rpc: async () => {
      calls.push('complete');
      return {
        error: fail('complete') ? { message: options.completeMessage ?? 'failed' } : null,
      };
    },
  };

  return { client: client as unknown as AskAlertSupabase, calls };
}

const input = {
  userId: 'user-1',
  vendorProfileId: PROFILE_ID,
  kind: 'licence' as const,
  prepared,
  expiresAt: null,
};

describe('uploadRemoteDocument', () => {
  it('writes the row, uploads, then finishes', async () => {
    const { client, calls } = fakeClient({});
    const result = await uploadRemoteDocument(client, input);
    expect(calls).toEqual(['insert', 'upload', 'complete']);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.document.status).toBe('scan_not_configured');
      expect(result.document.scanned).toBe(false);
      expect(result.document.path.startsWith(`${PROFILE_ID}/licence/`)).toBe(true);
      expect(result.document.path.endsWith('.pdf')).toBe(true);
    }
  });

  it('leaves no row behind when the upload fails', async () => {
    const { client, calls } = fakeClient({ failAt: 'upload' });
    const result = await uploadRemoteDocument(client, input);
    expect(result.ok).toBe(false);
    expect(calls).toEqual(['insert', 'upload', 'remove-file', 'delete-row']);
  });

  it('leaves no row or file behind when finishing fails', async () => {
    const { client, calls } = fakeClient({ failAt: 'complete' });
    const result = await uploadRemoteDocument(client, input);
    expect(result.ok).toBe(false);
    expect(calls).toEqual(['insert', 'upload', 'complete', 'remove-file', 'delete-row']);
  });

  it('does not upload when the row is refused', async () => {
    const { client, calls } = fakeClient({ failAt: 'insert' });
    const result = await uploadRemoteDocument(client, input);
    expect(result.ok).toBe(false);
    expect(calls).toEqual(['insert']);
  });

  it('explains a refused file in plain English', () => {
    expect(describeUploadError('file_rejected')).toMatch(/not accepted/);
    expect(describeUploadError('boom')).toMatch(/try again/i);
  });
});

describe('rowToDocument', () => {
  const base = {
    id: 'd1',
    vendor_profile_id: PROFILE_ID,
    owner_user_id: 'user-1',
    kind: 'government_id',
    file_name: 'id.jpg',
    mime: 'image/jpeg',
    bytes: 100,
    storage_path: 'x/y/z.jpg',
    scanned: false,
    status: 'scan_not_configured',
    expires_at: null,
    created_at: '2026-01-01T00:00:00.000Z',
  };

  it('maps a row and never marks an unscanned file as scanned', () => {
    const document = rowToDocument(vendorDocumentRowSchema.parse(base));
    expect(document?.kind).toBe('government_id');
    expect(document?.scanned).toBe(false);
    expect(document?.status).toBe('scan_not_configured');
  });

  it('maps an old kind name and skips an unknown one', () => {
    expect(rowToDocument(vendorDocumentRowSchema.parse({ ...base, kind: 'id' }))?.kind).toBe(
      'government_id',
    );
    expect(rowToDocument(vendorDocumentRowSchema.parse({ ...base, kind: 'visa' }))).toBeNull();
  });

  it('rejects a row with a status we do not know', () => {
    expect(vendorDocumentRowSchema.safeParse({ ...base, status: 'clean-ish' }).success).toBe(
      false,
    );
  });
});

describe('deleteRemoteDocument', () => {
  function deleteClient(rows: Array<{ id: string }>) {
    const removed: string[] = [];
    const client = {
      from: () => ({
        delete: () => ({
          eq: () => ({ select: async () => ({ data: rows, error: null }) }),
        }),
      }),
      storage: {
        from: () => ({
          remove: async (paths: string[]) => {
            removed.push(...paths);
            return { error: null };
          },
        }),
      },
    };
    return { client: client as unknown as AskAlertSupabase, removed };
  }

  const document = rowToDocument(
    vendorDocumentRowSchema.parse({
      id: 'd1',
      vendor_profile_id: PROFILE_ID,
      owner_user_id: 'user-1',
      kind: 'licence',
      file_name: 'l.pdf',
      mime: 'application/pdf',
      bytes: 8,
      storage_path: 'p/licence/f.pdf',
      scanned: false,
      status: 'scan_not_configured',
      expires_at: null,
      created_at: '2026-01-01T00:00:00.000Z',
    }),
  )!;

  it('removes the row and then the file', async () => {
    const { client, removed } = deleteClient([{ id: 'd1' }]);
    expect(await deleteRemoteDocument(client, document)).toEqual({ ok: true });
    expect(removed).toEqual(['p/licence/f.pdf']);
  });

  it('keeps the file when row security refuses the delete', async () => {
    const { client, removed } = deleteClient([]);
    const result = await deleteRemoteDocument(client, document);
    expect(result.ok).toBe(false);
    expect(removed).toEqual([]);
  });
});
