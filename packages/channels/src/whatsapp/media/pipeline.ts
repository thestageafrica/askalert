import { checkEntitlement, estimateCost, type UserPlanState } from '@askalert/core';
import type { GraphClientOptions } from '../http';
import { checksumMatches, sha256Hex } from './checksum';
import { downloadWhatsAppMedia } from './download';
import { stripImageMetadata } from './exif';
import {
  acceptMediaType,
  inboundStoragePath,
  looksExecutable,
  politeMediaMessage,
  safeLabel,
  type MediaConfig,
  type MediaKind,
} from './policy';
import { buildImagePreview } from './thumbnail';
import type { TranscriptQuality, TranscriptionProvider } from './transcription';
import type { VirusScanProvider } from './virus-scan';

export type MediaBlobStore = {
  put(path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
};

export type StoredMediaRow = {
  id: string;
  messageId: string;
  threadId: string;
  requestId: string | null;
  direction: 'in';
  mediaKind: MediaKind;
  mimeType: string;
  byteSize: number;
  checksumSha256: string;
  storagePath: string | null;
  thumbnailPath: string | null;
  thumbnailDegraded: boolean;
  graphMediaId: string;
  status: 'stored' | 'rejected' | 'failed' | 'expired';
  failureCode: string | null;
  transcript: string | null;
  transcriptConfidence: number | null;
  lowConfidence: boolean;
  safeLabel: string;
  retainUntil: string;
};

export type MediaRecordStore = {
  bumpRate(identityId: string, limit: number): Promise<{ allowed: boolean }>;
  insertMedia(row: StoredMediaRow): Promise<void>;
  countSttToday(subjectKey: string, day: string): Promise<number>;
  recordStt(input: {
    subjectKey: string;
    day: string;
    userId: string | null;
    units: number;
    costMinor: number;
    durationSeconds?: number | null;
    provider?: string | null;
  }): Promise<void>;
  findTranscript?(mediaKey: string): Promise<StoredTranscript | null>;
  saveTranscript?(row: StoredTranscript & { mediaKey: string }): Promise<void>;
  linkPhoto?(
    mediaId: string,
    threadId: string,
    requestId: string,
    maxPhotos: number,
  ): Promise<boolean>;
};

export type IngestInboundMediaInput = {
  messageId: string;
  threadId: string;
  identityId: string;
  userId: string | null;
  requestId: string | null;
  graphMediaId: string;
  mimeHint?: string;
  sha256Hint?: string;
  pilotOverride: boolean;
  planState: UserPlanState | null;
};

export type StoredTranscript = {
  transcript: string | null;
  quality: TranscriptQuality | null;
  language: string | null;
  durationSeconds: number | null;
  provider: string | null;
  errorCode: string | null;
};

export type IngestInboundMediaResult = {
  status: 'stored' | 'rejected' | 'failed' | 'expired' | 'rate_limited';
  transcript?: string;
  lowConfidence?: boolean;
  politeBody?: string;
  mediaId?: string;
};

export type MediaRuntime = {
  graph: GraphClientOptions;
  config: MediaConfig;
  blobs: MediaBlobStore;
  records: MediaRecordStore;
  transcription: TranscriptionProvider;
  virusScan: VirusScanProvider;
  now?: () => Date;
};

function retainUntil(now: Date, days: number): string {
  return new Date(now.getTime() + days * 24 * 60 * 60 * 1000).toISOString();
}

function dayKey(now: Date): string {
  return now.toISOString().slice(0, 10);
}

async function rejectRow(
  runtime: MediaRuntime,
  input: IngestInboundMediaInput,
  now: Date,
  status: StoredMediaRow['status'],
  failureCode: string,
  kind: MediaKind,
  mimeType: string,
): Promise<IngestInboundMediaResult> {
  const id = crypto.randomUUID();
  await runtime.records.insertMedia({
    id,
    messageId: input.messageId,
    threadId: input.threadId,
    requestId: input.requestId,
    direction: 'in',
    mediaKind: kind,
    mimeType: mimeType || 'application/octet-stream',
    byteSize: 0,
    checksumSha256: '',
    storagePath: null,
    thumbnailPath: null,
    thumbnailDegraded: false,
    graphMediaId: input.graphMediaId,
    status,
    failureCode,
    transcript: null,
    transcriptConfidence: null,
    lowConfidence: false,
    safeLabel: safeLabel(kind),
    retainUntil: retainUntil(now, runtime.config.retentionDays),
  });
  return {
    status: status === 'expired' ? 'expired' : status === 'failed' ? 'failed' : 'rejected',
    politeBody: politeMediaMessage(failureCode),
    mediaId: id,
  };
}

export async function ingestInboundMedia(
  runtime: MediaRuntime,
  input: IngestInboundMediaInput,
): Promise<IngestInboundMediaResult> {
  const now = runtime.now?.() ?? new Date();
  const hinted = acceptMediaType(input.mimeHint, runtime.config);
  const hintedKind: MediaKind = hinted.ok ? hinted.kind : 'document';
  const hintedMime = hinted.ok ? hinted.mimeType : input.mimeHint ?? '';

  const rate = await runtime.records.bumpRate(input.identityId, runtime.config.mediaPerHour);
  if (!rate.allowed) {
    return {
      status: 'rate_limited',
      politeBody: politeMediaMessage('rate_limited'),
    };
  }

  if (input.mimeHint && !hinted.ok) {
    return rejectRow(runtime, input, now, 'rejected', hinted.code, 'document', hintedMime);
  }

  const maxBytes = hinted.ok ? hinted.maxBytes : runtime.config.maxDocumentBytes;
  const downloaded = await downloadWhatsAppMedia(runtime.graph, {
    mediaId: input.graphMediaId,
    maxBytes,
    timeoutMs: runtime.config.downloadTimeoutMs,
    allowMime: (mimeType) => acceptMediaType(mimeType, runtime.config).ok,
  });

  if (!downloaded.ok) {
    const failureCode = downloaded.code === 'unavailable' ? 'failed' : downloaded.code;
    const status: StoredMediaRow['status'] =
      downloaded.code === 'expired'
        ? 'expired'
        : downloaded.code === 'oversize' || downloaded.code === 'disallowed'
          ? 'rejected'
          : 'failed';
    return rejectRow(runtime, input, now, status, failureCode, hintedKind, hintedMime);
  }

  const mimeType = downloaded.mimeType || hintedMime;
  const accepted = acceptMediaType(mimeType, runtime.config);
  if (!accepted.ok) {
    return rejectRow(runtime, input, now, 'rejected', accepted.code, hintedKind, mimeType);
  }
  if (downloaded.byteSize > accepted.maxBytes) {
    return rejectRow(runtime, input, now, 'rejected', 'oversize', accepted.kind, accepted.mimeType);
  }
  if (looksExecutable(downloaded.bytes)) {
    return rejectRow(runtime, input, now, 'rejected', 'executable', accepted.kind, accepted.mimeType);
  }

  const scan = await runtime.virusScan.scan({
    bytes: downloaded.bytes,
    mimeType: accepted.mimeType,
  });
  if (!scan.clean) {
    return rejectRow(runtime, input, now, 'rejected', 'executable', accepted.kind, accepted.mimeType);
  }

  const checksum = await sha256Hex(downloaded.bytes);
  const expected = input.sha256Hint || downloaded.sha256;
  if (!checksumMatches(checksum, expected)) {
    return rejectRow(runtime, input, now, 'rejected', 'checksum_mismatch', accepted.kind, accepted.mimeType);
  }

  const stripped =
    accepted.kind === 'image'
      ? stripImageMetadata(downloaded.bytes, accepted.mimeType)
      : downloaded.bytes;
  const storagePath = inboundStoragePath(input.threadId, input.messageId, 'original');
  await runtime.blobs.put(storagePath, stripped, accepted.mimeType);

  let thumbnailPath: string | null = null;
  let thumbnailDegraded = false;
  if (accepted.kind === 'image') {
    const preview = buildImagePreview(stripped, runtime.config.thumbMaxBytes);
    thumbnailPath = inboundStoragePath(input.threadId, input.messageId, 'thumb');
    thumbnailDegraded = preview.degraded;
    await runtime.blobs.put(thumbnailPath, preview.bytes, 'image/jpeg');
  }

  let transcript: string | null = null;
  let confidence: number | null = null;
  let lowConfidence = false;
  let transcriptError: string | null = null;
  if (accepted.kind === 'audio') {
    const spoken = await maybeTranscribe(runtime, input, stripped, accepted.mimeType, now);
    if (spoken.politeBody && spoken.blocked) {
      transcript = null;
    } else if (spoken.text) {
      transcript = spoken.text;
      confidence = spoken.confidence;
      lowConfidence =
        spoken.quality === 'low' ||
        (spoken.confidence != null && spoken.confidence < runtime.config.lowConfidenceBelow);
    } else if (spoken.errorCode) {
      transcriptError = spoken.errorCode;
    }
  }

  const id = crypto.randomUUID();
  await runtime.records.insertMedia({
    id,
    messageId: input.messageId,
    threadId: input.threadId,
    requestId: input.requestId,
    direction: 'in',
    mediaKind: accepted.kind,
    mimeType: accepted.mimeType,
    byteSize: stripped.byteLength,
    checksumSha256: checksum,
    storagePath,
    thumbnailPath,
    thumbnailDegraded,
    graphMediaId: input.graphMediaId,
    status: 'stored',
    failureCode: transcriptError,
    transcript,
    transcriptConfidence: confidence,
    lowConfidence,
    safeLabel: safeLabel(accepted.kind),
    retainUntil: retainUntil(now, runtime.config.retentionDays),
  });

  if (accepted.kind === 'image' && input.requestId && runtime.records.linkPhoto) {
    await runtime.records.linkPhoto(
      id,
      input.threadId,
      input.requestId,
      runtime.config.maxPhotosPerRequest,
    );
  }

  return {
    status: 'stored',
    transcript: transcript ?? undefined,
    lowConfidence,
    politeBody: lowConfidence ? politeMediaMessage('low_confidence') : undefined,
    mediaId: id,
  };
}

type TranscribeRuntime = Pick<MediaRuntime, 'config' | 'records' | 'transcription'>;
type TranscribeInput = Pick<IngestInboundMediaInput, 'identityId' | 'userId' | 'graphMediaId' | 'planState' | 'pilotOverride'>;

/** A chat voice note in words, or null when there are none to give: silence, no service, or today's limit reached. */
export async function transcribeChatVoice(
  runtime: TranscribeRuntime,
  input: { identityId: string; userId: string | null; mediaKey: string; bytes: Uint8Array; mimeType: string },
): Promise<{ text: string | null; seconds: number | null }> {
  const spoken = await maybeTranscribe(
    runtime,
    { identityId: input.identityId, userId: input.userId, graphMediaId: input.mediaKey, planState: null, pilotOverride: false },
    input.bytes,
    input.mimeType,
    new Date(),
  );
  return { text: spoken.text || null, seconds: spoken.seconds ?? null };
}

async function maybeTranscribe(
  runtime: TranscribeRuntime,
  input: TranscribeInput,
  bytes: Uint8Array,
  mimeType: string,
  now: Date,
): Promise<{
  text: string;
  confidence: number | null;
  quality: TranscriptQuality | null;
  blocked: boolean;
  errorCode?: string | null;
  politeBody?: string;
  seconds?: number | null;
}> {
  const cached = await runtime.records.findTranscript?.(input.graphMediaId);
  if (cached && (cached.transcript || cached.errorCode)) {
    return {
      text: cached.transcript ?? '',
      confidence: null,
      quality: cached.quality,
      blocked: false,
      seconds: cached.durationSeconds,
      errorCode: cached.errorCode,
    };
  }

  const day = dayKey(now);
  const used = await runtime.records.countSttToday(input.identityId, day);
  if (used >= runtime.config.dailySttCap) {
    return { text: '', confidence: null, quality: null, blocked: true };
  }
  if (input.userId && input.planState && !input.pilotOverride) {
    const decision = checkEntitlement(input.planState, 'ai_suggestion', { now });
    if (decision.outcome === 'block') {
      return { text: '', confidence: null, quality: null, blocked: true };
    }
  }
  const result = await runtime.transcription.transcribe({ bytes, mimeType });
  if (result.retryable) {
    throw new Error('stt_retry');
  }
  if (result.skipped || !result.text.trim()) {
    const errorCode = result.errorCode ?? null;
    if (errorCode && runtime.records.saveTranscript) {
      await runtime.records.saveTranscript({
        mediaKey: input.graphMediaId,
        transcript: null,
        quality: null,
        language: result.language ?? null,
        durationSeconds: result.durationSeconds ?? null,
        provider: result.provider ?? null,
        errorCode,
      });
    }
    return { text: '', confidence: null, quality: null, blocked: false, errorCode };
  }
  const units = 1;
  const durationSeconds = result.durationSeconds ?? null;
  const provider = result.provider ?? null;
  if (runtime.records.saveTranscript) {
    await runtime.records.saveTranscript({
      mediaKey: input.graphMediaId,
      transcript: result.text.trim(),
      quality: result.quality ?? null,
      language: result.language ?? null,
      durationSeconds,
      provider,
      errorCode: null,
    });
  }
  await runtime.records.recordStt({
    subjectKey: input.identityId,
    day,
    userId: input.userId,
    units,
    costMinor: estimateCost({ type: 'stt', units }),
    durationSeconds,
    provider,
  });
  return {
    text: result.text.trim(),
    confidence: result.confidence,
    quality: result.quality ?? null,
    blocked: false,
    seconds: durationSeconds,
  };
}
