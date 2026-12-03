import { connect, type Socket } from 'node:net';

/**
 * Minimal clamd client. It speaks the INSTREAM protocol over TCP:
 * "zINSTREAM\0", then chunks of [4-byte big-endian length][data], then four zero bytes.
 * No npm packages.
 */

export type ClamdResult = { clean: boolean; signature: string | null };

export type ClamdErrorCode = 'engine_down' | 'engine_timeout' | 'engine_error';

export class ClamdError extends Error {
  readonly code: ClamdErrorCode;

  constructor(code: ClamdErrorCode) {
    super(code);
    this.name = 'ClamdError';
    this.code = code;
  }
}

export type ClamdTarget = { host: string; port: number; timeoutMs: number };

const CHUNK_BYTES = 64 * 1024;

function exchange(target: ClamdTarget, write: (socket: Socket) => void): Promise<string> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let settled = false;
    const socket = connect({ host: target.host, port: target.port });

    const fail = (code: ClamdErrorCode): void => {
      if (settled) return;
      settled = true;
      socket.destroy();
      reject(new ClamdError(code));
    };

    socket.setTimeout(target.timeoutMs, () => fail('engine_timeout'));
    socket.on('error', () => fail('engine_down'));
    socket.on('connect', () => write(socket));
    socket.on('data', (chunk: Buffer) => parts.push(chunk));
    socket.on('close', () => {
      if (settled) return;
      settled = true;
      resolve(Buffer.concat(parts).toString('utf8').replace(/\0/g, '').trim());
    });
  });
}

/** Read a clamd reply line. Throws when clamd reports an error. */
export function parseClamdReply(reply: string): ClamdResult {
  if (/^stream:\s*OK$/i.test(reply)) {
    return { clean: true, signature: null };
  }
  const found = /^stream:\s*(.+?)\s+FOUND$/i.exec(reply);
  if (found?.[1]) {
    // Keep only characters that signature names use.
    const signature = found[1].replace(/[^A-Za-z0-9._\-/:]/g, '').slice(0, 100);
    return { clean: false, signature: signature.length > 0 ? signature : 'unknown' };
  }
  throw new ClamdError('engine_error');
}

export async function scanWithClamd(target: ClamdTarget, bytes: Uint8Array): Promise<ClamdResult> {
  const reply = await exchange(target, (socket) => {
    socket.write('zINSTREAM\0');
    for (let offset = 0; offset < bytes.length; offset += CHUNK_BYTES) {
      const chunk = bytes.subarray(offset, offset + CHUNK_BYTES);
      const size = Buffer.alloc(4);
      size.writeUInt32BE(chunk.length, 0);
      socket.write(size);
      socket.write(chunk);
    }
    socket.write(Buffer.alloc(4));
  });
  return parseClamdReply(reply);
}

/** True when clamd answers PING with PONG. */
export async function pingClamd(target: ClamdTarget): Promise<boolean> {
  try {
    const reply = await exchange(target, (socket) => {
      socket.write('zPING\0');
    });
    return reply === 'PONG';
  } catch {
    return false;
  }
}
