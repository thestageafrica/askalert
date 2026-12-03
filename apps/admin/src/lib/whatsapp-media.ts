import {
  isSignedUrlFresh,
  mediaUnavailableCopy,
  outboundStoragePath,
  sha256Hex,
  SIGNED_URL_TTL_SECONDS,
  validateOutboundUpload,
} from '@askalert/channels';
import { adminBrowserClient } from './supabase-browser';

type MediaClient = {
  rpc: (
    fn: string,
    args: Record<string, unknown>,
  ) => Promise<{ data: unknown; error: { message: string } | null }>;
  storage: {
    from: (bucket: string) => {
      createSignedUrl: (
        path: string,
        expiresIn: number,
      ) => Promise<{ data: { signedUrl: string } | null; error: { message: string } | null }>;
      upload: (
        path: string,
        body: Uint8Array,
        options: { contentType: string; upsert: boolean },
      ) => Promise<{ error: { message: string } | null }>;
    };
  };
};

function mediaClient(): MediaClient | null {
  const client = adminBrowserClient();
  return client as unknown as MediaClient | null;
}

export type DeskMediaItem = {
  id: string;
  messageId: string;
  kind: string;
  mimeType: string;
  byteSize: number;
  status: string;
  failureCode: string | null;
  transcript: string | null;
  lowConfidence: boolean;
  safeLabel: string;
  storagePath: string | null;
  thumbnailPath: string | null;
};

export function mediaByMessageId(items: DeskMediaItem[]): Record<string, DeskMediaItem[]> {
  const grouped: Record<string, DeskMediaItem[]> = {};
  for (const item of items) {
    const list = grouped[item.messageId] ?? [];
    list.push(item);
    grouped[item.messageId] = list;
  }
  return grouped;
}

export function mediaStatusLine(item: DeskMediaItem): string | null {
  if (item.status === 'stored') return null;
  return mediaUnavailableCopy(item.status, item.failureCode);
}

export function shouldRefreshSignedUrl(issuedAtMs: number, nowMs: number): boolean {
  return !isSignedUrlFresh(issuedAtMs, nowMs, SIGNED_URL_TTL_SECONDS);
}

function asRecord(value: unknown): Record<string, unknown> | null {
  if (typeof value !== 'object' || value == null) return null;
  return value as Record<string, unknown>;
}

function mapMedia(value: unknown): DeskMediaItem | null {
  const row = asRecord(value);
  if (!row || typeof row.id !== 'string' || typeof row.messageId !== 'string') return null;
  return {
    id: row.id,
    messageId: row.messageId,
    kind: typeof row.kind === 'string' ? row.kind : 'document',
    mimeType: typeof row.mimeType === 'string' ? row.mimeType : '',
    byteSize: Number(row.byteSize ?? 0),
    status: typeof row.status === 'string' ? row.status : 'failed',
    failureCode: typeof row.failureCode === 'string' ? row.failureCode : null,
    transcript: typeof row.transcript === 'string' ? row.transcript : null,
    lowConfidence: Boolean(row.lowConfidence),
    safeLabel: typeof row.safeLabel === 'string' ? row.safeLabel : 'File',
    storagePath: typeof row.storagePath === 'string' ? row.storagePath : null,
    thumbnailPath: typeof row.thumbnailPath === 'string' ? row.thumbnailPath : null,
  };
}

export async function loadThreadMedia(threadId: string): Promise<{
  media: DeskMediaItem[];
  error: string | null;
}> {
  const client = mediaClient();
  if (!client) return { media: [], error: 'supabase_unavailable' };
  const { data, error } = await client.rpc('desk_thread_media', { p_thread_id: threadId });
  if (error) return { media: [], error: error.message };
  const payload = asRecord(data);
  const raw = payload && Array.isArray(payload.media) ? payload.media : [];
  return { media: raw.map(mapMedia).filter((row): row is DeskMediaItem => row != null), error: null };
}

const signedUrlCache = new Map<string, { url: string; issuedAt: number }>();

export async function signMessageMedia(path: string): Promise<{ url: string; issuedAt: number } | null> {
  const client = mediaClient();
  if (!client || !path) return null;
  const cached = signedUrlCache.get(path);
  if (cached && isSignedUrlFresh(cached.issuedAt, Date.now())) {
    return cached;
  }
  const signed = await client.storage
    .from('message-media')
    .createSignedUrl(path, SIGNED_URL_TTL_SECONDS);
  if (signed.error || !signed.data?.signedUrl) return null;
  const next = { url: signed.data.signedUrl, issuedAt: Date.now() };
  signedUrlCache.set(path, next);
  return next;
}

export async function sendWhatsAppMedia(input: {
  threadId: string;
  file: File;
  caption: string;
}): Promise<{ ok: boolean; error?: string }> {
  const checked = validateOutboundUpload({
    mimeType: input.file.type,
    byteSize: input.file.size,
  });
  if (!checked.ok) return { ok: false, error: checked.message };

  const client = mediaClient();
  if (!client) return { ok: false, error: 'supabase_unavailable' };

  const bytes = new Uint8Array(await input.file.arrayBuffer());
  const checksum = await sha256Hex(bytes);
  const storagePath = outboundStoragePath(input.threadId, crypto.randomUUID());
  const uploaded = await client.storage.from('message-media').upload(storagePath, bytes, {
    contentType: checked.mimeType,
    upsert: false,
  });
  if (uploaded.error) return { ok: false, error: 'Could not store that file.' };

  const { error } = await client.rpc('admin_whatsapp_send_media', {
    p_thread_id: input.threadId,
    p_kind: checked.kind,
    p_mime: checked.mimeType,
    p_byte_size: input.file.size,
    p_checksum: checksum,
    p_storage_path: storagePath,
    p_caption: input.caption.trim() || null,
  });
  if (error) return { ok: false, error: error.message };
  return { ok: true };
}
