/**
 * Prompt 58 media runtime for process-jobs.
 * Talks to Graph and private storage. Never logs file names or transcripts.
 */
import {
  createHttpTranscriptionProvider,
  createStubTranscriptionProvider,
  createStubVirusScan,
  DEFAULT_MEDIA_CONFIG,
  ingestInboundMedia,
  receiveChatMedia,
  transcribeChatVoice,
  uploadWhatsAppMedia,
} from './whatsapp-bundle.js';

/** The bundle is JavaScript and exports no types: the config has the shape of its default. */
type MediaConfig = typeof DEFAULT_MEDIA_CONFIG;

const UUID_RE =
  /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

type SttRow = {
  transcript?: unknown;
  quality?: unknown;
  language?: unknown;
  duration_seconds?: unknown;
  provider?: unknown;
  error_code?: unknown;
  low_confidence?: unknown;
  failure_code?: unknown;
};

const STORED_STT_CODES = new Set([
  'silence',
  'too_long',
  'too_short',
  'unsupported_type',
  'unauthorized',
]);

function sttTable(client: MediaClient) {
  return client as unknown as {
    from: (table: string) => {
      select: (columns: string) => {
        eq: (column: string, value: string) => {
          maybeSingle: () => Promise<{ data: SttRow | null; error: { message: string } | null }>;
        };
      };
      upsert: (
        row: Record<string, unknown>,
        options: { onConflict: string },
      ) => Promise<{ error: { message: string } | null }>;
    };
  };
}

function isUuid(value: string): boolean {
  return UUID_RE.test(value);
}

type MediaClient = {
  from: (table: string) => {
    insert: (row: Record<string, unknown>) => Promise<{ error: { message: string } | null }>;
    update: (row: Record<string, unknown>) => {
      eq: (column: string, value: string) => Promise<{ error: { message: string } | null }>;
    };
    select: (columns: string) => {
      eq: (column: string, value: string) => {
        eq: (column: string, value: string) => {
          maybeSingle: () => Promise<{ data: { units?: number } | null }>;
        };
      };
    };
    upsert: (
      row: Record<string, unknown>,
      options: { onConflict: string },
    ) => Promise<{ error: { message: string } | null }>;
  };
  rpc: (
    fn: string,
    args?: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  storage: {
    from: (bucket: string) => {
      upload: (
        path: string,
        body: Uint8Array,
        options: { contentType: string; upsert: boolean },
      ) => Promise<{ error: { message: string } | null }>;
      remove: (paths: string[]) => Promise<{ error: { message: string } | null }>;
      download: (path: string) => Promise<{ data: Blob | null; error: { message: string } | null }>;
    };
  };
};

type GraphOptions = {
  accessToken: string;
  graphVersion: string;
  phoneNumberId: string;
};

function intEnv(name: string, fallback: number): number {
  const raw = Deno.env.get(name);
  if (!raw) return fallback;
  const value = Number(raw);
  if (!Number.isFinite(value) || value <= 0) return fallback;
  return Math.floor(value);
}

/** The numbers a super admin sets in Admin → Usage costs and limits, read once for each run (every minute). */
export async function loadMediaConfig(client: MediaClient): Promise<MediaConfig> {
  const base = DEFAULT_MEDIA_CONFIG;
  const { data } = await client.rpc('service_media_settings');
  const set = (data ?? {}) as Record<string, unknown>;
  const of = (key: string, fallback: number) => (typeof set[key] === 'number' ? (set[key] as number) : fallback);
  const mb = (key: string, fallback: number) => (typeof set[key] === 'number' ? (set[key] as number) * 1024 * 1024 : fallback);
  return {
    ...base,
    retentionDays: of('whatsapp_media_days', base.retentionDays),
    maxImageBytes: mb('whatsapp_image_mb', base.maxImageBytes),
    maxAudioBytes: mb('whatsapp_audio_mb', base.maxAudioBytes),
    maxDocumentBytes: mb('whatsapp_document_mb', base.maxDocumentBytes),
    maxVideoBytes: mb('whatsapp_video_mb', base.maxVideoBytes),
    maxPhotosPerRequest: of('whatsapp_photos_per_request', base.maxPhotosPerRequest),
    dailySttCap: of('voice_notes_per_day', base.dailySttCap),
    mediaPerHour: of('whatsapp_media_per_hour', base.mediaPerHour),
    signedUrlSeconds: intEnv('WHATSAPP_MEDIA_SIGNED_URL_SECONDS', base.signedUrlSeconds),
    downloadTimeoutMs: intEnv('WHATSAPP_MEDIA_DOWNLOAD_TIMEOUT_MS', base.downloadTimeoutMs),
  };
}

function transcriptionProvider() {
  const enabled = (Deno.env.get('WHATSAPP_STT_ENABLED') ?? 'true').toLowerCase() !== 'false';
  const url = Deno.env.get('WHATSAPP_STT_URL') ?? '';
  const apiKey = Deno.env.get('WHATSAPP_STT_API_KEY') ?? '';
  if (!enabled || !url || !apiKey) return createStubTranscriptionProvider();
  return createHttpTranscriptionProvider({ url, apiKey });
}

export function createWhatsAppMediaRuntime(
  client: MediaClient,
  graph: GraphOptions,
  loadPlanState: (userId: string) => Promise<unknown>,
  config: MediaConfig,
) {
  const runtime = {
    graph,
    config,
    virusScan: createStubVirusScan(),
    transcription: transcriptionProvider(),
    blobs: {
      async put(path: string, bytes: Uint8Array, mimeType: string) {
        const uploaded = await client.storage.from('message-media').upload(path, bytes, {
          contentType: mimeType,
          upsert: true,
        });
        if (uploaded.error) throw new Error('media_store_failed');
      },
    },
    records: {
      async bumpRate(identityId: string, limit: number) {
        const result = await client.rpc('bump_whatsapp_media_rate', {
          p_identity_id: identityId,
          p_limit: limit,
        });
        const row = result.data as { allowed?: boolean } | null;
        return { allowed: !result.error && Boolean(row?.allowed) };
      },
      async insertMedia(row: {
        id: string;
        messageId: string;
        threadId: string;
        requestId: string | null;
        direction: 'in';
        mediaKind: string;
        mimeType: string;
        byteSize: number;
        checksumSha256: string;
        storagePath: string | null;
        thumbnailPath: string | null;
        thumbnailDegraded: boolean;
        graphMediaId: string;
        status: string;
        failureCode: string | null;
        transcript: string | null;
        transcriptConfidence: number | null;
        lowConfidence: boolean;
        safeLabel: string;
        retainUntil: string;
      }) {
        const inserted = await client.from('message_media').insert({
          id: row.id,
          message_id: row.messageId,
          thread_id: row.threadId,
          request_id: row.requestId,
          direction: row.direction,
          media_kind: row.mediaKind,
          mime_type: row.mimeType,
          byte_size: row.byteSize,
          checksum_sha256: row.checksumSha256,
          storage_path: row.storagePath,
          thumbnail_path: row.thumbnailPath,
          thumbnail_degraded: row.thumbnailDegraded,
          graph_media_id: row.graphMediaId,
          status: row.status,
          failure_code: row.failureCode,
          transcript: row.transcript,
          transcript_confidence: row.transcriptConfidence,
          low_confidence: row.lowConfidence,
          safe_label: row.safeLabel,
          retain_until: row.retainUntil,
        });
        if (inserted.error) throw new Error('media_row_failed');
      },
      async countSttToday(subjectKey: string, day: string) {
        const found = await client
          .from('whatsapp_stt_daily')
          .select('units')
          .eq('subject_key', subjectKey)
          .eq('day', day)
          .maybeSingle();
        return Number(found.data?.units ?? 0);
      },
      async findTranscript(mediaKey: string) {
        const found = await sttTable(client)
          .from('stt_transcripts')
          .select('transcript, quality, language, duration_seconds, provider, error_code')
          .eq('media_key', mediaKey)
          .maybeSingle();
        if (!found.error && found.data && (found.data.transcript || found.data.error_code)) {
          const row = found.data;
          const quality = row.quality === 'ok' || row.quality === 'low' ? row.quality : null;
          return {
            transcript: typeof row.transcript === 'string' ? row.transcript : null,
            quality,
            language: typeof row.language === 'string' ? row.language : null,
            durationSeconds:
              typeof row.duration_seconds === 'number' ? row.duration_seconds : null,
            provider: typeof row.provider === 'string' ? row.provider : null,
            errorCode: typeof row.error_code === 'string' ? row.error_code : null,
          };
        }
        const media = await sttTable(client)
          .from('message_media')
          .select('transcript, low_confidence, failure_code')
          .eq('graph_media_id', mediaKey)
          .maybeSingle();
        if (media.error || !media.data) return null;
        const transcript = typeof media.data.transcript === 'string' ? media.data.transcript : null;
        const failure =
          typeof media.data.failure_code === 'string' ? media.data.failure_code : null;
        if (!transcript && (!failure || !STORED_STT_CODES.has(failure))) return null;
        return {
          transcript,
          quality: media.data.low_confidence === true ? 'low' : transcript ? 'ok' : null,
          language: null,
          durationSeconds: null,
          provider: null,
          errorCode: transcript ? null : failure,
        };
      },
      async saveTranscript(row: {
        mediaKey: string;
        transcript: string | null;
        quality: 'ok' | 'low' | null;
        language: string | null;
        durationSeconds: number | null;
        provider: string | null;
        errorCode: string | null;
      }) {
        const saved = await sttTable(client)
          .from('stt_transcripts')
          .upsert(
            {
              media_key: row.mediaKey,
              transcript: row.transcript,
              quality: row.quality,
              language: row.language,
              duration_seconds: row.durationSeconds,
              provider: row.provider,
              error_code: row.errorCode,
            },
            { onConflict: 'media_key' },
          );
        if (saved.error) return;
      },
      async recordStt(input: {
        subjectKey: string;
        day: string;
        userId: string | null;
        units: number;
        costMinor: number;
        durationSeconds?: number | null;
        provider?: string | null;
      }) {
        if (input.userId) {
          const withMeta = await client.from('usage_events').insert({
            user_id: input.userId,
            type: 'stt',
            units: input.units,
            est_cost_minor: input.costMinor,
            meta: {
              duration_seconds: input.durationSeconds ?? null,
              provider: input.provider ?? null,
            },
          });
          if (withMeta.error) {
            await client.from('usage_events').insert({
              user_id: input.userId,
              type: 'stt',
              units: input.units,
              est_cost_minor: input.costMinor,
            });
          }
        }
        const current = await client
          .from('whatsapp_stt_daily')
          .select('units')
          .eq('subject_key', input.subjectKey)
          .eq('day', input.day)
          .maybeSingle();
        await client.from('whatsapp_stt_daily').upsert(
          {
            subject_key: input.subjectKey,
            day: input.day,
            units: Number(current.data?.units ?? 0) + input.units,
          },
          { onConflict: 'subject_key,day' },
        );
      },
      async linkPhoto(
        _mediaId: string,
        threadId: string,
        requestId: string,
        maxPhotos: number,
      ) {
        if (!isUuid(requestId)) return false;
        const linked = await client.rpc('link_thread_photos_to_request', {
          p_thread_id: threadId,
          p_request_id: requestId,
          p_max: maxPhotos,
        });
        return !linked.error;
      },
    },
  };

  return {
    config,
    /** A photo or voice note for a chat: taken from Meta, cleaned, kept in the private chat bucket, then written as a message. */
    receiveChat(input: Parameters<typeof receiveChatMedia>[1]) {
      return receiveChatMedia({
        graph,
        config,
        allowed: async (identityId: string) => (await runtime.records.bumpRate(identityId, config.mediaPerHour)).allowed,
        async put(path: string, bytes: Uint8Array, mimeType: string) {
          const saved = await client.storage.from('chat-media').upload(path, bytes, { contentType: mimeType, upsert: false });
          if (saved.error) throw new Error('chat_media_store_failed');
        },
        async remove(path: string) {
          await client.storage.from('chat-media').remove([path]);
        },
        async store(row: {
          identityId: string; conversationId: string; kind: string; wamid: string; id: string; path: string; mimeType: string;
          caption: string | null; seconds: number | null;
        }) {
          const { data, error } = await client.rpc('whatsapp_media_store', {
            p_identity_id: row.identityId, p_conversation_id: row.conversationId, p_kind: row.kind, p_ref: row.wamid, p_id: row.id,
            p_path: row.path, p_mime: row.mimeType, p_caption: row.caption, p_seconds: row.seconds,
          });
          if (error) throw new Error('chat_media_write_failed');
          return data as { status: 'stored' | 'refused' | 'duplicate'; reason?: string; units?: number; filtered?: boolean };
        },
      }, input);
    },
    /** A chat voice note in words, within the daily limit. */
    transcribeChat(input: { identityId: string; userId: string | null; mediaKey: string; bytes: Uint8Array; mimeType: string }) {
      return transcribeChatVoice(runtime, input);
    },
    async ingest(input: {
      messageId: string;
      threadId: string;
      identityId: string;
      userId: string | null;
      requestId: string | null;
      kind: 'image' | 'audio' | 'document' | 'video';
      graphMediaId: string;
      mimeHint?: string;
      sha256Hint?: string;
      pilotOverride: boolean;
    }) {
      const planState = input.userId ? await loadPlanState(input.userId) : null;
      return ingestInboundMedia(runtime, {
        messageId: input.messageId,
        threadId: input.threadId,
        identityId: input.identityId,
        userId: input.userId,
        requestId: input.requestId && isUuid(input.requestId) ? input.requestId : null,
        graphMediaId: input.graphMediaId,
        mimeHint: input.mimeHint,
        sha256Hint: input.sha256Hint,
        pilotOverride: input.pilotOverride,
        planState: planState as never,
      });
    },
    async linkPhotos(threadId: string, requestId: string) {
      if (!isUuid(requestId)) return;
      await client.rpc('link_thread_photos_to_request', {
        p_thread_id: threadId,
        p_request_id: requestId,
        p_max: config.maxPhotosPerRequest,
      });
    },
    async preparePayload(row: { payload: Record<string, unknown> }) {
      const payload = row.payload;
      const kind = String(payload.kind ?? '');
      if (kind !== 'image' && kind !== 'document') return { ok: true as const, payload };
      if (typeof payload.mediaId === 'string' && payload.mediaId) {
        return { ok: true as const, payload };
      }
      const storagePath = typeof payload.storagePath === 'string' ? payload.storagePath : '';
      const bucket = typeof payload.storageBucket === 'string' ? payload.storageBucket : 'message-media';
      if (!storagePath) return { ok: false as const, errorCode: 'media_missing' };
      const downloaded = await client.storage.from(bucket).download(storagePath);
      if (downloaded.error || !downloaded.data) {
        return { ok: false as const, errorCode: 'media_unavailable' };
      }
      const bytes = new Uint8Array(await downloaded.data.arrayBuffer());
      const mimeType = typeof payload.mimeType === 'string' ? payload.mimeType : 'application/octet-stream';
      const filename = typeof payload.safeFilename === 'string' ? payload.safeFilename : 'file.bin';
      const uploaded = await uploadWhatsAppMedia(graph, { bytes, mimeType, filename });
      if (!uploaded.ok) return { ok: false as const, errorCode: uploaded.error };
      return { ok: true as const, payload: { ...payload, mediaId: uploaded.mediaId } };
    },
  };
}

type ExpiredRow = {
  id?: string;
  storage_bucket?: string;
  storage_path?: string | null;
  thumbnail_path?: string | null;
};

export async function purgeExpiredMessageMedia(client: MediaClient): Promise<{
  claimed: number;
  removed: number;
}> {
  const claimed = await client.rpc('claim_expired_message_media', { p_limit: 40 });
  if (claimed.error || !Array.isArray(claimed.data)) return { claimed: 0, removed: 0 };
  const ids: string[] = [];
  for (const row of claimed.data as ExpiredRow[]) {
    if (!row.id) continue;
    const bucket = row.storage_bucket || 'message-media';
    const paths = [row.storage_path, row.thumbnail_path].filter(
      (path): path is string => typeof path === 'string' && path.length > 0,
    );
    if (paths.length === 0) {
      ids.push(row.id);
      continue;
    }
    const removed = await client.storage.from(bucket).remove(paths);
    if (!removed.error) ids.push(row.id);
  }
  if (ids.length > 0) {
    await client.rpc('mark_message_media_purged', { p_ids: ids });
  }
  return { claimed: claimed.data.length, removed: ids.length };
}
