import { z } from 'zod';

export type TranscriptQuality = 'ok' | 'low';

export type TranscriptResult = {
  text: string;
  /** Whisper does not return a real score. Null unless a legacy adapter sent one. */
  confidence: number | null;
  quality?: TranscriptQuality | null;
  language?: string | null;
  durationSeconds?: number | null;
  provider?: string | null;
  skipped?: boolean;
  errorCode?: string | null;
  retryable?: boolean;
};

export interface TranscriptionProvider {
  transcribe(input: { bytes: Uint8Array; mimeType: string }): Promise<TranscriptResult>;
}

const TERMINAL_CODES = new Set([
  'too_long',
  'too_short',
  'silence',
  'unsupported_type',
  'unauthorized',
]);

/** Test and fallback provider. Does not invent words. */
export function createStubTranscriptionProvider(): TranscriptionProvider {
  return {
    async transcribe() {
      return { text: '', confidence: null, quality: null, skipped: true };
    },
  };
}

export function createScriptedTranscriptionProvider(
  result: TranscriptResult,
): TranscriptionProvider {
  return {
    async transcribe() {
      return result;
    },
  };
}

const transcriptResponseSchema = z
  .object({
    version: z.literal(1).optional(),
    text: z.string().max(4000).default(''),
    quality: z.enum(['ok', 'low']).optional(),
    confidence: z.number().min(0).max(1).nullable().optional(),
    language: z.string().max(32).nullable().optional(),
    duration_seconds: z.number().nonnegative().nullable().optional(),
    provider: z.string().max(32).optional(),
  })
  .strict();

const errorResponseSchema = z
  .object({
    error_code: z.string().min(1).max(64),
  })
  .passthrough();

function qualityFromConfidence(
  quality: TranscriptQuality | undefined,
  confidence: number | null,
): TranscriptQuality | null {
  if (quality) return quality;
  if (confidence == null) return null;
  return confidence < 0.6 ? 'low' : 'ok';
}

/**
 * Speech-to-text over HTTP. POST raw bytes.
 * Success: { version, text, quality, confidence: null, language, duration_seconds, provider }.
 * Failure: non-2xx { error_code }. Empty 200 text is a failure, not a transcript.
 */
export function createHttpTranscriptionProvider(options: {
  url: string;
  apiKey: string;
  fetchImpl?: typeof fetch;
  timeoutMs?: number;
}): TranscriptionProvider {
  const fetchImpl = options.fetchImpl ?? fetch;
  const timeoutMs = options.timeoutMs ?? 20_000;
  return {
    async transcribe(input) {
      const controller = new AbortController();
      const timer = setTimeout(() => controller.abort(), timeoutMs);
      try {
        const response = await fetchImpl(options.url, {
          method: 'POST',
          headers: {
            Authorization: `Bearer ${options.apiKey}`,
            'Content-Type': input.mimeType || 'application/octet-stream',
          },
          body: (() => {
            const copy = new ArrayBuffer(input.bytes.byteLength);
            new Uint8Array(copy).set(input.bytes);
            return copy;
          })(),
          signal: controller.signal,
        });
        const json: unknown = await response.json().catch(() => null);
        if (!response.ok) {
          const parsedError = errorResponseSchema.safeParse(json);
          const errorCode = parsedError.success ? parsedError.data.error_code : 'upstream';
          const terminal = TERMINAL_CODES.has(errorCode);
          return {
            text: '',
            confidence: null,
            quality: null,
            skipped: terminal,
            errorCode,
            retryable: !terminal && (response.status >= 500 || response.status === 429 || response.status === 408),
          };
        }
        const parsed = transcriptResponseSchema.safeParse(json);
        if (!parsed.success) {
          return {
            text: '',
            confidence: null,
            quality: null,
            errorCode: 'invalid_response',
            retryable: true,
          };
        }
        const text = parsed.data.text.trim();
        if (!text) {
          return {
            text: '',
            confidence: null,
            quality: null,
            errorCode: 'invalid_response',
            retryable: true,
          };
        }
        const confidence = parsed.data.confidence ?? null;
        return {
          text,
          confidence,
          quality: qualityFromConfidence(parsed.data.quality, confidence),
          language: parsed.data.language ?? null,
          durationSeconds: parsed.data.duration_seconds ?? null,
          provider: parsed.data.provider ?? null,
        };
      } catch {
        return {
          text: '',
          confidence: null,
          quality: null,
          errorCode: 'upstream',
          retryable: true,
        };
      } finally {
        clearTimeout(timer);
      }
    },
  };
}
