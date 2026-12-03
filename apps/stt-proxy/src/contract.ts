export const CONTRACT_VERSION = 1;

export const ALLOWED_MIME_TYPES = [
  'audio/ogg',
  'audio/mpeg',
  'audio/mp4',
  'audio/aac',
  'audio/amr',
  'audio/webm',
] as const;

export type AllowedMimeType = (typeof ALLOWED_MIME_TYPES)[number];

export type SttProviderName = 'workers-ai' | 'openai' | 'deepgram';

export type TranscriptQuality = 'ok' | 'low';

export type SuccessBody = {
  version: 1;
  text: string;
  quality: TranscriptQuality;
  confidence: null;
  language: string | null;
  duration_seconds: number;
  provider: SttProviderName;
};

export type ErrorBody = {
  error_code: string;
};

export function normalizeMime(contentType: string | null): string {
  if (!contentType) return '';
  return contentType.split(';')[0]?.trim().toLowerCase() ?? '';
}

export function isAllowedMime(mime: string): mime is AllowedMimeType {
  return (ALLOWED_MIME_TYPES as readonly string[]).includes(mime);
}

export function jsonResponse(body: SuccessBody | ErrorBody, status: number): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: {
      'content-type': 'application/json; charset=utf-8',
      'cache-control': 'no-store',
    },
  });
}

/** Compare bearer tokens without leaking the length or contents through timing. */
export function bearerMatches(presented: string, expected: string): boolean {
  const encoder = new TextEncoder();
  const left = encoder.encode(presented);
  const right = encoder.encode(expected);
  const length = Math.max(left.length, right.length, 1);
  let diff = left.length ^ right.length;
  for (let index = 0; index < length; index += 1) {
    diff |= (left[index] ?? 0) ^ (right[index] ?? 0);
  }
  return diff === 0 && expected.length > 0;
}

export function readBearer(header: string | null): string {
  if (!header) return '';
  const match = /^Bearer\s+(\S+)$/i.exec(header.trim());
  return match?.[1] ?? '';
}
