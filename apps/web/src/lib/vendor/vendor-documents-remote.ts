import type { SupabaseClient } from '@supabase/supabase-js';
import {
  VENDOR_DOCUMENT_BUCKET,
  VENDOR_DOCUMENT_STATUSES,
  buildDocumentStoragePath,
  normalizeDocumentKind,
  type AskAlertSupabase,
  type VendorDocumentKind,
} from '@askalert/db';
import { z } from 'zod';
import { appLimit } from '../app/app-limits';
import type { PreparedDocument } from './document-prep';
import type { VendorDocument } from './types';

export const vendorDocumentRowSchema = z.object({
  id: z.string(),
  vendor_profile_id: z.string(),
  owner_user_id: z.string(),
  kind: z.string(),
  file_name: z.string(),
  mime: z.string(),
  bytes: z.number(),
  storage_path: z.string(),
  scanned: z.boolean(),
  status: z.enum(VENDOR_DOCUMENT_STATUSES),
  expires_at: z.string().nullable(),
  created_at: z.string(),
  service_ref: z.string().nullable().default(null),
  requirement_key: z.string().nullable().default(null),
  capture_purpose: z.enum(['onboarding', 'inspection']).nullable().default(null),
});

export type VendorDocumentRow = z.infer<typeof vendorDocumentRowSchema>;

const DOCUMENT_COLUMNS =
  'id, vendor_profile_id, owner_user_id, kind, file_name, mime, bytes, storage_path, scanned, status, expires_at, created_at, service_ref, requirement_key, capture_purpose';

/** Turn a database row into the shape the wizard uses. Rows with an unknown kind are skipped. */
export function rowToDocument(row: VendorDocumentRow): VendorDocument | null {
  const kind = normalizeDocumentKind(row.kind);
  if (!kind) {
    return null;
  }
  return {
    id: row.id,
    kind,
    fileName: row.file_name,
    mime: row.mime,
    bytes: row.bytes,
    path: row.storage_path,
    ownerUserId: row.owner_user_id,
    scanned: row.scanned,
    status: row.status,
    expiresAt: row.expires_at,
    createdAt: row.created_at,
    serviceRef: row.service_ref,
    requirementKey: row.requirement_key,
    capturePurpose: row.capture_purpose,
  };
}

function remote(client: AskAlertSupabase): SupabaseClient {
  return client as unknown as SupabaseClient;
}

const UPLOAD_ERROR = 'Could not upload that file. Check your connection and try again.';

export type UploadResult = { ok: true; document: VendorDocument } | { ok: false; error: string };

/** Plain English for the errors the upload functions raise. */
export function describeUploadError(message: string): string {
  if (message.includes('file_rejected')) {
    const mb = appLimit('vendor_document_mb');
    return `That file was not accepted. Use a JPEG, PNG, WebP or PDF${mb === null ? '' : ` of up to ${mb} MB`}.`;
  }
  return UPLOAD_ERROR;
}

/**
 * Write the row, upload the file, then finish. If a step fails the row and file
 * are removed, so no orphan stays behind. The vendor can retry.
 */
export async function uploadRemoteDocument(
  client: AskAlertSupabase,
  input: {
    userId: string;
    vendorProfileId: string;
    kind: VendorDocumentKind;
    prepared: PreparedDocument;
    expiresAt: string | null;
    /** A licence belongs to one service and one required document. */
    serviceRef?: string | null;
    requirementKey?: string | null;
    /** A live face is taken during onboarding or before an inspection visit. */
    capturePurpose?: 'onboarding' | 'inspection' | null;
    /** The challenge the vendor answered on camera. */
    challenge?: string | null;
  },
): Promise<UploadResult> {
  const db = remote(client);
  const documentId = crypto.randomUUID();
  const path = buildDocumentStoragePath(
    input.vendorProfileId,
    input.kind,
    documentId,
    input.prepared.mime,
  );

  const cleanup = async () => {
    await db.storage.from(VENDOR_DOCUMENT_BUCKET).remove([path]);
    await db.from('vendor_documents').delete().eq('id', documentId);
  };

  const { error: insertError } = await db.from('vendor_documents').insert({
    id: documentId,
    vendor_profile_id: input.vendorProfileId,
    owner_user_id: input.userId,
    kind: input.kind,
    file_name: input.prepared.fileName,
    mime: input.prepared.mime,
    bytes: input.prepared.bytes,
    storage_path: path,
    sha256: input.prepared.sha256,
    expires_at: input.expiresAt,
    service_ref: input.serviceRef ?? null,
    requirement_key: input.requirementKey ?? null,
    capture_purpose: input.capturePurpose ?? null,
    challenge: input.challenge ?? null,
  });
  if (insertError) {
    return { ok: false, error: UPLOAD_ERROR };
  }

  const { error: uploadError } = await db.storage
    .from(VENDOR_DOCUMENT_BUCKET)
    .upload(path, input.prepared.blob, {
      contentType: input.prepared.mime,
      upsert: false,
    });
  if (uploadError) {
    await cleanup();
    return { ok: false, error: UPLOAD_ERROR };
  }

  const { error: completeError } = await db.rpc('complete_vendor_document_upload', {
    p_document_id: documentId,
  });
  if (completeError) {
    await cleanup();
    return { ok: false, error: describeUploadError(completeError.message) };
  }

  const { data, error: readError } = await db
    .from('vendor_documents')
    .select(
      DOCUMENT_COLUMNS,
    )
    .eq('id', documentId)
    .single();
  const parsed = vendorDocumentRowSchema.safeParse(data);
  const document = parsed.success ? rowToDocument(parsed.data) : null;
  if (readError || !document) {
    return { ok: false, error: UPLOAD_ERROR };
  }
  return { ok: true, document };
}

export async function listRemoteDocuments(
  client: AskAlertSupabase,
  vendorProfileId: string,
): Promise<VendorDocument[]> {
  const { data, error } = await remote(client)
    .from('vendor_documents')
    .select(
      DOCUMENT_COLUMNS,
    )
    .eq('vendor_profile_id', vendorProfileId)
    .neq('status', 'pending_upload')
    .order('created_at', { ascending: true });
  if (error || !data) {
    return [];
  }
  const documents: VendorDocument[] = [];
  for (const row of data) {
    const parsed = vendorDocumentRowSchema.safeParse(row);
    const document = parsed.success ? rowToDocument(parsed.data) : null;
    if (document) {
      documents.push(document);
    }
  }
  return documents;
}

export async function deleteRemoteDocument(
  client: AskAlertSupabase,
  document: VendorDocument,
): Promise<{ ok: true } | { ok: false; error: string }> {
  const db = remote(client);
  const { data, error } = await db
    .from('vendor_documents')
    .delete()
    .eq('id', document.id)
    .select('id');
  // Row security hides rows the vendor may not remove, so an empty result means it stayed.
  if (error || !data || data.length === 0) {
    return { ok: false, error: 'Could not remove that file. Try again.' };
  }
  await db.storage.from(VENDOR_DOCUMENT_BUCKET).remove([document.path]);
  return { ok: true };
}
