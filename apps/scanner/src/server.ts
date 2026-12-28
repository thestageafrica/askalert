import { createHash, timingSafeEqual } from 'node:crypto';
import { createServer, type IncomingMessage, type Server, type ServerResponse } from 'node:http';
import { ClamdError, pingClamd, scanWithClamd, type ClamdTarget } from './clamd.js';

/** The most any app setting allows for one photo or document: 5 MB. The app keeps its own, lower, limits. */
export const MAX_SCAN_BYTES = 5 * 1024 * 1024;

export type ScannerConfig = {
  /** Shared secret. Callers send it as "Authorization: Bearer <token>". */
  token: string;
  clamd: ClamdTarget;
  maxBytes: number;
  maxConcurrent: number;
  /** Log lines. Never pass file names or file contents. */
  log: (fields: Record<string, string | number | boolean>) => void;
};

function send(res: ServerResponse, status: number, body: Record<string, unknown>): void {
  const text = JSON.stringify(body);
  res.writeHead(status, {
    'content-type': 'application/json',
    'content-length': Buffer.byteLength(text),
    'cache-control': 'no-store',
  });
  res.end(text);
}

function tokenMatches(header: string | undefined, token: string): boolean {
  const match = /^Bearer (.+)$/.exec(header ?? '');
  if (!match?.[1]) return false;
  // Hash first so both sides have the same length.
  const given = createHash('sha256').update(match[1]).digest();
  const wanted = createHash('sha256').update(token).digest();
  return timingSafeEqual(given, wanted);
}

class TooLargeError extends Error {}

function readBody(req: IncomingMessage, maxBytes: number): Promise<Buffer> {
  return new Promise((resolve, reject) => {
    const parts: Buffer[] = [];
    let total = 0;
    req.on('data', (chunk: Buffer) => {
      total += chunk.length;
      if (total > maxBytes) {
        reject(new TooLargeError());
        req.destroy();
        return;
      }
      parts.push(chunk);
    });
    req.on('end', () => resolve(Buffer.concat(parts)));
    req.on('error', (error) => reject(error));
  });
}

export function createScannerServer(config: ScannerConfig): Server {
  let active = 0;

  async function handle(req: IncomingMessage, res: ServerResponse): Promise<void> {
    const path = (req.url ?? '').split('?')[0];

    if (req.method === 'GET' && path === '/health') {
      const up = await pingClamd(config.clamd);
      send(res, up ? 200 : 503, { ok: up, engine: up ? 'up' : 'down' });
      return;
    }

    if (req.method !== 'POST' || path !== '/scan') {
      send(res, 404, { error: 'not_found' });
      return;
    }

    if (!tokenMatches(req.headers.authorization, config.token)) {
      send(res, 401, { error: 'unauthorized' });
      return;
    }

    const declared = Number(req.headers['content-length'] ?? '0');
    if (Number.isFinite(declared) && declared > config.maxBytes) {
      send(res, 413, { error: 'file_too_large' });
      return;
    }

    if (active >= config.maxConcurrent) {
      res.setHeader('retry-after', '5');
      send(res, 503, { error: 'busy' });
      return;
    }

    active += 1;
    const started = Date.now();
    try {
      let body: Buffer;
      try {
        body = await readBody(req, config.maxBytes);
      } catch (error) {
        if (error instanceof TooLargeError) {
          send(res, 413, { error: 'file_too_large' });
          return;
        }
        throw error;
      }
      if (body.length === 0) {
        send(res, 400, { error: 'empty_file' });
        return;
      }

      try {
        const result = await scanWithClamd(config.clamd, body);
        config.log({
          event: 'scan',
          bytes: body.length,
          clean: result.clean,
          ms: Date.now() - started,
        });
        send(res, 200, {
          clean: result.clean,
          engine: 'clamav',
          ...(result.signature ? { signature: result.signature } : {}),
        });
      } catch (error) {
        const code = error instanceof ClamdError ? error.code : 'engine_error';
        config.log({ event: 'scan_failed', code, bytes: body.length, ms: Date.now() - started });
        send(res, 503, { error: code });
      }
    } finally {
      active -= 1;
    }
  }

  return createServer((req, res) => {
    void handle(req, res).catch(() => {
      if (!res.headersSent) {
        send(res, 500, { error: 'server_error' });
      }
    });
  });
}
