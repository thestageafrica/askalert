import { z } from 'zod';
import { VENDOR_DOCUMENT_MAX_BYTES, type NotScannedReason } from './vendor-documents';

/**
 * Virus scan for vendor documents. The Edge Function process-jobs runs this for the
 * scan_vendor_document job. It is bundled for Deno (scripts/bundle-vendor-scan.mjs).
 *
 * Rules:
 * - A file is marked clean only when the scanner says so.
 * - If the scanner is missing or down, the file is marked "not scanned" with a reason.
 *   The upload is never blocked and a person can still review the file.
 */

export type ScannerEndpoint = { url: string; token: string };

const scannerReplySchema = z.object({
  clean: z.boolean(),
  engine: z.string().min(1).max(40),
  signature: z.string().max(200).optional(),
});

export type ScannerReply = {
  clean: boolean;
  engine: string;
  signature: string | null;
};

/** The scanner could not give a real answer. The reason is safe to show to an admin. */
export class ScannerError extends Error {
  readonly reason: NotScannedReason;

  constructor(reason: NotScannedReason) {
    super(reason);
    this.name = 'ScannerError';
    this.reason = reason;
  }
}

function toScannerError(reason: NotScannedReason): ScannerError {
  return new ScannerError(reason);
}

/** Send one file to the scanner service (apps/scanner) and read the answer. */
export async function callVendorScanner(input: {
  endpoint: ScannerEndpoint;
  bytes: Uint8Array;
  fetchFn: typeof fetch;
  timeoutMs: number;
}): Promise<ScannerReply> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), input.timeoutMs);
  let response: Response;
  try {
    response = await input.fetchFn(`${input.endpoint.url.replace(/\/+$/, '')}/scan`, {
      method: 'POST',
      headers: {
        authorization: `Bearer ${input.endpoint.token}`,
        'content-type': 'application/octet-stream',
      },
      body: input.bytes as unknown as BodyInit,
      signal: controller.signal,
    });
  } catch (error) {
    if (error instanceof Error && error.name === 'AbortError') {
      throw toScannerError('scanner_timeout');
    }
    throw toScannerError('scanner_unreachable');
  } finally {
    clearTimeout(timer);
  }

  if (response.status === 401 || response.status === 403) {
    throw toScannerError('scanner_not_set_up');
  }
  if (response.status === 413) {
    throw toScannerError('file_too_large');
  }
  if (response.status === 502 || response.status === 503 || response.status === 504) {
    throw toScannerError('scanner_unreachable');
  }
  if (!response.ok) {
    throw toScannerError('scanner_error');
  }

  let body: unknown;
  try {
    body = await response.json();
  } catch {
    throw toScannerError('scanner_error');
  }
  const parsed = scannerReplySchema.safeParse(body);
  if (!parsed.success) {
    throw toScannerError('scanner_error');
  }
  return {
    clean: parsed.data.clean,
    engine: parsed.data.engine,
    signature: parsed.data.signature ?? null,
  };
}

export type ScanDocumentRow = {
  id: string;
  status: string;
  bytes: number;
  storagePath: string;
};

export type ScanDeps = {
  loadDocument: (id: string) => Promise<ScanDocumentRow | null>;
  /** Null when no scanner is set up (no URL or no token). */
  loadEndpoint: () => Promise<ScannerEndpoint | null>;
  markScanning: (id: string) => Promise<void>;
  /** Null when the file is not in storage. */
  download: (storagePath: string) => Promise<Uint8Array | null>;
  scan: (endpoint: ScannerEndpoint, bytes: Uint8Array) => Promise<ScannerReply>;
  recordResult: (
    id: string,
    outcome: 'clean' | 'rejected',
    detail: Record<string, unknown>,
  ) => Promise<void>;
  recordNotScanned: (id: string, reason: NotScannedReason) => Promise<void>;
  now: () => Date;
};

export type ScanOutcome =
  | { state: 'skipped'; why: 'no_document' | 'already_done' }
  | { state: 'clean' }
  | { state: 'rejected' }
  | { state: 'not_scanned'; reason: NotScannedReason }
  | { state: 'retry'; reason: NotScannedReason };

/** Reasons that retrying cannot fix. */
const FINAL_REASONS: readonly NotScannedReason[] = ['scanner_not_set_up', 'file_too_large'];

function classify(error: unknown): NotScannedReason {
  return error instanceof ScannerError ? error.reason : 'scanner_error';
}

export async function runVendorDocumentScan(
  deps: ScanDeps,
  documentId: string,
  attempt: { number: number; max: number },
): Promise<ScanOutcome> {
  const doc = await deps.loadDocument(documentId);
  if (!doc) {
    return { state: 'skipped', why: 'no_document' };
  }
  if (doc.status !== 'uploaded' && doc.status !== 'scanning') {
    return { state: 'skipped', why: 'already_done' };
  }

  const giveUp = async (reason: NotScannedReason): Promise<ScanOutcome> => {
    await deps.recordNotScanned(doc.id, reason);
    return { state: 'not_scanned', reason };
  };

  if (doc.bytes > VENDOR_DOCUMENT_MAX_BYTES) {
    return giveUp('file_too_large');
  }

  const endpoint = await deps.loadEndpoint();
  if (!endpoint) {
    return giveUp('scanner_not_set_up');
  }

  try {
    if (doc.status === 'uploaded') {
      await deps.markScanning(doc.id);
    }
    const bytes = await deps.download(doc.storagePath);
    if (!bytes) {
      return giveUp('file_missing');
    }
    if (bytes.length > VENDOR_DOCUMENT_MAX_BYTES) {
      return giveUp('file_too_large');
    }

    const reply = await deps.scan(endpoint, bytes);
    const detail: Record<string, unknown> = {
      engine: reply.engine,
      scanned_at: deps.now().toISOString(),
    };
    if (reply.clean) {
      await deps.recordResult(doc.id, 'clean', detail);
      return { state: 'clean' };
    }
    if (reply.signature) {
      detail.signature = reply.signature;
    }
    await deps.recordResult(doc.id, 'rejected', detail);
    return { state: 'rejected' };
  } catch (error) {
    const reason = classify(error);
    if (FINAL_REASONS.includes(reason) || attempt.number >= attempt.max) {
      return giveUp(reason);
    }
    return { state: 'retry', reason };
  }
}
