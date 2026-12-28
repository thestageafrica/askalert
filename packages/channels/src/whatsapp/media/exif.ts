/** Drop image metadata segments. Does not decode pixels. */

function concat(parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.length, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.length;
  }
  return out;
}

export function stripJpegMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 4 || bytes[0] !== 0xff || bytes[1] !== 0xd8) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 2)];
  let i = 2;
  while (i + 4 < bytes.length) {
    if (bytes[i] !== 0xff) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    const marker = bytes[i + 1] ?? 0;
    if (marker === 0xd9 || marker === 0xda) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    if (marker === 0xd8 || (marker >= 0xd0 && marker <= 0xd7)) {
      parts.push(bytes.subarray(i, i + 2));
      i += 2;
      continue;
    }
    const length = ((bytes[i + 2] ?? 0) << 8) | (bytes[i + 3] ?? 0);
    if (length < 2 || i + 2 + length > bytes.length) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    const drop = marker === 0xe1 || marker === 0xfe;
    if (!drop) parts.push(bytes.subarray(i, i + 2 + length));
    i += 2 + length;
  }
  if (i < bytes.length) parts.push(bytes.subarray(i));
  return concat(parts);
}

function readUint32(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) << 24) |
    ((bytes[offset + 1] ?? 0) << 16) |
    ((bytes[offset + 2] ?? 0) << 8) |
    (bytes[offset + 3] ?? 0)
  );
}

function chunkType(bytes: Uint8Array, offset: number): string {
  return String.fromCharCode(
    bytes[offset] ?? 0,
    bytes[offset + 1] ?? 0,
    bytes[offset + 2] ?? 0,
    bytes[offset + 3] ?? 0,
  );
}

const PNG_DROP = new Set(['eXIf', 'tEXt', 'iTXt', 'zTXt']);

export function stripPngMetadata(bytes: Uint8Array): Uint8Array {
  const signature = [137, 80, 78, 71, 13, 10, 26, 10];
  if (bytes.length < 8 || signature.some((value, index) => bytes[index] !== value)) return bytes;
  const parts: Uint8Array[] = [bytes.subarray(0, 8)];
  let i = 8;
  while (i + 12 <= bytes.length) {
    const length = readUint32(bytes, i);
    const type = chunkType(bytes, i + 4);
    const chunkEnd = i + 12 + length;
    if (length < 0 || chunkEnd > bytes.length) {
      parts.push(bytes.subarray(i));
      return concat(parts);
    }
    if (!PNG_DROP.has(type)) parts.push(bytes.subarray(i, chunkEnd));
    i = chunkEnd;
    if (type === 'IEND') break;
  }
  return concat(parts);
}

/** Takes the EXIF and XMP chunks out of a WebP, clears their flags and corrects the file length. */
export function stripWebpMetadata(bytes: Uint8Array): Uint8Array {
  if (bytes.length < 12 || chunkType(bytes, 0) !== 'RIFF' || chunkType(bytes, 8) !== 'WEBP') return bytes;
  const parts: Uint8Array[] = [bytes.slice(0, 12)];
  let i = 12;
  while (i + 8 <= bytes.length) {
    const type = chunkType(bytes, i);
    const size = ((bytes[i + 4] ?? 0) | ((bytes[i + 5] ?? 0) << 8) | ((bytes[i + 6] ?? 0) << 16)) + (bytes[i + 7] ?? 0) * 0x1000000;
    const end = Math.min(i + 8 + size + (size % 2), bytes.length);
    if (type !== 'EXIF' && type !== 'XMP ') {
      const chunk = bytes.slice(i, end);
      if (type === 'VP8X' && chunk.length > 8) chunk[8] = (chunk[8] ?? 0) & ~0x0c;
      parts.push(chunk);
    }
    i = end;
  }
  const out = concat(parts);
  new DataView(out.buffer).setUint32(4, out.length - 8, true);
  return out;
}

export function stripImageMetadata(bytes: Uint8Array, mimeType: string): Uint8Array {
  if (mimeType === 'image/jpeg') return stripJpegMetadata(bytes);
  if (mimeType === 'image/png') return stripPngMetadata(bytes);
  if (mimeType === 'image/webp') return stripWebpMetadata(bytes);
  return bytes;
}
