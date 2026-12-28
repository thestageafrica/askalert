/** Server-side checks on an uploaded chat photo: what it really is, and no location or camera data kept. */

export type PhotoKind = 'jpeg' | 'png' | 'webp';

export function photoKind(bytes: Uint8Array): PhotoKind | null {
  const starts = (at: number, want: number[]) => want.every((byte, i) => bytes[at + i] === byte);
  if (starts(0, [0xff, 0xd8, 0xff])) return 'jpeg';
  if (starts(0, [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a])) return 'png';
  if (starts(0, [0x52, 0x49, 0x46, 0x46]) && starts(8, [0x57, 0x45, 0x42, 0x50])) return 'webp';
  return null;
}

/**
 * A JPEG without its EXIF, XMP and comment segments (APP1, APP13, COM). Returns the input itself when there
 * was nothing to take out, and null when the file is not a JPEG this can read to the end of its headers.
 */
export function stripJpegMetadata(bytes: Uint8Array): Uint8Array | null {
  if (photoKind(bytes) !== 'jpeg') return null;
  const keep: Uint8Array[] = [bytes.subarray(0, 2)];
  let at = 2;
  let removed = false;
  while (at + 4 <= bytes.length) {
    if (bytes[at] !== 0xff) return null;
    const marker = bytes[at + 1]!;
    // Start of scan: the picture itself follows.
    if (marker === 0xda) {
      keep.push(bytes.subarray(at));
      if (!removed) return bytes;
      const out = new Uint8Array(keep.reduce((n, part) => n + part.length, 0));
      let into = 0;
      for (const part of keep) {
        out.set(part, into);
        into += part.length;
      }
      return out;
    }
    const length = (bytes[at + 2]! << 8) | bytes[at + 3]!;
    if (length < 2 || at + 2 + length > bytes.length) return null;
    if (marker === 0xe1 || marker === 0xed || marker === 0xfe) removed = true;
    else keep.push(bytes.subarray(at, at + 2 + length));
    at += 2 + length;
  }
  return null;
}
