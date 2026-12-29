/**
 * A photo or voice note for a buyer and vendor chat. The file is taken from Meta, read by its content, cleaned and put in
 * the private chat bucket; the database then writes the message and charges the sender. A second step scans it, looks for
 * a QR code or writes down what was said, and only then is the other side told. Nothing here logs names, text or paths.
 */
import type { GraphClientOptions } from '../http';
import { checksumMatches, sha256Hex } from './checksum';
import { downloadWhatsAppMedia } from './download';
import { stripImageMetadata } from './exif';
import { looksExecutable, type MediaConfig } from './policy';

export type ChatMediaKind = 'image' | 'voice';

const EXT: Record<string, string> = {
  'image/jpeg': 'jpg', 'image/png': 'png', 'image/webp': 'webp',
  'audio/ogg': 'ogg', 'audio/mpeg': 'mp3', 'audio/mp4': 'm4a', 'audio/aac': 'aac', 'audio/amr': 'amr', 'audio/webm': 'webm',
};

/** What the file really is, from its first bytes. The name and the type Meta gives are not used. */
export function sniffChatMedia(bytes: Uint8Array): { kind: ChatMediaKind; mimeType: string } | null {
  const at = (offset: number, text: string) => [...text].every((char, i) => bytes[offset + i] === char.charCodeAt(0));
  const image = (mimeType: string) => ({ kind: 'image' as const, mimeType });
  const voice = (mimeType: string) => ({ kind: 'voice' as const, mimeType });
  if (bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff) return image('image/jpeg');
  if (bytes[0] === 0x89 && at(1, 'PNG\r\n')) return image('image/png');
  if (at(0, 'RIFF') && at(8, 'WEBP')) return image('image/webp');
  if (at(0, 'OggS')) return voice('audio/ogg');
  // What Chrome and Android record in the app.
  if (bytes[0] === 0x1a && bytes[1] === 0x45 && bytes[2] === 0xdf && bytes[3] === 0xa3) return voice('audio/webm');
  if (at(0, '#!AMR')) return voice('audio/amr');
  if (at(4, 'ftypM4A') || at(4, 'ftypmp42') || at(4, 'ftypisom')) return voice('audio/mp4');
  if (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xf6) === 0xf0) return voice('audio/aac');
  if (at(0, 'ID3') || (bytes[0] === 0xff && ((bytes[1] ?? 0) & 0xe0) === 0xe0)) return voice('audio/mpeg');
  return null;
}

/** Length of an Ogg Opus voice note (what WhatsApp records), from its last page. Null for any other file. */
export function oggSeconds(bytes: Uint8Array): number | null {
  for (let i = bytes.length - 14; i >= 0; i -= 1) {
    if (bytes[i] === 0x4f && bytes[i + 1] === 0x67 && bytes[i + 2] === 0x67 && bytes[i + 3] === 0x53) {
      const view = new DataView(bytes.buffer, bytes.byteOffset + i + 6, 8);
      return Math.ceil((view.getUint32(4, true) * 0x100000000 + view.getUint32(0, true)) / 48000);
    }
  }
  return null;
}

export type ChatMediaStored = { status: 'stored' | 'refused' | 'duplicate'; reason?: string; units?: number; filtered?: boolean };

export type ReceiveChatMediaRuntime = {
  graph: GraphClientOptions;
  config: MediaConfig;
  allowed(identityId: string): Promise<boolean>;
  put(path: string, bytes: Uint8Array, mimeType: string): Promise<void>;
  remove(path: string): Promise<void>;
  store(row: {
    identityId: string; conversationId: string; kind: ChatMediaKind; wamid: string; id: string; path: string;
    mimeType: string; caption: string | null; seconds: number | null;
  }): Promise<ChatMediaStored>;
};

export type ReceiveChatMediaInput = {
  identityId: string;
  conversationId: string;
  kind: ChatMediaKind;
  wamid: string;
  graphMediaId: string;
  sha256Hint?: string;
  caption: string | null;
  maxSeconds: number;
};

export async function receiveChatMedia(runtime: ReceiveChatMediaRuntime, input: ReceiveChatMediaInput): Promise<ChatMediaStored> {
  const refused = (reason: string): ChatMediaStored => ({ status: 'refused', reason });
  if (!(await runtime.allowed(input.identityId))) return refused('too_fast');
  const maxBytes = input.kind === 'image' ? runtime.config.maxImageBytes : runtime.config.maxAudioBytes;
  const fetchOnce = () =>
    downloadWhatsAppMedia(runtime.graph, {
      mediaId: input.graphMediaId,
      maxBytes,
      timeoutMs: runtime.config.downloadTimeoutMs,
      allowMime: (mime) => mime.startsWith(input.kind === 'image' ? 'image/' : 'audio/'),
    });
  let file = await fetchOnce();
  if (!file.ok && file.retryable) file = await fetchOnce();
  if (!file.ok) return refused(file.code === 'oversize' ? 'too_large' : file.code === 'disallowed' ? 'wrong_type' : 'failed');
  if (file.byteSize > maxBytes) return refused('too_large');
  const real = looksExecutable(file.bytes) ? null : sniffChatMedia(file.bytes);
  if (!real || real.kind !== input.kind) return refused('wrong_type');
  if (!checksumMatches(await sha256Hex(file.bytes), input.sha256Hint || file.sha256)) return refused('failed');
  const seconds = real.kind === 'voice' ? oggSeconds(file.bytes) : null;
  if (seconds !== null && seconds > input.maxSeconds) return refused('too_long');

  const id = crypto.randomUUID();
  const path = `${input.conversationId}/${id}.${EXT[real.mimeType]}`;
  await runtime.put(path, real.kind === 'image' ? stripImageMetadata(file.bytes, real.mimeType) : file.bytes, real.mimeType);
  let stored: ChatMediaStored;
  try {
    stored = await runtime.store({
      identityId: input.identityId, conversationId: input.conversationId, kind: input.kind, wamid: input.wamid,
      id, path, mimeType: real.mimeType, caption: input.caption, seconds,
    });
  } catch (error) {
    await runtime.remove(path);
    throw error;
  }
  if (stored.status !== 'stored') await runtime.remove(path);
  return stored;
}

/** What a picture shows. Null means nobody looked, which is never the same as "nothing there". */
export type ImageFindings = {
  hasQr: boolean | null;
  textFlagged: boolean | null;
  /** The picture drawn again from its pixels, and its small copy, when the service did that. */
  redrawn?: { bytes: Uint8Array; mimeType: string };
  thumb?: Uint8Array;
};
export interface ImageInspector {
  inspect(input: { bytes: Uint8Array; mimeType: string; readText: boolean }): Promise<ImageFindings>;
}

/** For when no service is set up: nobody looked, so the photo waits for staff. */
export function createNullImageInspector(): ImageInspector {
  return { inspect: async () => ({ hasQr: null, textFlagged: null }) };
}

export type ChatCheck = {
  status: 'clean' | 'rejected' | 'not_scanned';
  reason?: string;
  hasQr?: boolean | null;
  textFlagged?: boolean | null;
  transcript?: string | null;
  seconds?: number | null;
};

export type CheckChatMediaDeps = {
  load(): Promise<Uint8Array>;
  save(bytes: Uint8Array, mimeType: string): Promise<void>;
  /** The stored file is now the copy we drew, and this is its size. */
  savedCopy?(bytes: number): Promise<void>;
  saveThumb?(bytes: Uint8Array): Promise<void>;
  /** True or false from the scanner; null when it cannot answer. */
  scan(bytes: Uint8Array): Promise<boolean | null>;
  inspector: ImageInspector;
  transcribe(bytes: Uint8Array, mimeType: string): Promise<{ text: string | null; seconds: number | null }>;
};

export async function checkChatMedia(
  deps: CheckChatMediaDeps,
  item: { kind: ChatMediaKind; mimeType: string | null; maxSeconds: number; readText: boolean },
): Promise<ChatCheck> {
  let bytes = await deps.load();
  const real = looksExecutable(bytes) ? null : sniffChatMedia(bytes);
  if (!real || real.kind !== item.kind || (item.mimeType && item.mimeType !== real.mimeType)) return { status: 'rejected', reason: 'wrong_type' };
  if (item.kind === 'image') {
    const clean = stripImageMetadata(bytes, real.mimeType);
    if (clean.length !== bytes.length) {
      await deps.save(clean, real.mimeType);
      bytes = clean;
    }
  }
  const safe = await deps.scan(bytes);
  if (safe === null) return { status: 'not_scanned' };
  if (!safe) return { status: 'rejected', reason: 'unsafe_file' };
  if (item.kind === 'image') {
    const found = await deps.inspector.inspect({ bytes, mimeType: real.mimeType, readText: item.readText });
    // Drawn as another type: not the file that was checked, so nobody has looked at this one.
    if (found.redrawn && real.mimeType !== found.redrawn.mimeType) return { status: 'clean', hasQr: null, textFlagged: found.textFlagged };
    if (found.redrawn) {
      await deps.save(found.redrawn.bytes, found.redrawn.mimeType);
      await deps.savedCopy?.(found.redrawn.bytes.length);
    }
    if (found.thumb) await deps.saveThumb?.(found.thumb);
    return { status: 'clean', hasQr: found.hasQr, textFlagged: found.textFlagged };
  }
  const known = oggSeconds(bytes);
  if (known !== null && known > item.maxSeconds) return { status: 'rejected', reason: 'too_long', seconds: known };
  const spoken = await deps.transcribe(bytes, real.mimeType);
  const seconds = known ?? (spoken.seconds === null ? null : Math.ceil(spoken.seconds));
  if (seconds !== null && seconds > item.maxSeconds) return { status: 'rejected', reason: 'too_long', seconds };
  return { status: 'clean', transcript: spoken.text, seconds };
}
