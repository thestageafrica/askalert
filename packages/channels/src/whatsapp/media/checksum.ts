function toArrayBuffer(bytes: Uint8Array): ArrayBuffer {
  const copy = new ArrayBuffer(bytes.byteLength);
  new Uint8Array(copy).set(bytes);
  return copy;
}

export async function sha256Hex(bytes: Uint8Array): Promise<string> {
  const digest = await crypto.subtle.digest('SHA-256', toArrayBuffer(bytes));
  return [...new Uint8Array(digest)].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

function bytesToHex(bytes: Uint8Array): string {
  return [...bytes].map((byte) => byte.toString(16).padStart(2, '0')).join('');
}

/** WhatsApp sends sha256 as base64. Tests may pass hex. Empty hint means unchecked. */
export function checksumMatches(actualHex: string, hint: string | undefined): boolean {
  const raw = (hint ?? '').trim();
  if (!raw) return true;
  if (raw.toLowerCase() === actualHex) return true;
  try {
    const decoded = Uint8Array.from(atob(raw), (char) => char.charCodeAt(0));
    return bytesToHex(decoded) === actualHex;
  } catch {
    return false;
  }
}
