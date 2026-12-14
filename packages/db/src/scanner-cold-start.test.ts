import { createServer } from 'node:http';
import { afterEach, describe, expect, it } from 'vitest';
import { callVendorScanner, COLD_START_BUDGET_MS, ScannerError, scanWithColdStart } from './vendor-document-scan';

/** A clock that only moves when the code sleeps. */
function fakeClock() {
  let t = 0;
  const waits: number[] = [];
  return { waits, now: () => t, sleep: async (ms: number) => { waits.push(ms); t += ms; } };
}

const servers: ReturnType<typeof createServer>[] = [];
afterEach(() => { servers.splice(0).forEach((s) => s.close()); });

/** A real HTTP server that answers like a scanner still loading for the first `cold` calls. */
async function wakingScanner(cold: number, status = 503) {
  let calls = 0;
  const server = createServer((req, res) => {
    calls += 1;
    req.resume();
    req.on('end', () => {
      if (calls <= cold) { res.writeHead(status).end(); return; }
      res.writeHead(200, { 'content-type': 'application/json' }).end(JSON.stringify({ clean: true, engine: 'clamav' }));
    });
  });
  servers.push(server);
  await new Promise<void>((resolve) => server.listen(0, '127.0.0.1', resolve));
  const { port } = server.address() as { port: number };
  const scan = (timeoutMs: number) =>
    callVendorScanner({ endpoint: { url: `http://127.0.0.1:${port}`, token: 't' }, bytes: new Uint8Array([1]), fetchFn: fetch, timeoutMs });
  return { scan, calls: () => calls };
}

describe('waiting for a stopped scanner', () => {
  it('passes once the scanner has loaded, waiting longer between tries', async () => {
    const scanner = await wakingScanner(3);
    const clock = fakeClock();
    await expect(scanWithColdStart({ scan: scanner.scan, ...clock })).resolves.toMatchObject({ clean: true });
    expect(clock.waits).toEqual([5000, 10000, 15000]);
  });

  it('gives up inside about two minutes and says the retries are used up', async () => {
    const scanner = await wakingScanner(1000, 500);
    const clock = fakeClock();
    const error = await scanWithColdStart({ scan: scanner.scan, ...clock }).catch((e: unknown) => e);
    expect(error).toBeInstanceOf(ScannerError);
    expect(error).toMatchObject({ reason: 'scanner_error', exhausted: true });
    expect(clock.now()).toBeLessThan(COLD_START_BUDGET_MS);
    expect(COLD_START_BUDGET_MS).toBeLessThanOrEqual(120_000);
  });

  it('retries a timeout but not a wrong token', async () => {
    const clock = fakeClock();
    let calls = 0;
    await scanWithColdStart({
      ...clock,
      scan: async () => {
        calls += 1;
        if (calls === 1) throw new ScannerError('scanner_timeout');
        return { clean: true, engine: 'clamav', signature: null };
      },
    });
    expect(calls).toBe(2);
    const scanner = await wakingScanner(1000, 401);
    await expect(scanWithColdStart({ scan: scanner.scan, ...fakeClock() })).rejects.toMatchObject({ reason: 'scanner_not_set_up' });
    expect(scanner.calls()).toBe(1);
  });
});
