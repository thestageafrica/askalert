import {
  VENDOR_DOCUMENT_MAX_BYTES,
  sniffDocumentMime,
  type VendorDocumentMime,
} from '@askalert/db';
import { appLimit } from '../app/app-limits';

/** A file that passed every check on the device and is ready to upload. */
export type PreparedDocument = {
  blob: Blob;
  mime: VendorDocumentMime;
  bytes: number;
  sha256: string;
  fileName: string;
};

const TYPE_ERROR = 'Use a JPEG, PNG, WebP or PDF file.';
/** Used when the limit cannot be read; the server checks it again. */
const maxMb = () => appLimit('vendor_document_mb') ?? VENDOR_DOCUMENT_MAX_BYTES / 1024 / 1024;
const maxBytes = () => maxMb() * 1024 * 1024;
const PHOTO_INPUT_ERROR = 'That photo is too large to read. Take a new photo.';
/** Phone photos are often 5 to 12 MB. We shrink them, so allow a bigger starting file. */
const MAX_IMAGE_INPUT_BYTES = 15 * 1024 * 1024;
const MAX_FILE_NAME_LENGTH = 120;

export async function sha256Hex(data: ArrayBuffer): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', data);
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

async function readType(blob: Blob): Promise<VendorDocumentMime | null> {
  return sniffDocumentMime(new Uint8Array(await blob.slice(0, 16).arrayBuffer()));
}

/**
 * Check the file by its content, shrink photos, and fingerprint the result.
 * The file name and the type the browser reports are not trusted.
 */
export async function prepareVendorDocument(
  file: File,
): Promise<{ ok: true; prepared: PreparedDocument } | { ok: false; error: string }> {
  const detected = await readType(file);
  if (!detected) {
    return { ok: false, error: TYPE_ERROR };
  }

  let blob: Blob = file;
  let mime: VendorDocumentMime = detected;

  if (detected === 'application/pdf') {
    if (file.size > maxBytes()) {
      return { ok: false, error: `That file is over ${maxMb()} MB. Choose a smaller file, or take a photo of the page.` };
    }
  } else {
    if (file.size > MAX_IMAGE_INPUT_BYTES) {
      return { ok: false, error: PHOTO_INPUT_ERROR };
    }
    const compressed = await compressImage(file, detected);
    if (!compressed.ok) {
      return compressed;
    }
    blob = compressed.blob;
  }

  if (blob.size < 1 || blob.size > maxBytes()) {
    return { ok: false, error: detected === 'application/pdf'
      ? `That file is over ${maxMb()} MB. Choose a smaller file, or take a photo of the page.`
      : `That photo is still over ${maxMb()} MB after shrinking. Try another photo.` };
  }

  // Some browsers cannot write WebP and fall back to PNG, so read the type again.
  const final = await readType(blob);
  if (!final) {
    return { ok: false, error: TYPE_ERROR };
  }
  mime = final;

  return {
    ok: true,
    prepared: {
      blob,
      mime,
      bytes: blob.size,
      sha256: await sha256Hex(await blob.arrayBuffer()),
      fileName: file.name.slice(0, MAX_FILE_NAME_LENGTH),
    },
  };
}

async function compressImage(
  file: File,
  mime: VendorDocumentMime,
): Promise<{ ok: true; blob: Blob } | { ok: false; error: string }> {
  const failed = { ok: false, error: 'Could not shrink that photo. Try another one.' } as const;
  try {
    const bitmap = await createImageBitmap(file);
    let last: Blob | null = null;
    // First try the original type. If the file is still too big, switch to JPEG and shrink more.
    const attempts: ReadonlyArray<{ edge: number; quality: number; keepType: boolean }> = [
      { edge: 1600, quality: 0.82, keepType: true },
      { edge: 1600, quality: 0.7, keepType: false },
      { edge: 1200, quality: 0.7, keepType: false },
      { edge: 1000, quality: 0.6, keepType: false },
    ];
    for (const attempt of attempts) {
      const scale = Math.min(1, attempt.edge / Math.max(bitmap.width, bitmap.height));
      const width = Math.max(1, Math.round(bitmap.width * scale));
      const height = Math.max(1, Math.round(bitmap.height * scale));
      const canvas = document.createElement('canvas');
      canvas.width = width;
      canvas.height = height;
      const ctx = canvas.getContext('2d');
      if (!ctx) {
        bitmap.close();
        return failed;
      }
      const outMime: VendorDocumentMime =
        attempt.keepType && (mime === 'image/png' || mime === 'image/webp') ? mime : 'image/jpeg';
      if (outMime === 'image/jpeg') {
        // JPEG has no see-through pixels. Paint white first.
        ctx.fillStyle = 'white';
        ctx.fillRect(0, 0, width, height);
      }
      ctx.drawImage(bitmap, 0, 0, width, height);
      const blob = await new Promise<Blob | null>((resolve) =>
        canvas.toBlob(resolve, outMime, outMime === 'image/jpeg' ? attempt.quality : 0.9),
      );
      if (!blob) {
        bitmap.close();
        return failed;
      }
      last = blob;
      if (blob.size <= maxBytes()) {
        break;
      }
    }
    bitmap.close();
    return last ? { ok: true, blob: last } : failed;
  } catch {
    return { ok: false, error: 'Could not read that photo. Try another one.' };
  }
}
