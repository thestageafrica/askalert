import { MAX_SCAN_BYTES, type ScannerConfig } from './server.js';

const MIN_TOKEN_LENGTH = 24;

function readPort(value: string | undefined, fallback: number): number | null {
  if (value === undefined || value === '') return fallback;
  const port = Number(value);
  return Number.isInteger(port) && port > 0 && port < 65536 ? port : null;
}

export type LoadedConfig =
  | { ok: true; port: number; scanner: ScannerConfig }
  | { ok: false; error: string };

/** Read settings from the environment. No secret is ever printed. */
export function loadConfig(
  env: Readonly<Record<string, string | undefined>>,
  log: ScannerConfig['log'],
): LoadedConfig {
  const token = (env.SCANNER_TOKEN ?? '').trim();
  if (token.length < MIN_TOKEN_LENGTH) {
    return { ok: false, error: `SCANNER_TOKEN must be at least ${MIN_TOKEN_LENGTH} characters.` };
  }
  const port = readPort(env.PORT, 8080);
  const clamdPort = readPort(env.CLAMD_PORT, 3310);
  if (port === null || clamdPort === null) {
    return { ok: false, error: 'PORT and CLAMD_PORT must be valid port numbers.' };
  }
  return {
    ok: true,
    port,
    scanner: {
      token,
      clamd: {
        host: (env.CLAMD_HOST ?? '127.0.0.1').trim() || '127.0.0.1',
        port: clamdPort,
        timeoutMs: 30_000,
      },
      maxBytes: MAX_SCAN_BYTES,
      maxConcurrent: 2,
      log,
    },
  };
}
