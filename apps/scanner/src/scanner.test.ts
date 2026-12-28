import { createServer, type Server as NetServer } from 'node:net';
import type { AddressInfo } from 'node:net';
import type { Server as HttpServer } from 'node:http';
import { afterEach, beforeEach, describe, expect, it } from 'vitest';
import { ClamdError, parseClamdReply, pingClamd, scanWithClamd, type ClamdTarget } from './clamd.js';
import { loadConfig } from './config.js';
import { PhotoError, type PhotoResult } from './photo.js';
import { MAX_SCAN_BYTES, createScannerServer } from './server.js';

const EICAR = 'X5O!P%@AP[4\\PZX54(P^)7CC)7}$EICAR-STANDARD-ANTIVIRUS-TEST-FILE!$H+H*';
const TOKEN = 'test-token-test-token-test-token';

/**
 * A stand-in for clamd. It speaks the real INSTREAM and PING protocol.
 * It flags any stream that contains the EICAR test string.
 */
function startFakeClamd(options: { mode?: 'normal' | 'error' | 'silent' } = {}): Promise<{
  server: NetServer;
  target: ClamdTarget;
}> {
  const mode = options.mode ?? 'normal';
  return new Promise((resolve) => {
    const server = createServer((socket) => {
      let buffer = Buffer.alloc(0);
      socket.on('error', () => undefined);
      socket.on('data', (chunk: Buffer) => {
        buffer = Buffer.concat([buffer, chunk]);
        if (mode === 'silent') return;

        if (buffer.subarray(0, 6).toString() === 'zPING\0'.slice(0, 6) && buffer.length >= 6) {
          socket.end('PONG\0');
          return;
        }

        const header = 'zINSTREAM\0';
        if (buffer.length < header.length || buffer.subarray(0, header.length).toString() !== header) {
          return;
        }
        let offset = header.length;
        const payload: Buffer[] = [];
        while (offset + 4 <= buffer.length) {
          const size = buffer.readUInt32BE(offset);
          offset += 4;
          if (size === 0) {
            if (mode === 'error') {
              socket.end('INSTREAM size limit exceeded. ERROR\0');
              return;
            }
            const text = Buffer.concat(payload).toString('latin1');
            socket.end(
              text.includes(EICAR) ? 'stream: Eicar-Test-Signature FOUND\0' : 'stream: OK\0',
            );
            return;
          }
          if (offset + size > buffer.length) return;
          payload.push(buffer.subarray(offset, offset + size));
          offset += size;
        }
      });
    });
    server.listen(0, '127.0.0.1', () => {
      const { port } = server.address() as AddressInfo;
      resolve({ server, target: { host: '127.0.0.1', port, timeoutMs: 2000 } });
    });
  });
}

function closeNet(server: NetServer): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
  });
}

function closeHttp(server: HttpServer): Promise<void> {
  return new Promise((resolve) => {
    server.close(() => resolve());
    server.closeAllConnections();
  });
}

describe('parseClamdReply', () => {
  it('reads OK as clean', () => {
    expect(parseClamdReply('stream: OK')).toEqual({ clean: true, signature: null });
  });

  it('reads FOUND with the signature name', () => {
    expect(parseClamdReply('stream: Win.Test.EICAR_HDB-1 FOUND')).toEqual({
      clean: false,
      signature: 'Win.Test.EICAR_HDB-1',
    });
  });

  it('never treats an error or an unknown reply as clean', () => {
    expect(() => parseClamdReply('INSTREAM size limit exceeded. ERROR')).toThrow(ClamdError);
    expect(() => parseClamdReply('')).toThrow(ClamdError);
    expect(() => parseClamdReply('stream: OK extra FOUND ERROR')).toThrow(ClamdError);
  });
});

describe('scanWithClamd', () => {
  let fake: { server: NetServer; target: ClamdTarget } | null = null;

  afterEach(async () => {
    if (fake) await closeNet(fake.server);
    fake = null;
  });

  it('says a normal file is clean', async () => {
    fake = await startFakeClamd();
    const bytes = new Uint8Array(200_000).fill(7);
    expect(await scanWithClamd(fake.target, bytes)).toEqual({ clean: true, signature: null });
  });

  it('flags the EICAR test file', async () => {
    fake = await startFakeClamd();
    const result = await scanWithClamd(fake.target, new TextEncoder().encode(EICAR));
    expect(result).toEqual({ clean: false, signature: 'Eicar-Test-Signature' });
  });

  it('reports a dead engine as engine_down', async () => {
    fake = await startFakeClamd();
    const target = { ...fake.target };
    await closeNet(fake.server);
    fake = null;
    await expect(scanWithClamd(target, new Uint8Array([1]))).rejects.toMatchObject({
      code: 'engine_down',
    });
  });

  it('reports a silent engine as a timeout', async () => {
    fake = await startFakeClamd({ mode: 'silent' });
    const target = { ...fake.target, timeoutMs: 100 };
    await expect(scanWithClamd(target, new Uint8Array([1]))).rejects.toMatchObject({
      code: 'engine_timeout',
    });
  });

  it('reports an engine error and does not say clean', async () => {
    fake = await startFakeClamd({ mode: 'error' });
    await expect(scanWithClamd(fake.target, new Uint8Array([1]))).rejects.toMatchObject({
      code: 'engine_error',
    });
  });

  it('answers PING', async () => {
    fake = await startFakeClamd();
    expect(await pingClamd(fake.target)).toBe(true);
  });
});

describe('scanner http server', () => {
  let fake: { server: NetServer; target: ClamdTarget };
  let http: HttpServer;
  let base = '';
  const logs: Array<Record<string, string | number | boolean>> = [];

  async function start(clamd: ClamdTarget, maxConcurrent = 2, photo?: () => Promise<PhotoResult>): Promise<void> {
    http = createScannerServer({
      token: TOKEN,
      clamd,
      maxBytes: MAX_SCAN_BYTES,
      maxConcurrent,
      log: (fields) => logs.push(fields),
      ...(photo ? { photo } : {}),
    });
    await new Promise<void>((resolve) => http.listen(0, '127.0.0.1', resolve));
    base = `http://127.0.0.1:${(http.address() as AddressInfo).port}`;
  }

  beforeEach(async () => {
    logs.length = 0;
    fake = await startFakeClamd();
    await start(fake.target);
  });

  afterEach(async () => {
    await closeHttp(http);
    await closeNet(fake.server);
  });

  const auth = { authorization: `Bearer ${TOKEN}` };

  it('rejects a call with no token or the wrong token', async () => {
    const none = await fetch(`${base}/scan`, { method: 'POST', body: new Uint8Array([1]) });
    expect(none.status).toBe(401);
    const wrong = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: { authorization: 'Bearer nope' },
      body: new Uint8Array([1]),
    });
    expect(wrong.status).toBe(401);
  });

  it('scans a clean file', async () => {
    const res = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: auth,
      body: new Uint8Array(5000).fill(1),
    });
    expect(res.status).toBe(200);
    expect(await res.json()).toEqual({ clean: true, engine: 'clamav' });
  });

  it('flags the EICAR test file and logs no file content', async () => {
    const res = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: auth,
      body: new TextEncoder().encode(EICAR),
    });
    expect(await res.json()).toEqual({
      clean: false,
      engine: 'clamav',
      signature: 'Eicar-Test-Signature',
    });
    expect(JSON.stringify(logs)).not.toContain('EICAR-STANDARD');
  });

  it('refuses a file over the limit', async () => {
    const res = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: auth,
      body: new Uint8Array(MAX_SCAN_BYTES + 1),
    });
    expect(res.status).toBe(413);
  });

  it('refuses an empty file', async () => {
    const res = await fetch(`${base}/scan`, { method: 'POST', headers: auth, body: new Uint8Array() });
    expect(res.status).toBe(400);
  });

  it('returns a photo drawn again, and an error instead of "no QR code" when that fails', async () => {
    const post = () => fetch(`${base}/photo`, { method: 'POST', headers: auth, body: new Uint8Array([1, 2]) });
    await closeHttp(http);
    await start(fake.target, 2, async () => ({ mimeType: 'image/png', image: new Uint8Array([7]), thumb: new Uint8Array([8]), hasQr: true }));
    expect(await (await post()).json()).toEqual({ mime: 'image/png', image: 'Bw==', thumb: 'CA==', qr: true });
    expect((await fetch(`${base}/photo`, { method: 'POST', body: new Uint8Array([1]) })).status).toBe(401);
    await closeHttp(http);
    await start(fake.target, 2, async () => { throw new PhotoError('photo_timeout'); });
    const failed = await post();
    expect([failed.status, await failed.json()]).toEqual([422, { error: 'photo_timeout' }]);
  });

  it('answers 503 when the engine is down, not "clean"', async () => {
    const target = { ...fake.target };
    await closeNet(fake.server);
    await closeHttp(http);
    await start(target);
    fake = { server: createServer(), target };
    const res = await fetch(`${base}/scan`, {
      method: 'POST',
      headers: auth,
      body: new Uint8Array([1, 2, 3]),
    });
    expect(res.status).toBe(503);
    expect(await res.json()).toEqual({ error: 'engine_down' });
  });

  it('reports health from the engine', async () => {
    const up = await fetch(`${base}/health`);
    expect(up.status).toBe(200);
  });

  it('returns 404 for other paths', async () => {
    const res = await fetch(`${base}/other`);
    expect(res.status).toBe(404);
  });
});

describe('loadConfig', () => {
  const log = (): void => undefined;

  it('needs a long token', () => {
    expect(loadConfig({ SCANNER_TOKEN: 'short' }, log)).toEqual({
      ok: false,
      error: 'SCANNER_TOKEN must be at least 24 characters.',
    });
  });

  it('uses safe defaults', () => {
    const result = loadConfig({ SCANNER_TOKEN: TOKEN }, log);
    expect(result.ok).toBe(true);
    if (result.ok) {
      expect(result.port).toBe(8080);
      expect(result.scanner.clamd).toMatchObject({ host: '127.0.0.1', port: 3310 });
      expect(result.scanner.maxBytes).toBe(5 * 1024 * 1024);
    }
  });

  it('rejects a bad port', () => {
    const result = loadConfig({ SCANNER_TOKEN: TOKEN, PORT: 'abc' }, log);
    expect(result.ok).toBe(false);
  });
});
