import { describe, expect, it, vi } from 'vitest';
import {
  ScannerError,
  callVendorScanner,
  drawPhoto,
  runVendorDocumentScan,
  type ScanDeps,
  type ScanDocumentRow,
} from './vendor-document-scan';
import { SCANNER_MAX_BYTES, documentScanDetail } from './vendor-documents';

const ENDPOINT = { url: 'https://scanner.example.test/', token: 'test-token' };
const NOW = new Date('2026-12-02T10:00:00.000Z');

function makeDoc(overrides: Partial<ScanDocumentRow> = {}): ScanDocumentRow {
  return { id: 'doc-1', status: 'uploaded', bytes: 1000, storagePath: 'p/a/b.pdf', ...overrides };
}

function makeDeps(overrides: Partial<ScanDeps> = {}) {
  const deps: ScanDeps = {
    loadDocument: vi.fn(async () => makeDoc()),
    loadEndpoint: vi.fn(async () => ENDPOINT),
    markScanning: vi.fn(async () => undefined),
    download: vi.fn(async () => new Uint8Array([1, 2, 3])),
    scan: vi.fn(async () => ({ clean: true, engine: 'clamav', signature: null })),
    recordResult: vi.fn(async () => undefined),
    recordNotScanned: vi.fn(async () => undefined),
    now: () => NOW,
    ...overrides,
  };
  return deps;
}

const FIRST = { number: 1, max: 5 };
const LAST = { number: 5, max: 5 };

describe('runVendorDocumentScan', () => {
  it('marks a file clean only when the scanner says clean', async () => {
    const deps = makeDeps();
    const outcome = await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(outcome).toEqual({ state: 'clean' });
    expect(deps.markScanning).toHaveBeenCalledWith('doc-1');
    expect(deps.recordResult).toHaveBeenCalledWith('doc-1', 'clean', {
      engine: 'clamav',
      scanned_at: NOW.toISOString(),
    });
    expect(deps.recordNotScanned).not.toHaveBeenCalled();
  });

  it('rejects a file the scanner flags and keeps the signature', async () => {
    const deps = makeDeps({
      scan: vi.fn(async () => ({ clean: false, engine: 'clamav', signature: 'Eicar-Test-Signature' })),
    });
    const outcome = await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(outcome).toEqual({ state: 'rejected' });
    expect(deps.recordResult).toHaveBeenCalledWith(
      'doc-1',
      'rejected',
      expect.objectContaining({ signature: 'Eicar-Test-Signature' }),
    );
  });

  it('does not pretend a file is clean when no scanner is set up', async () => {
    const deps = makeDeps({ loadEndpoint: vi.fn(async () => null) });
    const outcome = await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(outcome).toEqual({ state: 'not_scanned', reason: 'scanner_not_set_up' });
    expect(deps.recordNotScanned).toHaveBeenCalledWith('doc-1', 'scanner_not_set_up');
    expect(deps.recordResult).not.toHaveBeenCalled();
    expect(deps.scan).not.toHaveBeenCalled();
  });

  it('asks for a retry when the scanner is down and attempts are left', async () => {
    const deps = makeDeps({
      scan: vi.fn(async () => {
        throw new ScannerError('scanner_unreachable');
      }),
    });
    const outcome = await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(outcome).toEqual({ state: 'retry', reason: 'scanner_unreachable' });
    expect(deps.recordNotScanned).not.toHaveBeenCalled();
    expect(deps.recordResult).not.toHaveBeenCalled();
  });

  it('gives up with a reason on the last attempt, never marks clean', async () => {
    const deps = makeDeps({
      scan: vi.fn(async () => {
        throw new ScannerError('scanner_timeout');
      }),
    });
    const outcome = await runVendorDocumentScan(deps, 'doc-1', LAST);
    expect(outcome).toEqual({ state: 'not_scanned', reason: 'scanner_timeout' });
    expect(deps.recordNotScanned).toHaveBeenCalledWith('doc-1', 'scanner_timeout');
    expect(deps.recordResult).not.toHaveBeenCalled();
  });

  it('treats an unexpected error as a scanner error', async () => {
    const deps = makeDeps({
      download: vi.fn(async () => {
        throw new Error('boom');
      }),
    });
    const outcome = await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(outcome).toEqual({ state: 'retry', reason: 'scanner_error' });
  });

  it('does not retry a file that is too big for the scanner', async () => {
    const deps = makeDeps({
      loadDocument: vi.fn(async () => makeDoc({ bytes: SCANNER_MAX_BYTES + 1 })),
    });
    const outcome = await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(outcome).toEqual({ state: 'not_scanned', reason: 'file_too_large' });
    expect(deps.scan).not.toHaveBeenCalled();
  });

  it('records a missing file as not scanned', async () => {
    const deps = makeDeps({ download: vi.fn(async () => null) });
    const outcome = await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(outcome).toEqual({ state: 'not_scanned', reason: 'file_missing' });
  });

  it('skips a file that is already scanned or gone', async () => {
    const done = makeDeps({ loadDocument: vi.fn(async () => makeDoc({ status: 'clean' })) });
    expect(await runVendorDocumentScan(done, 'doc-1', FIRST)).toEqual({
      state: 'skipped',
      why: 'already_done',
    });
    const gone = makeDeps({ loadDocument: vi.fn(async () => null) });
    expect(await runVendorDocumentScan(gone, 'doc-1', FIRST)).toEqual({
      state: 'skipped',
      why: 'no_document',
    });
    expect(done.scan).not.toHaveBeenCalled();
  });

  it('does not set scanning again for a file already scanning', async () => {
    const deps = makeDeps({ loadDocument: vi.fn(async () => makeDoc({ status: 'scanning' })) });
    await runVendorDocumentScan(deps, 'doc-1', FIRST);
    expect(deps.markScanning).not.toHaveBeenCalled();
  });
});

function reply(status: number, body: unknown): typeof fetch {
  return vi.fn(async () => new Response(JSON.stringify(body), { status })) as unknown as typeof fetch;
}

describe('callVendorScanner', () => {
  const bytes = new Uint8Array([9, 9, 9]);

  it('sends the bytes with the bearer token and reads the answer', async () => {
    const fetchFn = reply(200, { clean: true, engine: 'clamav' });
    const result = await callVendorScanner({ endpoint: ENDPOINT, bytes, fetchFn, timeoutMs: 1000 });
    expect(result).toEqual({ clean: true, engine: 'clamav', signature: null });
    const [url, init] = (fetchFn as unknown as ReturnType<typeof vi.fn>).mock.calls[0] as [
      string,
      RequestInit,
    ];
    expect(url).toBe('https://scanner.example.test/scan');
    expect((init.headers as Record<string, string>).authorization).toBe('Bearer test-token');
  });

  it('reads a flagged file', async () => {
    const result = await callVendorScanner({
      endpoint: ENDPOINT,
      bytes,
      fetchFn: reply(200, { clean: false, engine: 'clamav', signature: 'Eicar-Test-Signature' }),
      timeoutMs: 1000,
    });
    expect(result).toEqual({ clean: false, engine: 'clamav', signature: 'Eicar-Test-Signature' });
  });

  it.each([
    [401, 'scanner_not_set_up'],
    [413, 'file_too_large'],
    [503, 'scanner_unreachable'],
    [500, 'scanner_error'],
  ])('maps HTTP %i to %s', async (status, reason) => {
    await expect(
      callVendorScanner({ endpoint: ENDPOINT, bytes, fetchFn: reply(status, {}), timeoutMs: 1000 }),
    ).rejects.toMatchObject({ reason });
  });

  it('never says clean for an answer it cannot read', async () => {
    await expect(
      callVendorScanner({
        endpoint: ENDPOINT,
        bytes,
        fetchFn: reply(200, { ok: true }),
        timeoutMs: 1000,
      }),
    ).rejects.toMatchObject({ reason: 'scanner_error' });
  });

  it('reports a network failure as unreachable', async () => {
    const fetchFn = vi.fn(async () => {
      throw new TypeError('network down');
    }) as unknown as typeof fetch;
    await expect(
      callVendorScanner({ endpoint: ENDPOINT, bytes, fetchFn, timeoutMs: 1000 }),
    ).rejects.toMatchObject({ reason: 'scanner_unreachable' });
  });

  it('reports a slow scanner as a timeout', async () => {
    const fetchFn = vi.fn(
      (_url: string, init?: RequestInit) =>
        new Promise<Response>((_resolve, reject) => {
          init?.signal?.addEventListener('abort', () => {
            const error = new Error('aborted');
            error.name = 'AbortError';
            reject(error);
          });
        }),
    ) as unknown as typeof fetch;
    await expect(
      callVendorScanner({ endpoint: ENDPOINT, bytes, fetchFn, timeoutMs: 20 }),
    ).rejects.toMatchObject({ reason: 'scanner_timeout' });
  });
});

describe('documentScanDetail', () => {
  it('says why a file was not scanned', () => {
    expect(documentScanDetail('scan_not_configured', { reason: 'scanner_unreachable' })).toEqual({
      label: 'Not scanned. A person will check it.',
      reason: 'The virus scanner could not be reached.',
    });
  });

  it('falls back to "not set up" when there is no reason', () => {
    expect(documentScanDetail('scan_not_configured', null).reason).toBe(
      'The virus scanner is not set up yet.',
    );
  });

  it('shows what the scanner found on a rejected file', () => {
    expect(documentScanDetail('rejected', { signature: 'Eicar-Test-Signature' }).reason).toBe(
      'The scanner found: Eicar-Test-Signature',
    );
  });

  it('has no reason for a clean file', () => {
    expect(documentScanDetail('clean', { engine: 'clamav' }).reason).toBeNull();
  });
});

describe('drawPhoto', () => {
  const ask = (status: number, body: unknown) =>
    drawPhoto({ endpoint: ENDPOINT, bytes: new Uint8Array([1]), timeoutMs: 1000, fetchFn: vi.fn(async () => Response.json(body, { status })) as unknown as typeof fetch });

  it('gives the picture, its small copy and whether a QR code was found', async () => {
    expect(await ask(200, { mime: 'image/png', image: 'Bw==', thumb: 'CA==', qr: false }))
      .toEqual({ mimeType: 'image/png', image: new Uint8Array([7]), thumb: new Uint8Array([8]), hasQr: false });
  });

  it('never turns a problem into "no QR code"', async () => {
    expect(await ask(422, { error: 'photo_error' })).toBeNull();
    await expect(ask(503, { error: 'busy' })).rejects.toMatchObject({ retryable: true });
    // A scanner from before the photo step, and an answer with a part missing.
    for (const [status, body] of [[404, {}], [200, { mime: 'image/png', image: 'Bw==', thumb: 'CA==' }]] as const) {
      await expect(ask(status, body)).rejects.toBeInstanceOf(ScannerError);
    }
  });
});
