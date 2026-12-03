import type { GraphClientOptions } from '../http';
import { normalizeMime } from './policy';

export type MediaDownloadResult =
  | {
      ok: true;
      bytes: Uint8Array;
      mimeType: string;
      byteSize: number;
      sha256?: string;
    }
  | {
      ok: false;
      code: 'expired' | 'oversize' | 'timeout' | 'unavailable' | 'disallowed';
      retryable: boolean;
    };

type MediaMeta = {
  url: string;
  mimeType: string;
  fileSize: number | null;
  sha256?: string;
};

function graphMediaUrl(options: GraphClientOptions, mediaId: string): string {
  return `https://graph.facebook.com/${options.graphVersion}/${mediaId}`;
}

async function fetchWithTimeout(
  fetchImpl: typeof fetch,
  url: string,
  init: RequestInit,
  timeoutMs: number,
): Promise<Response> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), timeoutMs);
  try {
    return await fetchImpl(url, { ...init, signal: controller.signal });
  } finally {
    clearTimeout(timer);
  }
}

async function readMeta(
  options: GraphClientOptions,
  mediaId: string,
  timeoutMs: number,
): Promise<{ ok: true; meta: MediaMeta } | { ok: false; code: 'expired' | 'timeout' | 'unavailable'; retryable: boolean }> {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      graphMediaUrl(options, mediaId),
      { headers: { Authorization: `Bearer ${options.accessToken}` } },
      timeoutMs,
    );
    if (response.status === 404) return { ok: false, code: 'expired', retryable: false };
    if (response.status === 429 || response.status >= 500) {
      return { ok: false, code: 'unavailable', retryable: true };
    }
    if (!response.ok) return { ok: false, code: 'unavailable', retryable: false };
    const body = (await response.json().catch(() => null)) as {
      url?: string;
      mime_type?: string;
      file_size?: number;
      sha256?: string;
    } | null;
    if (!body?.url) return { ok: false, code: 'expired', retryable: false };
    return {
      ok: true,
      meta: {
        url: body.url,
        mimeType: normalizeMime(body.mime_type),
        fileSize: typeof body.file_size === 'number' ? body.file_size : null,
        sha256: body.sha256,
      },
    };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return { ok: false, code: aborted ? 'timeout' : 'unavailable', retryable: !aborted };
  }
}

async function readBytes(
  options: GraphClientOptions,
  url: string,
  timeoutMs: number,
  maxBytes: number,
): Promise<
  | { ok: true; bytes: Uint8Array }
  | { ok: false; code: 'expired' | 'oversize' | 'timeout' | 'unavailable'; retryable: boolean }
> {
  const fetchImpl = options.fetchImpl ?? fetch;
  try {
    const response = await fetchWithTimeout(
      fetchImpl,
      url,
      { headers: { Authorization: `Bearer ${options.accessToken}` } },
      timeoutMs,
    );
    if (response.status === 404) return { ok: false, code: 'expired', retryable: true };
    if (response.status === 429 || response.status >= 500) {
      return { ok: false, code: 'unavailable', retryable: true };
    }
    if (!response.ok) return { ok: false, code: 'unavailable', retryable: false };
    const lengthHeader = Number(response.headers.get('content-length') ?? '');
    if (Number.isFinite(lengthHeader) && lengthHeader > maxBytes) {
      return { ok: false, code: 'oversize', retryable: false };
    }
    const buffer = new Uint8Array(await response.arrayBuffer());
    if (buffer.byteLength > maxBytes) return { ok: false, code: 'oversize', retryable: false };
    return { ok: true, bytes: buffer };
  } catch (error) {
    const aborted = error instanceof Error && error.name === 'AbortError';
    return { ok: false, code: aborted ? 'timeout' : 'unavailable', retryable: !aborted };
  }
}

/**
 * GET /{media-id} then download the short-lived URL with the access token.
 * One refresh if the download URL has already expired.
 */
export async function downloadWhatsAppMedia(
  options: GraphClientOptions,
  input: {
    mediaId: string;
    maxBytes: number;
    timeoutMs?: number;
    allowMime?: (mimeType: string) => boolean;
  },
): Promise<MediaDownloadResult> {
  const timeoutMs = input.timeoutMs ?? options.timeoutMs ?? 15_000;
  let meta = await readMeta(options, input.mediaId, timeoutMs);
  if (!meta.ok && meta.retryable) {
    meta = await readMeta(options, input.mediaId, timeoutMs);
  }
  if (!meta.ok) return meta;

  if (meta.meta.fileSize != null && meta.meta.fileSize > input.maxBytes) {
    return { ok: false, code: 'oversize', retryable: false };
  }
  if (input.allowMime && meta.meta.mimeType && !input.allowMime(meta.meta.mimeType)) {
    return { ok: false, code: 'disallowed', retryable: false };
  }

  let bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  if (!bytes.ok && bytes.code === 'expired') {
    meta = await readMeta(options, input.mediaId, timeoutMs);
    if (!meta.ok) return { ok: false, code: 'expired', retryable: false };
    bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  } else if (!bytes.ok && bytes.retryable) {
    bytes = await readBytes(options, meta.meta.url, timeoutMs, input.maxBytes);
  }
  if (!bytes.ok) return bytes;

  return {
    ok: true,
    bytes: bytes.bytes,
    mimeType: meta.meta.mimeType,
    byteSize: bytes.bytes.byteLength,
    sha256: meta.meta.sha256,
  };
}
