import { z } from 'zod';

export const mediaKindSchema = z.enum(['image', 'audio', 'document', 'video']);
export type MediaKind = z.infer<typeof mediaKindSchema>;

export const mediaConfigSchema = z
  .object({
    retentionDays: z.number().int().positive().default(30),
    maxImageBytes: z.number().int().positive().default(5 * 1024 * 1024),
    maxAudioBytes: z.number().int().positive().default(16 * 1024 * 1024),
    maxDocumentBytes: z.number().int().positive().default(16 * 1024 * 1024),
    maxVideoBytes: z.number().int().positive().default(16 * 1024 * 1024),
    maxPhotosPerRequest: z.number().int().positive().default(4),
    dailySttCap: z.number().int().nonnegative().default(20),
    mediaPerHour: z.number().int().positive().default(30),
    signedUrlSeconds: z.number().int().positive().default(300),
    downloadTimeoutMs: z.number().int().positive().default(15_000),
    lowConfidenceBelow: z.number().min(0).max(1).default(0.6),
    thumbMaxBytes: z.number().int().positive().default(180_000),
  })
  .strict();

export type MediaConfig = z.infer<typeof mediaConfigSchema>;

export const DEFAULT_MEDIA_CONFIG: MediaConfig = mediaConfigSchema.parse({});

const ALLOWED_MIME: Record<string, MediaKind> = {
  'image/jpeg': 'image',
  'image/png': 'image',
  'image/webp': 'image',
  'audio/ogg': 'audio',
  'audio/mpeg': 'audio',
  'audio/mp4': 'audio',
  'audio/aac': 'audio',
  'audio/amr': 'audio',
  'audio/opus': 'audio',
  'video/mp4': 'video',
  'video/3gpp': 'video',
  'application/pdf': 'document',
  'application/vnd.openxmlformats-officedocument.wordprocessingml.document': 'document',
};

const BLOCKED_MIME = new Set([
  'application/x-msdownload',
  'application/x-msdos-program',
  'application/x-executable',
  'application/x-dosexec',
  'application/vnd.microsoft.portable-executable',
  'application/x-sh',
  'application/x-bat',
  'text/x-shellscript',
  'application/java-archive',
  'application/x-httpd-php',
]);

export function normalizeMime(mime: string | undefined): string {
  return (mime ?? '').split(';')[0]?.trim().toLowerCase() ?? '';
}

export function maxBytesForKind(config: MediaConfig, kind: MediaKind): number {
  switch (kind) {
    case 'image':
      return config.maxImageBytes;
    case 'audio':
      return config.maxAudioBytes;
    case 'document':
      return config.maxDocumentBytes;
    case 'video':
      return config.maxVideoBytes;
  }
}

export type MediaAccept =
  | { ok: true; kind: MediaKind; mimeType: string; maxBytes: number }
  | { ok: false; code: 'disallowed' | 'executable'; message: string };

export function acceptMediaType(
  mime: string | undefined,
  config: MediaConfig = DEFAULT_MEDIA_CONFIG,
): MediaAccept {
  const mimeType = normalizeMime(mime);
  if (!mimeType || BLOCKED_MIME.has(mimeType)) {
    return {
      ok: false,
      code: BLOCKED_MIME.has(mimeType) ? 'executable' : 'disallowed',
      message: 'That file type is not supported. Please send a photo, voice note, PDF, or document.',
    };
  }
  const kind = ALLOWED_MIME[mimeType];
  if (!kind) {
    return {
      ok: false,
      code: 'disallowed',
      message: 'That file type is not supported. Please send a photo, voice note, PDF, or document.',
    };
  }
  return { ok: true, kind, mimeType, maxBytes: maxBytesForKind(config, kind) };
}

export function looksExecutable(bytes: Uint8Array): boolean {
  if (bytes.length >= 2 && bytes[0] === 0x4d && bytes[1] === 0x5a) return true;
  if (
    bytes.length >= 4 &&
    bytes[0] === 0x7f &&
    bytes[1] === 0x45 &&
    bytes[2] === 0x4c &&
    bytes[3] === 0x46
  ) {
    return true;
  }
  if (bytes.length >= 2 && bytes[0] === 0x23 && bytes[1] === 0x21) return true;
  return false;
}

export function mediaRateAllowed(countAfterIncrement: number, limit: number): boolean {
  return countAfterIncrement <= limit;
}

export function safeLabel(kind: MediaKind): string {
  switch (kind) {
    case 'image':
      return 'Photo';
    case 'audio':
      return 'Voice note';
    case 'document':
      return 'Document';
    case 'video':
      return 'Video';
  }
}

export function safeOutboundFilename(mimeType: string): string {
  switch (normalizeMime(mimeType)) {
    case 'image/png':
      return 'photo.png';
    case 'image/webp':
      return 'photo.webp';
    case 'image/jpeg':
      return 'photo.jpg';
    case 'application/pdf':
      return 'document.pdf';
    case 'application/vnd.openxmlformats-officedocument.wordprocessingml.document':
      return 'document.docx';
    default:
      return 'file.bin';
  }
}

export function outboundStoragePath(threadId: string, objectId: string): string {
  return `out/${threadId}/${objectId}/original`;
}

export function inboundStoragePath(
  threadId: string,
  messageId: string,
  part: 'original' | 'thumb',
): string {
  return `${threadId}/${messageId}/${part}`;
}

export function isUuid(value: string): boolean {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(
    value,
  );
}

const OUTBOUND_PATH =
  /^out\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}\/original$/i;

export function isSafeOutboundPath(threadId: string, storagePath: string): boolean {
  if (!isUuid(threadId)) return false;
  if (!OUTBOUND_PATH.test(storagePath)) return false;
  return storagePath.startsWith(`out/${threadId}/`);
}

export function mediaUnavailableCopy(status: string, failureCode: string | null): string {
  if (status === 'deleted') return 'This file was deleted after the retention period.';
  if (failureCode === 'oversize') return 'That file was too large to keep.';
  if (failureCode === 'disallowed' || failureCode === 'executable') {
    return 'That file type was not saved.';
  }
  if (failureCode === 'rate_limited') return 'Too many files were sent in a short time.';
  if (status === 'expired' || failureCode === 'expired') return 'This file is no longer available.';
  if (status === 'pending') return 'This file is still processing.';
  return 'Media unavailable';
}

export function politeMediaMessage(code: string): string {
  switch (code) {
    case 'oversize':
      return 'That file is too large. Please send a smaller photo, voice note, or document.';
    case 'disallowed':
    case 'executable':
      return 'That file type is not supported. Please send a photo, voice note, PDF, or document.';
    case 'rate_limited':
      return 'You have sent too many files. Please wait a little, then try again.';
    case 'expired':
    case 'failed':
    case 'checksum_mismatch':
    case 'timeout':
      return 'We could not open that file. Please send it again.';
    case 'low_confidence':
      return 'Low quality, please confirm the service, quantity, date and location. I am not sure I heard that clearly.';
    default:
      return 'We could not open that file. Please send it again.';
  }
}

export function validateOutboundUpload(input: {
  mimeType: string;
  byteSize: number;
  config?: MediaConfig;
}):
  | { ok: true; kind: 'image' | 'document'; mimeType: string }
  | { ok: false; message: string } {
  const config = input.config ?? DEFAULT_MEDIA_CONFIG;
  const accepted = acceptMediaType(input.mimeType, config);
  if (!accepted.ok) return { ok: false, message: accepted.message };
  if (accepted.kind !== 'image' && accepted.kind !== 'document') {
    return {
      ok: false,
      message: 'You can send a photo or a document from the desk.',
    };
  }
  if (!Number.isInteger(input.byteSize) || input.byteSize <= 0) {
    return { ok: false, message: 'That file is empty.' };
  }
  if (input.byteSize > accepted.maxBytes) {
    return { ok: false, message: politeMediaMessage('oversize') };
  }
  return { ok: true, kind: accepted.kind, mimeType: accepted.mimeType };
}
