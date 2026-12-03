import { describe, expect, it, vi } from 'vitest';
import type { UserPlanState } from '@askalert/core';
import { stripJpegMetadata } from './exif';
import {
  applyMediaRetention,
  createHttpTranscriptionProvider,
  createScriptedTranscriptionProvider,
  createStubVirusScan,
  DEFAULT_MEDIA_CONFIG,
  ingestInboundMedia,
  isSignedUrlFresh,
  uploadWhatsAppMedia,
  type MediaRecordStore,
  type MediaRuntime,
  type StoredMediaRow,
  type StoredTranscript,
} from './index';

const JPEG_WITH_EXIF = Uint8Array.from([
  0xff, 0xd8, 0xff, 0xe1, 0x00, 0x08, 0x45, 0x58, 0x49, 0x46, 0x00, 0x00, 0xff, 0xd9,
]);

class FakeGraph {
  calls: string[] = [];
  metaStatus = 200;
  meta: Record<string, unknown> = {
    url: 'https://cdn.test/file',
    mime_type: 'image/jpeg',
    file_size: JPEG_WITH_EXIF.byteLength,
  };
  file = JPEG_WITH_EXIF;
  fileStatus = 200;
  /** Number of file downloads that should 404 before a success. */
  fileMisses = 0;

  readonly fetchImpl = (async (input: RequestInfo | URL, init?: RequestInit) => {
    const url =
      typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = init?.method ?? 'GET';
    this.calls.push(`${method} ${url}`);
    if (url.includes('graph.facebook.com') && url.endsWith('/media')) {
      return Response.json({ id: 'graph-media-1' });
    }
    if (url.includes('graph.facebook.com')) {
      if (this.metaStatus !== 200) return new Response('missing', { status: this.metaStatus });
      return Response.json(this.meta);
    }
    if (this.fileMisses > 0) {
      this.fileMisses -= 1;
      return new Response('gone', { status: 404 });
    }
    if (this.fileStatus !== 200) return new Response('no', { status: this.fileStatus });
    return new Response(this.file, { status: 200 });
  }) as typeof fetch;
}

function memoryStore(): MediaRecordStore & {
  rows: StoredMediaRow[];
  stt: Array<{ userId: string | null; costMinor: number; units: number }>;
  links: string[];
  rateLimit: number;
} {
  const rows: StoredMediaRow[] = [];
  const stt: Array<{ userId: string | null; costMinor: number; units: number }> = [];
  const links: string[] = [];
  const transcripts = new Map<string, StoredTranscript>();
  let rateHits = 0;
  const store: MediaRecordStore & {
    rows: StoredMediaRow[];
    stt: Array<{ userId: string | null; costMinor: number; units: number }>;
    links: string[];
    rateLimit: number;
  } = {
    rows,
    stt,
    links,
    rateLimit: 30,
    async bumpRate() {
      rateHits += 1;
      return { allowed: rateHits <= store.rateLimit };
    },
    async insertMedia(row) {
      rows.push(row);
    },
    async countSttToday() {
      return stt.length;
    },
    async recordStt(input) {
      stt.push({ userId: input.userId, costMinor: input.costMinor, units: input.units });
    },
    async findTranscript(mediaKey) {
      return transcripts.get(mediaKey) ?? null;
    },
    async saveTranscript(row) {
      transcripts.set(row.mediaKey, row);
    },
    async linkPhoto(mediaId) {
      links.push(mediaId);
      return true;
    },
  };
  return store;
}

function runtime(graph: FakeGraph, records: ReturnType<typeof memoryStore>, patch?: Partial<MediaRuntime>): MediaRuntime {
  const files = new Map<string, Uint8Array>();
  return {
    graph: {
      accessToken: 'token',
      graphVersion: 'v21.0',
      phoneNumberId: 'PNID',
      fetchImpl: graph.fetchImpl,
    },
    config: DEFAULT_MEDIA_CONFIG,
    blobs: {
      async put(path, bytes) {
        files.set(path, bytes);
      },
    },
    records,
    transcription: createScriptedTranscriptionProvider({
      text: 'Catering for 120 guests in Lekki',
      confidence: 0.91,
    }),
    virusScan: createStubVirusScan(),
    files,
    ...patch,
  } as MediaRuntime & { files: Map<string, Uint8Array> };
}

const baseInput = {
  messageId: '11111111-1111-4111-8111-111111111111',
  threadId: '22222222-2222-4222-8222-222222222222',
  identityId: '33333333-3333-4333-8333-333333333333',
  userId: '44444444-4444-4444-8444-444444444444',
  requestId: null as string | null,
  graphMediaId: 'MEDIA1',
  pilotOverride: true,
  planState: null,
};

describe('whatsapp media pipeline', () => {
  it('stores an image, strips EXIF, and writes a thumbnail', async () => {
    const graph = new FakeGraph();
    const records = memoryStore();
    const active = runtime(graph, records);
    const result = await ingestInboundMedia(active, {
      ...baseInput,
      mimeHint: 'image/jpeg',
      requestId: '55555555-5555-4555-8555-555555555555',
    });
    expect(result.status).toBe('stored');
    expect(records.rows[0]?.mediaKind).toBe('image');
    expect(records.rows[0]?.checksumSha256).toMatch(/^[0-9a-f]{64}$/);
    expect(records.links).toHaveLength(1);
    const files = (active as MediaRuntime & { files: Map<string, Uint8Array> }).files;
    const original = [...files.values()][0];
    expect(original).toBeDefined();
    expect(original?.includes(0xe1)).toBe(false);
    expect(stripJpegMetadata(JPEG_WITH_EXIF).includes(0xe1)).toBe(false);
    expect([...files.keys()].some((path) => path.endsWith('/thumb'))).toBe(true);
    expect(JSON.stringify(records.rows)).not.toMatch(/filename|exif/i);
  });

  it('transcribes a voice note and records a usage event', async () => {
    const graph = new FakeGraph();
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'audio/ogg', file_size: 4 };
    graph.file = Uint8Array.from([1, 2, 3, 4]);
    const records = memoryStore();
    const result = await ingestInboundMedia(runtime(graph, records), {
      ...baseInput,
      mimeHint: 'audio/ogg',
    });
    expect(result.status).toBe('stored');
    expect(result.transcript).toBe('Catering for 120 guests in Lekki');
    expect(result.lowConfidence).toBe(false);
    expect(records.stt[0]?.costMinor).toBe(150);
    expect(records.rows[0]?.safeLabel).toBe('Voice note');
  });

  it('stores a document', async () => {
    const graph = new FakeGraph();
    const pdf = Uint8Array.from([0x25, 0x50, 0x44, 0x46, 0x2d]);
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'application/pdf', file_size: pdf.byteLength };
    graph.file = pdf;
    const records = memoryStore();
    const result = await ingestInboundMedia(runtime(graph, records), {
      ...baseInput,
      mimeHint: 'application/pdf',
    });
    expect(result.status).toBe('stored');
    expect(records.rows[0]?.mediaKind).toBe('document');
    expect(records.rows[0]?.thumbnailPath).toBeNull();
  });

  it('rejects an oversize file before downloading bytes', async () => {
    const graph = new FakeGraph();
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'image/jpeg', file_size: 9_000_000 };
    const records = memoryStore();
    const result = await ingestInboundMedia(runtime(graph, records), {
      ...baseInput,
      mimeHint: 'image/jpeg',
    });
    expect(result.status).toBe('rejected');
    expect(result.politeBody).toMatch(/too large/i);
    expect(graph.calls.some((call) => call.includes('cdn.test'))).toBe(false);
  });

  it('rejects a disallowed type from the fake graph server', async () => {
    const graph = new FakeGraph();
    graph.meta = {
      url: 'https://cdn.test/file',
      mime_type: 'application/x-msdownload',
      file_size: 12,
    };
    const records = memoryStore();
    const result = await ingestInboundMedia(runtime(graph, records), baseInput);
    expect(result.status).toBe('rejected');
    expect(result.politeBody).toMatch(/not supported/i);
    expect(graph.calls.some((call) => call.includes('cdn.test'))).toBe(false);
  });

  it('marks an expired media id', async () => {
    const graph = new FakeGraph();
    graph.metaStatus = 404;
    const records = memoryStore();
    const result = await ingestInboundMedia(runtime(graph, records), {
      ...baseInput,
      mimeHint: 'image/jpeg',
    });
    expect(result.status).toBe('expired');
    expect(records.rows[0]?.status).toBe('expired');
    expect(records.rows[0]?.storagePath).toBeNull();
  });

  it('refreshes an expired download URL once', async () => {
    const graph = new FakeGraph();
    graph.fileMisses = 1;
    const records = memoryStore();
    const result = await ingestInboundMedia(runtime(graph, records), {
      ...baseInput,
      mimeHint: 'image/jpeg',
    });
    expect(result.status).toBe('stored');
    expect(graph.calls.filter((call) => call.includes('graph.facebook.com'))).toHaveLength(2);
  });

  it('flags a low-confidence transcript', async () => {
    const graph = new FakeGraph();
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'audio/ogg', file_size: 4 };
    graph.file = Uint8Array.from([9, 9, 9, 9]);
    const records = memoryStore();
    const active = runtime(graph, records, {
      transcription: createScriptedTranscriptionProvider({
        text: 'maybe jollof',
        confidence: 0.4,
      }),
    });
    const result = await ingestInboundMedia(active, { ...baseInput, mimeHint: 'audio/ogg' });
    expect(result.lowConfidence).toBe(true);
    expect(result.politeBody).toMatch(/not sure/i);
    expect(records.stt).toHaveLength(1);
  });

  it('stops transcription at the daily cap and when AI budget is used', async () => {
    const graph = new FakeGraph();
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'audio/ogg', file_size: 2 };
    graph.file = Uint8Array.from([1, 2]);
    const capped = memoryStore();
    capped.countSttToday = async () => DEFAULT_MEDIA_CONFIG.dailySttCap;
    const cappedResult = await ingestInboundMedia(runtime(graph, capped), {
      ...baseInput,
      mimeHint: 'audio/ogg',
    });
    expect(cappedResult.transcript).toBeUndefined();
    expect(capped.stt).toHaveLength(0);

    const blockedPlan: UserPlanState = {
      userId: baseInput.userId ?? 'user',
      audience: 'buyer',
      planId: 'plan_buyer_free',
      planVersion: 1,
      status: 'active',
      startsAt: new Date(Date.now() - 86_400_000).toISOString(),
      endsAt: new Date(Date.now() + 86_400_000).toISOString(),
      usage: {
        requests: 0,
        vendorContacts: 0,
        relayedMessages: 0,
        aiSuggestions: 10,
        whatsappMessages: 0,
        leadAlerts: 0,
        chatMessages: 0,
      },
      bonusLeadAlerts: 0,
    };
    const budget = memoryStore();
    const budgetResult = await ingestInboundMedia(runtime(graph, budget), {
      ...baseInput,
      mimeHint: 'audio/ogg',
      pilotOverride: false,
      planState: blockedPlan,
    });
    expect(budgetResult.transcript).toBeUndefined();
    expect(budget.stt).toHaveLength(0);
  });

  it('rate-limits a sender', async () => {
    const graph = new FakeGraph();
    const records = memoryStore();
    records.rateLimit = 0;
    const result = await ingestInboundMedia(runtime(graph, records), {
      ...baseInput,
      mimeHint: 'image/jpeg',
    });
    expect(result.status).toBe('rate_limited');
    expect(graph.calls).toHaveLength(0);
  });

  it('rejects executable bytes even when the mime looks safe', async () => {
    const graph = new FakeGraph();
    const mz = Uint8Array.from([0x4d, 0x5a, 0x00, 0x00]);
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'image/jpeg', file_size: mz.byteLength };
    graph.file = mz;
    const records = memoryStore();
    const result = await ingestInboundMedia(runtime(graph, records), {
      ...baseInput,
      mimeHint: 'image/jpeg',
    });
    expect(result.status).toBe('rejected');
    expect(records.rows[0]?.failureCode).toBe('executable');
  });
});

describe('retention and signed urls', () => {
  it('deletes stored media past retention and keeps claim holds', () => {
    const now = Date.parse('2026-06-01T00:00:00.000Z');
    const applied = applyMediaRetention(
      [
        {
          id: 'old',
          status: 'stored',
          claimHold: false,
          retainUntil: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
          transcript: 'secret words',
        },
        {
          id: 'held',
          status: 'stored',
          claimHold: true,
          retainUntil: '2026-05-01T00:00:00.000Z',
          deletedAt: null,
          transcript: 'keep',
        },
      ],
      now,
    );
    expect(applied.audit).toEqual([
      { action: 'media_retention_delete', recordId: 'old', clearedTranscript: true },
    ]);
    expect(applied.rows[0]?.status).toBe('deleted');
    expect(applied.rows[0]?.transcript).toBeNull();
    expect(applied.rows[1]?.status).toBe('stored');
    expect(applied.rows[1]?.transcript).toBe('keep');
  });

  it('expires a signed url at 5 minutes', () => {
    expect(isSignedUrlFresh(0, 299_999, 300)).toBe(true);
    expect(isSignedUrlFresh(0, 300_000, 300)).toBe(false);
  });
});

describe('speech provider and outbound upload', () => {
  it('reads a transcription HTTP response', async () => {
    const fetchImpl = vi.fn(async () => Response.json({ text: '120 guests', confidence: 0.42 }));
    const provider = createHttpTranscriptionProvider({
      url: 'https://stt.test/v1',
      apiKey: 'secret',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.transcribe({
      bytes: Uint8Array.from([1]),
      mimeType: 'audio/ogg',
    });
    expect(result.text).toBe('120 guests');
    expect(result.confidence).toBe(0.42);
    expect(result.quality).toBe('low');
  });

  it('maps an upstream error to a retry and never treats empty text as a transcript', async () => {
    const fetchImpl = vi
      .fn()
      .mockResolvedValueOnce(new Response(JSON.stringify({ error_code: 'upstream' }), { status: 502 }))
      .mockResolvedValueOnce(Response.json({ version: 1, text: '', quality: 'ok', confidence: null }));
    const provider = createHttpTranscriptionProvider({
      url: 'https://stt.test/',
      apiKey: 'secret',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const failed = await provider.transcribe({ bytes: Uint8Array.from([1]), mimeType: 'audio/ogg' });
    expect(failed.retryable).toBe(true);
    expect(failed.errorCode).toBe('upstream');
    expect(failed.text).toBe('');
    const empty = await provider.transcribe({ bytes: Uint8Array.from([1]), mimeType: 'audio/ogg' });
    expect(empty.retryable).toBe(true);
    expect(empty.errorCode).toBe('invalid_response');
  });

  it('keeps a terminal skip such as silence from being retried', async () => {
    const fetchImpl = vi.fn(async () =>
      new Response(JSON.stringify({ error_code: 'silence' }), { status: 422 }),
    );
    const provider = createHttpTranscriptionProvider({
      url: 'https://stt.test/',
      apiKey: 'secret',
      fetchImpl: fetchImpl as unknown as typeof fetch,
    });
    const result = await provider.transcribe({ bytes: Uint8Array.from([1]), mimeType: 'audio/ogg' });
    expect(result.skipped).toBe(true);
    expect(result.retryable).toBe(false);
    expect(result.errorCode).toBe('silence');
  });
});

describe('speech idempotency and quality', () => {
  it('does not transcribe the same media id twice', async () => {
    const graph = new FakeGraph();
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'audio/ogg', file_size: 4 };
    graph.file = Uint8Array.from([1, 2, 3, 4]);
    let calls = 0;
    const records = memoryStore();
    const active = runtime(graph, records, {
      transcription: {
        async transcribe() {
          calls += 1;
          return {
            text: 'plumber in Lekki',
            confidence: null,
            quality: 'ok' as const,
            durationSeconds: 5,
            provider: 'workers-ai',
          };
        },
      },
    });
    const first = await ingestInboundMedia(active, { ...baseInput, mimeHint: 'audio/ogg' });
    const second = await ingestInboundMedia(active, {
      ...baseInput,
      messageId: '66666666-6666-4666-8666-666666666666',
      mimeHint: 'audio/ogg',
    });
    expect(first.transcript).toBe('plumber in Lekki');
    expect(second.transcript).toBe('plumber in Lekki');
    expect(calls).toBe(1);
    expect(records.stt).toHaveLength(1);
    expect(records.stt[0]?.costMinor).toBe(150);
  });

  it('flags low quality when the provider says so, even with no confidence score', async () => {
    const graph = new FakeGraph();
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'audio/ogg', file_size: 4 };
    graph.file = Uint8Array.from([1, 2, 3, 4]);
    const result = await ingestInboundMedia(
      runtime(graph, memoryStore(), {
        transcription: createScriptedTranscriptionProvider({
          text: 'yes',
          confidence: null,
          quality: 'low',
        }),
      }),
      { ...baseInput, mimeHint: 'audio/ogg' },
    );
    expect(result.lowConfidence).toBe(true);
    expect(result.politeBody).toContain('Low quality, please confirm');
  });

  it('throws so the job can retry a failed transcription', async () => {
    const graph = new FakeGraph();
    graph.meta = { url: 'https://cdn.test/file', mime_type: 'audio/ogg', file_size: 4 };
    graph.file = Uint8Array.from([1, 2, 3, 4]);
    await expect(
      ingestInboundMedia(
        runtime(graph, memoryStore(), {
          transcription: {
            async transcribe() {
              return { text: '', confidence: null, errorCode: 'upstream', retryable: true };
            },
          },
        }),
        { ...baseInput, mimeHint: 'audio/ogg' },
      ),
    ).rejects.toThrow('stt_retry');
  });

  it('uploads outbound media to the fake graph server', async () => {
    const graph = new FakeGraph();
    const uploaded = await uploadWhatsAppMedia(
      {
        accessToken: 'token',
        graphVersion: 'v21.0',
        phoneNumberId: 'PNID',
        fetchImpl: graph.fetchImpl,
      },
      { bytes: Uint8Array.from([1, 2, 3]), mimeType: 'image/jpeg', filename: 'photo.jpg' },
    );
    expect(uploaded).toEqual({ ok: true, mediaId: 'graph-media-1' });
    expect(graph.calls[0]).toContain('/PNID/media');
  });
});
