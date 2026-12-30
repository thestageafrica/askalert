import { spawn } from 'node:child_process';
import { createServer } from 'node:http';
import { dirname, join } from 'node:path';
import { fileURLToPath } from 'node:url';
import { makeCaller } from './caller.mjs';
import { DENO_PATH, listen, readBody, send, SERVICE_KEY, startSupabaseMock } from './edge-harness.mjs';

const here = dirname(fileURLToPath(import.meta.url));
const FUNCTION_DIR = join(here, '..', '..', 'supabase', 'functions', 'send-vendor-status-email');

export const CRON_SECRET = 'cron-secret-not-real';
export const RESEND_TEST_KEY = 'resend-test-key-not-real';

/** A stand-in for Resend. The test sets what it answers and reads what it was sent. */
async function startResendMock() {
  const requests = [];
  const state = { statuses: [] };
  const server = createServer(async (req, res) => {
    const body = await readBody(req);
    requests.push({
      method: req.method,
      path: req.url,
      authorised: req.headers.authorization === `Bearer ${RESEND_TEST_KEY}`,
      idempotencyKey: req.headers['idempotency-key'] ?? null,
      body: body ? JSON.parse(body) : null,
    });
    const status = state.statuses.shift() ?? 200;
    if (status !== 200) return send(res, status, { message: 'nope' });
    return send(res, 200, { id: `re_${requests.length}` });
  });
  const port = await listen(server);
  return {
    url: `http://127.0.0.1:${port}/emails`,
    requests,
    /** Answer the next calls with these status codes, then 200. */
    failNext(...statuses) {
      state.statuses.push(...statuses);
    },
    reset() {
      requests.length = 0;
      state.statuses.length = 0;
    },
    close: () => new Promise((resolve) => server.close(resolve)),
  };
}

/** Run the real send-vendor-status-email file under Deno, wired to the database and a fake Resend. */
export async function startStatusEmailHarness({ admin }) {
  // Each call has its own connection, as in production. On one shared connection two runs at the same moment end each
  // other's transaction, and the second is refused.
  const as = async (caller, fn) => {
    const { host, port, user, password, database } = admin;
    const client = new admin.constructor({ host, port, user, password, database });
    await client.connect();
    try {
      return await makeCaller(client)(caller, fn);
    } finally {
      await client.end();
    }
  };
  const supabase = await startSupabaseMock({ admin, as });
  const resend = await startResendMock();

  const probe = createServer();
  const port = await listen(probe);
  await new Promise((resolve) => probe.close(resolve));

  const output = [];
  const child = spawn(
    DENO_PATH,
    [
      'run',
      '--allow-net',
      '--allow-env',
      '--no-lock',
      '--config',
      join(FUNCTION_DIR, 'deno.json'),
      join(FUNCTION_DIR, 'index.ts'),
    ],
    {
      env: {
        ...process.env,
        DENO_SERVE_ADDRESS: `tcp:127.0.0.1:${port}`,
        SUPABASE_URL: supabase.url,
        SUPABASE_SERVICE_ROLE_KEY: SERVICE_KEY,
        CRON_SHARED_SECRET: CRON_SECRET,
        RESEND_API_KEY: RESEND_TEST_KEY,
        RESEND_API_URL: resend.url,
        // Sign-in mail keeps EMAIL_FROM. Notices must use the notifications sender and never this one.
        EMAIL_FROM: 'AskAlert <auth@verify.test>',
        EMAIL_NOTIFICATIONS_FROM: 'AskAlert <notify@verify.test>',
        EMAIL_REPLY_TO: 'support@verify.test',
        SUPPORT_EMAIL: 'support@verify.test',
        EMAIL_FALLBACK: 'none',
      },
      stdio: ['ignore', 'pipe', 'pipe'],
    },
  );
  child.stdout.on('data', (d) => output.push(String(d)));
  child.stderr.on('data', (d) => output.push(String(d)));
  let exited = false;
  child.on('exit', () => {
    exited = true;
  });

  const base = `http://127.0.0.1:${port}`;
  const started = Date.now();
  for (;;) {
    if (exited) throw new Error(`Deno exited early:\n${output.join('')}`);
    try {
      // The function answers anything but POST with 405 once it is up.
      const res = await fetch(base, { method: 'GET' });
      if (res.status === 405) break;
    } catch {
      // not up yet
    }
    if (Date.now() - started > 180_000) throw new Error(`Deno did not start:\n${output.join('')}`);
    await new Promise((r) => setTimeout(r, 500));
  }

  return {
    supabase,
    resend,
    base,
    /** Everything the function printed so far. */
    logs: () => output.join(''),
    /** Call the function the way pg_cron does. Pass `secret: null` to send no secret. */
    async run({ secret = CRON_SECRET, method = 'POST', headers = {} } = {}) {
      const res = await fetch(base, {
        method,
        headers: {
          'Content-Type': 'application/json',
          ...(secret ? { 'x-askalert-cron-secret': secret } : {}),
          ...headers,
        },
        body: method === 'POST' ? JSON.stringify({ source: 'pg_cron' }) : undefined,
      });
      const text = await res.text();
      let json = null;
      try {
        json = text ? JSON.parse(text) : null;
      } catch {
        json = null;
      }
      return { status: res.status, json };
    },
    async stop() {
      child.kill();
      await supabase.close();
      await resend.close();
    },
  };
}
